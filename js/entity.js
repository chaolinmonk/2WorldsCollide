/**
 * Clase base de todas las entidades del juego (jugador, balas, enemigos...).
 * Gestiona posición, tamaño, velocidad y ciclo de vida.
 *
 * Cada entidad recibe un `id` ÚNICO y estable (contador global): es la
 * clave con la que el servidor las sincroniza en los snapshots.
 */
let entityIdCounter = 0;

class Entity {
  constructor(x, y, w, h) {
    this.id = ++entityIdCounter;
    this.x = x;
    this.y = y;
    this.w = w;
    this.h = h;
    // Hitbox: por defecto igual que el sprite (las balas usan su w×h).
    // Jugador y enemigo la reducen 2px (ver Player/Enemy) y se dibuja
    // con borde rojo para verla.
    this.hitboxW = w;
    this.hitboxH = h;
    this.vx = 0;
    this.vy = 0;
    this.alive = true;
    this.behaviour = null; // Behaviour activo (motor de behaviours) o null
    this.prevX = x;        // posición anterior del frame (para el bloqueo)
    this.prevY = y;
  }

  get left()   { return this.x - this.w / 2; }
  get right()  { return this.x + this.w / 2; }
  get top()    { return this.y - this.h / 2; }
  get bottom() { return this.y + this.h / 2; }

  // Límites de la HITBOX (lo que manda en las colisiones)
  get hbLeft()   { return this.x - this.hitboxW / 2; }
  get hbRight()  { return this.x + this.hitboxW / 2; }
  get hbTop()    { return this.y - this.hitboxH / 2; }
  get hbBottom() { return this.y + this.hitboxH / 2; }

  /** Colisión AABB por hitboxes (no por sprite). */
  intersects(other) {
    return this.hbLeft < other.hbRight &&
           this.hbRight > other.hbLeft &&
           this.hbTop < other.hbBottom &&
           this.hbBottom > other.hbTop;
  }

  /** Dibuja la hitbox como rectángulo de borde rojo. */
  drawHitbox(ctx) {
    ctx.save();
    ctx.strokeStyle = '#ff0000';
    ctx.lineWidth = 1;
    ctx.strokeRect(
      this.hbLeft + 0.5,
      this.hbTop + 0.5,
      this.hitboxW - 1,
      this.hitboxH - 1
    );
    ctx.restore();
  }

  /** Marca la entidad para eliminarse del mundo. */
  destroy() {
    this.alive = false;
  }

  /** Comprueba si está fuera de los límites del mundo. */
  isOutOfWorld(width, height) {
    return this.right < 0 || this.left > width || this.bottom < 0 || this.top > height;
  }

  /** Sobrescribir en subclases. */
  update(dt, game) {
    this.x += this.vx * dt;
    this.y += this.vy * dt;
  }

  /**
   * Ejecuta el behaviour de la entidad (si tiene) y lo limpia al terminar.
   * Recalcula dirX/dirY/angle desde el desplazamiento real, así el ángulo
   * de dibujo apunta hacia donde la entidad realmente se mueve (visible
   * en balas homing u ondulantes).
   * @returns {boolean} true si había un behaviour activo.
   */
  updateBehaviour(dt, game) {
    const b = this.behaviour;
    if (!b) return false;

    const prevX = this.x;
    const prevY = this.y;
    b.update(this, dt, game);

    const dx = this.x - prevX;
    const dy = this.y - prevY;
    const len = Math.hypot(dx, dy);
    if (len > 1e-9) {
      this.dirX = dx / len;
      this.dirY = dy / len;
      this.angle = Math.atan2(dy, dx);
    }

    if (b.finished) {
      this.behaviour = null;
      if (b.onFinish) b.onFinish(this, game);
    }
    return true;
  }

  /** Sobrescribir en subclases. */
  draw(ctx) {
    ctx.fillRect(this.left, this.top, this.w, this.h);
  }
}
