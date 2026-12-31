/**
 * Fase 2/3/5: Room — inputs, snapshots, armas, eventos y respawn.
 * Uso: npx tsx test/room.test.ts
 */
import * as assert from 'assert';
import { loadEngine } from '../src/engine/engine-loader';
import { Room, RESPAWN_TICKS, SNAPSHOT_EVERY } from '../src/room/room';

const engine = loadEngine();
const room = new Room('test', engine);
const snapshots: any[] = [];
room.onBroadcast = (m) => snapshots.push(m);

/** Avanza ticks hasta que salta un snapshot (máx. SNAPSHOT_EVERY). */
function flush(): any {
  for (let i = 0; i <= SNAPSHOT_EVERY + 1; i++) {
    const s = room.tick();
    if (s) return s;
  }
  throw new Error('no llegó snapshot');
}

// ------------------------------------------------------------- unirse
const a = room.addPlayer('A');
const b = room.addPlayer('B');
assert.ok(a.entityId !== b.entityId, 'entityIds únicos');
assert.ok(a.weaponState, 'joined incluye weaponState');
assert.strictEqual(a.weaponState.weapons.length, 2, 'armas iniciales');
assert.strictEqual(a.weaponState.weapons[0].equipped, true);
assert.strictEqual(a.weaponState.weapons[0].slots[0], 'bala', 'slot 0 = bala');

const playerA: any = room.players.get('A');
const playerB: any = room.players.get('B');
assert.strictEqual(playerA.id, a.entityId);

// sin enemigos para que el test sea determinista
room.game.spawnEnemiesEnabled = false;

// ------------------------------------------------------------- snapshot
const snap0 = flush();
assert.strictEqual(snap0.players.length, 2, 'snapshot con 2 jugadores');
assert.ok(snap0.tick > 0);
assert.ok(typeof snap0.t === 'number');
assert.ok(Array.isArray(snap0.events));

// ------------------------------------------------ input: mueve SOLO a A
const xA0 = playerA.x;
const xB0 = playerB.x;
room.handleInput('A', {
  seq: 1,
  keys: ['KeyD'],
  buttons: [0],
  mouse: { x: playerA.x + 100, y: playerA.y }
});
for (let i = 0; i < 60; i++) room.tick();
assert.ok(playerA.x > xA0 + 50, `A debió moverse a la derecha: ${xA0} -> ${playerA.x}`);
assert.ok(
  Math.abs(playerB.x - xB0) < 0.01,
  `B NO debió moverse: ${xB0} -> ${playerB.x}`
);

// seq viejo se ignora
room.handleInput('A', { seq: 2, keys: ['KeyD'], buttons: [], mouse: { x: 0, y: 0 } });
room.handleInput('A', { seq: 1, keys: ['KeyA'], buttons: [], mouse: { x: 0, y: 0 } });
assert.ok(playerA.controls.keys.has('KeyD'), 'seq viejo descartado');
assert.ok(!playerA.controls.keys.has('KeyA'));

// parar a A
room.handleInput('A', { seq: 3, keys: [], buttons: [], mouse: { x: 0, y: 0 } });
flush();

// ---------------------------------------------------------- ediciones de arma
const wid = a.weaponState.weapons[0].id;

// B edita SU arma (id 0 también) → no debe tocar la de A
let wsB = room.handleWeaponEdit('B', {
  weaponId: wid,
  slots: ['multi2', 'bala'],
  upgradeSlots: ['ms1']
});
assert.ok(wsB);
assert.strictEqual(playerB.weapons[0].slots[0].id, 'multi2');
assert.strictEqual(
  playerA.weapons[0].slots[0].id,
  'bala',
  'la edición de B no toca el arma de A'
);

// A edita la suya: property + ×N + bala (los modificadores van ANTES
// de la bala que configuran) + mejoras
const bMultiBefore = playerB.stats.get('multishot');
const wsA = room.handleWeaponEdit('A', {
  weaponId: wid,
  slots: ['mining', 'multi3', 'bala'],
  upgradeSlots: ['cd8', 'ms1']
});
assert.ok(wsA && wsA.reason === 'ack');
assert.strictEqual(wsA.entityId, a.entityId);
const wA = playerA.weapons[0];
assert.strictEqual(wA.slots[0].id, 'mining');
assert.strictEqual(wA.slots[1].id, 'multi3');
assert.strictEqual(wA.slots[2].id, 'bala');
assert.ok(wA.hasBullet, 'sigue teniendo bala');
assert.strictEqual(wA.baseShotCount, 3, 'multi3 aplica ×3');
// mejoras aplicadas al StatManager del DUEÑO (equipado)
assert.ok(
  playerA.stats.get('multishot') >= 2,
  `mejora ms1 aplicada: multishot=${playerA.stats.get('multishot')}`
);
assert.strictEqual(
  playerB.stats.get('multishot'),
  bMultiBefore,
  'las mejoras de A no afectan a B'
);

// editar un arma inexistente → estado actual sin romper
const wsBad = room.handleWeaponEdit('A', { weaponId: 999, slots: ['bala'] });
assert.ok(wsBad);
assert.strictEqual(wsBad.weapons.length, 2);

// crear arma con id propuesto
const wsNew = room.handleWeaponCreate('A', { weaponId: 2, name: 'Scatter' });
assert.strictEqual(wsNew.weapons.length, 3);
assert.strictEqual(wsNew.weapons[2].id, 2);
assert.strictEqual(wsNew.weapons[2].name, 'Scatter');

// equipar la nueva
const wsEq = room.handleWeaponEquip('A', { weaponId: 2 });
assert.strictEqual(wsEq.weapons.find((w: any) => w.equipped).id, 2);
assert.strictEqual(playerA.equippedWeapon.id, 2);

// --------------------------------------------------------- eventos: flotantes
flush(); // limpia eventos pendientes
playerA.flash = 0;
playerA.takeDamage(60, room.game);
const snapF = flush();
const floater = snapF.events.find((e: any) => e.type === 'floater');
assert.ok(floater, 'evento floater en el snapshot');
assert.strictEqual(floater.kind, 'player');
assert.ok(floater.amount >= 57 && floater.amount <= 63, 'daño rodado 95-105%');

// --------------------------------------------------------- muerte + respawn
flush();
playerA.flash = 0;
playerA.hp = 10;
playerA.takeDamage(500, room.game);
assert.strictEqual(playerA.alive, false, 'jugador muerto');
const snapD = flush();
assert.ok(
  snapD.events.some((e: any) => e.type === 'playerDied' && e.entityId === a.entityId),
  'evento playerDied'
);
assert.ok(
  !snapD.players.some((p: any) => p.id === a.entityId),
  'el muerto desaparece del snapshot'
);

// avanzar hasta el respawn (los eventos se reparten por varios snapshots)
const respawnEvents: any[] = [];
for (let i = 0; i < RESPAWN_TICKS + SNAPSHOT_EVERY * 2; i++) {
  const s = room.tick();
  if (s) respawnEvents.push(...s.events);
}
assert.strictEqual(playerA.alive, true, 'jugador reaparecido');
assert.strictEqual(playerA.hp, playerA.maxHp, 'vida completa al reaparecer');
assert.ok(
  respawnEvents.some(
    (e: any) => e.type === 'playerRespawned' && e.entityId === a.entityId
  ),
  'evento playerRespawned'
);
const snapR = flush();
assert.ok(
  snapR.players.some((p: any) => p.id === a.entityId),
  'el reaparecido vuelve al snapshot'
);

// ------------------------------------------------------- fuego amigo (toggle)
assert.strictEqual(
  typeof snap0.friendlyFire,
  'boolean',
  'snapshot lleva friendlyFire'
);
assert.strictEqual(typeof snap0.day, 'number', 'snapshot lleva el día');

// A vuelve a equipar SU arma 0 simplificada (solo 'bala': un disparo
// recto; con multi/mejoras el abanico de 180° no acertaría a B)
room.handleWeaponEdit('A', { weaponId: 0, slots: ['bala'], upgradeSlots: [] });
room.handleWeaponEquip('A', { weaponId: 0 });
assert.ok(playerA.equippedWeapon && playerA.equippedWeapon.hasBullet, 'arma lista');
room.game.friendlyFire = false; // por defecto: sin daño entre jugadores
playerA.hp = playerA.maxHp;
playerB.hp = playerB.maxHp;
playerA.x = 500;
playerB.x = 640;
playerA.y = playerB.y = room.game.worldHeight - 60;
for (let i = 0; i < 30; i++) room.tick(); // asentar en el suelo

let ffSeq = 100;
/** Mantén disparando A hacia B durante n ticks (botón 0 retenido). */
function shootAtB(n: number) {
  room.handleInput('A', {
    seq: ffSeq++,
    keys: [],
    buttons: [0],
    mouse: { x: playerB.x, y: playerB.y }
  });
  for (let i = 0; i < n; i++) room.tick();
}
function stopShooting() {
  room.handleInput('A', { seq: ffSeq++, keys: [], buttons: [], mouse: { x: 0, y: 0 } });
}

// OFF: las balas de A atraviesan a B sin dañarlo
const hpOff = playerB.hp;
shootAtB(90);
stopShooting();
assert.strictEqual(playerB.hp, hpOff, `fuego amigo OFF: B sin daño (${hpOff})`);

// ON: A sí daña a B (nunca a sí mismo)
room.game.friendlyFire = true;
const hpOn = playerB.hp;
shootAtB(90);
stopShooting();
assert.ok(
  playerB.hp < hpOn,
  `fuego amigo ON: B recibe daño (${hpOn} -> ${playerB.hp})`
);
assert.strictEqual(playerA.hp, playerA.maxHp, 'A nunca se daña a sí mismo');

// --------------------------------------------------- bloques: keyframe + delta
{
  const r2 = new Room('blocks', engine);
  r2.onBroadcast = () => {};
  r2.game.spawnEnemiesEnabled = false;
  r2.addPlayer('P'); // fuerza keyframe al entrar
  const flushR = () => {
    for (let i = 0; i <= SNAPSHOT_EVERY + 1; i++) {
      const s = r2.tick();
      if (s) return s;
    }
    throw new Error('no snapshot');
  };

  // insertar 2 bloques estáticos (el mundo server arranca sin bloques colocados)
  const b1: any = new engine.Block(80, 200, { hp: 360 });
  const b2: any = new engine.Block(96, 200, { hp: 360 });
  for (const bl of [b1, b2]) {
    bl.static = true;
    bl.gravityEnabled = false;
    bl.vx = 0; bl.vy = 0;
    r2.game.add(bl);
    r2.game.blocks.push(bl);
    const key = r2.game.blockKey(Math.floor(bl.x / 16), Math.floor(bl.y / 16));
    r2.game.blockGrid.set(key, bl);
  }

  // primer snapshot: keyframe completo
  const kf = flushR();
  assert.strictEqual(kf.blocksFull, true, 'primer snapshot = keyframe de bloques');
  assert.ok(kf.blocks.length >= 2, 'keyframe trae bloques');

  // avanzar hasta un delta (sin cambios) → lista vacía
  let delta: any = null;
  for (let i = 0; i < 40; i++) {
    const n = r2.tick();
    if (n && n.blocksFull === false) { delta = n; break; }
  }
  assert.ok(delta, 'llega un snapshot delta');
  assert.strictEqual(delta.blocks.length, 0, 'sin cambios de bloques => delta vacía');
  assert.ok(!delta.blocksRemoved || delta.blocksRemoved.length === 0, 'sin eliminados');

  // cambio de hp en un bloque → debe aparecer en el siguiente snapshot
  b1.hp = b1.hp - 10;
  let changed: any = null;
  for (let i = 0; i < 40; i++) {
    const n = r2.tick();
    if (n) { changed = n; break; }
  }
  assert.ok(changed && changed.blocks.some((bb: any) => bb.id === b1.id), 'bloque dañado va en el snapshot');

  // eliminar un bloque → debe salir en blocksRemoved (delta) o ausente (keyframe)
  const doomedId = b2.id;
  b2.destroy();
  let removedSnap: any = null;
  for (let i = 0; i < 40; i++) {
    const n = r2.tick();
    if (n) { removedSnap = n; break; }
  }
  assert.ok(removedSnap, 'snapshot tras eliminar');
  const inRemoved = (removedSnap.blocksRemoved || []).includes(doomedId);
  const inFullMissing = removedSnap.blocksFull === true && !removedSnap.blocks.some((bb: any) => bb.id === doomedId);
  const inDeltaMissing = removedSnap.blocksFull === false && inRemoved;
  assert.ok(inFullMissing || inDeltaMissing, 'bloque eliminado reflejado en snapshot');
  console.log('  OK bloques keyframe+delta');
}

// --------------------------------------------------------- desconexión
room.removePlayer('B');
const snapL = flush();
assert.ok(
  snapL.events.some((e: any) => e.type === 'playerLeft' && e.entityId === b.entityId),
  'evento playerLeft'
);
assert.strictEqual(snapL.players.length, 1, 'queda 1 jugador');
assert.strictEqual(room.playerCount, 1);

console.log(`OK room (${snapshots.length} snapshots emitidos)\n`);
