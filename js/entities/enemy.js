/**
 * Enemigo: puede caminar o volar.
 * - walker: camina por el suelo, persigue al jugador en horizontal, tiene gravedad.
 * - flyer: vuela, puede usar behaviours, pero NO atraviesa bloques ni el piso.
 *
 * Ningún enemigo puede atravesar bloques ni el piso del juego.
 * Vida: walkers ENEMY_HP (85) / flyers ENEMY_FLYER_HP (60); al nacer en
 * spawnEnemy se sobreescribe con el crecimiento diario (+5%/día, ver
 * js/config/spawnrate.json). Al recibir daño: número flotante + barra de
 * vida. Al chocar con el jugador inflige ENEMY_CONTACT_DAMAGE (60) y muere.
 */
class Enemy extends Entity {
  constructor(x, y, options = {}) {
    super(x, y, 24, 24);
    this.type = options.type ?? 'walker'; // 'walker' | 'flyer'
    this.speed = options.speed ?? (60 + Math.random() * 40);
    this.color = options.color ?? '#ff44ff';
    this.behaviour = options.behaviour ?? null;

    // Vida base por tipo (fallback); spawnEnemy pasa la del día actual
    this.maxHp = options.hp ?? (this.type === 'flyer' ? ENEMY_FLYER_HP : ENEMY_HP);
    this.hp = this.maxHp;

    // Hitbox 2px menor que el sprite (borde rojo en el dibujado)
    this.hitboxW = this.w - 2;
    this.hitboxH = this.h - 2;

    // Disparo: solo algunos especiales
    this.canShoot = options.canShoot ?? false;
    this.fireTimer = 1; // cadencia exacta de 1s

    this.vx = 0;
    this.vy = 0;
    this.onGround = false;

    // Sprite (motor de sprites): walker → walk, flyer → fly/shoot
    this.sprite = SPRITES.createAnimator(
      this.type === 'flyer' ? 'enemy-flyer' : 'enemy-walker'
    );
    this.facing = 1;
  }

  update(dt, game) {
    if (this.type === 'walker') {
      this.updateWalker(dt, game);
    } else {
      this.updateFlyer(dt, game);
    }

    // Sprite: dirección hacia el jugador + avance de animación
    const player = game.primaryTarget ? game.primaryTarget(this) : game.player;
    if (player) this.facing = player.x >= this.x ? 1 : -1;
    if (this.sprite) this.sprite.update(dt);

    // Disparo de los especiales: cada 1s
    if (this.canShoot) {
      this.fireTimer -= dt;
      if (this.fireTimer <= 0) {
        this.fireTimer = 1;
        this.shoot(game);
      }
    }

    // Contacto: inflige 60 de daño (rodado 95%–105%) a cualquier jugador
    // vivo con el que choque y muere
    const players = game.alivePlayers
      ? game.alivePlayers()
      : (game.player ? [game.player] : []);
    for (const p of players) {
      if (!p.alive || !this.intersects(p)) continue;
      p.takeDamage(ENEMY_CONTACT_DAMAGE, game);
      this.destroy();
      break;
    }
  }

  updateWalker(dt, game) {
    const player = game.primaryTarget ? game.primaryTarget(this) : game.player;
    if (!player) {
      // Sin jugadores vivos: solo gravedad, sin perseguir a nadie
      this.vx = 0;
      this.vy += (game.gravity ?? 1400) * dt;
      this.onGround = false;
      this.moveWithCollisions(game, 0, this.vy * dt);
      return;
    }
    const dx = player.x - this.x;
    const dir = dx === 0 ? 0 : Math.sign(dx);

    this.vx = dir * this.speed;
    this.vy += (game.gravity ?? 1400) * dt;

    this.onGround = false;
    this.moveWithCollisions(game, this.vx * dt, this.vy * dt);
  }

  updateFlyer(dt, game) {
    const startX = this.x;
    const startY = this.y;

    if (this.behaviour) {
      this.updateBehaviour(dt, game);
    } else {
      const player = game.primaryTarget ? game.primaryTarget(this) : game.player;
      if (player) {
        const dx = player.x - this.x;
        const dy = player.y - this.y;
        const len = Math.hypot(dx, dy) || 1;
        this.x += (dx / len) * this.speed * dt;
        this.y += (dy / len) * this.speed * dt;
      }
    }

    // El behaviour fija la posición final: se vuelve al inicio y se avanza
    // por subpasos para no atravesar bloques aunque el salto sea grande.
    const stepX = this.x - startX;
    const stepY = this.y - startY;
    this.x = startX;
    this.y = startY;

    this.onGround = false;
    this.moveWithCollisions(game, stepX, stepY);
  }

  /**
   * Avanza en subpasos de ≤4px resolviendo colisiones en cada uno.
   * Evita que un gran desplazamiento en un solo frame atraviese bloques.
   */
  moveWithCollisions(game, dx, dy) {
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 4));
    const sx = dx / steps;
    const sy = dy / steps;
    for (let i = 0; i < steps; i++) {
      this.x += sx;
      this.y += sy;
      this.resolveWorldCollisions(game);
    }
  }

  /**
   * Colisiona contra bloques y límites del mundo usando la HITBOX.
   * Resuelve por el eje de MENOR penetración: cae encima de los bloques
   * sobre los que aterriza y se detiene contra las paredes.
   */
  resolveWorldCollisions(game) {
    for (const b of game.blocks) {
      if (!b.alive) continue;
      if (!this.intersects(b)) continue;

      const penL = this.hbRight - b.left;   // penetración hacia la izquierda
      const penR = b.right - this.hbLeft;   // hacia la derecha
      const penT = this.hbBottom - b.top;   // hacia arriba (cae encima)
      const penB = b.bottom - this.hbTop;   // hacia abajo (choca el techo)
      const minX = Math.min(penL, penR);
      const minY = Math.min(penT, penB);

      if (minY < minX) {
        if (penT < penB) {
          this.y = b.top - this.hitboxH / 2;
          if (this.vy > 0) { this.vy = 0; this.onGround = true; }
        } else {
          this.y = b.bottom + this.hitboxH / 2;
          if (this.vy < 0) this.vy = 0;
        }
      } else {
        if (penL < penR) this.x = b.left - this.hitboxW / 2;
        else this.x = b.right + this.hitboxW / 2;
        this.vx = 0;
      }
    }

    // Piso/techo/límites del mundo (ninguno atraviesa el piso)
    const worldH = game.worldHeight ?? game.height;
    const floorY = worldH - 16;
    if (this.y + this.h / 2 >= floorY) {
      this.y = floorY - this.h / 2;
      this.vy = 0;
      this.onGround = true;
    }
    if (this.y - this.h / 2 < 0) {
      this.y = this.h / 2;
      if (this.vy < 0) this.vy = 0;
    }
    if (this.x - this.w / 2 < 0) { this.x = this.w / 2; this.vx = 0; }
    if (this.x + this.w / 2 > game.width) { this.x = game.width - this.w / 2; this.vx = 0; }
  }

  /**
   * Recibe daño (balas, bloques en caída...). El valor se rueda SIEMPRE
   * entre 95% y 105% del indicado (rollDamage), la vida baja PRIMERO y
   * después salta el número flotante. Al morir suma puntuación.
   * @param {number} amount daño base (sin rodar)
   * @param {Game} [game] para números flotantes y puntuación
   * @returns {number} daño aplicado (0 si ya estaba muerto)
   */
  takeDamage(amount, game) {
    if (!this.alive) return 0;
    const dmg = rollDamage(typeof amount === 'number' ? amount : 0);
    if (dmg <= 0) return 0;

    // 1) la entidad recibe el daño primero...
    this.hp -= dmg;
    // 2) ...y DESPUÉS salta el número flotante
    if (game && game.floaters) {
      game.floaters.spawn(this.x, this.top, dmg, 'enemy');
    }
    if (this.hp <= 0) {
      this.hp = 0;
      this.destroy();
      if (game) {
        game.score++;
        const rewardTarget = (game.primaryTarget ? game.primaryTarget(this) : game.player);
        if (rewardTarget && rewardTarget.alive) {
          if (typeof rewardTarget.addXp === 'function') rewardTarget.addXp(10);
          if (typeof rewardTarget.constructionPoints === 'number') rewardTarget.constructionPoints += 2;
        }
      }
    }
    return dmg;
  }

  /**
   * Dispara al jugador si está a ≤ ENEMY_SHOOT_RANGE (24 bloques = 384 px):
   * melee rápido si está muy cerca (120 px), bala lenta si no.
   * Sus balas infligen ENEMY_BULLET_DAMAGE (60) y rompen bloques
   * con daño -30%.
   */
  shoot(game) {
    const player = game.primaryTarget ? game.primaryTarget(this) : game.player;
    if (!player) return; // sin objetivos vivos: no dispara
    const dist = Math.hypot(player.x - this.x, player.y - this.y);

    // Fuera de alcance: no dispara (ni gasta animación)
    if (dist > ENEMY_SHOOT_RANGE) return;

    const angle = Math.atan2(player.y - this.y, player.x - this.x);

    // Animación de disparo (si la tiene: vuelve a 'fly' con "next")
    if (this.sprite) this.sprite.play('shoot', true);

    if (dist < 120) {
      game.spawnProjectile(this.x, this.y, angle, {
        owner: 'enemy',
        damage: ENEMY_BULLET_DAMAGE,
        color: this.color,
        shape: 'square',
        w: 20,
        h: 20,
        speed: 300,
        lifetime: 200
      });
    } else {
      game.spawnProjectile(this.x, this.y, angle, {
        owner: 'enemy',
        damage: ENEMY_BULLET_DAMAGE,
        color: this.color,
        speed: 100
      });
    }
  }

  draw(ctx) {
    let drawn = false;
    if (this.sprite) {
      drawn = this.sprite.draw(ctx, this.x, this.y, this.w, this.h, this.facing < 0);
    }
    if (!drawn) {
      ctx.fillStyle = this.color;
      ctx.fillRect(this.left, this.top, this.w, this.h);
    }

    // Barra de vida (solo cuando ha recibido daño)
    if (this.hp < this.maxHp) {
      const ratio = Math.max(0, this.hp / this.maxHp);
      const barY = this.top - 5;
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(this.left, barY, this.w, 3);
      ctx.fillStyle = ratio > 0.5 ? '#7CFC7C' : ratio > 0.25 ? '#ffd27a' : '#ff7a7a';
      ctx.fillRect(this.left, barY, this.w * ratio, 3);
    }

    this.drawHitbox(ctx);
  }
}
