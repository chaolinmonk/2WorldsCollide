/**
 * BackgroundEngine: motor de fondos configurable por JSON.
 *
 * - JSON (js/backgrounds/<id>.json): GRADIENTE de fondo + capas de imágenes.
 * - Si no hay gradiente, usa el color base "color".
 *
 * GRADIENTE (se puede programar en el JSON):
 *   "gradient": {
 *     "direction": "vertical",          // vertical | horizontal | up | left
 *     "stops": ["0% #3480BF", "59% #B0F5F1", "100% #DBFFEB"]
 *   }
 * Formas admitidas para los stops (se ordenan solos, da igual el orden):
 *   - "59% #B0F5F1"            (porcentaje + color)
 *   - "59 #B0F5F1"             (número > 1 = porcentaje)
 *   - "#B0F5F1"                (sin posición → se reparte uniforme)
 *   - { "at": "59%", "color": "#B0F5F1" }
 *   - { "at": 0.59, "color": "rgba(176,245,241,0.8)" }
 *   - gradient puede ser un string directo: "0% #3480BF, 59% #B0F5F1, ..."
 *   - o un mapa: { "0%": "#3480BF", "59%": "#B0F5F1" }
 * También: "from": [0,0], "to": [0,1] (fracciones 0..1) para eje propio.
 *
 * CAPAS DE IMÁGENES: las imágenes NO se repiten solas. Tú creas
 * RECTÁNGULOS (en coordenadas de MUNDO) donde cada imagen aparece:
 *   {
 *     "image": "assets/bg/hills.png",
 *     "speed": 1, "opacity": 1,
 *     "placements": [
 *       { "x": -32, "y": 640,  "w": 1360, "repeat": "x" },
 *       { "x": -32, "y": 1500, "w": 1360, "repeat": "x" },
 *       { "x": 200, "y": 900,  "repeat": "none", "scale": 2 }
 *     ]
 *   }
 *
 * placement:
 *   - x, y     → x = izquierda (coords de mundo).
 *                y = ALTURA SOBRE EL FONDO DE PANTALLA con la cámara en
 *                el suelo: y=0 es el suelo y la y sube. El borde inferior
 *                de la imagen (o del rectángulo) se apoya en esa altura.
 *                Igual en todas las capas, con parallax o sin él.
 *                Ej: colinas en el suelo → "y": 0; montañas bajas →
 *                "y": 200; nubes → "y": 500; bioma arriba → "y": 1600.
 *   - w, h     → tamaño del rectángulo. Solo se usa en el eje que repite
 *                (crece hacia arriba desde y). Sin h, se apoya la imagen.
 *   - repeat   → "none" (una sola vez) | "x" (bucle horizontal) |
 *                "y" (bucle vertical) | "both" (ambos). Default "none".
 *                Alias: "once", "horizontal", "vertical", "xy".
 *                Si falta w (en x) o h (en y), ese eje no repite.
 *   - scale    → escala solo de esa aparición (default 1).
 *   - opacity  → opacidad solo de esa aparición (default = la capa).
 *
 * COORDENADAS (en pantalla, con zoom):
 *   pantallaY = viewH − y × zoom + (camMax − camY) × speed × zoom
 *   - speed 1    → solidario al mundo: sirve para BIOMAS (al subir la
 *                  cámara se ven otras bandas → nuevos biomas hacia arriba).
 *   - speed bajo → parallax lejano: la capa se mueve más lento que el
 *                  mundo al subir/bajar la cámara → da profundidad.
 *                  La y sigue midiendo lo mismo (altura con la cámara
 *                  en el suelo), por eso una capa lenta nunca "se va".
 *
 * Otras opciones de capa: opacity (profundidad), drift (px/s de deriva
 * propia, p. ej. nubes), scale, tint/tintAlpha (noche), speed (parallax).
 *
 * Si el JSON no se puede leer (file://) usa el fallback embebido.
 * Si la imagen aún no cargó, la capa se salta (nunca rompe el juego).
 */
class BackgroundEngine {
  constructor(jsonPath) {
    const json = loadJsonSync(jsonPath);
    this.def = json || BackgroundEngine.fallback();
    // true si el JSON no se pudo leer (file:// o JSON inválido) y se usó
    // el fallback embebido → lo muestra el panel de debug (TAB)
    this.usingFallback = !json;
    this.jsonPath = jsonPath;
    // Altura del mundo para medir la y desde el SUELO (se puede pisar
    // con "worldHeight" en el JSON; game.js la pasa a draw()).
    this.worldHeight = (this.def && this.def.worldHeight) || 2880;
    this.gradientDef = BackgroundEngine.parseGradient(this.def && this.def.gradient);
    this._gradCache = null; // { key, gradient } reutilizado entre frames
    this.layers = [];

    for (const raw of (this.def && this.def.layers) || []) {
      // placements: objeto único o lista
      const rawPl = Array.isArray(raw.placements)
        ? raw.placements
        : (raw.placements ? [raw.placements] : []);

      const layer = {
        image: null,
        ready: false,
        speed: raw.speed ?? 0.5,
        offsetX: raw.offsetX ?? 0, // posición/deriva en X (mundos)
        scale: raw.scale ?? 1,
        opacity: raw.opacity ?? 1,
        tint: raw.tint || null,
        tintAlpha: raw.tintAlpha ?? 0,
        drift: raw.drift ?? 0, // px/s de deriva propia (nubes a la deriva)
        placements: rawPl.map((p) => ({
          x: p.x ?? 0,
          y: p.y ?? 0,
          w: p.w ?? null,
          h: p.h ?? null,
          repeat: BackgroundEngine.normalizeRepeat(p.repeat),
          scale: p.scale ?? 1,
          opacity: p.opacity ?? null
        }))
      };

      if (raw.image) {
        const img = new Image();
        img.onload = () => { layer.image = img; layer.ready = true; };
        img.onerror = () => { layer.ready = false; };
        img.src = raw.image;
      }
      this.layers.push(layer);
    }
  }

  /** Color base (solo si no hay gradiente). */
  get baseColor() {
    return (this.def && this.def.color) || '#111827';
  }

  /** Deriva de las capas (nubes moviéndose solas). Llamar por frame. */
  update(dt) {
    for (const layer of this.layers) {
      if (layer.drift) layer.offsetX += layer.drift * dt;
    }
  }

  /** Normaliza el modo de repetición de un placement. */
  static normalizeRepeat(r) {
    if (r == null || r === false) return 'none';
    const s = String(r).toLowerCase();
    if (s === 'x' || s === 'horizontal') return 'x';
    if (s === 'y' || s === 'vertical') return 'y';
    if (s === 'both' || s === 'xy' || s === 'all' || s === 'true') return 'both';
    return 'none'; // 'none' | 'once'
  }

  // ------------------------------------------------------- gradiente

  /** Divide "a, b, c" respetando paréntesis (rgba(...) no se parte). */
  static splitStops(str) {
    const out = [];
    let depth = 0;
    let cur = '';
    for (const ch of String(str)) {
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      if (ch === ',' && depth === 0) { out.push(cur); cur = ''; }
      else cur += ch;
    }
    if (cur.trim()) out.push(cur);
    return out;
  }

  /** Normaliza un stop → { at: 0..1 | null, color }. */
  static parseStop(s) {
    if (s && typeof s === 'object') {
      const raw = s.at ?? s.offset ?? s.pos ?? s.position ?? null;
      let at = null;
      if (raw != null) {
        const str = String(raw).trim();
        at = parseFloat(str);
        if (!isNaN(at)) {
          if (str.endsWith('%') || at > 1) at /= 100; // "59%" o "59"
        }
      }
      if (at == null || isNaN(at)) at = null;
      return { at, color: String(s.color ?? s.hex ?? s.value ?? '#000000') };
    }

    const str = String(s).trim();
    const m = str.match(/^([\d.]+)\s*%\s+(.+)$/) || str.match(/^([\d.]+)\s+(.+)$/);
    if (m) {
      let at = parseFloat(m[1]);
      if (str.indexOf('%') !== -1 || at > 1) at /= 100;
      return { at, color: m[2].trim() };
    }
    return { at: null, color: str }; // solo color → posición uniforme
  }

  /**
   * Parsea la definición de gradiente del JSON.
   * Acepta objeto {stops/direction/from/to}, array o string.
   * Devuelve { stops: [{at,color} ordenados 0..1], direction, from, to }
   * o null si no hay gradiente.
   */
  static parseGradient(g) {
    if (!g) return null;

    let direction = 'vertical';
    let from = null;
    let to = null;
    let raw = null;

    if (typeof g === 'string') {
      raw = BackgroundEngine.splitStops(g);
    } else if (Array.isArray(g)) {
      raw = g;
    } else if (typeof g === 'object') {
      direction = g.direction || 'vertical';
      from = g.from || null;
      to = g.to || null;
      raw = g.stops || g.gradient || g.colors || null;
      if (typeof raw === 'string') raw = BackgroundEngine.splitStops(raw);
      if (!raw) {
        // Mapa: { "0%": "#3480BF", "59%": "#B0F5F1" }
        const keys = Object.keys(g).filter((k) => /^[\d.]+%\s*$/.test(k) || /^[\d.]+$/.test(k));
        if (keys.length) raw = keys.map((k) => ({ at: k, color: g[k] }));
      }
    }

    if (!raw || !raw.length) return null;

    const stops = raw.map((s) => BackgroundEngine.parseStop(s));
    const missing = stops.filter((s) => s.at == null).length;
    if (missing > 0) {
      // Sin posición explícita → reparte uniforme entre todas
      stops.forEach((s, i) => {
        if (s.at == null) s.at = stops.length > 1 ? i / (stops.length - 1) : 0;
      });
    }
    stops.sort((a, b) => a.at - b.at);
    for (const s of stops) s.at = Math.max(0, Math.min(1, s.at));

    return { stops, direction, from, to };
  }

  /** Crea (y cachea) el CanvasGradient para el tamaño de pantalla dado. */
  _gradient(ctx, viewW, viewH) {
    const def = this.gradientDef;
    if (!def || !def.stops.length) return null;

    const key = viewW + 'x' + viewH + '|' + def.direction +
      '|' + JSON.stringify(def.from) + '|' + JSON.stringify(def.to);
    if (this._gradCache && this._gradCache.key === key) return this._gradCache.gradient;

    const pt = (p, dflt) => {
      if (!p) return dflt;
      if (Array.isArray(p)) return { x: viewW * p[0], y: viewH * p[1] };
      return { x: viewW * (p.x ?? 0), y: viewH * (p.y ?? 0) };
    };

    let x0 = 0, y0 = 0, x1 = 0, y1 = viewH; // vertical (arriba→abajo)
    if (def.direction === 'horizontal') { x1 = viewW; y1 = 0; }
    else if (def.direction === 'up') { y0 = viewH; y1 = 0; }
    else if (def.direction === 'left') { x0 = viewW; x1 = 0; }
    if (def.from || def.to) {
      const a = pt(def.from, { x: x0, y: y0 });
      const b = pt(def.to, { x: x1, y: y1 });
      x0 = a.x; y0 = a.y; x1 = b.x; y1 = b.y;
    }

    const grad = ctx.createLinearGradient(x0, y0, x1, y1);
    for (const s of def.stops) grad.addColorStop(s.at, s.color);

    this._gradCache = { key, gradient: grad };
    return grad;
  }

  // ------------------------------------------------------------ dibujo

  /** Dibuja gradiente/base + las apariciones de cada capa.
   *  viewW/viewH: tamaño del canvas en píxeles.
   *  camX/camY: cámara en MUNDO. zoom: zoom actual. */
  draw(ctx, viewW, viewH, camX, camY, zoom = 1, worldHeight = null) {
    // Altura del mundo (referencia del suelo)
    const worldH = worldHeight ?? this.worldHeight ?? 2880;
    // Cámara con el suelo en el fondo de pantalla (la máxima del juego).
    // La y de los placements se mide contra ESTA referencia para que
    // signifique lo mismo en todas las capas, haya parallax o no.
    const camMax = Math.max(0, worldH - viewH / (zoom || 1));

    // Gradiente de fondo (o color base)
    const grad = this._gradient(ctx, viewW, viewH);
    ctx.fillStyle = grad || this.baseColor;
    ctx.fillRect(0, 0, viewW, viewH);

    for (const layer of this.layers) {
      if (!layer.ready || !layer.image || !layer.placements.length) continue;

      const iw = Math.max(1, layer.image.width * layer.scale);
      const ih = Math.max(1, layer.image.height * layer.scale);

      for (const p of layer.placements) {
        const tW = Math.max(1, iw * p.scale * zoom); // tamaño del tile en pantalla
        const tH = Math.max(1, ih * p.scale * zoom);

        const repX = (p.repeat === 'x' || p.repeat === 'both') && p.w != null;
        const repY = (p.repeat === 'y' || p.repeat === 'both') && p.h != null;

        // LA Y SE MIDE DESDE EL SUELO con la cámara en el suelo:
        // y=0 = fondo de pantalla, la y sube. El borde INFERIOR del
        // rectángulo/imagen se apoya en esa altura y crece hacia arriba.
        // Con speed < 1 (parallax) la capa se deriva más lento al subir
        // la cámara, pero y sigue significando lo mismo: la altura a la
        // que se ve la capa cuando estás de pie en el suelo.
        const yEdge = viewH - p.y * zoom + (camMax - camY) * layer.speed * zoom;

        // Rectángulo en pantalla (coords de mundo con parallax + zoom)
        const rx = (p.x - camX * layer.speed) * zoom;
        let ry;    // arriba del rectángulo, en pantalla
        let scrH;  // alto del rectángulo, en pantalla
        if (repY) {
          scrH = p.h * zoom;
          ry = yEdge - scrH; // el rectángulo crece hacia arriba desde y
        } else {
          // Sin altura: el borde inferior de la IMAGEN se apoya en y
          ry = yEdge - tH;
          scrH = tH;
        }
        const scrW = (p.w ?? 0) * zoom;

        // Deriva propia (drift): envuelta en X cuando hay bucle, para
        // que no se abra un hueco al llegar al borde del rectángulo.
        let dz = layer.offsetX * zoom;
        if (layer.offsetX && (repX || p.repeat !== 'none')) {
          dz = (((layer.offsetX % iw) + iw) % iw) * zoom;
        }

        // Primer tile: empieza una tile antes si hay bucle (el clip
        // recorta el sobrante y así el rectángulo queda siempre cubierto)
        const startX = rx + dz - (repX ? tW : 0);
        const startY = ry - (repY ? tH : 0);

        // Culling: fuera de pantalla → nada que dibujar
        const x0 = repX ? rx : startX;
        const x1 = repX ? rx + scrW : startX + tW;
        const y0 = repY ? ry : startY;
        const y1 = repY ? ry + scrH : startY + tH;
        if (x1 <= 0 || x0 >= viewW || y1 <= 0 || y0 >= viewH) continue;

        const toX = repX ? rx + scrW : startX + 1;
        const toY = repY ? ry + scrH : startY + 1;

        ctx.save();
        // Clip al rectángulo (solo el eje que repite recorta; en el otro
        // el clip es exactamente el tile para no cortarlo)
        ctx.beginPath();
        ctx.rect(
          repX ? rx : startX - 1,
          repY ? ry : startY - 1,
          repX ? scrW : tW + 2,
          repY ? scrH : tH + 2
        );
        ctx.clip();
        ctx.globalAlpha = p.opacity ?? layer.opacity;

        for (let y = startY; y < toY; y += tH) {
          for (let x = startX; x < toX; x += tW) {
            ctx.drawImage(layer.image, 0, 0, layer.image.width, layer.image.height, x, y, tW, tH);
            // Tinte encima (p. ej. capa de noche)
            if (layer.tint && layer.tintAlpha > 0) {
              ctx.globalAlpha = (p.opacity ?? layer.opacity) * layer.tintAlpha;
              ctx.fillStyle = layer.tint;
              ctx.fillRect(x, y, tW, tH);
              ctx.globalAlpha = p.opacity ?? layer.opacity;
            }
          }
        }

        ctx.restore();
      }
    }
  }

  /** Def embebido por si el JSON no se puede leer (file://). */
  static fallback() {
    return BackgroundEngine._FALLBACK;
  }
}

BackgroundEngine._FALLBACK = {
  gradient: {
    direction: 'vertical',
    stops: ['0% #3480BF', '59% #B0F5F1', '100% #FCB045']
  },
  layers: [
    {
      image: 'assets/bg/clouds.png',
      speed: 0.15, opacity: 0.8, drift: 6,
      placements: [{ x: -160, y: 0, w: 1600, h: 1100, repeat: 'both' }]
    },
    {
      image: 'assets/bg/mountains.png',
      speed: 0.45, opacity: 0.55,
      placements: [
        { x: -64, y: 200, w: 1420, repeat: 'x' },
        { x: -64, y: 1000, w: 1420, repeat: 'x' }
      ]
    },
    {
      image: 'assets/bg/hills.png',
      speed: 1, opacity: 1,
      placements: [
        { x: -32, y: 0, w: 1360, repeat: 'x' },
        { x: -32, y: 800, w: 1360, repeat: 'x' },
        { x: -32, y: 1600, w: 1360, repeat: 'x' },
        { x: -32, y: 2400, w: 1360, repeat: 'x' }
      ]
    }
  ]
};
