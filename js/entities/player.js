/**
 * Jugador: rectángulo con movimiento horizontal y gravedad.
 * - A/D o flechas: mover horizontal
 * - W/Space/Flecha arriba: saltar
 * - Click izquierdo: disparar hacia el mouse (desde los HOMBROS)
 * - Vida (HP): PLAYER_HP (340). Al recibir daño: número flotante y
 *   parpadeo de invulnerabilidad breve.
 */
class Player extends Entity {
  constructor(x, y) {
    super(x, y, 16, 32);
    this.color = '#00ff88';
    this.flash = 0; // invulnerabilidad breve al recibir daño
    // Hitbox 2px menor que el sprite (se dibuja con borde rojo)
    this.hitboxW = this.w - 2;
    this.hitboxH = this.h - 2;

    // Vida (constantes en js/combat.js)
    this.maxHp = PLAYER_HP; // 340
    this.hp = this.maxHp;

    // Multijugador: cada jugador tiene SU Controls (en el servidor se
    // rellena con los inputs de la red; en single-player es null y se
    // usa el de Game, idéntico a como estaba siempre).
    this.controls = null;

    // Stats y arsenal PROPIOS por jugador (antes vivían en Game):
    // cada jugador tiene su StatManager con sus mods de arma equipada.
    this.stats = new StatManager();
    this.stats.define('moveSpeed', 300);     // píxeles/segundo
    this.stats.define('fireCooldown', 0.15); // segundos entre disparos
    this.stats.define('multishot', 1);       // balas por disparo (1..N, repartidas en 180°)
    this.stats.define('bulletSpeed', 600);   // píxeles/segundo
    this.weapons = [];          // arsenal de este jugador (máx. 9)
    this.equippedWeapon = null; // arma activa (la que dispara)

    this.vx = 0;
    this.vy = 0;
    this.onGround = false;
    this.jumpSpeed = 620;
    this.coyoteTimer = 0; // permite saltar justo tras caer (ms/seg window)
    this.blockPlaceCooldown = 0;   // timer interno
    this.blockPlaceDelay = 0.2;     // segundos entre colocaciones (0.05 = 50ms)

    // Progresión / construcción
    this.constructionPoints = 30;
    this.xp = 0;
    this.level = 1;

    // Sprite (motor de sprites): idle/run/jump. Si falta la imagen,
    // draw() devuelve false y se dibuja el rectángulo de siempre.
    this.sprite = SPRITES.createAnimator('player');
    this.facing = 1; // 1 derecha, -1 izquierda (según el mouse)

    // Apunte: el arma apunta al mouse TODOS LOS MOMENTOS a la altura
    // de los hombros. aimAngle se recalcula en cada update().
    this.aimAngle = 0;
    this.weaponSprite = SPRITES.createAnimator('weapon');
  }

  /** Punto de disparo/dibujo del arma: hombros (centrado, arriba). */
  get shoulderPos() {
    return { x: this.x, y: this.top + 10 };
  }

  /**
   * Ratón en coordenadas de MUNDO para este jugador.
   * - Single-player (controls === game.controls): conversión pantalla→mundo
   *   con la cámara de Game (igual que game.mouseWorld de siempre).
   * - Multijugador: el cliente manda el ratón ya en coordenadas de mundo
   *   (calculadas con SU cámara), así el apunte no depende de la cámara
   *   del servidor.
   */
  mouseWorld(game) {
    const c = this.controls;
    if (!c) return game.mouseWorld;
    return { x: c.mouse.x, y: c.mouse.y };
  }

  /**
   * Reaparece en (x, y) con vida completa (multijugador). El bucle del
   * servidor la re-añade al mundo con game.add(player).
   */
  respawn(x, y) {
    this.x = x;
    this.y = y;
    this.vx = 0;
    this.vy = 0;
    this.hp = this.maxHp;
    this.alive = true;
    this.onGround = false;
    this.flash = 1.2; // invulnerabilidad breve al volver
    this.blockPlaceCooldown = 0;
  }

  xpToNextLevel() { return 50 * this.level; }
  buildCostDiscount() { return Math.min(0.6, (this.level - 1) * 0.03); }
  effectiveBlockCost(baseCost) { return Math.max(1, Math.ceil(baseCost * (1 - this.buildCostDiscount()))); }

  /** Nivel de bloque desbloqueado por XP/nivel (más resistente y nuevo). */
  unlockedBlockTier() {
    if (this.level >= 6) return 3;
    if (this.level >= 3) return 2;
    return 1;
  }

  /** Preset del bloque actual según nivel (coste/HP). */
  currentBlockPreset() {
    const tier = this.unlockedBlockTier();
    if (tier === 3) return { cost: 4, hp: 1200, color: '#7f8c8d' }; // metal
    if (tier === 2) return { cost: 2, hp: 720,  color: '#9a7b5a' }; // reforzado
    return { cost: 1, hp: 360, color: '#8b6b4a' }; // básico
  }

  addXp(amount) {
    if (!amount || amount <= 0) return;
    this.xp += amount;
    while (this.xp >= this.xpToNextLevel()) {
      this.xp -= this.xpToNextLevel();
      this.level += 1;
      this.maxHp += 10; // XP aumenta vida
      this.hp = Math.min(this.maxHp, this.hp + 10);
    }
  }

  update(dt, game) {
    // Controls propio (multijugador) o el de Game (single-player)
    const controls = this.controls || game.controls;
    const keys = controls.keys;

    // Movimiento horizontal (aceleración leve hasta velocidad máxima)
    let dx = 0;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) dx -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) dx += 1;

    const shiftHeld = keys.has('ShiftLeft') || keys.has('ShiftRight');
    const maxSpeed = this.stats.get('moveSpeed') * (shiftHeld ? 0.5 : 1);
    const targetVx = dx * maxSpeed;
    // Sin rampa: arranque/desaceleración abruptos (evita "resortera" al
    // chocar con pared/bloque y saltar: no acumula velocidad desde 0).
    this.vx = targetVx;

    // Coyote time: permite saltar en los primeros 100ms al caer
    if (this.onGround) this.coyoteTimer = 0.1;
    else this.coyoteTimer -= dt;

    // Salto
    const wantsJump = keys.has('KeyW') || keys.has('ArrowUp') || keys.has('Space');
    if (wantsJump && (this.onGround || this.coyoteTimer > 0)) {
      this.vy = -this.jumpSpeed;
      this.onGround = false;
      this.coyoteTimer = 0;
    }

    // Gravedad
    this.vy += (game.gravity ?? 1400) * dt;

    // Integrar X y resolver colisiones con bloques
    this.x += this.vx * dt;
    this.resolveBlockCollisions(game, 'x');

    // Integrar Y y resolver colisiones con bloques
    this.y += this.vy * dt;
    this.onGround = false;
    this.resolveBlockCollisions(game, 'y');

    // Limites del mundo
    this.x = Math.max(this.w / 2, Math.min(game.width - this.w / 2, this.x));

    const worldH = game.worldHeight ?? game.height;
    const floorY = worldH - 16; // suelo visual (banda alineada a la grilla)
    if (this.y + this.h / 2 >= floorY) {
      this.y = floorY - this.h / 2;
      this.vy = 0;
      this.onGround = true;
    }
    if (this.y - this.h / 2 < 0) {
      this.y = this.h / 2;
      this.vy = 0;
    }

    // Apunte con el arma a la altura de los HOMBROS (siempre, hacia el mouse)
    const sp = this.shoulderPos;
    const mwAim0 = this.mouseWorld(game);
    const ax = mwAim0.x - sp.x;
    const ay = mwAim0.y - sp.y;
    const aimLen = Math.hypot(ax, ay);
    if (aimLen > 0) this.aimAngle = Math.atan2(ay, ax);

    // Disparo desde la punta del arma hacia el mouse (coordenadas de mundo)
    if (controls.isMouseDown(0) && aimLen > 0 && this.equippedWeapon) {
      const cosA = Math.cos(this.aimAngle);
      const sinA = Math.sin(this.aimAngle);
      const signY = cosA < 0 ? -1 : 1; // espejo cuando apunta a la izquierda
      const muzzleFwd = 20;
      const muzzleUp = 6; // punta del arma (offset local desde hombro)
      const mx = sp.x + cosA * muzzleFwd - sinA * (muzzleUp * signY);
      const my = sp.y + sinA * muzzleFwd + cosA * (muzzleUp * signY);
      // apuntar desde el muzzle al mouse para que la bala pase por el cursor
      const fireAngle = Math.atan2(mwAim0.y - my, mwAim0.x - mx);
      const fired = this.equippedWeapon.fire(game, mx, my, fireAngle);
      if (fired && this.weaponSprite && this.weaponSprite.sheet && this.weaponSprite.sheet.animations && this.weaponSprite.sheet.animations.shoot) {
        const cd = Math.max(0.05, this.equippedWeapon.cooldown || this.stats.get('fireCooldown') || 0.2);
        this.weaponSprite.play('shoot', true, { fps: 4 / cd });
      }
    }

    // Colocar bloque con click derecho (cooldown configurable)
    if (this.blockPlaceCooldown > 0) this.blockPlaceCooldown -= dt;
    if (controls.isMouseDown(2) && this.blockPlaceCooldown <= 0) {
      const mw = this.mouseWorld(game);
      game.placeBlockAt(mw.x, mw.y, this);
      this.blockPlaceCooldown = this.blockPlaceDelay;
    }

    if (this.flash > 0) this.flash -= dt;

    // Sprite: animación según estado + dirección de apuntado
    const mwAim = this.mouseWorld(game);
    if (mwAim.x !== this.x) this.facing = mwAim.x > this.x ? 1 : -1;
    if (this.sprite) {
      const state = !this.onGround ? 'jump' : (dx !== 0 ? 'run' : 'idle');
      this.sprite.play(state);
      this.sprite.update(dt);
    }
    // Animación del arma (fogonazo)
    if (this.weaponSprite) this.weaponSprite.update(dt);
  }

  resolveBlockCollisions(game, axis) {
    for (const b of game.blocks) {
      if (!b.alive) continue;
      // Los bloques en caída dañan pero atraviesan al jugador (no bloquean)
      if (b.isFallingHazard && b.isFallingHazard()) continue;
      // Los bloques estáticos y dinámicos bloquean al jugador
      if (!this.intersects(b)) continue;

      // Se resuelve con los límites de la HITBOX (no del sprite): si se
      // resolviera con el sprite (30px) la hitbox (28px) quedaría con 1px
      // de hueco, no detectaría contacto y el jugador "rebotaría" cada
      // frame al hundirse y saltar de vuelta (temblor de la hitbox).
      if (axis === 'x') {
        if (this.vx > 0) this.x = b.left - this.hitboxW / 2;
        else if (this.vx < 0) this.x = b.right + this.hitboxW / 2;
        this.vx = 0;
      } else {
        if (this.vy > 0) {
          this.y = b.top - this.hitboxH / 2;
          this.vy = 0;
          this.onGround = true;
        } else if (this.vy < 0) {
          this.y = b.bottom + this.hitboxH / 2;
          this.vy = 0;
        }
      }
    }
  }

  /**
   * Recibe daño. El valor SIEMPRE se rueda entre 95% y 105% del
   * indicado (rollDamage), la vida baja PRIMERO y después aparece el
   * número flotante. Tiene invulnerabilidad breve (flash) para que un
   * contacto o ráfaga no vacíe la vida de un solo golpe.
   * @param {number} amount daño base (sin rodar)
   * @param {Game} [game] para números flotantes y muerte
   * @returns {number} daño realmente aplicado (0 si no contó)
   */
  takeDamage(amount, game) {
    if (!this.alive) return 0;
    if (this.flash > 0) return 0; // invulnerable
    const dmg = rollDamage(typeof amount === 'number' ? amount : 0);
    if (dmg <= 0) return 0;

    // 1) la entidad recibe el daño primero...
    this.hp -= dmg;
    this.flash = 0.8;
    // 2) ...y DESPUÉS salta el número flotante
    if (game && game.floaters) {
      game.floaters.spawn(this.x, this.top, dmg, 'player');
    }
    if (this.hp <= 0) {
      this.hp = 0;
      this.destroy();
      // El juego decide: single-player → gameOver; servidor → respawn
      if (game && game.onPlayerDeath) game.onPlayerDeath(this);
    }
    return dmg;
  }

  /** Dibuja el arma en los hombros, rotada hacia el apunte (aimAngle). */
  drawWeapon(ctx) {
    const sp = this.shoulderPos;
    ctx.save();
    ctx.translate(sp.x, sp.y);
    ctx.rotate(this.aimAngle);
    // Apuntando a la izquierda: que el arma no quede del revés
    if (Math.cos(this.aimAngle) < 0) ctx.scale(1, -1);

    let drawn = false;
    if (this.weaponSprite) {
      // Sprite 32x32 pixel-art (asset inclinado 45°). Se rota -45° para verse horizontal.
      ctx.save();
      ctx.rotate(Math.PI / 4);
      drawn = this.weaponSprite.draw(ctx, 10, 0, 32, 32, false);
      ctx.restore();
    }
    if (!drawn) {
      // Fallback: pistola rectangular simple (mismo color de siempre)
      ctx.fillStyle = '#2b2b33';
      ctx.fillRect(0, -2, 13, 4);
      ctx.fillStyle = '#55555e';
      ctx.fillRect(9, -3, 4, 6);
      ctx.fillStyle = '#74543a';
      ctx.fillRect(2, 1, 3, 5);
    }
    ctx.restore();
  }

  draw(ctx) {
    const blink = this.flash > 0 && Math.floor(this.flash * 10) % 2 === 0;
    let drawn = false;
    if (!blink && this.sprite) {
      // Sprite 16x16 estirado al cuerpo (16x32); flip según dirección
      drawn = this.sprite.draw(ctx, this.x, this.y, this.w, this.h, this.facing < 0);
    }
    if (!drawn) {
      ctx.fillStyle = blink ? '#ffffff' : this.color;
      ctx.fillRect(this.left, this.top, this.w, this.h);
    }
    // Arma a la altura de los hombros, apuntando al mouse
    this.drawWeapon(ctx);
    this.drawHitbox(ctx); // hitbox (2px menor) marcada en rojo
  }
}
