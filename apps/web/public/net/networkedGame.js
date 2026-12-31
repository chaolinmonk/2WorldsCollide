/**
 * NetworkedGame: cliente multijugador del motor Rect Shooter.
 *
 * - Extiende Game → reutiliza draw() completo (fondo, sprites, HUD,
 *   flotantes, preview de bloques, inventario y debug).
 * - NO simula: recibe snapshots del servidor (20 Hz) y dibuja un ESPEJO
 *   del mundo interpolado con ~100 ms de retraso (buffer de 3 snapshots).
 * - Envía SOLO inputs (teclas + ratón en coordenadas de MUNDO, calculadas
 *   con la cámara/zoom del propio cliente).
 * - Armas servidor-autoritativas: create/equip/edit emiten a la red y el
 *   `weaponState` de vuelta reconcilia la copia local (idempotente).
 *
 * Se inyecta como script clásico tras el motor (mismo scope global).
 */
(function () {
  'use strict';
  if (window.__netGameLoaded) return;
  window.__netGameLoaded = true;

  // ---------------------------------------------------------------- configs
  var SNAPSHOT_DELAY_MS = 100; // retraso de render (≈2 snapshots a 20 Hz)
  var INPUT_MIN_INTERVAL = 30; // ms mínimos entre cambios de input
  var INPUT_HEARTBEAT = 100; // ms entre envíos aunque no cambie nada
  var GONE_EXPIRE_MS = 400; // ms (reloj de servidor) para purgar entidades ausentes

  // --------------------------------------------------------------- helpers
  function clamp(v, a, b) {
    return v < a ? a : v > b ? b : v;
  }

  function lerpAngle(a, b, t) {
    var d = b - a;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return a + d * t;
  }

  /** Indexa un snapshot por id, etiquetando el kind de cada entidad. */
  function indexSnapshot(snap) {
    var map = new Map();
    var i;
    for (i = 0; i < snap.players.length; i++) {
      map.set(snap.players[i].id, withKind(snap.players[i], 'player'));
    }
    for (i = 0; i < snap.enemies.length; i++) {
      map.set(snap.enemies[i].id, withKind(snap.enemies[i], 'enemy'));
    }
    for (i = 0; i < snap.bullets.length; i++) {
      map.set(snap.bullets[i].id, withKind(snap.bullets[i], 'bullet'));
    }
    var blocks = snap.blocks || [];
    for (i = 0; i < blocks.length; i++) {
      map.set(blocks[i].id, withKind(blocks[i], 'block'));
    }
    return map;
  }

  function withKind(st, kind) {
    return { st: st, kind: kind };
  }

  function slotIds(arr) {
    var out = [];
    for (var i = 0; i < (arr || []).length; i++) out.push(arr[i] ? arr[i].id : null);
    return out;
  }

  function hydrateSlots(ids) {
    var out = [];
    for (var i = 0; i < (ids || []).length; i++) {
      var id = ids[i];
      out.push(id == null ? null : ARSENAL_BY_ID.get(id) || null);
    }
    return out;
  }

  /** Firma local del arsenal (para detectar si un weaponState ya aplicado cambió algo). */
  function weaponSignature(list) {
    var ws = [];
    for (var i = 0; i < list.length; i++) {
      var w = list[i];
      ws.push({
        id: w.id,
        icon: w.icon,
        s: slotIds(w.slots),
        u: slotIds(w.upgradeSlots)
      });
    }
    var eq = null;
    for (i = 0; i < list.length; i++) if (list[i]._eq) eq = list[i].id;
    return JSON.stringify({ eq: eq, ws: ws });
  }

  // ------------------------------------------------------- NetworkedGame
  var NetworkedGame = window.NetworkedGame || class NetworkedGame extends Game {
    constructor(canvas, socket, options) {
      super(canvas, { server: true }); // sin jugador local: el servidor manda

      this.socket = socket;
      this.room = (options && options.room) || 'default';
      this.entityId = null; // id numérico de NUESTRO jugador
      this.joined = false;

      this.buf = []; // buffer de snapshots (máx. 3, [0]=el más antiguo)
      this.renderTime = 0; // reloj de servidor estimado - delay (ms)
      this.mirrors = new Map(); // id -> entidad espejo
      this.world = null;

      this.seq = 0;
      this._lastSig = null;
      this._lastSentAt = 0;
      this._spawnOverride = null;
      this.inventory = null;

      // --- interceptores de escritura: InventoryUI/DebugUI escriben
      // `game.selectedWeapon` y `game.timeRunning` directamente; el setter
      // los sincroniza con el servidor (suprimido durante batches y al
      // aplicar estado de la red para no emitir en bucle).
      var self = this;
      var _sel = null;
      Object.defineProperty(this, 'selectedWeapon', {
        configurable: true,
        get: function () {
          return _sel;
        },
        set: function (v) {
          _sel = v;
          var id = v ? v.id : null;
          if (self._batchEmit || self._applyingNet || !self.joined) {
            self._selSent = id;
            return;
          }
          if (self._selSent === id) return;
          self._selSent = id;
          self.socket.emit('weaponSelect', { weaponId: id });
        }
      });
      var _run = true;
      Object.defineProperty(this, 'timeRunning', {
        configurable: true,
        get: function () {
          return _run;
        },
        set: function (v) {
          _run = !!v;
          if (self._applyingNet || !self.joined) {
            self._runSent = _run;
            return;
          }
          if (self._runSent === _run) return;
          self._runSent = _run;
          self.socket.emit('setTime', { h: self.timeOfDay, running: _run });
        }
      });
      // Fuego amigo (debug TAB): DebugUI escribe game.friendlyFire y el
      // setter lo lleva al servidor (autoritativo); el snapshot lo confirma
      // y lo reparte al resto de jugadores.
      var _ff = false;
      Object.defineProperty(this, 'friendlyFire', {
        configurable: true,
        get: function () {
          return _ff;
        },
        set: function (v) {
          _ff = !!v;
          if (self._applyingNet || !self.joined) {
            self._ffSent = _ff;
            return;
          }
          if (self._ffSent === _ff) return;
          self._ffSent = _ff;
          self.socket.emit('setFriendlyFire', { enabled: _ff });
        }
      });
      this._selSent = null;
      this._runSent = true;
      this._ffSent = false;
      this._batchEmit = false;
      this._applyingNet = false;

      // hooks opcionales para la UI (React)
      this.onJoined = null;
      this.onEvent = null;

      socket.on('joined', (msg) => this._onJoined(msg));
      socket.on('snapshot', (msg) => this._onSnapshot(msg));
      socket.on('weaponState', (ws) => this._applyWeaponState(ws));
      socket.on('event', (ev) => this._onEvent(ev));

      // Reconexión (Render Free duerme / redeploy del servidor): el socket
      // ya estaba conectado al crear el juego, así que cualquier 'connect'
      // posterior es una RECONEXIÓN → el servidor nos dio de baja: limpiar
      // el mundo y volver a entrar en la sala (llegará un `joined` nuevo).
      socket.on('connect', () => {
        this.joined = false;
        this.entityId = null;
        this._resetWorld();
        socket.emit('join', { room: this.room });
      });

      socket.emit('join', { room: this.room });
    }

    // ------------------------------------------------------------ red in

    _onJoined(msg) {
      this.joined = true;
      this.entityId = msg.entityId;
      this.world = msg.world;

      // Nuestro jugador local (el primer snapshot llega en ≤50 ms)
      var p = new Player(msg.spawn.x, msg.spawn.y);
      p.id = msg.entityId; // id forzado: coincide con el del servidor
      this.mirrors.set(p.id, p);
      this.player = p;
      this.players.set(p.id, p);
      this.entities.push(p);
      p._inWorld = true;

      if (msg.weaponState) this._applyWeaponState(msg.weaponState);
      if (this.onJoined) this.onJoined(msg);
    }

    _onSnapshot(msg) {
      if (!this.joined) return;

      msg._map = indexSnapshot(msg);
      this.buf.push(msg);
      if (this.buf.length > 3) this.buf.shift();

      // reloj de render: anclado al snapshot más reciente - delay
      this.renderTime = msg.t - SNAPSHOT_DELAY_MS;

      // estado inmediato (no se interpola) — con _applyingNet para que
      // los setters interceptados (timeRunning) no re-emitan a la red
      this._applyingNet = true;
      try {
        this.score = msg.score;
        if (this._spawnOverride != null) {
          if (msg.spawnEnemiesEnabled === this._spawnOverride) this._spawnOverride = null;
        } else {
          this.spawnEnemiesEnabled = msg.spawnEnemiesEnabled;
        }
        this.timeOfDay = msg.timeOfDay;
        if (msg.day != null) this.day = msg.day;
        if (msg.timeRunning != null) this.timeRunning = msg.timeRunning;
        if (msg.friendlyFire != null) this.friendlyFire = msg.friendlyFire;
      } finally {
        this._applyingNet = false;
      }

      this._reconcile(msg);

      if (msg.events) {
        for (var i = 0; i < msg.events.length; i++) this._onEvent(msg.events[i]);
      }
    }

    _onEvent(ev) {
      if (!ev) return;
      if (ev.type === 'floater') {
        this.floaters.spawn(ev.x, ev.y, ev.amount, ev.kind);
      }
      if (this.onEvent) this.onEvent(ev);
    }

    // ---------------------------------------------------------- espejos

    /**
     * Limpia el mundo espejo para re-entrar en la sala tras una reconexión:
     * el servidor nos dio de baja y nos re-crea con entityId y arsenal
     * nuevos (el `joined` posterior reconstruye todo desde cero).
     */
    _resetWorld() {
      for (var it = this.mirrors.values(), n = it.next(); !n.done; n = it.next()) {
        this._leaveWorld(n.value);
      }
      this.mirrors.clear();
      this.buf = [];
      this.player = null;
      this._spawnOverride = null;
      this.selectedWeapon = null; // joined=false → el setter no emite a la red
    }

    _reconcile(newest) {
      var map = newest._map;
      var id, entry, m;
      // blocksFull=false => `blocks` trae solo delta; no borrar bloques ausentes.
      var blocksDelta = newest.blocksFull === false;
      var removedBlocks = null;
      if (blocksDelta && newest.blocksRemoved && newest.blocksRemoved.length) {
        removedBlocks = new Set(newest.blocksRemoved);
      }

      // crear/actualizar los presentes en el snapshot más reciente
      for (var it = map.entries(), n = it.next(); !n.done; n = it.next()) {
        id = n.value[0];
        entry = n.value[1];
        m = this.mirrors.get(id);
        if (!m) {
          m = this._createMirror(entry);
          if (!m) continue;
          this.mirrors.set(id, m);
        }
        this._enterWorld(m, entry.kind);
        this._applyState(m, entry.st, entry.kind);
        m._netLast = { st: entry.st, t: newest.t };
      }

      // los ausentes salen del mundo (y guardan su último estado)
      for (var mit = this.mirrors.entries(), mn = mit.next(); !mn.done; mn = mit.next()) {
        id = mn.value[0];
        m = mn.value[1];
        if (map.has(id)) continue;

        // En delta de bloques solo se eliminan los ids declarados en blocksRemoved.
        if (blocksDelta && m._netKind === 'block') {
          if (!removedBlocks || !removedBlocks.has(id)) {
            // Sigue vivo pero ausente del delta: refrescar timestamp para que
            // el bucle de update no lo purgue por GONE_EXPIRE_MS.
            if (m._netLast) m._netLast.t = newest.t;
            else m._netLast = { st: { x: m.x, y: m.y, vx: 0, vy: 0 }, t: newest.t };
            continue;
          }
        }

        if (m._inWorld) this._leaveWorld(m);

        var last = null;
        for (var i = this.buf.length - 1; i >= 0; i--) {
          var st = this.buf[i]._map.get(id);
          if (st) {
            last = { st: st.st, t: this.buf[i].t };
            break;
          }
        }
        if (last) m._netLast = last;
      }
    }

    _createMirror(entry) {
      var st = entry.st;
      var m = null;
      if (entry.kind === 'player') {
        m = new Player(st.x, st.y);
      } else if (entry.kind === 'enemy') {
        m = new Enemy(st.x, st.y, {
          type: st.type,
          color: st.color,
          canShoot: st.canShoot,
          hp: st.maxHp
        });
      } else if (entry.kind === 'bullet') {
        m = new Projectile(st.x, st.y, st.angle, {
          w: st.w,
          h: st.h,
          color: st.color,
          shape: st.shape,
          owner: st.owner,
          speed: Math.hypot(st.vx || 0, st.vy || 0) // solo para dibujo
        });
      } else if (entry.kind === 'block') {
        m = new Block(st.x, st.y, { color: st.color, hp: st.maxHp });
      }
      if (!m) return null;
      m.id = st.id;
      m.x = st.x;
      m.y = st.y;
      return m;
    }

    _enterWorld(m, kind) {
      m._netKind = kind;
      if (m._inWorld) return;
      m._inWorld = true;
      this.entities.push(m);
      if (kind === 'player') this.players.set(m.id, m);
      if (kind === 'block') {
        this.blocks.push(m);
        var key = this.blockKey(Math.floor(m.x / 16), Math.floor(m.y / 16));
        m._netGridKey = key;
        this.blockGrid.set(key, m);
      }
    }

    _leaveWorld(m) {
      if (!m._inWorld) return;
      m._inWorld = false;
      var i = this.entities.indexOf(m);
      if (i >= 0) this.entities.splice(i, 1);
      if (this.players.has(m.id)) this.players.delete(m.id);
      if (m._netGridKey != null) {
        this.blockGrid.delete(m._netGridKey);
        m._netGridKey = null;
        i = this.blocks.indexOf(m);
        if (i >= 0) this.blocks.splice(i, 1);
      }
    }

    /** Estado inmediato (vida, banderas) — sin interpolación. */
    _applyState(m, st, kind) {
      if (st.hp != null) m.hp = st.hp;
      if (st.maxHp != null) m.maxHp = st.maxHp;
      if (st.alive != null) m.alive = st.alive;
      if (st.vx != null) m.vx = st.vx;
      if (st.vy != null) m.vy = st.vy;
      if (kind === 'player') {
        if (st.aimAngle != null) m.aimAngle = st.aimAngle;
        if (st.facing != null) m.facing = st.facing;
        if (st.flash != null) m.flash = st.flash;
        if (st.onGround != null) m.onGround = st.onGround;
        if (st.constructionPoints != null) m.constructionPoints = st.constructionPoints;
        if (st.xp != null) m.xp = st.xp;
        if (st.level != null) m.level = st.level;
      } else if (kind === 'enemy') {
        if (st.facing != null) m.facing = st.facing;
        if (st.color != null) m.color = st.color;
      } else if (kind === 'block') {
        if (st.static != null) m.static = st.static;
      }
    }

    // ------------------------------------------------------- update/draw

    update(dt) {
      this._sendInput(dt);

      // el reloj de render avanza con el tiempo local
      this.renderTime += dt * 1000;

      var buf = this.buf;
      var alpha = 1;
      var A = null;
      var B = null;

      if (buf.length >= 2) {
        var rt = this.renderTime;
        var idx = 0;
        for (var i = buf.length - 2; i >= 0; i--) {
          if (rt >= buf[i].t) {
            idx = i;
            break;
          }
        }
        A = buf[idx];
        B = buf[idx + 1];
        var span = B.t - A.t;
        alpha = span > 0 ? clamp((rt - A.t) / span, 0, 1) : 1;
      }

      var newest = buf.length ? buf[buf.length - 1] : null;

      for (var mit = this.mirrors.entries(), n = mit.next(); !n.done; n = mit.next()) {
        var m = n.value[1];
        var id = n.value[0];

        if (newest) {
          var sn = newest._map.get(id);
          if (sn) {
            var from = A ? A._map.get(id) : null;
            var to = B ? B._map.get(id) : null;
            var fa = from ? from.st : null;
            var tb = to ? to.st : null;
            if (fa && tb) {
              m.x = fa.x + (tb.x - fa.x) * alpha;
              m.y = fa.y + (tb.y - fa.y) * alpha;
              if (fa.aimAngle != null && tb.aimAngle != null) {
                m.aimAngle = lerpAngle(fa.aimAngle, tb.aimAngle, alpha);
              }
              if (fa.angle != null && tb.angle != null) {
                m.angle = lerpAngle(fa.angle, tb.angle, alpha);
              }
            } else if (tb) {
              m.x = tb.x;
              m.y = tb.y;
              if (tb.aimAngle != null) m.aimAngle = tb.aimAngle;
              if (tb.angle != null) m.angle = tb.angle;
            } else if (fa) {
              this._extrapolate(m, fa, (this.renderTime - A.t) / 1000);
            } else {
              m.x = sn.st.x;
              m.y = sn.st.y;
            }
            this._animate(m, dt);
            continue;
          }
        }

        // ausente del snapshot más reciente: extrapolación breve o purga
        if (m === this.player) {
          // muerto/congélado: conservar posición; el snapshot lo re-añade
          continue;
        }
        var last = m._netLast;
        if (!last) continue;
        var extra = (this.renderTime - last.t) / 1000;
        if (extra > GONE_EXPIRE_MS / 1000) {
          // Los bloques no viajan en deltas: no purgarlos por "ausencia".
          var nBlocksDelta = newest && newest.blocksFull === false;
          var nRemoved = nBlocksDelta && newest.blocksRemoved;
          var isRemovedBlock = nRemoved && nRemoved.indexOf(id) >= 0;
          if (nBlocksDelta && m._netKind === 'block' && !isRemovedBlock) {
            if (m._netLast) m._netLast.t = newest.t;
            continue;
          }
          this._leaveWorld(m);
          this.mirrors.delete(id);
          continue;
        }
        this._extrapolate(m, last.st, extra);
        this._animate(m, dt);
      }

      // animaciones del mundo que sí corren en el cliente
      this.background.update(dt);
      this.floaters.update(dt);

      // rueda de armas (botón central) + zoom
      if (this._updateWeaponWheel) this._updateWeaponWheel(dt);
      var keys = this.controls.keys;
      var shiftZoom = keys.has('ShiftLeft') || keys.has('ShiftRight');
      this.zoomTarget = (shiftZoom || this.weaponWheelOpen) ? this.zoomHotkey : 1;
      this.zoom += (this.zoomTarget - this.zoom) * Math.min(1, dt * 12);
      if (Math.abs(this.zoomTarget - this.zoom) < 0.001) this.zoom = this.zoomTarget;

      this.updateCamera();
    }

    _extrapolate(m, st, sec) {
      var s = Math.min(Math.max(0, sec), 0.3);
      m.x = st.x + (st.vx || 0) * s;
      m.y = st.y + (st.vy || 0) * s;
      if (st.aimAngle != null) m.aimAngle = st.aimAngle;
      if (st.angle != null) m.angle = st.angle;
    }

    /** Avanza animaciones de sprite locales (la simulación es del servidor). */
    _animate(m, dt) {
      if (m instanceof Player) {
        if (m.flash > 0) m.flash = Math.max(0, m.flash - dt);
        if (m.sprite) {
          var state = 'idle';
          if (m.alive) {
            if (Math.abs(m.vy) > 60 && !m.onGround) state = 'jump';
            else if (Math.abs(m.vx) > 1) state = 'run';
          }
          m.sprite.play(state);
          m.sprite.update(dt);
        }
        if (m.weaponSprite) m.weaponSprite.update(dt);
      } else if (m instanceof Enemy || m instanceof Projectile) {
        if (m.sprite) m.sprite.update(dt);
      }
    }

    draw() {
      super.draw();
      // Overlay de muerte del jugador local
      if (this.joined && this.player && !this.player.alive) {
        var ctx = this.ctx;
        ctx.fillStyle = 'rgba(0,0,0,0.55)';
        ctx.fillRect(0, 0, this.width, this.height);
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ff5f6d';
        ctx.font = 'bold 36px sans-serif';
        ctx.fillText('HAS MUERTO', this.width / 2, this.height / 2);
        ctx.fillStyle = '#ffffff';
        ctx.font = '16px sans-serif';
        ctx.fillText('Reapareciendo…', this.width / 2, this.height / 2 + 34);
        ctx.textAlign = 'left';
      }
    }

    // ------------------------------------------------------------- input

    _sendInput() {
      if (!this.joined) return;
      var paused = !!this.paused; // inventario abierto → input neutro
      var c = this.controls;
      var keys = paused ? [] : Array.from(c.keys);
      var buttons = paused ? [] : Array.from(c.mouseButtons);
      var mx = 0;
      var my = 0;
      if (!paused) {
        var mw = this.screenToWorld(c.mouse.x, c.mouse.y);
        mx = Math.round(mw.x * 10) / 10;
        my = Math.round(mw.y * 10) / 10;
      }

      var sig = keys.join(',') + '|' + buttons.join(',') + '|' + mx + ',' + my;
      var now = performance.now();
      var since = now - this._lastSentAt;
      if (sig === this._lastSig && since < INPUT_HEARTBEAT) return;
      if (sig !== this._lastSig && since < INPUT_MIN_INTERVAL) return;

      this._lastSig = sig;
      this._lastSentAt = now;
      this.seq++;
      this.socket.emit('input', {
        seq: this.seq,
        keys: keys,
        buttons: buttons,
        mouse: { x: mx, y: my }
      });
    }

    // ------------------------------------------------------------- armas

    createWeapon(name, owner) {
      // _batchEmit: Game.createWeapon selecciona el arma (selectedWeapon)
      // y el setter interceptado no debe emitir 'weaponSelect' además
      this._batchEmit = true;
      var w;
      try {
        w = super.createWeapon(name, owner);
      } finally {
        this._batchEmit = false;
      }
      if (w && this.joined) {
        this.socket.emit('weaponCreate', { weaponId: w.id, name: w.name });
      }
      return w;
    }

    equipWeapon(weapon, owner) {
      super.equipWeapon(weapon, owner);
      if (weapon && this.joined) {
        this.socket.emit('weaponEquip', { weaponId: weapon.id });
      }
    }

    refreshWeapon(weapon, owner) {
      super.refreshWeapon(weapon, owner);
      if (weapon && this.joined) {
        this.socket.emit('weaponEdit', {
          weaponId: weapon.id,
          slots: slotIds(weapon.slots),
          upgradeSlots: slotIds(weapon.upgradeSlots),
          spriteSheet: weapon.spriteSheet || null
        });
      }
    }

    /** Aplica el estado de armas del servidor (idempotente, sin re-render si nada cambió). */
    _applyWeaponState(ws) {
      if (!ws || !this.player || ws.entityId !== this.player.id) return;
      var p = this.player;

      // ¿algo cambió realmente respecto a lo local?
      var eqId = null;
      for (var i = 0; i < ws.weapons.length; i++) {
        if (ws.weapons[i].equipped) eqId = ws.weapons[i].id;
      }
      var remoteSig = JSON.stringify({
        eq: eqId,
        ws: ws.weapons.map(function (w) {
          return { id: w.id, icon: w.icon, s: w.slots, u: w.upgradeSlots };
        })
      });
      var localSig = weaponSignature(
        p.weapons.map(function (w) {
          return { id: w.id, icon: w.icon, slots: w.slots, upgradeSlots: w.upgradeSlots, _eq: p.equippedWeapon === w };
        })
      );
      var selLocal = this.selectedWeapon ? this.selectedWeapon.id : null;
      if (ws.reason !== 'join' && localSig === remoteSig && selLocal === ws.selectedWeaponId) {
        return; // nada cambió: no re-render (evita parpadeos al editar)
      }

      var oldNames = new Map();
      for (i = 0; i < p.weapons.length; i++) oldNames.set(p.weapons[i].id, p.weapons[i].name);

      var byId = new Map();
      for (i = 0; i < p.weapons.length; i++) byId.set(p.weapons[i].id, p.weapons[i]);

      var kept = [];
      for (i = 0; i < ws.weapons.length; i++) {
        var wd = ws.weapons[i];
        var w = byId.get(wd.id);
        if (!w) {
          w = new Weapon({ id: wd.id, ownerPlayer: p, slots: null, icon: wd.icon, name: wd.name });
        }
        w.ownerPlayer = p;
        w.icon = wd.icon;
        if (wd.spriteSheet) w.spriteSheet = wd.spriteSheet;
        // los renombres son LOCALES: conservar el nombre propio si existe
        w.name = oldNames.has(wd.id) ? oldNames.get(wd.id) : wd.name;
        w.slots = hydrateSlots(wd.slots);
        w.upgradeSlots = hydrateSlots(wd.upgradeSlots);
        // recálculo local (chainSummary + stats) SIN emitir a la red
        Game.prototype.refreshWeapon.call(this, w, p);
        kept.push(w);
      }
      p.weapons = kept;

      for (i = 0; i < kept.length; i++) {
        if (kept[i].id === eqId) {
          Game.prototype.equipWeapon.call(this, kept[i], p);
          break;
        }
      }

      this._applyingNet = true;
      try {
        this.selectedWeapon = null;
        for (i = 0; i < kept.length; i++) {
          if (kept[i].id === ws.selectedWeaponId) {
            this.selectedWeapon = kept[i];
            break;
          }
        }
      } finally {
        this._applyingNet = false;
      }

      if (this.inventory && this.inventory.isOpen) this.inventory.render();
    }
  };

  window.NetworkedGame = NetworkedGame;

  // ------------------------------------------------------------ bootstrap
  window.__startNetworkedGame = function (canvas, socket, options) {
    if (window.__netGame) window.__netDestroy();

    var game = new NetworkedGame(canvas, socket, options || {});
    window.__netGame = game;

    game.inventory = new InventoryUI(game); // tecla E
    game.debug = new DebugUI(game); // tecla TAB

    // P: spawn de enemigos → autoritativo (el snapshot confirma)
    window.addEventListener('keydown', function (e) {
      var tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.code === 'KeyP' && window.__netGame === game) {
        var next = !game.spawnEnemiesEnabled;
        game.spawnEnemiesEnabled = next;
        game._spawnOverride = next;
        socket.emit('spawnToggle', { enabled: next });
      }
    });

    // Debug (TAB) cambia la hora local → sincronizar con el servidor
    var baseSetTime = Game.prototype.setTime;
    game.setTime = function (h) {
      baseSetTime.call(this, h);
      socket.emit('setTime', { h: this.timeOfDay });
    };

    game.start(); // GameLoop actual (rAF + dt con tope)
    return game;
  };

  window.__netDestroy = function () {
    var g = window.__netGame;
    if (!g) return;
    if (g.loop) g.loop.stop();
    if (g.socket) {
      g.socket.off('joined');
      g.socket.off('snapshot');
      g.socket.off('weaponState');
      g.socket.off('event');
      g.socket.off('connect');
    }
    if (g.inventory && g.inventory.root && g.inventory.root.parentNode) {
      g.inventory.root.parentNode.removeChild(g.inventory.root);
    }
    if (g.debug && g.debug.root && g.debug.root.parentNode) {
      g.debug.root.parentNode.removeChild(g.debug.root);
    }
    window.__netGame = null;
  };
})();
