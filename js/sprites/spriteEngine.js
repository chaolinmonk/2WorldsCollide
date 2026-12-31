/**
 * SpriteEngine: motor de sprites para entidades.
 *
 * - Carga un JSON por entidad (js/sprites/<id>.json) con sus propios
 *   objetos de animación y un PNG que se corta en cuadrados de 16x16
 *   (frameWidth/frameHeight configurables).
 * - Cada animación tiene su propio FPS (o duración por frame) y puede
 *   haber tantas animaciones como se quiera por entidad.
 * - Si el JSON no se puede leer (file://) usa un fallback embebido.
 * - Si la imagen aún no cargó (o falta), draw() devuelve false y la
 *   entidad dibuja su rectángulo de siempre (nunca rompe el juego).
 *
 * Formato del JSON por entidad:
 * {
 *   "image": "assets/sprites/player.png",
 *   "frameWidth": 16, "frameHeight": 16, "columns": 8,
 *   "default": "idle",
 *   "animations": {
 *     "idle": { "frames": [0, 1], "fps": 2, "loop": true },
 *     "run":  { "frames": [2, 3, 4, 5], "fps": 10, "loop": true },
 *     "jump": { "frames": [[0,0], [1,0]], "fps": 6, "loop": true }
 *   }
 * }
 *
 * - "frames": índices lineales (fila por fila) o pares [columna, fila].
 * - "fps": frames por segundo de ESA animación (separación por frame).
 * - "durations": [seg, seg...] opcional, reemplaza al fps frame a frame.
 * - "loop": true (default) / false (se detiene en el último frame).
 * - "pingpong": true → avanza y retrocede (idle suave).
 * - "next": "otraAnim" → al terminar (loop:false) reproduce esa animación.
 */
class SpriteSheet {
  constructor(def, image) {
    this.def = def;
    this.image = image || null;
    this.fw = def.frameWidth ?? 16;
    this.fh = def.frameHeight ?? 16;
    this.columns = def.columns || (image ? Math.floor(image.width / this.fw) : 1);

    // Normaliza las animaciones una sola vez (rápido en runtime)
    this.animations = {};
    for (const name of Object.keys(def.animations || {})) {
      this.animations[name] = SpriteSheet.normalize(def.animations[name]);
    }
    this.ready = !!(image && image.complete && image.naturalWidth > 0);
  }

  static normalize(a) {
    const frames = a.frames && a.frames.length ? a.frames : [0];
    const fps = a.fps ?? 8;
    const frameDur = 1 / fps;
    const durations = Array.isArray(a.durations)
      ? frames.map((_, i) => a.durations[i] ?? frameDur)
      : null;
    return {
      frames,
      frameDur,
      durations,
      loop: a.loop !== false,
      pingpong: !!a.pingpong,
      next: a.next || null
    };
  }

  get defaultAnim() {
    return this.def.default || Object.keys(this.animations)[0] || null;
  }

  has(name) {
    return !!this.animations[name];
  }

  /** Índice lineal de un frame (número o [columna, fila]). */
  resolveFrame(f) {
    if (Array.isArray(f)) return f[1] * this.columns + f[0];
    return f;
  }

  /** Dibuja un frame centrado en (x, y) con tamaño w×h. Devuelve false si no hay imagen. */
  drawFrame(ctx, frame, x, y, w, h, flipX) {
    if (!this.ready || !this.image) return false;
    const idx = this.resolveFrame(frame);
    const col = idx % this.columns;
    const row = Math.floor(idx / this.columns);
    const sx = col * this.fw;
    const sy = row * this.fh;

    ctx.save();
    ctx.imageSmoothingEnabled = false; // píxeles nítidos al escalar
    if (flipX) {
      ctx.translate(x, y);
      ctx.scale(-1, 1);
      ctx.drawImage(this.image, sx, sy, this.fw, this.fh, -w / 2, -h / 2, w, h);
    } else {
      ctx.drawImage(this.image, sx, sy, this.fw, this.fh, x - w / 2, y - h / 2, w, h);
    }
    ctx.restore();
    return true;
  }
}

/**
 * Animator: reproduce una animación de un SpriteSheet.
 * Uso: play(nombre) para cambiar, update(dt) por frame,
 * draw(ctx, x, y, w, h, flipX) para pintar.
 */
class Animator {
  constructor(sheet, initial) {
    this.sheet = sheet || null;
    this.current = null;
    this.currentName = null;
    this.framePos = 0;
    this.dir = 1; // para pingpong
    this.time = 0;
    this.finished = false;
    if (this.sheet) {
      this.play(initial || this.sheet.defaultAnim);
    }
  }

  play(name, restart = false, opts = null) {
    if (!this.sheet || !name) return false;
    if (this.currentName === name && !restart) return false;
    const anim = this.sheet.animations[name];
    if (!anim) return false;
    this.current = anim;
    this.currentName = name;
    this.framePos = 0;
    this.dir = 1;
    this.time = 0;
    this.finished = false;
    // override opcional (ej. sincronizar disparo con cadencia)
    this._fpsOverride = (opts && opts.fps) ? opts.fps : null;
    return true;
  }

  update(dt) {
    if (!this.current || this.finished) return;
    this.time += dt;

    // Avanza frames (con tope de seguridad por frames muy largos)
    let guard = 0;
    while (guard++ < 64) {
      const dur = this._fpsOverride
        ? (1 / this._fpsOverride)
        : (this.current.durations
          ? this.current.durations[this.framePos]
          : this.current.frameDur);
      if (this.time < dur) break;
      this.time -= dur;
      this._nextFrame();
      if (this.finished) break;
    }
  }

  _nextFrame() {
    const anim = this.current;
    const n = anim.frames.length;
    if (n <= 1) {
      if (!anim.loop) this._finish();
      return;
    }

    if (anim.pingpong) {
      this.framePos += this.dir;
      if (this.framePos >= n - 1) {
        this.framePos = n - 1;
        if (!anim.loop) { this._finish(); return; }
        this.dir = -1;
      } else if (this.framePos <= 0) {
        this.framePos = 0;
        this.dir = 1;
      }
      return;
    }

    if (this.framePos + 1 >= n) {
      if (anim.loop) {
        this.framePos = 0;
      } else {
        this.framePos = n - 1;
        this._finish();
      }
    } else {
      this.framePos++;
    }
  }

  _finish() {
    this.finished = true;
    const next = this.current && this.current.next;
    if (next) this.play(next); // cadena JSON: "next": "fly"
  }

  /** Frame actual ya resuelto (o -1). */
  get frame() {
    if (!this.current) return -1;
    return this.sheet.resolveFrame(this.current.frames[this.framePos]);
  }

  draw(ctx, x, y, w, h, flipX) {
    if (!this.sheet || !this.current) return false;
    return this.sheet.drawFrame(ctx, this.current.frames[this.framePos], x, y, w, h, flipX);
  }
}

/**
 * SpriteEngine: registra y carga los sheets por id (JSON + PNG).
 * El PNG se carga en segundo plano; hasta que llega, draw() falla y la
 * entidad usa su rectángulo.
 */
class SpriteEngine {
  constructor(manifest) {
    this.sheets = new Map();
    this.manifest = manifest || {};
    this.loadAll();
  }

  loadAll() {
    for (const id of Object.keys(this.manifest)) {
      this.load(id, this.manifest[id]);
    }
  }

  load(id, jsonPath) {
    const def = loadJsonSync(jsonPath) || SpriteEngine.fallback(id);
    if (!def) return null;

    const sheet = new SpriteSheet(def, null);
    this.sheets.set(id, sheet);

    if (def.image) {
      const img = new Image();
      img.onload = () => {
        sheet.image = img;
        sheet.columns = sheet.def.columns || Math.floor(img.width / sheet.fw);
        sheet.ready = true;
      };
      img.onerror = () => { sheet.ready = false; };
      img.src = def.image;
    }
    return sheet;
  }

  get(id) {
    return this.sheets.get(id) || null;
  }

  /** Crea un Animator para una entidad (null si no hay sheet). */
  createAnimator(id, initial) {
    let sheet = this.get(id);
    if (!sheet) {
      // fallback on-the-fly (por si el manifest no lo registr�)
      const def = SpriteEngine.fallback(id);
      if (def) {
        this.sheets.set(id, new SpriteSheet(def, null));
        sheet = this.sheets.get(id);
        if (def.image) {
          const img = new Image();
          img.onload = () => { sheet.image = img; sheet.columns = sheet.def.columns || Math.floor(img.width / sheet.fw); sheet.ready = true; };
          img.src = def.image;
        }
      }
    }
    if (!sheet) return null;
    return new Animator(sheet, initial || sheet.defaultAnim);
  }

  /** Defs embebidos por si el JSON no se puede leer (file://). */
  static fallback(id) {
    return SpriteEngine._FALLBACKS[id] || null;
  }
}

SpriteEngine._FALLBACKS = {
  player: {
    image: 'assets/sprites/player.png',
    frameWidth: 16, frameHeight: 16, columns: 8,
    default: 'idle',
    animations: {
      idle: { frames: [0, 1], fps: 2, loop: true },
      run: { frames: [2, 3, 4, 5], fps: 10, loop: true },
      jump: { frames: [6, 7], fps: 6, loop: true }
    }
  },
  'enemy-walker': {
    image: 'assets/sprites/enemy-walker.png',
    frameWidth: 16, frameHeight: 16, columns: 6,
    default: 'walk',
    animations: {
      walk: { frames: [0, 1, 2, 3], fps: 8, loop: true },
      idle: { frames: [4, 5], fps: 2, loop: true }
    }
  },
  'enemy-flyer': {
    image: 'assets/sprites/enemy-flyer.png',
    frameWidth: 16, frameHeight: 16, columns: 6,
    default: 'fly',
    animations: {
      fly: { frames: [0, 1, 2, 3], fps: 10, loop: true },
      shoot: { frames: [4, 5], fps: 8, loop: false, next: 'fly' }
    }
  },
  // Bala: bola de fuego/vórtice animado (4 frames) mientras vuela
  bullet: {
    image: 'assets/sprites/bullet.png',
    frameWidth: 16, frameHeight: 16, columns: 4,
    default: 'fly',
    animations: {
      fly: { frames: [0, 1, 2, 3], fps: 14, loop: true }
    }
  },
  // Arma del jugador (se dibuja a la altura de los hombros, rotada)
  weapon: {
    image: 'assets/sprites/weapon.png',
    frameWidth: 16, frameHeight: 16, columns: 4,
    default: 'idle',
    animations: {
      idle: { frames: [0, 1, 2, 3], fps: 6, loop: true, pingpong: true }
    }
  },
  'enchanted-nail': {
    image: 'assets/sprites/weapons/EnchantedNail.png',
    frameWidth: 32, frameHeight: 32, columns: 4,
    default: 'idle',
    animations: {
      idle: { frames: [1], fps: 1, loop: true },
      shoot: { frames: [0, 1, 2, 3], fps: 8, loop: false, next: 'idle' }
    }
  }
};

// Instancia global: carga JSONs (sync) y PNGs (en segundo plano)
const SPRITES = new SpriteEngine({
  player: 'js/sprites/player.json',
  'enemy-walker': 'js/sprites/enemy-walker.json',
  'enemy-flyer': 'js/sprites/enemy-flyer.json',
  bullet: 'js/sprites/bullet.json',
  weapon: 'js/sprites/weapon.json',
  'enchanted-nail': 'js/sprites/enchanted-nail.json'
});
