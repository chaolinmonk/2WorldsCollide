/**
 * Gravity: aplica gravedad (aceleración hacia abajo) como la del jugador.
 * La bala conserva su velocidad horizontal y acumula velocidad vertical,
 * formando un arco balístico.
 *
 * - gravity: px/s^2 (null => usa game.gravity, por defecto 1400 como el jugador)
 *
 * Expone pos/dir/dist para poder componerse con Wave (decorador).
 */
class Gravity extends Behaviour {
  constructor(options = {}) {
    super();
    this.gravity = options.gravity ?? null; // null => game.gravity
  }

  start(entity) {
    this.pos = { x: entity.x, y: entity.y };
    const dx = entity.dirX ?? 1;
    const dy = entity.dirY ?? 0;
    const len = Math.hypot(dx, dy) || 1;
    this.dir = { x: dx / len, y: dy / len };
    const speed = entity.speed ?? 600;
    this.vx = this.dir.x * speed;
    this.vy = this.dir.y * speed;
    this.dist = 0;
    this._started = true;
  }

  update(entity, dt, game) {
    if (!this._started) this.start(entity);
    // Sincronizar con la posición real (CCD/rebotes pueden haberla corregido)
    this.pos.x = entity.x;
    this.pos.y = entity.y;
    const g = this.gravity ?? (game && game.gravity) ?? 1400;
    this.vy += g * dt;
    this.pos.x += this.vx * dt;
    this.pos.y += this.vy * dt;
    const s = Math.hypot(this.vx, this.vy) || 1;
    this.dir = { x: this.vx / s, y: this.vy / s };
    this.dist += s * dt;

    entity.x = this.pos.x;
    entity.y = this.pos.y;
    entity.dirX = this.dir.x;
    entity.dirY = this.dir.y;
  }
}
