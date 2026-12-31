/**
 * Game: gestiona el mundo, las entidades, las colisiones y el HUD.
 * Usa el GameLoop y el motor de Controls por composición.
 */

// ---------------------------------------------------- spawn rate (JSON)
// Aparición de enemigos por hora y día, editable en
// js/config/spawnrate.json:
//   - la tasa va de minSpawnRate (mínimo del día, a las 12:00) hasta
//     maxSpawnRate (máximo, a las 00:00) con curva coseno suave;
//   - cada día nuevo (al dar la vuelta el reloj por medianoche) el
//     máximo sube dailyMaxIncrease hasta maxSpawnRateCap;
//   - los enemigos nacen con +enemyHpGrowthPerDay de vida por día
//     (compuesto: día 1 = +5%, día 2 = +10.25%...).
// Si el JSON no se lee (file:// o inválido) se usan estos defaults.
const SPAWN_CONFIG_DEFAULTS = {
  minSpawnRate: 0.1,        // enemigos/s a las 12:00 (mediodía)
  maxSpawnRate: 0.5,        // enemigos/s a las 00:00 (día 0)
  maxSpawnRateCap: 4,       // tope del máximo al acumular días
  dailyMaxIncrease: 1,      // +al máximo por día que pasa
  enemyHpGrowthPerDay: 0.05, // +5% de vida por día (compuesto)
  walkerHp: 85,             // vida base de los caminantes (día 0)
  flyerHp: 60               // vida base de los voladores (día 0)
};

let _spawnConfig = null;
/** Config de spawn (lazy): js/config/spawnrate.json + defaults. */
function spawnConfig() {
  if (_spawnConfig === null) {
    const json = loadJsonSync('js/config/spawnrate.json');
    _spawnConfig = Object.assign({}, SPAWN_CONFIG_DEFAULTS, json || {});
  }
  return _spawnConfig;
}

class Game {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {object} [options] `server: true` → modo servidor: sin jugador
   *   local ni loop propio (la red añade jugadores con addPlayer()).
   */
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.width = canvas.width;
    this.height = canvas.height;

    // Mundo (sin scroll horizontal, solo vertical)
    this.worldHeight = this.height * 4;
    this.gravity = 1800;
    this.cameraY = 0;
    this.cameraX = 0;

    // Ciclo día/noche: 24 h de juego comprimidas en 20 min reales
    // (1 h de juego = 50 s reales). Día 07:00–19:00 (10 min),
    // noche 19:00–07:00 (10 min). El panel de debug (TAB) lo controla.
    this.timeOfDay = 7;      // horas de juego (0..24), empieza a las 7am
    this.timePerHour = 50;   // segundos reales por hora de juego
    this.timeRunning = true;
    this.day = 0;            // días transcurridos (+1 al pasar medianoche)

    // Zoom con Shift (para apuntar con más precisión)
    this.zoom = 1;
    this.zoomTarget = 1;
    this.zoomHotkey = 2; // factor de zoom mientras se mantiene Ctrl

    // Rueda de armas (botón central del mouse): máx 9, radio 4 bloques.
    this.weaponWheelOpen = false;
    this.weaponWheelIndex = -1; // slot seleccionado en la rueda
    this.weaponWheelAngle = 0;  // rotación lenta del sprite
    this.weaponWheelRadius = 4 * 16; // 4 bloques de 16px = 64px

    // Rango máximo de colocación de bloques (en píxeles): 8 bloques
    this.blockPlaceRange = 8 * 16;

    this.controls = new Controls(canvas).attach();
    this.entities = [];
    this.blocks = [];
    this.blockGrid = new Map(); // key: "gx,gy" -> Block (estáticos)

    // Motor de balas: gestiona proyectiles de jugador y enemigos
    // (defaults, penetración, daño, balas sólidas)
    this.bullets = new BulletEngine();

    // Motor de fondos: capas con parallax configurables por JSON
    // (js/backgrounds/default.json con fallback embebido)
    this.background = new BackgroundEngine('js/backgrounds/default.json');

    // Números de daño flotantes (jugador, enemigos, bloques).
    // Animación editable por JSON: js/ui/damageNumbers.json
    this.floaters = new FloatingTexts('js/ui/damageNumbers.json');

    // Motor de stats: ahora es POR JUGADOR (ver Player.stats); aquí solo
    // quedan los getters de conveniencia (stats/weapons/equippedWeapon
    // apuntan al jugador local o, en modo servidor, al ancla).
    // (los stats por jugador se registran en el constructor de Player:
    //  moveSpeed, fireCooldown, multishot, bulletSpeed)

    // Multijugador: mapa de jugadores id → Player. En single-player solo
    // contiene al jugador local. `serverMode` = simulación sin jugador local.
    this.serverMode = !!options.server;
    this.players = new Map();

    // UI: arma seleccionada para EDITAR en el inventario (no es estado
    // de red: cada cliente tiene la suya). Arma equipada y arsenal viven
    // en el jugador (this.player.weapons / equippedWeapon).
    this.selectedWeapon = null;

    // Límites de seguridad para las cadenas de proyectiles
    this.maxChainDepth = 6;    // profundidad máxima de la cadena de triggers
    this.maxProjectiles = 400; // tope total de proyectiles en pantalla

    // Jugador local (single-player). El modo servidor lo añade con
    // addPlayer(x, y, controls) desde la red.
    if (this.serverMode) {
      this.player = null;
    } else {
      this.player = new Player(this.width / 2, this.worldHeight - 60);
      this.add(this.player);
      this.players.set(this.player.id, this.player);

      // Arma inicial: nace con una 'bala' en el slot 0 (sin ella no dispara)
      const initial = this.createWeapon('Pistola');
      if (initial) initial.spriteSheet = 'enchanted-nail';
      this.equipWeapon(initial);
      this.createWeapon('Pistola 2');
    }

    this.score = 0;
    this.gameOver = false;
    this.paused = false; // la UI de inventario pausa el juego

    this.enemyTimer = 0;
    this.enemyInterval = 1.5; // inicial; se recalcula con enemySpawnRate()
    this.spawnEnemiesEnabled = true;

    // Fuego amigo (toggle en el panel de debug TAB): ON → las balas de un
    // jugador dañan a los demás jugadores. OFF (por defecto): nadie daña a
    // su propio bando. El servidor es autoritativo; en cliente solo pinta.
    this.friendlyFire = false;

    this.loop = new GameLoop({
      update: (dt) => this.update(dt),
      draw: () => this.draw()
    });
  }

  start() {
    this.loop.start();
  }

  add(entity) {
    this.entities.push(entity);
    return entity;
  }

  // ------------------------------------------- jugadores (multijugador)

  /** Añade un jugador (usado por el servidor al entrar en la sala). */
  addPlayer(x, y, controls = null) {
    const p = new Player(x, y);
    p.controls = controls;
    this.add(p);
    this.players.set(p.id, p);
    if (!this.player) this.player = p; // ancla de camara inicial
    // Armas iniciales por defecto (2)
    if (p.weapons.length === 0) {
      const w1 = this.createWeapon('Pistola', p);
      if (w1) { w1.spriteSheet = 'enchanted-nail'; this.equipWeapon(w1, p); }
      this.createWeapon('Pistola 2', p);
    }
    return p;
  }

  /** Todos los jugadores VIVOS. */
  alivePlayers() {
    const out = [];
    for (const p of this.players.values()) if (p.alive) out.push(p);
    return out;
  }

  /**
   * Objetivo de los enemigos/behaviours: el jugador vivo más cercano a
   * `from` (o al centro si no se pasa). null si no queda nadie vivo.
   */
  primaryTarget(from) {
    let best = null;
    let bestD = Infinity;
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      const d = from ? Math.hypot(p.x - from.x, p.y - from.y) : 0;
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  // ----------------------------------------------- arsenal por jugador

  /** Stats del jugador local (o del ancla en modo servidor). */
  get stats() {
    return this.player ? this.player.stats : null;
  }

  /** Arsenal del jugador local (para la UI del inventario). */
  get weapons() {
    return this.player ? this.player.weapons : [];
  }

  /** Arma equipada del jugador local. */
  get equippedWeapon() {
    return this.player ? this.player.equippedWeapon : null;
  }

  /** Arma activa (alias leído por el HUD). */
  get weapon() {
    return this.equippedWeapon;
  }

  /**
   * Crea un arma nueva para `owner` (por defecto el jugador local) con
   * el siguiente icono libre (1-9) y la selecciona para editarla.
   * No la equipa (selección ≠ equipar). El id lo asigna el dueño
   * (max+1): en multijugador el cliente lo propone y el servidor valida.
   * @returns {Weapon|null} null si ya hay 9 armas o no hay dueño
   */
  createWeapon(name, owner = null) {
    const p = owner || this.player;
    if (!p || p.weapons.length >= 9) return null;
    const used = new Set(p.weapons.map((w) => w.icon));
    let icon = 1;
    while (used.has(icon)) icon++;

    // Toda arma nueva nace con una 'bala' en el slot 0: sin item 'bala'
    // la secuencia no tiene eslabones y el arma no puede disparar
    const slots = new Array(WEAPON_SLOTS).fill(null);
    slots[0] = BALA_ITEM;

    const nextId = p.weapons.length
      ? Math.max(...p.weapons.map((w) => w.id)) + 1
      : 0;
    const weapon = new Weapon({
      name: name || 'Arma ' + icon,
      icon,
      slots,
      id: nextId,
      ownerPlayer: p
    });
    p.weapons.push(weapon);
    this.selectedWeapon = weapon;
    return weapon;
  }

  /**
   * Equipa un arma de `owner` (por defecto el jugador local): pasa a ser
   * la que dispara y sus mejoras (items 'upgrade' de sus slots) se
   * aplican al StatManager DEL DUEÑO con su source única.
   */
  equipWeapon(weapon, owner = null) {
    const p = owner || weapon && weapon.ownerPlayer || this.player;
    if (!weapon || !p) return;
    if (p.equippedWeapon) {
      p.stats.remove(p.equippedWeapon.statSource);
    }
    p.equippedWeapon = weapon;
    weapon.ownerPlayer = p;
    weapon.syncFromSlots();
    p.stats.addAll(weapon.upgradeMods);
    // Sprite del arma equipada (por defecto 'weapon')
    if (typeof SPRITES !== 'undefined' && SPRITES.createAnimator) {
      const sheet = weapon.spriteSheet || 'weapon';
      p.weaponSprite = SPRITES.createAnimator(sheet);
      p._weaponSpriteSheet = sheet;
    }
  }

  /** Llamar tras editar slots: recalcula triggers/mejoras del arma
   *  y, si es la equipada de su dueño, reaplica sus mejoras a SU
   *  StatManager. */
  refreshWeapon(weapon, owner = null) {
    const p = owner || weapon.ownerPlayer || this.player;
    if (!weapon || !p) return;
    weapon.syncFromSlots();
    if (p.equippedWeapon === weapon) {
      p.stats.remove(weapon.statSource);
      p.stats.addAll(weapon.upgradeMods);
    }
  }

  /**
   * Crea un proyectil (fachada al motor de balas, respeta el tope global).
   * @returns {Projectile|null}
   */
  spawnProjectile(x, y, angle, options = {}) {
    return this.bullets.spawn(this, x, y, angle, options);
  }

  screenToWorld(x, y) {
    return {
      x: this.cameraX + x / this.zoom,
      y: this.cameraY + y / this.zoom
    };
  }

  get mouseWorld() {
    return this.screenToWorld(this.controls.mouse.x, this.controls.mouse.y);
  }

  blockKey(gx, gy) {
    return gx + ',' + gy;
  }

  getBlockAtGrid(gx, gy) {
    return this.blockGrid.get(this.blockKey(gx, gy)) || null;
  }

  placeBlockAt(worldX, worldY, source = null) {
    // No colocar fuera del mundo
    if (worldX < 0 || worldX >= this.width || worldY < 0 || worldY >= this.worldHeight) return null;
    const gx = Math.floor(worldX / 16);
    const gy = Math.floor(worldY / 16);
    const key = this.blockKey(gx, gy);
    if (this.blockGrid.has(key)) return null;
    // Evitar duplicado si ya hay un bloque dinámico en esa celda
    const cellX = gx * 16 + 8;
    const cellY = gy * 16 + 8;
    for (const b of this.blocks) {
      if (!b.alive) continue;
      if (Math.abs(b.x - cellX) < 1 && Math.abs(b.y - cellY) < 1) return null;
    }

    // Evitar colocar encima de NINGÚN jugador vivo (multijugador)
    const bx = gx * 16 + 8;
    const by = gy * 16 + 8;
    const tmp = { left: bx - 8, right: bx + 8, top: by - 8, bottom: by + 8 };
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      const overlap = !(tmp.right <= p.left || tmp.left >= p.right || tmp.bottom <= p.top || tmp.top >= p.bottom);
      if (overlap) return null;
    }

    // Rango máximo: 8 bloques desde el jugador que coloca (source);
    // en single-player source es this.player (igual que siempre)
    const src = source || this.player;
    if (src && src.alive) {
      const dist = Math.hypot(bx - src.x, by - src.y);
      if (dist > this.blockPlaceRange) return null;
    }

    // Solo se puede colocar si hay al menos un bloque adyacente (4 lados)
    // o si el bloque queda apoyado en el suelo (para poder empezar).
    const hasNeighborBlock = [[gx - 1, gy], [gx + 1, gy], [gx, gy - 1], [gx, gy + 1]].some(
      ([nx, ny]) => {
        const b = this.getBlockAtGrid(nx, ny);
        if (b && b.alive) return true;
        // bloques dinámicos (pueden no estar en grid)
        for (const o of this.blocks) {
          if (!o.alive) continue;
          const ogx = Math.floor(o.x / 16);
          const ogy = Math.floor(o.y / 16);
          if (ogx === nx && ogy === ny) return true;
        }
        return false;
      }
    );
    const floorY = (this.worldHeight ?? this.height) - 16;
    const onFloorRow = (by + 8) >= floorY - 0.5;
    if (!hasNeighborBlock && !onFloorRow) return null;

    const preset = (src && typeof src.currentBlockPreset === 'function')
      ? src.currentBlockPreset()
      : { cost: 1, hp: 360, color: '#8b6b4a' };
    const cost = (src && typeof src.effectiveBlockCost === 'function')
      ? src.effectiveBlockCost(preset.cost)
      : (preset.cost || 1);
    if (src && typeof src.constructionPoints === 'number' && src.constructionPoints < cost) {
      return null;
    }

    const block = new Block(bx, by, { hp: preset.hp, cost, color: preset.color });
    if (src && typeof src.constructionPoints === 'number') {
      src.constructionPoints -= cost;
    }
    // Por defecto no es estatico: la fisica/soporte decidira si se asienta.
    // Si al colocar tiene al menos un vecino estatico (4 lados), queda estatico.
    if (block.hasStaticNeighbor(this)) {
      block.snapToGrid(this);
    }
    this.blocks.push(block);
    this.add(block);
    return block;
  }

  removeBlockFromGrid(block) {
    if (block && block._gridKey) {
      this.blockGrid.delete(block._gridKey);
      block._gridKey = null;
    }
  }

  /** Resuelve colisión simple de un bloque dinámico contra otros bloques. */
  resolveBlockCollisions(block) {
    for (const other of this.blocks) {
      if (other === block || !other.alive) continue;
      if (!block.intersects(other)) continue;

      // Resolver por el eje de menor penetración
      const overlapX1 = block.right - other.left;
      const overlapX2 = other.right - block.left;
      const overlapY1 = block.bottom - other.top;
      const overlapY2 = other.bottom - block.top;
      const minX = Math.min(overlapX1, overlapX2);
      const minY = Math.min(overlapY1, overlapY2);

      if (minY < minX) {
        // Resolver vertical
        if (overlapY1 < overlapY2) {
          block.y -= overlapY1;
          if (block.vy > 0) { block.vy = 0; block.onGround = true; }
        } else {
          block.y += overlapY2;
          if (block.vy < 0) block.vy = 0;
        }
      } else {
        // Resolver horizontal
        if (overlapX1 < overlapX2) {
          block.x -= overlapX1;
        } else {
          block.x += overlapX2;
        }
        block.vx = 0;
      }
    }
  }

  /** Crea un enemigo.
   * - Walkers: spawnean a los lados (caminan).
   * - Flyers: spawnean a los lados o por arriba (vuelan).
   */
  spawnEnemy() {
    // Sin jugadores vivos no hay a quién perseguir (multijugador: todos
    // muertos esperando respawn) — tampoco se spawnea
    if (!this.alivePlayers().length) return;

    const isFlyer = Math.random() < 0.4; // 40% voladores
    const m = 24;
    // Región visible (teniendo en cuenta el zoom)
    const viewW = this.width / this.zoom;
    const viewH = this.height / this.zoom;
    const left = this.cameraX;
    const right = this.cameraX + viewW;
    const top = this.cameraY;
    const bottom = this.cameraY + viewH;
    const floorY = this.worldHeight - 16;
    let x, y, side;

    if (isFlyer) {
      // Voladores: lados o arriba
      side = Math.floor(Math.random() * 3); // 0=arriba,1=derecha,2=izquierda
      if (side === 0) {
        x = left + Math.random() * viewW;
        y = Math.max(20, top - m);
      } else if (side === 1) {
        x = right + m;
        y = top + Math.random() * Math.max(100, viewH * 0.7);
      } else {
        x = left - m;
        y = top + Math.random() * Math.max(100, viewH * 0.7);
      }
    } else {
      // Caminantes: solo lados, cerca del suelo
      side = Math.random() < 0.5 ? 1 : 2; // 1=derecha,2=izquierda
      const spawnY = floorY - 12 - Math.random() * 120; // sobre el suelo
      if (side === 1) { x = right + m; y = spawnY; }
      else { x = left - m; y = spawnY; }
      // clamp dentro del mundo
      y = Math.max(20, Math.min(floorY - 12, y));
    }

    const enemy = new Enemy(x, y, {
      type: isFlyer ? 'flyer' : 'walker',
      hp: this.enemyHp(isFlyer ? 'flyer' : 'walker') // +5% por día (JSON)
    });

    if (isFlyer) {
      // 50% de los voladores con behaviour especial + disparo
      if (Math.random() < 0.5) {
        const pick = Math.floor(Math.random() * 3);
        if (pick === 0) {
          // Órbita alrededor del jugador vivo más cercano (función →
          // se resuelve al empezar; si no hay nadie, orbita sobre sí)
          enemy.behaviour = new Orbit(
            (self) => this.primaryTarget(self) || self,
            null
          );
          enemy.color = '#ffaa00';
        } else if (pick === 1) {
          enemy.behaviour = new Wave(new Seek((g, self) => g.primaryTarget(self)), {
            amplitude: 45,
            wavelength: 70
          });
          enemy.color = '#44ffff';
        } else {
          enemy.behaviour = new Patrol([
            { x: Math.random() * this.width, y: Math.random() * (this.worldHeight - 60) + 20 },
            { x: Math.random() * this.width, y: Math.random() * (this.worldHeight - 60) + 20 }
          ]);
          enemy.color = '#88ff44';
        }
        enemy.canShoot = true;
      } else {
        // Volador simple: persigue al jugador vivo más cercano pero sin
        // atravesar bloques
        enemy.behaviour = new Seek((g, self) => g.primaryTarget(self));
        enemy.color = '#ff77ff';
      }
    } else {
      // Caminante básico
      enemy.color = '#ff5555';
      enemy.canShoot = Math.random() < 0.15; // algunos caminan y disparan
    }

    this.add(enemy);
  }

  /** Un jugador se quedó sin vida.
   *  - Single-player: fin del juego.
   *  - Multijugador (servidor): el Room sobreescribe este método para
   *    programar el respawn del jugador que murió. */
  onPlayerDeath(player) {
    this.gameOver = true;
    this.loop.stop();
  }

  update(dt) {
    if (this.gameOver || this.paused) return;

    // Ciclo día/noche (24 h = 20 min reales). Al dar la vuelta por
    // medianoche empieza un día nuevo: sube el spawn rate máximo y la
    // vida de los enemigos (ver js/config/spawnrate.json).
    if (this.timeRunning) {
      const prev = this.timeOfDay;
      this.timeOfDay = (this.timeOfDay + dt / this.timePerHour) % 24;
      if (this.timeOfDay < prev) this.day++;
    }

    // Deriva de las capas del fondo (nubes moviéndose solas)
    this.background.update(dt);

    // Cooldowns de las armas EQUIPADAS de cada jugador
    for (const p of this.players.values()) {
      if (p.equippedWeapon) p.equippedWeapon.update(dt);
    }

    // Aparición de enemigos: tasa por hora (máx. a las 00:00, mín. a las
    // 12:00) que crece con cada día — ver js/config/spawnrate.json
    this.enemyTimer -= dt;
    if (this.enemyTimer <= 0) {
      const rate = this.enemySpawnRate();
      this.enemyInterval = rate > 0 ? 1 / rate : 9999;
      this.enemyTimer = this.enemyInterval;
      if (this.spawnEnemiesEnabled) {
        this.spawnEnemy();
      }
    }

    // Actualizar entidades (guardando la posición previa: la usan las
    // balas sólidas para el bloqueo con deslizamiento)
    for (const entity of this.entities) {
      entity.prevX = entity.x;
      entity.prevY = entity.y;
      entity.update(dt, this);
    }

    // Motor de balas: bala↔bala (penetración), bala↔bloques, bala↔jugador/enemigo
    // y bloqueo de balas sólidas
    this.bullets.resolveCollisions(this);

    // Bloques en caída infligen daño (como balas) y atraviesan entidades
    this.resolveFallingBlockDamage(dt);

    // Números de daño flotantes (se generan al recibir daño)
    this.floaters.update(dt);

    // Limpiar entidades/bloques muertos
    for (const b of this.blocks) {
      if (!b.alive) this.removeBlockFromGrid(b);
    }
    this.blocks = this.blocks.filter((b) => b.alive);
    this.entities = this.entities.filter((e) => e.alive);

    // Rueda de armas (botón central): mantener para abrir, soltar para elegir
    this._updateWeaponWheel(dt);

    // Zoom con Shift (suave) o mientras la rueda de armas está activa.
    // Mantiene al jugador en el centro de la vista.
    const keys = this.controls.keys;
    const shiftZoom = (keys.has('ShiftLeft') || keys.has('ShiftRight'));
    this.zoomTarget = (shiftZoom || this.weaponWheelOpen) ? this.zoomHotkey : 1;
    this.zoom += (this.zoomTarget - this.zoom) * Math.min(1, dt * 12);
    if (Math.abs(this.zoomTarget - this.zoom) < 0.001) this.zoom = this.zoomTarget;

    // Multijugador (servidor): el ancla de cámara/target es el primer
    // jugador vivo (si no queda nadie vivo, se mantiene la anterior)
    if (this.serverMode) {
      const alive = this.alivePlayers();
      if (alive.length) this.player = alive[0];
    }

    // Cámara vertical (sin scroll horizontal)
    this.updateCamera();
  }

  resolveFallingBlockDamage(dt = 0) {
    for (const block of this.blocks) {
      if (!block.isFallingHazard()) continue;

      // Cooldown por bloque: no dañar en cada frame (0.5s entre golpes)
      if (block._hitCd > 0) {
        block._hitCd -= dt;
        continue;
      }

      // Daña a cualquier JUGADOR vivo (atraviesa, no se detiene): 60
      // (rodado 95%–105%)
      let hitPlayer = false;
      for (const player of this.players.values()) {
        if (!player.alive || !block.intersects(player)) continue;
        if (player.takeDamage(FALLING_BLOCK_DAMAGE, this) > 0) {
          block._hitCd = 0.5;
          hitPlayer = true;
        }
        break;
      }
      if (hitPlayer) continue;

      // Daña enemigos (60 con número flotante, en vez de muerte instantánea)
      for (const enemy of this.entities) {
        if (!(enemy instanceof Enemy) || !enemy.alive) continue;
        if (!block.intersects(enemy)) continue;
        if (enemy.takeDamage(FALLING_BLOCK_DAMAGE, this) > 0) {
          block._hitCd = 0.5;
        }
        break;
      }
    }
  }

  /** Fija la hora de juego (0..24, acepta negativos y >24). */
  setTime(h) {
    this.timeOfDay = ((h % 24) + 24) % 24;
  }

  /** Tasa máxima de spawn del día actual: crece +dailyMaxIncrease por
   *  día y nunca supera maxSpawnRateCap (js/config/spawnrate.json). */
  nightMaxRate() {
    const cfg = spawnConfig();
    return Math.min(
      cfg.maxSpawnRate + cfg.dailyMaxIncrease * this.day,
      cfg.maxSpawnRateCap
    );
  }

  /**
   * Spawn rate actual (enemigos/s) según la hora: máximo a las 00:00,
   * mínimo a las 12:00, con curva coseno suave entre ambos.
   */
  enemySpawnRate() {
    const cfg = spawnConfig();
    const t = 0.5 + 0.5 * Math.cos((2 * Math.PI * this.timeOfDay) / 24);
    return cfg.minSpawnRate + (this.nightMaxRate() - cfg.minSpawnRate) * t;
  }

  /** Vida de los enemigos que nacen hoy: base por tipo (walker 85 /
   *  flyer 60 en spawnrate.json) × (1+enemyHpGrowthPerDay)^día. */
  enemyHp(type = 'walker') {
    const cfg = spawnConfig();
    const base = type === 'flyer'
      ? (cfg.flyerHp ?? ENEMY_FLYER_HP)
      : (cfg.walkerHp ?? ENEMY_HP);
    return base * Math.pow(1 + cfg.enemyHpGrowthPerDay, this.day);
  }

  /** ¿Es de noche? (19:00–07:00) */
  get isNight() {
    return this.timeOfDay >= 19 || this.timeOfDay < 7;
  }

  /** Oscurecimiento de la pantalla: 0 (día pleno) .. 0.65 (noche plena).
   *  Atardecer 19:00→20:00, noche plena 20:00→06:00, amanecer 06:00→07:00. */
  get darkness() {
    const h = this.timeOfDay;
    const MAX = 0.65;
    if (h >= 7 && h < 19) return 0;
    if (h >= 19 && h < 20) return MAX * (h - 19);
    if (h >= 20 || h < 6) return MAX;
    return MAX * (7 - h);
  }

  /** Tinte cálido de amanecer/atardecer (0..0.18). */
  get warmth() {
    const h = this.timeOfDay;
    let w = 0;
    if (h >= 18.5 && h <= 20.5) w = 1 - Math.abs(h - 19.5);
    else if (h >= 5.5 && h <= 7.5) w = 1 - Math.abs(h - 6.5);
    return Math.max(0, w) * 0.18;
  }

  updateCamera() {
    const viewW = this.width / this.zoom;
    const viewH = this.height / this.zoom;

    // Vertical: sigue al jugador (0.55 de la vista)
    const targetY = this.player ? this.player.y - viewH * 0.55 : 0;
    const maxCamY = Math.max(0, this.worldHeight - viewH);
    this.cameraY = Math.max(0, Math.min(maxCamY, targetY));

    // Horizontal: centrado en el jugador (a zoom 1 => cameraX 0, sin scroll)
    const targetX = this.player ? this.player.x - viewW / 2 : 0;
    const maxCamX = Math.max(0, this.width - viewW);
    this.cameraX = Math.max(0, Math.min(maxCamX, targetX));
  }

  _updateWeaponWheel(dt) {
    const wheelPressed = this.controls.isMouseDown(1);
    if (wheelPressed && !this.weaponWheelOpen) {
      this.weaponWheelOpen = true;
    }
    if (this.weaponWheelOpen) {
      this.weaponWheelAngle += dt * 0.4; // gira lento
      this.weaponWheelIndex = this._weaponWheelHoverIndex();
      if (!wheelPressed) {
        // soltar: equipar arma seleccionada
        const list = this.weapons || [];
        if (this.weaponWheelIndex >= 0 && this.weaponWheelIndex < list.length) {
          this.equipWeapon(list[this.weaponWheelIndex], this.player);
          this.selectedWeapon = list[this.weaponWheelIndex];
        }
        this.weaponWheelOpen = false;
        this.weaponWheelIndex = -1;
      }
    }
  }

  _weaponWheelHoverIndex() {
    const list = this.weapons || [];
    if (!list.length) return -1;
    const cx = this.width / 2;
    const cy = this.height / 2;
    const mx = this.controls.mouse.x - cx;
    const my = this.controls.mouse.y - cy;
    const dist = Math.hypot(mx, my);
    if (dist < 10) return -1; // centro muerto
    // ángulo 0 = arriba, sentido horario
    let ang = Math.atan2(mx, -my);
    if (ang < 0) ang += Math.PI * 2;
    const step = (Math.PI * 2) / 9;
    const idx = Math.round(ang / step) % 9;
    return idx < list.length ? idx : -1;
  }

  drawWeaponWheel(ctx) {
    if (!this.weaponWheelOpen) return;
    const list = this.weapons || [];
    const cx = this.width / 2;
    const cy = this.height / 2;
    const r = this.weaponWheelRadius; // 4 bloques = 64px
    const step = (Math.PI * 2) / 9; // 40° por slot

    ctx.save();
    ctx.translate(cx, cy);

    // fondo suave
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.arc(0, 0, r + 28, 0, Math.PI * 2);
    ctx.fill();

    // anillo exterior giratorio (sprite procedural, gira lento)
    ctx.save();
    ctx.rotate(this.weaponWheelAngle);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, r + 18, 0, Math.PI * 2);
    ctx.stroke();
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const inner = r + 14;
      const outer = r + 22;
      ctx.strokeStyle = i % 3 === 0 ? 'rgba(255,220,120,0.8)' : 'rgba(255,255,255,0.35)';
      ctx.lineWidth = i % 3 === 0 ? 2 : 1;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * inner, Math.sin(a) * inner);
      ctx.lineTo(Math.cos(a) * outer, Math.sin(a) * outer);
      ctx.stroke();
    }
    ctx.restore();

    // 9 slots (40°)
    for (let i = 0; i < 9; i++) {
      const a = -Math.PI / 2 + i * step; // 0 arriba
      const sx = Math.cos(a) * r;
      const sy = Math.sin(a) * r;
      const has = i < list.length;
      const sel = i === this.weaponWheelIndex;
      const equipped = has && this.player && this.player.equippedWeapon === list[i];

      ctx.beginPath();
      ctx.arc(sx, sy, 18, 0, Math.PI * 2);
      ctx.fillStyle = sel ? 'rgba(255,220,120,0.9)' : (has ? 'rgba(40,40,40,0.85)' : 'rgba(20,20,20,0.45)');
      ctx.fill();
      ctx.strokeStyle = equipped ? '#7CFC7C' : (sel ? '#ffffff' : 'rgba(255,255,255,0.25)');
      ctx.lineWidth = sel ? 2 : 1;
      ctx.stroke();

      ctx.fillStyle = sel ? '#111' : (has ? '#fff' : 'rgba(255,255,255,0.2)');
      ctx.font = has ? 'bold 13px monospace' : '12px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const icon = has ? String((list[i].icon !== undefined && list[i].icon !== null) ? list[i].icon : (i + 1)) : String(i + 1);
      ctx.fillText(icon, sx, sy);
    }

    // centro
    ctx.beginPath();
    ctx.arc(0, 0, 10, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.4)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // nombre del arma seleccionada
    const selIdx = this.weaponWheelIndex;
    if (selIdx >= 0 && selIdx < list.length) {
      const name = list[selIdx].name || ('Arma ' + (selIdx + 1));
      ctx.fillStyle = '#fff';
      ctx.font = '12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(name, 0, r + 30);
    }

    ctx.restore();
  }

  draw() {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    // Fondo (gradiente + capas con parallax y placements en el mundo)
    // en ESPACIO DE PANTALLA, antes de la transformación del mundo.
    // La cámara se pasa en coordenadas de mundo; el motor aplica el zoom.
    this.background.draw(
      ctx, this.width, this.height,
      this.cameraX, this.cameraY, this.zoom, this.worldHeight
    );

    // Mundo (cámara vertical + zoom con Ctrl)
    ctx.save();
    ctx.setTransform(
      this.zoom, 0, 0, this.zoom,
      -this.cameraX * this.zoom, -this.cameraY * this.zoom
    );

    // Suelo (banda de 16px: alineada a la grilla de 16x16)
    ctx.fillStyle = '#3a3a3a';
    ctx.fillRect(0, this.worldHeight - 16, this.width, 16);
    ctx.fillStyle = '#5a5a5a';
    ctx.fillRect(0, this.worldHeight - 16, this.width, 2);

    // Rejilla: solo alrededor del ratón, difuminada en las orillas
    this.drawMouseGrid(ctx);

    for (const entity of this.entities) {
      entity.draw(ctx);
    }

    // Números de daño flotantes (en espacio de mundo, sobre el golpe)
    this.floaters.draw(ctx);

    // Preview de colocación de bloque
    this.drawBlockPreview(ctx);

    ctx.restore();

    // Ciclo día/noche: tinte cálido del amanecer/atardecer + oscurecimiento
    const warm = this.warmth;
    if (warm > 0) {
      ctx.fillStyle = `rgba(255, 140, 60, ${warm})`;
      ctx.fillRect(0, 0, this.width, this.height);
    }
    const dark = this.darkness;
    if (dark > 0) {
      ctx.fillStyle = `rgba(8, 12, 40, ${dark})`;
      ctx.fillRect(0, 0, this.width, this.height);
    }

    // UI en espacio de pantalla
    this.drawCrosshair(ctx);
    this.drawHud(ctx);
    this.drawWeaponWheel(ctx);

    if (this.gameOver) this.drawGameOver(ctx);
  }

  drawBlockPreview(ctx) {
    const mw = this.mouseWorld;
    if (mw.x < 0 || mw.x >= this.width || mw.y < 0 || mw.y >= this.worldHeight) return;
    const gx = Math.floor(mw.x / 16);
    const gy = Math.floor(mw.y / 16);
    const x = gx * 16;
    const y = gy * 16;
    const occupied = !!this.getBlockAtGrid(gx, gy);

    // Rango de colocación: 8 bloques desde el jugador
    const p = this.player;
    const inRange = !p || !p.alive ||
      Math.hypot(x + 8 - p.x, y + 8 - p.y) <= this.blockPlaceRange;

    const valid = !occupied && inRange;
    ctx.fillStyle = valid ? 'rgba(120,220,120,0.18)' : 'rgba(255,80,80,0.20)';
    ctx.fillRect(x, y, 16, 16);
    ctx.strokeStyle = valid ? 'rgba(120,220,120,0.7)' : 'rgba(255,80,80,0.7)';
    ctx.lineWidth = 1 / this.zoom;
    ctx.strokeRect(x + 0.5 / this.zoom, y + 0.5 / this.zoom, 16 - 1 / this.zoom, 16 - 1 / this.zoom);
  }

  /**
   * Rejilla 16x16 visible SOLO alrededor del ratón, en un radio de
   * 8 bloques (128px), difuminada hacia las orillas (degradado radial).
   */
  drawMouseGrid(ctx) {
    const mw = this.mouseWorld;
    const r = 8 * 16; // radio en píxeles (8 bloques)
    if (mw.x < -r || mw.x > this.width + r || mw.y < -r || mw.y > this.worldHeight + r) return;

    // Degradado radial: opaco en el centro, transparente en el borde
    const grad = ctx.createRadialGradient(mw.x, mw.y, r * 0.2, mw.x, mw.y, r);
    grad.addColorStop(0, 'rgba(255,255,255,0.12)');
    grad.addColorStop(0.65, 'rgba(255,255,255,0.07)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');

    ctx.strokeStyle = grad;
    ctx.lineWidth = 1 / this.zoom;
    ctx.beginPath();

    const x0 = Math.floor((mw.x - r) / 16) * 16;
    const x1 = mw.x + r;
    for (let x = x0; x <= x1; x += 16) {
      if (x < 0 || x > this.width) continue;
      const sx = x + 0.5 / this.zoom;
      ctx.moveTo(sx, Math.max(0, mw.y - r));
      ctx.lineTo(sx, Math.min(this.worldHeight, mw.y + r));
    }

    const y0 = Math.floor((mw.y - r) / 16) * 16;
    const y1 = mw.y + r;
    for (let y = y0; y <= y1; y += 16) {
      if (y < 0 || y > this.worldHeight) continue;
      const sy = y + 0.5 / this.zoom;
      ctx.moveTo(Math.max(0, mw.x - r), sy);
      ctx.lineTo(Math.min(this.width, mw.x + r), sy);
    }

    ctx.stroke();
  }

  drawCrosshair(ctx) {
    const { x, y } = this.controls.mouse;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(x, y, 8, 0, Math.PI * 2);
    ctx.moveTo(x - 12, y);
    ctx.lineTo(x + 12, y);
    ctx.moveTo(x, y - 12);
    ctx.lineTo(x, y + 12);
    ctx.stroke();
  }

  drawHud(ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.font = '14px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('A/D mover | W/Space saltar | Clic izq disparar | Clic der colocar bloque (8 bloques de alcance) | E: inventario | P: spawn | Shift: zoom | TAB: debug', 10, 20);
    const bp = this.player && typeof this.player.constructionPoints === 'number' ? this.player.constructionPoints : 0;
    const xp = this.player ? (this.player.xp || 0) : 0;
    const lvl = this.player ? (this.player.level || 1) : 1;
    const nx = this.player && this.player.xpToNextLevel ? this.player.xpToNextLevel() : 50;
    ctx.fillText('Puntos: ' + this.score + ' | Construccion: ' + bp + ' | XP: ' + xp + '/' + nx + ' | Nv: ' + lvl + ' | Spawn: ' + (this.spawnEnemiesEnabled ? 'ON' : 'OFF'), 10, 40);

    // Vida del jugador (HP) con barra
    const hp = this.player ? Math.max(0, Math.ceil(this.player.hp)) : 0;
    const maxHp = this.player ? this.player.maxHp : 1;
    const ratio = Math.max(0, Math.min(1, hp / maxHp));
    ctx.fillStyle = '#ffffff';
    ctx.fillText('Vida: ' + hp + ' / ' + maxHp, 10, 60);
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(10, 66, 160, 8);
    ctx.fillStyle = ratio > 0.5 ? '#7CFC7C' : ratio > 0.25 ? '#ffd27a' : '#ff7a7a';
    ctx.fillRect(10, 66, 160 * ratio, 8);

    // Stats actuales (con items/modificadores aplicados)
    ctx.fillStyle = '#aaaaaa';
    let y = 84;
    const stats = this.stats;
    const snapshot = stats ? stats.snapshot() : {};
    for (const name of Object.keys(snapshot)) {
      ctx.fillText(name + ': ' + snapshot[name].toFixed(2), 10, y);
      y += 18;
    }

    // Arma equipada y su cadena de munición (secuencia del arma)
    const activeWeapon = this.weapon;
    ctx.fillStyle = '#ffffff';
    ctx.fillText('Arma: ' + (activeWeapon ? activeWeapon.name : '—'), 10, y + 6);
    const chain = activeWeapon?.chainSummary ||
      (activeWeapon && activeWeapon.triggers ? activeWeapon.triggers.map((t) => t.type).join(' -> ') : '');
    if (chain) {
      ctx.fillStyle = '#ffcc66';
      ctx.fillText('Cadena: ' + chain, 10, y + 24);
    }
  }

  drawGameOver(ctx) {
    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.fillStyle = '#ff4444';
    ctx.font = 'bold 48px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('GAME OVER', this.width / 2, this.height / 2 - 10);
    ctx.fillStyle = '#ffffff';
    ctx.font = '20px sans-serif';
    ctx.fillText('Puntos: ' + this.score, this.width / 2, this.height / 2 + 30);
    ctx.textAlign = 'left';
  }
}
