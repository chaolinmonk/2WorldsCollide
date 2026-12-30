/**
 * Room: una partida (2-4 jugadores).
 *
 * - Simula con el motor ACTUAL (Game serverMode) a dt fijo 1/60.
 * - Los jugadores entran con un Controls VIRTUAL que se rellena con los
 *   inputs de la red (solo teclas/botones/ratón en coordenadas de mundo).
 * - Emite snapshots a 20 Hz (cada 3 ticks) con TODAS las entidades y un
 *   array de eventos incrementales (flotantes, muertes, joins...).
 * - El respawn lo programa onPlayerDeath (3 s) y se re-añade al mundo.
 *
 * El Room NO sabe nada de sockets: `onBroadcast` lo conecta el gateway.
 */
import { EngineApi, createServerCanvas } from '../engine/engine-loader';
import type {
  RoomEvent,
  SnapshotMessage,
  WeaponStateMessage
} from '../protocol/messages';

export const TICK_RATE = 60;
export const SNAPSHOT_EVERY = 3; // 60 / 3 = 20 Hz
export const DT = 1 / TICK_RATE;
export const RESPAWN_TICKS = 180; // 3 s
export const MAX_PLAYERS = 4;

/** Controls virtual: misma interfaz que Controls de navegador, sin eventos. */
function makeVirtualControls() {
  return {
    keys: new Set<string>(),
    mouseButtons: new Set<number>(),
    mouse: { x: 0, y: 0 },
    isKeyDown(code: string) {
      return this.keys.has(code);
    },
    isMouseDown(button = 0) {
      return this.mouseButtons.has(button);
    }
  };
}

const r2 = (n: number) => (typeof n === 'number' ? Math.round(n * 100) / 100 : 0);

export class Room {
  readonly id: string;
  readonly game: any;
  readonly engine: EngineApi;
  readonly players = new Map<string, any>(); // playerId (socket.id) -> Player
  tickCount = 0;
  onBroadcast: ((msg: SnapshotMessage) => void) | null = null;

  private timer: any = null;
  private pendingEvents: RoomEvent[] = [];
  private respawnAt = new Map<string, number>();

  constructor(id: string, engine: EngineApi) {
    this.id = id;
    this.engine = engine;

    const g = new engine.Game(createServerCanvas(), { server: true });
    this.game = g;

    // Muerte → evento + respawn programado (en vez de gameOver)
    g.onPlayerDeath = (player: any) => {
      this.pendingEvents.push({ type: 'playerDied', entityId: player.id });
      for (const [pid, p] of this.players) {
        if (p === player) {
          this.respawnAt.set(pid, this.tickCount + RESPAWN_TICKS);
          break;
        }
      }
    };

    // Números de daño → eventos para que el cliente los anime localmente
    const ft = g.floaters;
    const origSpawn = ft.spawn.bind(ft);
    ft.spawn = (x: number, y: number, amount: number, kind: string) => {
      this.pendingEvents.push({ type: 'floater', x, y, amount, kind });
      return origSpawn(x, y, amount, kind);
    };
  }

  // ------------------------------------------------------------ ciclo de vida

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), 1000 / TICK_RATE);
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  get playerCount() {
    return this.players.size;
  }

  // ------------------------------------------------------------- jugadores

  addPlayer(playerId: string) {
    const g = this.game;
    const x = g.width / 2 + (Math.random() - 0.5) * 160;
    const y = g.worldHeight - 60;
    const player = g.addPlayer(x, y, makeVirtualControls());
    this.players.set(playerId, player);

    // Arma inicial del jugador (bala en slot 0, equipada)
    const weapon = g.createWeapon('Pistola', player);
    if (weapon) g.equipWeapon(weapon, player);

    this.pendingEvents.push({ type: 'playerJoined', entityId: player.id });

    return {
      playerId,
      entityId: player.id,
      spawn: { x, y },
      tickRate: TICK_RATE,
      snapshotRate: TICK_RATE / SNAPSHOT_EVERY,
      world: { width: g.width, height: g.height, worldHeight: g.worldHeight },
      weaponState: this.buildWeaponState(playerId, 'join')
    };
  }

  removePlayer(playerId: string) {
    const player = this.players.get(playerId);
    if (!player) return;
    this.players.delete(playerId);
    this.respawnAt.delete(playerId);
    player.destroy(); // el snapshot lo retira del mundo
    this.pendingEvents.push({ type: 'playerLeft', entityId: player.id });
  }

  handleInput(playerId: string, msg: any) {
    const player = this.players.get(playerId);
    if (!player || !msg) return;
    // seq monotónico: descarta inputs viejos/repetidos
    if (typeof msg.seq === 'number') {
      if (player._lastSeq != null && msg.seq <= player._lastSeq) return;
      player._lastSeq = msg.seq;
    }
    const c = player.controls;
    if (!c) return;
    if (Array.isArray(msg.keys)) {
      c.keys.clear();
      for (const k of msg.keys) c.keys.add(String(k));
    }
    if (Array.isArray(msg.buttons)) {
      c.mouseButtons.clear();
      for (const b of msg.buttons) c.mouseButtons.add(Number(b));
    }
    if (msg.mouse && Number.isFinite(msg.mouse.x) && Number.isFinite(msg.mouse.y)) {
      c.mouse.x = msg.mouse.x;
      c.mouse.y = msg.mouse.y;
    }
  }

  // ---------------------------------------------------------------- armas

  private weaponOf(playerId: string, weaponId: number) {
    const player = this.players.get(playerId);
    if (!player || !Number.isFinite(weaponId)) return null;
    const w = (player.weapons || []).find((w: any) => w.id === weaponId);
    return w ? { player, w } : null;
  }

  /** Solo el DUEÑO crea armas; id propuesto = max+1 (misma fórmula que el cliente). */
  handleWeaponCreate(playerId: string, msg: any): WeaponStateMessage | null {
    const player = this.players.get(playerId);
    if (!player) return null;
    if (player.weapons.length >= 9) return this.buildWeaponState(playerId, 'ack');

    const proposed = Number(msg?.weaponId);
    const nextId = player.weapons.length
      ? Math.max(...player.weapons.map((w: any) => w.id)) + 1
      : 0;
    const conflict =
      Number.isFinite(proposed) && player.weapons.some((w: any) => w.id === proposed);
    if (conflict) return this.buildWeaponState(playerId, 'ack'); // id inválido → estado actual

    const name = typeof msg?.name === 'string' ? msg.name : undefined;
    const w = this.game.createWeapon(name, player);
    if (w && Number.isFinite(proposed) && proposed !== nextId && !conflict) {
      w.id = proposed; // respeta el id propuesto por el cliente (sin equipar aún)
    }
    return this.buildWeaponState(playerId, 'ack');
  }

  handleWeaponEdit(playerId: string, msg: any): WeaponStateMessage | null {
    const found = this.weaponOf(playerId, Number(msg?.weaponId));
    if (!found) return this.buildWeaponState(playerId, 'ack');
    const { player, w } = found;
    const E = this.engine;

    if (Array.isArray(msg.slots)) {
      const slots = new Array(E.WEAPON_SLOTS).fill(null);
      const n = Math.min(msg.slots.length, E.WEAPON_SLOTS);
      for (let i = 0; i < n; i++) {
        const id = msg.slots[i];
        if (id == null) continue;
        const item = E.ARSENAL_BY_ID.get(String(id));
        if (item && item.kind !== 'upgrade') slots[i] = item; // mejoras van aparte
      }
      w.slots = slots;
    }
    if (Array.isArray(msg.upgradeSlots)) {
      const ups = new Array(E.UPGRADE_SLOTS).fill(null);
      const n = Math.min(msg.upgradeSlots.length, E.UPGRADE_SLOTS);
      for (let i = 0; i < n; i++) {
        const id = msg.upgradeSlots[i];
        if (id == null) continue;
        const item = E.ARSENAL_BY_ID.get(String(id));
        if (item && item.kind === 'upgrade') ups[i] = item;
      }
      w.upgradeSlots = ups;
    }

    this.game.refreshWeapon(w, player); // recalcula triggers/mejoras del dueño
    return this.buildWeaponState(playerId, 'ack');
  }

  handleWeaponEquip(playerId: string, msg: any): WeaponStateMessage | null {
    const found = this.weaponOf(playerId, Number(msg?.weaponId));
    if (found) this.game.equipWeapon(found.w, found.player);
    return this.buildWeaponState(playerId, 'ack');
  }

  /** Arma seleccionada para EDITAR en la UI del dueño (validada por dueño). */
  handleWeaponSelect(playerId: string, msg: any): WeaponStateMessage | null {
    const player = this.players.get(playerId);
    if (!player) return null;
    const id = msg?.weaponId;
    if (id == null) {
      this.game.selectedWeapon = null;
    } else {
      const w = (player.weapons || []).find((w: any) => w.id === Number(id));
      if (w) this.game.selectedWeapon = w;
    }
    return this.buildWeaponState(playerId, 'ack');
  }

  /** Hora del panel de debug (TAB): fija hora y/o pausa del reloj. */
  handleSetTime(msg: any): void {
    const h = Number(msg?.h);
    if (Number.isFinite(h)) this.game.setTime(h);
    if (msg && typeof msg.running === 'boolean') this.game.timeRunning = msg.running;
  }

  /** Estado completo del arsenal de un jugador (para UI del dueño). */
  buildWeaponState(playerId: string, reason: 'join' | 'ack'): WeaponStateMessage | null {
    const player = this.players.get(playerId);
    if (!player) return null;
    const ids = (arr: any[]) => (arr || []).map((it) => (it ? it.id : null));
    const sel = this.game.selectedWeapon;
    return {
      reason,
      entityId: player.id,
      selectedWeaponId:
        sel && sel.ownerPlayer === player ? sel.id : null,
      weapons: player.weapons.map((w: any) => ({
        id: w.id,
        name: w.name,
        icon: w.icon,
        equipped: player.equippedWeapon === w,
        slots: ids(w.slots),
        upgradeSlots: ids(w.upgradeSlots)
      }))
    };
  }

  // ----------------------------------------------------------------- tick

  /** Avanza la simulación un tick. Devuelve el snapshot si toca emitir. */
  tick(): SnapshotMessage | null {
    const g = this.game;

    // Respawns programados
    if (this.respawnAt.size) {
      for (const [pid, at] of [...this.respawnAt]) {
        if (this.tickCount < at) continue;
        this.respawnAt.delete(pid);
        const p = this.players.get(pid);
        if (!p || p.alive) continue;
        const x = g.width / 2 + (Math.random() - 0.5) * 240;
        const y = g.worldHeight - 60;
        p.respawn(x, y);
        g.add(p); // vuelve al mundo (update() filtra los muertos)
        this.pendingEvents.push({ type: 'playerRespawned', entityId: p.id, x, y });
      }
    }

    g.update(DT);
    this.tickCount++;

    if (this.tickCount % SNAPSHOT_EVERY !== 0) return null;

    const events = this.pendingEvents;
    this.pendingEvents = [];
    const msg: SnapshotMessage = {
      tick: this.tickCount,
      t: Date.now(),
      ...this.buildSnapshot(),
      events
    };
    if (this.onBroadcast) this.onBroadcast(msg);
    return msg;
  }

  buildSnapshot() {
    const g = this.game;
    const E = this.engine;
    const players: any[] = [];
    const enemies: any[] = [];
    const bullets: any[] = [];
    const blocks: any[] = [];

    for (const e of g.entities) {
      if (e instanceof E.Player) {
        players.push({
          id: e.id,
          x: r2(e.x),
          y: r2(e.y),
          vx: r2(e.vx),
          vy: r2(e.vy),
          hp: r2(e.hp),
          maxHp: e.maxHp,
          alive: !!e.alive,
          aimAngle: r2(e.aimAngle || 0),
          facing: e.facing,
          flash: r2(Math.max(0, e.flash || 0)),
          onGround: !!e.onGround,
          weaponId: e.equippedWeapon ? e.equippedWeapon.id : null
        });
      } else if (e instanceof E.Enemy) {
        enemies.push({
          id: e.id,
          x: r2(e.x),
          y: r2(e.y),
          vx: r2(e.vx),
          vy: r2(e.vy),
          hp: r2(e.hp),
          maxHp: e.maxHp,
          type: e.type,
          facing: e.facing,
          color: e.color,
          canShoot: !!e.canShoot
        });
      } else if (e instanceof E.Projectile) {
        bullets.push({
          id: e.id,
          x: r2(e.x),
          y: r2(e.y),
          vx: r2(e.dirX * e.speed),
          vy: r2(e.dirY * e.speed),
          angle: r2(e.angle || 0),
          w: e.w,
          h: e.h,
          color: e.color,
          shape: e.shape,
          owner: e.owner
        });
      } else if (e instanceof E.Block) {
        blocks.push({
          id: e.id,
          x: r2(e.x),
          y: r2(e.y),
          vx: r2(e.vx),
          vy: r2(e.vy),
          hp: r2(e.hp),
          maxHp: e.maxHp,
          color: e.color,
          static: !!e.static
        });
      }
    }

    return {
      players,
      enemies,
      bullets,
      blocks,
      score: g.score,
      timeOfDay: g.timeOfDay,
      day: g.day,
      timeRunning: !!g.timeRunning,
      spawnEnemiesEnabled: !!g.spawnEnemiesEnabled,
      friendlyFire: !!g.friendlyFire,
      anchorId: g.player ? g.player.id : null
    };
  }
}
