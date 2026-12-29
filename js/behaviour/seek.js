/**
 * Seek: persigue a un objetivo (jugador, enemigo, o función que devuelve
 * uno) resolviendo la posición objetivo en CADA frame → persecución con
 * curvas suaves.
 *
 * - target: entidad ({x, y}) o función (game) → entidad.
 * - speed: si no se pasa, lee entity.speed al empezar.
 *
 * Adoptado por:
 *   - enemigos (enemy.behaviour = new Seek(player)) — persecución actual
 *   - balas del jugador (bullet.behaviour = new Seek(enemigo)) → HOMING
 *
 * Hereda de MoveTo su interfaz pos/dir/dist → admite Wave encima
 * (balas homing zigzagueantes).
 */
class Seek extends MoveTo {
  constructor(target, options = {}) {
    // Target temporal: el padre lo re-resuelve cada frame en update()
    super(0, 0, options);
    this._targetFn = typeof target === 'function' ? target : null;
    this._targetEnt = this._targetFn ? null : target;
  }

  /** Entidad objetivo viva en este frame (o null). */
  resolveTarget(game, entity) {
    if (this._targetFn) return this._targetFn(game, entity);
    return this._targetEnt;
  }

  update(entity, dt, game) {
    const t = this.resolveTarget(game, entity);
    if (t) {
      this.target.x = t.x;
      this.target.y = t.y;
      this._hadTarget = true;
    } else if (!this._hadTarget) {
      // Sin objetivo aún (p. ej. homing sin enemigos): sigue recto por
      // donde ya apuntaba, en vez de volar hacia (0,0)
      this.target.x = entity.x + (entity.dirX ?? 1) * 1000;
      this.target.y = entity.y + (entity.dirY ?? 0) * 1000;
    }
    // El resto es idéntico a MoveTo: línea recta hacia (ahora móvil) el
    // objetivo → al re-resolver cada frame la trayectoria se curva.
    super.update(entity, dt, game);
  }
}
