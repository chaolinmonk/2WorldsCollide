/**
 * StatManager: sistema genérico y flexible de stats del personaje.
 *
 * - define(name, base) para registrar cualquier stat nuevo cuando quieras.
 * - add({ stat, op, value, source }) aplica modificadores con 4 operaciones:
 *   'add' | 'sub' | 'mul' | 'div'.
 * - Los modificadores se aplican en orden de inserción sobre la base.
 * - Cada modificador lleva un `source` (el item/fuente que lo aplica),
 *   para quitar todos a la vez con remove(source) al desequipar.
 *
 * Un "item" en el futuro es simplemente:
 *   item.modifiers = [{ stat: 'moveSpeed', op: 'mul', value: 1.2 }, ...]
 *   -> stats.addAll(item.modifiers.map(m => ({ ...m, source: item.id })))
 */
class StatManager {
  constructor() {
    this._base = new Map();
    this._modifiers = [];
    this._nextId = 1;
  }

  /** Registra un stat con su valor base (si no existe todavía). */
  define(name, base = 0) {
    if (!this._base.has(name)) this._base.set(name, base);
    return this;
  }

  has(name) {
    return this._base.has(name);
  }

  getBase(name) {
    this._require(name);
    return this._base.get(name);
  }

  setBase(name, value) {
    this._require(name);
    this._base.set(name, value);
    return this;
  }

  /**
   * Añade un modificador.
   * @param {{stat:string, op:'add'|'sub'|'mul'|'div', value:number, source?:any}} mod
   * @returns {number} id del modificador (para remove(id))
   */
  add(mod) {
    this._require(mod.stat);
    if (!['add', 'sub', 'mul', 'div'].includes(mod.op)) {
      throw new Error(`Operación desconocida: ${mod.op}`);
    }
    const entry = {
      id: this._nextId++,
      stat: mod.stat,
      op: mod.op,
      value: mod.value,
      source: mod.source !== undefined ? mod.source : null
    };
    this._modifiers.push(entry);
    return entry.id;
  }

  /** Añade varios modificadores de una vez. Devuelve sus ids. */
  addAll(mods) {
    return mods.map((m) => this.add(m));
  }

  /**
   * Quita modificadores por id (number) o por source (string/objeto).
   * @returns {number} cuántos se quitaron
   */
  remove(ref) {
    const before = this._modifiers.length;
    if (typeof ref === 'number') {
      this._modifiers = this._modifiers.filter((m) => m.id !== ref);
    } else {
      this._modifiers = this._modifiers.filter((m) => m.source !== ref);
    }
    return before - this._modifiers.length;
  }

  /** Elimina todos los modificadores (manteniendo las bases). */
  clear() {
    this._modifiers = [];
  }

  /** Valor final del stat: base + modificadores en orden de inserción. */
  get(name) {
    this._require(name);
    let value = this._base.get(name);
    for (const m of this._modifiers) {
      if (m.stat !== name) continue;
      switch (m.op) {
        case 'add': value += m.value; break;
        case 'sub': value -= m.value; break;
        case 'mul': value *= m.value; break;
        case 'div': if (m.value !== 0) value /= m.value; break;
      }
    }
    return value;
  }

  /** Todos los stats con su valor final (para HUD/debug). */
  snapshot() {
    const out = {};
    for (const name of this._base.keys()) out[name] = this.get(name);
    return out;
  }

  _require(name) {
    if (!this._base.has(name)) throw new Error(`Stat no definido: ${name}`);
  }
}
