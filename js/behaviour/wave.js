/**
 * Wave: onda perpendicular sobre una trayectoria.
 *
 * Dos modos:
 *
 * 1) Autocontenido — onda de (x1,y1) a (x2,y2) (lo envuelve en un MoveTo):
 *     new Wave({ from: {x,y}, to: {x,y}, speed, amplitude: 50, wavelength: 20 })
 *
 * 2) Decorador — onda sobre CUALQUIER trayectoria (Seek, Orbit, Straight...):
 *     new Wave(new Seek(enemy), { amplitude: 30, wavelength: 40 })
 *
 * Matemática: avanza por la línea base; el desplazamiento es PERPENDICULAR
 * a la dirección de avance:
 *     offset = amplitud · seno(2π · distancia / longitud_de_onda)
 * La fase depende de la DISTANCIA recorrida (no del tiempo), así que la
 * longitud de onda se respeta aunque la velocidad cambie.
 *
 * Ejemplo (0,0) → (100,0), amplitud 50, onda 20:
 *   x = 0, 5, 10, 15, 20 → y = 0, +50, 0, −50, 0  (5 ciclos) y llega a (100,0).
 *
 * Expone: pos (posición limpia de la base), dir, dist (los de la base).
 */
class Wave extends Behaviour {
  constructor(base, options = {}) {
    super();

    // Modo autocontenido: {from, to, speed} → envuelve un MoveTo
    if (base && base.from && base.to) {
      const opts = { amplitude: 50, wavelength: 20, ...base, ...options };
      this.amplitude = opts.amplitude;
      this.wavelength = opts.wavelength || 20;
      this.base = new MoveTo(opts.to.x, opts.to.y, { speed: opts.speed });
      this._origin = { x: opts.from.x, y: opts.from.y };
    } else {
      // Modo decorador
      this.base = base;
      this.amplitude = options.amplitude ?? 50;
      this.wavelength = options.wavelength ?? 20;
      this._origin = null;
    }

    this._started = false;
    this.dist = 0;              // px recorridos (la fase de la onda)
    this.pos = null;            // posición limpia de la base
    this.dir = null;            // dirección de avance
    this._lastBase = { x: 0, y: 0 }; // posición limpia anterior de la base
    this._lastDir = null;            // dirección de avance actual
  }

  start(entity) {
    if (this._origin) {
      // La base parte de 'from', no de la posición actual de la entidad
      entity.x = this._origin.x;
      entity.y = this._origin.y;
    }
    if (this.base.start) this.base.start(entity);

    this._lastBase = { x: entity.x, y: entity.y };
    this._started = true;
    this._syncAccessors(entity);
  }

  /** Copia pos/dir/dist de la base (interfaz común para componer encima). */
  _syncAccessors(entity) {
    this.pos = this.base.pos || { x: entity.x, y: entity.y };
    this.dir = this.base.dir || { x: 1, y: 0 };
    this.dist = this.base.dist || 0;
  }

  update(entity, dt, game) {
    if (!this._started) this.start(entity);

    // 1) La base avanza y deja su posición limpia en entity
    this.base.update(entity, dt, game);
    this._syncAccessors(entity); // pos/dir/dist al día ANTES de la fase

    const baseX = entity.x;
    const baseY = entity.y;

    // 2) Dirección de avance = desplazamiento de la base en este frame
    //    (si la base no se movió, mantenemos la anterior)
    const mvX = baseX - this._lastBase.x;
    const mvY = baseY - this._lastBase.y;
    const mvLen = Math.hypot(mvX, mvY);
    if (mvLen > 1e-9) {
      this._lastBase = { x: baseX, y: baseY };
      this._lastDir = { x: mvX / mvLen, y: mvY / mvLen };
    }

    // 3) Offset perpendicular = amplitud · seno(2π · dist / λ)
    const offset =
      this.amplitude * Math.sin((2 * Math.PI * this.dist) / this.wavelength);

    // Perpendicular de (dirX, dirY) = (−dirY, dirX)
    const dirX = this._lastDir ? this._lastDir.x : 0;
    const dirY = this._lastDir ? this._lastDir.y : 0;
    entity.x = baseX - dirY * offset;
    entity.y = baseY + dirX * offset;

    // 4) finished lo manda la base (pos ya la copió _syncAccessors)
    this.finished = this.base.finished;
  }
}
