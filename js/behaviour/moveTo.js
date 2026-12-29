/**
 * MoveTo: va en línea recta desde la posición actual hasta (x2, y2)
 * a velocidad constante (px/s). Termina (finished) al llegar y hace
 * snap exacto al objetivo.
 *
 * Base de todo: Wave, Orbit y Seek se construyen sobre esta idea de
 * trayectoria que expone pos / dir / dist.
 */
class MoveTo extends Behaviour {
  constructor(x, y, options = {}) {
    super();
    this.target = { x, y };
    this.speed = options.speed ?? null; // null → lee entity.speed al empezar
    this._started = false;
  }

  start(entity) {
    this.pos = { x: entity.x, y: entity.y };
    this._speed = this.speed ?? entity.speed ?? 60;
    this._started = true;
    this.dist = 0;
    this._refreshDir();
  }

  /** Recalcula el vector unitario hacia el objetivo. */
  _refreshDir() {
    const dx = this.target.x - this.pos.x;
    const dy = this.target.y - this.pos.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-9) {
      this.dir = { x: 0, y: 0 };
      this.remain = 0;
      return;
    }
    this.dir = { x: dx / len, y: dy / len };
    this.remain = len; // px que faltan hasta el objetivo
  }

  update(entity, dt, game) {
    if (!this._started) this.start(entity);

    this._refreshDir();
    if (this.remain <= 0) {
      // Llegó: snap exacto al objetivo
      entity.x = this.target.x;
      entity.y = this.target.y;
      this.pos.x = this.target.x;
      this.pos.y = this.target.y;
      this.finished = true;
      return;
    }

    const step = Math.min(this._speed * dt, this.remain);
    this.pos.x += this.dir.x * step;
    this.pos.y += this.dir.y * step;
    this.dist += step;

    if (step >= this.remain) {
      // Último tramo: llega y termina en ESTE frame (snap exacto)
      this.pos.x = this.target.x;
      this.pos.y = this.target.y;
      this.finished = true;
    }

    entity.x = this.pos.x;
    entity.y = this.pos.y;
  }
}
