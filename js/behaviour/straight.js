/**
 * Straight: vuelo recto en la dirección que la entidad ya tenía
 * (el movimiento manual de las balas, convertido en behaviour para
 * poder decorarlo con Wave u otros).
 *
 * Expone: pos, dir, dist.
 */
class Straight extends Behaviour {
  constructor(options = {}) {
    super();
    this.speed = options.speed ?? null; // null → lee entity.speed al empezar
  }

  start(entity) {
    this.pos = { x: entity.x, y: entity.y };
    const dx = entity.dirX ?? 1;
    const dy = entity.dirY ?? 0;
    const len = Math.hypot(dx, dy) || 1;
    this.dir = { x: dx / len, y: dy / len };
    this.dist = 0;
    this._speed = this.speed ?? entity.speed ?? 600;
    this._started = true;
  }

  update(entity, dt, game) {
    if (!this._started) this.start(entity);
    const step = this._speed * dt;
    this.pos.x += this.dir.x * step;
    this.pos.y += this.dir.y * step;
    this.dist += step;
    entity.x = this.pos.x;
    entity.y = this.pos.y;
  }
}
