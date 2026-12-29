/**
 * Genera PNGs placeholder para sprites y fondos.
 * Uso: node tools/generatePlaceholders.js
 *
 * - assets/sprites/player.png        → 8 frames de 16x16 (8 cols x 1 fila)
 * - assets/sprites/enemy-walker.png  → 6 frames de 16x16
 * - assets/sprites/enemy-flyer.png   → 6 frames de 16x16
 * - assets/sprites/bullet.png        → 4 frames de bola de fuego/vórtice
 * - assets/sprites/weapon.png        → 4 frames de arma con fogonazo
 * - assets/bg/hills.png              → tile 128x64 de colinas (tileable X)
 * - assets/bg/clouds.png             → tile 128x64 de nubes (tileable X/Y)
 *
 * Encoder PNG mínimo: RGBA (color type 6), sin filtros, zlib deflate.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// ----------------------------------------------------------- PNG writer

function crc32(buf) {
  let table = crc32._table;
  if (!table) {
    table = crc32._table = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

/** pixels: Uint8Array RGBA (w*h*4) → PNG Buffer */
function encodePNG(w, h, pixels) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // color type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  // Filas con filtro 0 (None)
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    pixels.copy
      ? pixels.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4)
      : Buffer.from(pixels.buffer, y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1);
  }

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

// ------------------------------------------------------------ helpers

function makeCanvas(w, h) {
  const px = Buffer.alloc(w * h * 4); // transparente por defecto
  return {
    w, h, px,
    set(x, y, r, g, b, a = 255) {
      if (x < 0 || y < 0 || x >= w || y >= h) return;
      const i = (y * w + x) * 4;
      px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = a;
    },
    rect(x0, y0, rw, rh, r, g, b, a = 255) {
      for (let y = y0; y < y0 + rh; y++)
        for (let x = x0; x < x0 + rw; x++) this.set(x, y, r, g, b, a);
    },
    // Rellena una elipse simple (para cabezas/cuerpos redondeados)
    ellipse(cx, cy, rx, ry, r, g, b, a = 255) {
      for (let y = Math.floor(cy - ry); y <= cy + ry; y++)
        for (let x = Math.floor(cx - rx); x <= cx + rx; x++) {
          const dx = (x - cx) / rx, dy = (y - cy) / ry;
          if (dx * dx + dy * dy <= 1) this.set(x, y, r, g, b, a);
        }
    }
  };
}

function save(relPath, canvas) {
  const abs = path.join(__dirname, '..', relPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, encodePNG(canvas.w, canvas.h, canvas.px));
  console.log('✓', relPath, `${canvas.w}x${canvas.h}`);
}

// ---------------------------------------------------------- SPRITES
// Cada frame es 16x16. Se dibuja un rectángulo de color con un "cara"
// sencilla y variación por frame (para ver la animación al jugar).

function drawPlayerFrame(c, ox, frame) {
  // Suelo del frame (offset x = ox*16)
  const bob = frame % 2; // alterna 1px de bobbing
  // Cuerpo
  c.rect(ox + 4, 3 + bob, 8, 10, 80, 160, 255);
  // Cabeza
  c.rect(ox + 5, 1 + bob, 6, 4, 255, 214, 170);
  // Ojos (miran según frame par/impar)
  c.rect(ox + (frame % 2 ? 6 : 8), 2 + bob, 1, 2, 20, 20, 40);
  // Piernas (cambio por frame → efecto caminar)
  const legShift = [0, 1, 0, -1][frame % 4];
  c.rect(ox + 4 + legShift, 13, 3, 3, 50, 100, 200);
  c.rect(ox + 9 - legShift, 13, 3, 3, 50, 100, 200);
  // Arma
  c.rect(ox + 11, 6 + bob, 4, 2, 60, 60, 70);
}

function drawWalkerFrame(c, ox, frame) {
  const bob = frame % 2;
  // Cuerpo (cuadrado malvado)
  c.rect(ox + 3, 5 + bob, 10, 8, 255, 68, 255);
  // Ojos
  c.rect(ox + 5, 7 + bob, 2, 2, 255, 255, 255);
  c.rect(ox + 9, 7 + bob, 2, 2, 255, 255, 255);
  c.rect(ox + 6, 8 + bob, 1, 1, 180, 0, 0);
  c.rect(ox + 10, 8 + bob, 1, 1, 180, 0, 0);
  // Patas (alternan)
  const legA = frame % 2 ? 1 : 0;
  c.rect(ox + 3 + legA, 13, 3, 3, 200, 40, 200);
  c.rect(ox + 10 - legA, 13, 3, 3, 200, 40, 200);
  // Antenas
  c.rect(ox + 5, 3 + bob, 1, 2, 255, 68, 255);
  c.rect(ox + 10, 3 + bob, 1, 2, 255, 68, 255);
}

function drawFlyerFrame(c, ox, frame) {
  const wing = [0, 1, 2, 1][frame % 4]; // aleteo
  // Cuerpo
  c.ellipse(ox + 8, 8, 5, 4, 120, 255, 160);
  // Ojo
  c.rect(ox + 9, 7, 2, 2, 20, 40, 20);
  // Alas (arriba/abajo según fase)
  const wy = wing === 0 ? -2 : wing === 2 ? 2 : 0;
  c.rect(ox + 2, 6 + wy, 4, 2, 200, 255, 220);
  c.rect(ox + 10, 6 + wy, 4, 2, 200, 255, 220);
  // Propulsor
  if (frame % 2) c.rect(ox + 7, 13, 2, 2, 255, 200, 80);
}

/** Bala: bola de fuego con vórtice que rota (4 frames animados).
 *  OJO: las coords son LOCALES de la celda 16x16 y se escriben en
 *  (ox + x): si no, los frames 1-3 saldrían vacíos y la bala parpadea. */
function drawFireballFrame(c, ox, frame) {
  const cx = 8;               // centro de la celda (coords locales)
  const cy = 8;
  const phase = (frame / 4) * Math.PI * 2; // 1/4 de vuelta por frame
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 16; x++) {
      const dx = x - cx + 0.5;
      const dy = y - cy + 0.5;
      const r = Math.hypot(dx, dy);
      if (r > 7.5) continue;
      const theta = Math.atan2(dy, dx);
      // Brillo del vórtice: brazo espiral que roza el radio
      const swirl = Math.sin(theta - r * 0.9 + phase);
      // Color por capas: halo rojo -> naranja -> amarillo -> núcleo blanco
      let R, G, B, A;
      if (r > 6) { R = 255; G = 70; B = 20; A = Math.round(200 * (7.5 - r) / 1.5); }
      else if (r > 4.2) { R = 255; G = 130; B = 30; A = 255; }
      else if (r > 2.2) { R = 255; G = 205; B = 70; A = 255; }
      else { R = 255; G = 250; B = 220; A = 255; }
      // El brazo del vórtice aclara/zarandea el color
      if (swirl > 0.55 && r > 2.2 && r < 6.6) {
        R = 255; G = Math.min(255, G + 70); B = Math.min(255, B + 90);
      }
      c.set(ox + x, y, R, G, B, A); // ← columna de ESTA frame
    }
  }
}

/** Arma: pistola pequeña apuntando a la derecha (4 frames con fogonazo). */
function drawWeaponFrame(c, ox, frame) {
  // Cañón
  c.rect(ox + 6, 6, 9, 3, 60, 62, 74);
  // Parte superior del cañón
  c.rect(ox + 7, 5, 7, 1, 90, 92, 106);
  // Cuerpo / recámara
  c.rect(ox + 3, 6, 4, 5, 44, 46, 56);
  // Gatillo
  c.rect(ox + 4, 11, 2, 2, 30, 31, 38);
  // Empuñadura
  c.rect(ox + 3, 9, 3, 6, 74, 54, 38);
  c.rect(ox + 4, 13, 2, 1, 56, 40, 28);
  // Mira
  c.rect(ox + 12, 4, 1, 1, 120, 122, 136);
  // Fogonazo en la boca (pulsa con el frame)
  const glow = [0, 1, 2, 1][frame % 4];
  if (glow > 0) {
    c.rect(ox + 15, 6, 1, 3, 255, 220, 120);
    if (glow === 2) c.rect(ox + 14, 5, 1, 5, 255, 245, 190);
  }
}

function genSprites() {
  // Player: 8 frames → 8 columnas x 1 fila (128x16)
  const p = makeCanvas(8 * 16, 16);
  for (let i = 0; i < 8; i++) drawPlayerFrame(p, i * 16, i);
  save('assets/sprites/player.png', p);

  // Walker: 6 frames (96x16)
  const wk = makeCanvas(6 * 16, 16);
  for (let i = 0; i < 6; i++) drawWalkerFrame(wk, i * 16, i);
  save('assets/sprites/enemy-walker.png', wk);

  // Flyer: 6 frames (96x16)
  const fl = makeCanvas(6 * 16, 16);
  for (let i = 0; i < 6; i++) drawFlyerFrame(fl, i * 16, i);
  save('assets/sprites/enemy-flyer.png', fl);

  // Bala: 4 frames de bola de fuego/vórtice (64x16)
  const bl = makeCanvas(4 * 16, 16);
  for (let i = 0; i < 4; i++) drawFireballFrame(bl, i * 16, i);
  save('assets/sprites/bullet.png', bl);

  // Arma: 4 frames con fogonazo (64x16)
  const wn = makeCanvas(4 * 16, 16);
  for (let i = 0; i < 4; i++) drawWeaponFrame(wn, i * 16, i);
  save('assets/sprites/weapon.png', wn);
}

// -------------------------------------------------------- FONDOS

function genBackgrounds() {
  // Colinas: 256x160, tileable en X (borde izq = borde der)
  // Con tileY se apilan estratos de colinas y el parallax nunca deja huecos
  const hills = makeCanvas(256, 160);
  // Cielo transparente (el color base lo pone el JSON)
  // Perfil de colinas: crestas que casan en los bordes (periodo = ancho)
  const profile = (x) => {
    const t = (x / 256) * Math.PI * 2;
    return 52 + Math.sin(t * 2) * 22 + Math.sin(t * 3 + 1) * 12 + Math.sin(t * 5 + 2) * 5;
  };
  for (let x = 0; x < 256; x++) {
    const top = Math.round(profile(x));
    for (let y = top; y < 160; y++) {
      // Verde con gradiente según profundidad
      const d = (y - top) / (160 - top);
      hills.set(x, y, Math.round(34 + d * 22), Math.round(84 + d * 44), Math.round(56 + d * 24));
    }
    // Borde superior más claro (silueta de la cresta)
    hills.set(x, top, 118, 190, 116);
    hills.set(x, top + 1, 96, 164, 100);
  }
  save('assets/bg/hills.png', hills);

  // Montañas lejanas: 256x96, tileable en X, silueta más aguda y fría
  // (se dibuja con opacidad baja para dar profundidad detrás de las colinas)
  const mountains = makeCanvas(256, 96);
  const mProfile = (x) => {
    const t = (x / 256) * Math.PI * 2;
    // Crestas triangulares: sumas de senos con periodo que casa en 0 y 256
    return 30 + Math.abs(Math.sin(t * 3)) * -18 + Math.sin(t * 5 + 0.5) * 8 + Math.sin(t * 2) * 6;
  };
  for (let x = 0; x < 256; x++) {
    const top = Math.max(2, Math.round(mProfile(x)));
    for (let y = top; y < 96; y++) {
      const d = (y - top) / (96 - top);
      mountains.set(x, y, Math.round(70 + d * 30), Math.round(90 + d * 34), Math.round(130 + d * 40));
    }
    // Nieve en la cresta
    mountains.set(x, top, 225, 235, 245);
    mountains.set(x, top + 1, 200, 214, 230);
  }
  save('assets/bg/mountains.png', mountains);

  // Nubes: 128x64, tileable en X e Y, transparente con manchas
  const clouds = makeCanvas(128, 64);
  const blobs = [
    [20, 16, 14, 6], [40, 20, 10, 5], [90, 40, 16, 6], [70, 10, 8, 4], [10, 50, 10, 4]
  ];
  for (const [cx, cy, rx, ry] of blobs) {
    // Dibuja con wrap para que sea tileable
    for (let y = -ry; y <= ry; y++) {
      for (let x = -rx; x <= rx; x++) {
        const dx = x / rx, dy = y / ry;
        if (dx * dx + dy * dy > 1) continue;
        const wx = ((cx + x) % 128 + 128) % 128;
        const wy = ((cy + y) % 64 + 64) % 64;
        clouds.set(wx, wy, 235, 240, 250, 220);
      }
    }
  }
  save('assets/bg/clouds.png', clouds);
}

genSprites();
genBackgrounds();
console.log('Listo. Recarga el juego para ver los sprites/fondos.');
