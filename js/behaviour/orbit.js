/**
 * Orbit: órbita circular AVANZANDO a la velocidad lineal de la entidad:
 *   ω = velocidad / radio.
 *
 * Así una bala a 600 px/s en un radio de 50 px gira a 12 rad/s y sigue
 * moviéndose a 600 px/s por la circunferencia (un círculo pequeño no
 * gira "más lento").
 *
 * Centro (3 modos):
 * - null            → el punto de partida de la entidad (se captura al
 *                     empezar; útil para balas: orbitan donde salieron)
 * - entidad {x, y}  → centro VIVO (p. ej. el jugador: el enemigo lo
 *                     rodea aunque se mueva)
 * - función(entity) → punto fijo calculado al empezar
 *
 * Radio:
 * - número → radio fijo; si es null, la distancia inicial al centro
 *   (un enemigo que aparece lejos orbita a esa distancia: sin teleports)
 * - options.spiral: true → el radio CRECE con lo recorrido (espiral):
 *   la bala arranca en su punto de disparo y se va abriendo en círculos
 *
 * Nunca termina solo (finished = false).
 * Expone: pos (centro), dir (tangente de avance), dist (arco recorrido)
 * → admite Wave encima (órbita ondulante).
 */
class Orbit extends Behaviour {
  constructor(center, radius = null, options = {}) {
    super();
    this.center = center;      // null | {x,y}|entidad | función(entity)
    this.radius = radius;      // null → distancia inicial al centro
    this.speed = options.speed ?? null;
    this.clockwise = options.clockwise ?? true;
    this.spiral = options.spiral ?? false;
    this._started = false;
  }

  start(entity) {
    this._speed = this.speed ?? entity.speed ?? 60;

    // Centro: fijo (función/punto de partida) o vivo (entidad)
    if (typeof this.center === 'function') this._c = this.center(entity);
    else if (this.center == null) this._c = { x: entity.x, y: entity.y };
    else this._c = this.center; // entidad o {x,y} vivos (se leen en update)

    if (this.spiral) {
      // Arranca en la propia entidad y el radio crece al avanzar
      this._r = 0;
      this.angle = Math.atan2(entity.dirY ?? 0, entity.dirX ?? 1);
    } else {
      this._r =
        this.radius ??
        Math.hypot(entity.x - this._c.x, entity.y - this._c.y);
      if (!(this._r > 1e-6)) this._r = 50; // centro coincidente → radio por defecto
      this.angle = Math.atan2(entity.y - this._c.y, entity.x - this._c.x);
    }

    this.pos = { x: entity.x, y: entity.y };
    this.dist = 0;
    this.dir = { x: 1, y: 0 };
    this._started = true;
  }

  update(entity, dt, game) {
    if (!this._started) this.start(entity);

    // Arco recorrido = velocidad × tiempo
    this.dist += this._speed * dt;

    // Radio actual (espiral: el radio ES lo recorrido → arranca en 0,
    // sin teleports, y se va abriendo en círculos)
    if (this.spiral) this._r = this.dist;

    // ω = velocidad lineal / radio (rad/s); tope para no girar a loco
    // en los primeros px (donde el radio es casi 0)
    const omega = this._speed / Math.max(this._r, 10);
    const sign = this.clockwise ? 1 : -1;
    this.angle += sign * omega * dt;

    // Punto sobre la circunferencia (el centro puede moverse: entidad viva)
    entity.x = this._c.x + Math.cos(this.angle) * this._r;
    entity.y = this._c.y + Math.sin(this.angle) * this._r;

    // Tangente = dirección de avance (derivada de la circunferencia)
    this.dir = {
      x: -Math.sin(this.angle) * sign,
      y: Math.cos(this.angle) * sign
    };
    this.pos = { x: this._c.x, y: this._c.y };
  }
}
