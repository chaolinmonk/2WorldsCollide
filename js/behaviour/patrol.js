/**
 * Patrol: recorre en bucle una lista de puntos (p. ej. dos esquinas del
 * canvas) y, al llegar a uno, pasa al siguiente; al terminar la vuelta
 * vuelve a empezar. Nunca termina solo (finished = false).
 *
 *   new Patrol([{x: 100, y: 100}, {x: 500, y: 500}])
 *
 * Puede decorarse con Wave (patrulla ondulante).
 * Expone: pos, dir, dist (los de cada tramo MoveTo).
 */
class Patrol extends Behaviour {
  constructor(points, options = {}) {
    super();
    this.points = points.map((p) => ({ x: p.x, y: p.y }));
    this.speed = options.speed ?? null;
    this._index = 0;
    this._leg = null;
    this._started = false;
    this._totalDist = 0;
  }

  start(entity) {
    this._leg = new MoveTo(this.points[0].x, this.points[0].y, {
      speed: this.speed
    });
    this._leg.start(entity);
    this._started = true;
    this._syncAccessors();
  }

  _syncAccessors() {
    this.pos = this._leg.pos;
    this.dir = this._leg.dir;
    this.dist = this._totalDist + (this._leg.dist || 0);
  }

  update(entity, dt, game) {
    if (!this._started) this.start(entity);

    this._leg.update(entity, dt, game);

    if (this._leg.finished) {
      // Siguiente punto de la ronda (ciclo infinito)
      this._totalDist += this._leg.dist || 0;
      this._index = (this._index + 1) % this.points.length;
      const next = this.points[this._index];
      this._leg = new MoveTo(next.x, next.y, { speed: this.speed });
      this._leg.start(entity);
    }

    this._syncAccessors();
  }
}
