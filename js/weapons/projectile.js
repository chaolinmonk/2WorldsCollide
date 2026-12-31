/**
 * Proyectil: bala con cadena de triggers (munición).
 *
 * Tipos de trigger:
 * - { type: 'contact', count }  -> al chocar con un enemigo, en ese punto (x,y)
 *                                  lanza `count` balas en abanico de 180°
 * - { type: 'timer', time, count } -> pasados `time` segundos lanza `count` balas
 *                                  en (x,y) aunque no choque (y la bala muere)
 *
 * Opciones del trigger:
 * - speed: velocidad de las balas hijas (por defecto la del padre)
 * - children: triggers de las balas hijas (por defecto heredan los del padre)
 * - props: propiedades de la etapa siguiente (items 'property' del arsenal)
 *
 * PROPIEDADES DEL MOTOR DE BALAS (defaults en BulletEngine.spawn):
 * - owner: 'player' | 'enemy'  -> bando; nadie se daña a su propio bando
 * - selfDamage: boolean        -> si true, daña también a su bando
 * - damage: number             -> daño a JUGADORES Y CRIATURAS (siempre
 *                                 rodado entre 95% y 105% al impactar)
 * - bulletPenetration: number  -> daño a OTRAS BALAS (choque bala↔bala)
 * - Mining: boolean            -> la bala del JUGADOR rompe/empuja bloques.
 *                                 Sin Mining NO toca los bloques.
 *                                 (Las balas enemigas siempre los rompen,
 *                                 con daño -30%.)
 * - isSolid: boolean           -> jugador/enemigos NO la traspasan
 * - lifetime: ms               -> se destruye a los x milisegundos
 * - shape: 'circle'|'square'   -> solo el DIBUJO; la hitbox siempre es
 *                                 rectangular (w×h)
 *
 * SPRITE ANIMADO: cada bala lleva su propio Animator del sheet 'bullet'
 * (bola de fuego/vórtice, js/sprites/bullet.json) que se reproduce
 * mientras vuela. Si la imagen no está, se dibuja la forma de siempre.
 *
 * GRUPOS DE DISPARO: las balas hermanas de un mismo disparo (abanico,
 * formación de pared, ráfaga de un trigger) comparten `spawnGroup` y NO
 * chocan entre sí — si no, naciendo solapadas se autodestruirían.
 *
 * Las hijas nacen con depth + 1 y la cadena se corta en game.maxChainDepth,
 * además de existir un tope global de proyectiles en pantalla.
 */

/** Contador de grupos: cada disparo/ráfaga es un grupo distinto. */
let bulletGroupCounter = 0;
function nextBulletGroup() {
  return ++bulletGroupCounter;
}

class Projectile extends Entity {
  constructor(x, y, angle, options = {}) {
    super(x, y, options.w ?? 12, options.h ?? 6);
    this.angle = angle;
    this.dirX = Math.cos(angle);
    this.dirY = Math.sin(angle);
    this.speed = options.speed ?? 600;
    this.color = options.color ?? '#ff4444';
    this.triggers = options.triggers ?? [];
    this.depth = options.depth ?? 0;
    // Behaviour del motor (homing, zigzag, órbita...): si lo hay, manda él
    // sobre la posición; si no, vuela recto con dirX/dirY.
    this.behaviour = options.behaviour ?? null;

    // Propiedades del motor de balas
    this.owner = options.owner ?? 'player';
    this.selfDamage = options.selfDamage ?? false;
    // Player que disparó esta bala (null si no se conoce). Lo usa el
    // fuego amigo: solo daña a OTROS jugadores, nunca a su dueño.
    this.sourcePlayer = options.sourcePlayer ?? null;
    // damage → daño a jugadores/criaturas; bulletPenetration → daño a
    // otras balas (y bloquea el choque bala↔bala, ver BulletEngine).
    this.damage = options.damage ?? DEFAULT_BULLET_DAMAGE;
    this.bulletPenetration = options.bulletPenetration ?? 1;
    // Mining → ¿rompe/empuja bloques? (solo la bala del jugador)
    this.Mining = options.Mining ?? false;
    this.isSolid = options.isSolid ?? false;
    this.lifetime = options.lifetime ?? Infinity; // milisegundos
    this.shape = options.shape ?? 'circle';       // solo dibujo
    // Rebote: si bouncy=true, rebota en bloques/bordes en vez de morir.
    // bouncynessRatio = multiplicador de velocidad tras el impacto
    // (1 = conserva 100%, 0.5 = 50%, 2 = 200%). 0 a infinito.
    this.bouncy = options.bouncy ?? false;
    this.bouncynessRatio = options.bouncynessRatio ?? 1;
    this.age = 0;                                 // segundos de vida
    this.spawnGroup = options.spawnGroup ?? nextBulletGroup();

    // Sprite animado de la bala (bola de fuego/vórtice). Cada bala tiene
    // su propio Animator; si no hay sheet, draw() usa la forma de siempre.
    this.sprite = SPRITES.createAnimator('bullet');

    // Temporizadores de los triggers tipo 'timer'
    this.timers = this.triggers
      .filter((t) => t.type === 'timer')
      .map((t) => ({ trigger: t, remaining: t.time }));
  }

  update(dt, game) {
    if (!this.alive) return; // una bala muerta no sigue con sus triggers

    this.age += dt;

    // Animación del sprite (bola de fuego/vórtice girando)
    if (this.sprite) this.sprite.update(dt);

    if (this.behaviour) {
      // El behaviour gobierna el movimiento (y recalcula angle/dirección)
      this.updateBehaviour(dt, game);
    } else {
      this.x += this.dirX * this.speed * dt;
      this.y += this.dirY * this.speed * dt;
    }

    // Lifetime en milisegundos: ataques de corto alcance / melee
    if (this.lifetime !== Infinity) {
      this.lifetime -= dt * 1000;
      if (this.lifetime <= 0) {
        this.destroy();
        return;
      }
    }

    // Triggers por tiempo: explotan en el punto actual
    for (const entry of this.timers) {
      entry.remaining -= dt;
      if (entry.remaining <= 0) {
        this.fireTrigger(entry.trigger, game, this.x, this.y);
        this.destroy();
        return;
      }
    }

    const worldH = game.worldHeight ?? game.height;
    if (this.bouncy) {
      // Rebote en bordes del mundo: lo resuelve el CCD (BulletEngine) para
      // que sea consistente con el rebote en bloques y no túnel.
    } else if (this.isOutOfWorld(game.width, worldH)) {
      // Si quedan triggers de temporizador pendientes, estallan en el
      // borde visible (posición recortada al canvas) en lugar de morir
      // en silencio antes de que salte el temporizador
      if (this.timers.length > 0) {
        const x = Math.max(0, Math.min(game.width, this.x));
        const y = Math.max(0, Math.min(worldH, this.y));
        for (const entry of this.timers) {
          this.fireTrigger(entry.trigger, game, x, y);
        }
        this.timers = [];
      }
      this.destroy();
    }
  }

  /** Colisión con un enemigo: dispara los triggers de contacto y muere. */
  onContact(game) {
    for (const trigger of this.triggers) {
      if (trigger.type === 'contact') {
        this.fireTrigger(trigger, game, this.x, this.y);
      }
    }
    this.destroy();
  }

  /**
   * Rebota contra una superficie.
   * @param {'x'|'y'} axis - eje de la normal (rebote horizontal => 'x')
   * @param {number} ratio - bouncynessRatio (multiplicador de velocidad)
   */
  bounce(axis, ratio) {
    const b = this.behaviour;
    const hasVel = b && typeof b.vx === 'number' && typeof b.vy === 'number';
    // velocidad real de impacto (para behaviours con velocidad interna)
    const impactSpeed = hasVel ? Math.hypot(b.vx, b.vy) : Math.max(0, this.speed);
    this.speed = impactSpeed * ratio; // porcentaje de la velocidad de impacto
    if (axis === 'x') this.dirX = -this.dirX;
    else this.dirY = -this.dirY;
    this.angle = Math.atan2(this.dirY, this.dirX);

    // Sincronizar behaviour con velocidad interna (ej. Gravity) para que
    // el rebote no se "deshaga" en el siguiente frame.
    if (hasVel) {
      if (axis === 'x') b.vx = -b.vx;
      else b.vy = -b.vy;
      b.vx *= ratio;
      b.vy *= ratio;
      // evitar jitter infinito al reposar: umbral pequeño
      if (Math.abs(b.vy) < 25 && axis === 'y') b.vy = 0;
      if (Math.abs(b.vx) < 25 && axis === 'x') b.vx = 0;
      const s = Math.hypot(b.vx, b.vy);
      if (s > 0) {
        if (b.dir) { b.dir.x = b.vx / s; b.dir.y = b.vy / s; }
        else { b.dir = { x: b.vx / s, y: b.vy / s }; }
      } else {
        // quedó en reposo
        this.speed = 0;
      }
      // también sincronizar posición (CCD pudo haber corregido)
      if (b.pos) { b.pos.x = this.x; b.pos.y = this.y; }
    } else if (this.speed < 25) {
      this.speed = 0;
    }
  }

  /** Lanza el payload del trigger en (x, y): `count` balas en abanico. */
  fireTrigger(trigger, game, x, y) {
    if (this.depth >= game.maxChainDepth) return;

    const count = trigger.count ?? 1;
    const speed = trigger.speed ?? this.speed;
    const children = trigger.children ?? this.triggers;
    const spreadDeg = trigger.spread ?? 180;
    const angles = computeSpread(count, this.angle, (spreadDeg * Math.PI) / 180);
    const grp = nextBulletGroup(); // las hermanas: un solo grupo

    for (const angle of angles) {
      game.spawnProjectile(x, y, angle, {
        speed,
        triggers: children,
        depth: this.depth + 1,
        color: trigger.color ?? this.color,
        // Behaviour de la etapa siguiente (factory: cada bala, su instancia)
        behaviour: trigger.behaviour ? trigger.behaviour() : undefined,
        // Hereda el bando y las propiedades físicas del padre...
        owner: this.owner,
        selfDamage: this.selfDamage,
        sourcePlayer: this.sourcePlayer,
        damage: this.damage,
        bulletPenetration: this.bulletPenetration,
        Mining: this.Mining,
        isSolid: this.isSolid,
        bouncy: this.bouncy,
        bouncynessRatio: this.bouncynessRatio,
        // ...salvo las props de la etapa siguiente (melee, pared...)
        ...(trigger.props || {}),
        spawnGroup: grp
      });
    }
  }

  /**
   * Dibuja la bala con su SPRITE ANIMADO (bola de fuego/vórtice) rotado
   * en la dirección del vuelo. Si la imagen del sheet aún no está lista,
   * cae al dibujo de siempre (círculo o cuadrado).
   * La hitbox sigue siendo rectangular (w×h).
   */
  draw(ctx) {
    ctx.save();
    ctx.translate(this.x, this.y);

    // Sprite animado primero (mientras vuela reproduce su animación)
    let drawn = false;
    if (this.sprite) {
      ctx.rotate(this.angle);
      const sw = this.shape === 'square' ? this.w : Math.max(this.w, this.h);
      const sh = this.shape === 'square' ? this.h : Math.max(this.w, this.h);
      drawn = this.sprite.draw(ctx, 0, 0, sw, sh, false);
    }

    if (!drawn) {
      ctx.fillStyle = this.color;
      if (this.shape === 'square') {
        ctx.rotate(this.angle);
        ctx.fillRect(-this.w / 2, -this.h / 2, this.w, this.h);
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(this.w, this.h) / 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }
}
