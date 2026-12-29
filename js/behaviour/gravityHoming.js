/**
 * GravityHoming: homing ligero tipo "hoyo negro".
 *
 * Mira al enemigo más cercano y lo usa como centro de gravedad: aplica
 * una atracción suave que curva la trayectoria. Mientras más cerca está
 * el objetivo, más fuerte es la atracción.
 *
 * - Mantiene velocidad constante: solo dobla la dirección (no acelera).
 * - Es "ligero": curva el vuelo, no lo clava al objetivo como Seek.
 * - Si no hay objetivo, sigue recto.
 *
 * Expone pos/dir/dist para poder componerse con Wave (decorador).
 */
class GravityHoming extends Behaviour {
  constructor(target, options = {}) {
    super();
    this._targetFn = typeof target === 'function' ? target : null;
    this._targetEnt = this._targetFn ? null : target;
    this.speed = options.speed ?? null;     // null => lee entity.speed al empezar
    this.range = options.range ?? 350;       // radio de influencia (px)
    this.strength = options.strength ?? 2200; // aceleración lateral máx (px/s^2)
    this._started = false;
  }

  /** Entidad objetivo viva en este frame (o null). */
  resolveTarget(game, entity) {
    if (this._targetFn) return this._targetFn(game, entity);
    return this._targetEnt;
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

    const t = this.resolveTarget(game, entity);
    if (t && t.alive !== false) {
      const dx = t.x - this.pos.x;
      const dy = t.y - this.pos.y;
      const d = Math.hypot(dx, dy);
      if (d > 1e-6 && d < this.range) {
        // "Hoyo negro": atracción suave, más fuerte cuanto más cerca.
        // Escala 0..1 según cercanía (cerca = 1, borde del rango = 0).
        const proximity = 1 - (d / this.range);
        // Curva cuadrática para que se sienta más "gravitacional" al acercarse
        const pull = this.strength * proximity * proximity;
        // Aplica aceleración lateral hacia el objetivo, manteniendo velocidad constante.
        const vx = this.dir.x * this._speed;
        const vy = this.dir.y * this._speed;
        const nvx = vx + (dx / d) * pull * dt;
        const nvy = vy + (dy / d) * pull * dt;
        const ns = Math.hypot(nvx, nvy) || this._speed;
        this.dir.x = nvx / ns;
        this.dir.y = nvy / ns;
      }
    }

    const step = this._speed * dt;
    this.pos.x += this.dir.x * step;
    this.pos.y += this.dir.y * step;
    this.dist += step;

    entity.x = this.pos.x;
    entity.y = this.pos.y;
    entity.dirX = this.dir.x;
    entity.dirY = this.dir.y;
  }
}
