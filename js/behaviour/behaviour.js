/**
 * Behaviour: clase base de todo el motor de behaviours.
 *
 * Un behaviour es un movimiento matemático que una entidad puede adoptar:
 *   entity.behaviour = new Wave(...);
 * La entidad lo ejecuta con entity.updateBehaviour(dt, game) y, cuando el
 * behaviour termina (finished), se limpia solo y llama a onFinish.
 *
 * Los behaviours de trayectoria exponen una interfaz común para que otros
 * se puedan componer encima (decoradores como Wave):
 *   - pos:  {x, y} posición lógica limpia (sin offsets de decoradores)
 *   - dir:  {x, y} vector unitario de avance
 *   - dist: número de px recorridos (la fase de las ondas depende de esto)
 */
class Behaviour {
  constructor() {
    this.finished = false;
    this.onFinish = null; // callback(entity, game) al terminar
  }

  /** Sobrescribir en subclases: mueve la entidad. */
  update(entity, dt, game) {}

  /** Reinicia el behaviour para reutilizarlo. */
  reset() {
    this.finished = false;
  }
}
