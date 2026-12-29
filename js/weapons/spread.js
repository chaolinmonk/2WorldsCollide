/**
 * Reparte `count` balas en un arco centrado en `baseAngle`.
 *
 * - count = 1  -> [baseAngle]
 * - spread 360° (circulo completo): distribución uniforme alrededor (360/N)
 * - otros spreads (ej. 180°, 90°, X°): arco centrado, extremos incluidos
 *
 * @param {number} count número de balas
 * @param {number} baseAngle ángulo central en radianes
 * @param {number} spreadAngle arco total en radianes (default Math.PI = 180°)
 * @returns {number[]} array de ángulos en radianes
 */
function computeSpread(count, baseAngle = 0, spreadAngle = Math.PI) {
  const n = Math.max(1, Math.floor(count));
  if (n === 1) return [baseAngle];

  const fullCircle = spreadAngle >= Math.PI * 2 - 0.0001;
  if (fullCircle) {
    const step = (Math.PI * 2) / n;
    const angles = [];
    for (let i = 0; i < n; i++) {
      angles.push(baseAngle + i * step);
    }
    return angles;
  }

  const spacing = spreadAngle / (n - 1);
  const start = baseAngle - spreadAngle / 2;
  const angles = [];
  for (let i = 0; i < n; i++) {
    angles.push(start + i * spacing);
  }
  return angles;
}
