/**
 * FloatingTexts: números de daño flotantes (jugador, enemigos, bloques).
 *
 * Secuencia de la animación (por cada daño recibido):
 *   1) LA ENTIDAD RECIBE EL DAÑO PRIMERO (hp baja)...
 *   2) ...y DESPUÉS aparece el número aquí (spawn).
 *   3) El número "salta" hacia arriba unos píxeles (rise) mientras
 *      TIEMBLA hacia los lados (shake sinusoidal que se amortigua).
 *   4) Empieza CHICO y crece hasta grande con una animación suave
 *      (easeOutCubic). La fuente NUNCA supera los 16px (regla del
 *      juego: se aplica un clamp duro aunque el JSON pida más).
 *   5) Se desvanece al final (últimos 30% de la duración).
 *
 * TODO es editable por JSON: js/ui/damageNumbers.json
 * (si no se puede leer —file://— usa el fallback embebido).
 *
 * Se dibuja en ESPACIO DE MUNDO (dentro de la cámara), así los números
 * se quedan pegados al lugar del golpe.
 */
class FloatingTexts {
  constructor(jsonPath) {
    const json = loadJsonSync(jsonPath);
    this.def = json || FloatingTexts.FALLBACK;
    this.usingFallback = !json;
    this.jsonPath = jsonPath;
    this.items = [];
    this.maxItems = 200; // tope de seguridad (evita spam)
  }

  /**
   * Crea un número de daño en (x, y) [coords de MUNDO].
   * @param {number} amount daño ya rodado (se muestra redondeado)
   * @param {'player'|'enemy'|'block'} kind color por tipo de entidad
   */
  spawn(x, y, amount, kind = 'enemy') {
    if (this.items.length >= this.maxItems) this.items.shift();
    this.items.push({
      x, y, kind,
      text: String(Math.max(1, Math.round(amount))),
      t: 0,
      seed: Math.random() * 1000 // fase distinta → no tiemblan sincronizados
    });
  }

  update(dt) {
    if (!this.items.length) return;
    const dur = Math.max(0.05, this.def.duration ?? 0.85);
    for (const it of this.items) it.t += dt;
    this.items = this.items.filter((it) => it.t < dur);
  }

  draw(ctx) {
    if (!this.items.length) return;
    const d = this.def;
    const dur = Math.max(0.05, d.duration ?? 0.85);
    const rise = d.rise ?? 26;                 // px que sube el número
    const startY = d.startFontSize ?? 7;       // tamaño inicial (chico)
    // REGLA: la fuente nunca mayor de 16px (clamp duro)
    const maxFont = Math.min(d.maxFontSize ?? 16, 16);
    const shakeAmp = d.shakeAmplitude ?? 2.5;  // px de temblor lateral
    const shakeFreq = d.shakeFrequency ?? 14;  // temblores por segundo
    const offsetY = d.offsetY ?? -16;          // ancla sobre la entidad
    const colors = d.colors || {};
    const family = d.fontFamily || 'monospace';
    const weight = d.fontWeight || 'bold';

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    for (const it of this.items) {
      const t = Math.min(1, it.t / dur);
      // Crecimiento suave: rápido al principio, se asienta al final
      const e = 1 - Math.pow(1 - t, 3); // easeOutCubic
      const size = Math.min(maxFont, startY + (maxFont - startY) * e);
      // Salto hacia arriba (rapido al nacer, luego se enlentece)
      const yOff = -rise * e;
      // Temblor lateral que se amortigua con el tiempo
      const xOff = Math.sin((it.t + it.seed) * shakeFreq * Math.PI * 2) *
        shakeAmp * (1 - t);
      // Fundido en el último 30%
      const alpha = t > 0.7 ? (1 - t) / 0.3 : 1;

      ctx.globalAlpha = alpha;
      ctx.font = weight + ' ' + size + 'px ' + family;
      const px = it.x + xOff;
      const py = it.y + offsetY + yOff;

      if (d.outline) {
        ctx.lineWidth = d.outlineWidth ?? 2;
        ctx.strokeStyle = d.outline;
        ctx.strokeText(it.text, px, py);
      }
      ctx.fillStyle = colors[it.kind] || '#ffffff';
      ctx.fillText(it.text, px, py);
    }

    ctx.globalAlpha = 1;
    ctx.restore();
  }

  /** Nº de números vivos (para depuración). */
  get count() {
    return this.items.length;
  }
}

/** Def embebido por si el JSON no se puede leer (file://). */
FloatingTexts.FALLBACK = {
  duration: 0.85,
  rise: 26,
  startFontSize: 7,
  maxFontSize: 16,        // tope real: 16px (se respeta aunque subas el JSON)
  shakeAmplitude: 2.5,
  shakeFrequency: 14,
  offsetY: -16,
  fontFamily: 'monospace',
  fontWeight: 'bold',
  outline: 'rgba(0,0,0,0.85)',
  outlineWidth: 2,
  colors: {
    player: '#ff5f6d',
    enemy: '#ffd93d',
    block: '#ffffff'
  }
};
