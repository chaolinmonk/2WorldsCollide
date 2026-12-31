/**
 * Bloque 16x16 colocable por el jugador.
 *
 * - Nace dinámico (con física). Tras 2s sin recibir daño se pega a la
 *   grilla más cercana y queda estático (si la celda está libre).
 * - Tiene durabilidad (hp, por defecto 360 ≈ 9 golpes). Las balas le
 *   hacen daño con su `damage` (el jugador solo si el item tiene
 *   "Mining"; los enemigos con -30%); solo se deja empujar con 75% de
 *   vida o menos.
 * - Cada golpe muestra un número de daño flotante (kind 'block').
 */
class Block extends Entity {
  constructor(x, y, options = {}) {
    super(x, y, 16, 16);
    this.gridX = Math.floor(x / 16);
    this.gridY = Math.floor(y / 16);
    // Nace alineado a grilla, pero por defecto NO es estático (tiene física)
    this.x = this.gridX * 16 + 8;
    this.y = this.gridY * 16 + 8;
    this.color = options.color ?? '#8b6b4a';
    // Durabilidad: con el modelo de daño por `damage` (40 por bala base)
    // 360 aguanta ~9 golpes (el jugador solo con "Mining"; los enemigos
    // siempre, con su daño -30%). Cambiar aquí para equilibrar.
    this.maxHp = options.hp ?? 360;
    this.hp = this.maxHp;
    this.cost = options.cost ?? 1; // puntos de construcción para colocarlo
    this.static = false;
    this.vx = 0;
    this.vy = 0;
    this.gravityEnabled = true;
    this.onGround = false;
    this.timeSinceDamage = 0; // segundos desde el último daño recibido
    this._hitCd = 0;          // cooldown de daño por bloque en caída
  }

  /** Convierte el bloque a dinámico (física + gravedad). */
  makeDynamic() {
    if (!this.static) return;
    this.static = false;
    this.gravityEnabled = true;
    this.onGround = false;
    this.timeSinceDamage = 0; // vuelve a contar 2s sin daño
  }

  /** Empuja el bloque (px) y activa física si sale de la grilla.
   *  Solo se puede empujar si tiene 75% de vida o menos. */
  push(dx, dy) {
    if (dx === 0 && dy === 0) return;
    if (!this.isDamagedEnoughToFall()) return; // más de 75% de vida: inmóvil
    const wasX = this.x;
    const wasY = this.y;
    this.x += dx;
    this.y += dy;
    if (this.static) {
      // Si se mueve aunque sea 1px, sale de la grilla => física
      if (this.x !== wasX || this.y !== wasY) {
        this.makeDynamic();
        // pequeña inercia inicial
        this.vx += dx * 60;
        this.vy += dy * 60;
      }
    } else {
      this.vx += dx * 60;
      this.vy += dy * 60;
    }
  }

  /**
   * Daño recibido (de una bala, un bloque en caída...). El valor se
   * rueda SIEMPRE entre 95% y 105% (rollDamage) y se muestra un número
   * flotante sobre el bloque.
   * @param {number} amount daño base (sin rodar)
   * @param {Game} [game] para el número flotante
   * @returns {boolean} true si el bloque murió
   */
  takeBulletDamage(amount, game) {
    if (!this.alive) return false;
    const dmg = rollDamage(typeof amount === 'number' ? amount : 1);
    this.hp -= dmg;
    this.timeSinceDamage = 0; // al recibir daño, se reinicia el contador de 2s
    if (game && game.floaters) {
      game.floaters.spawn(this.x, this.top, dmg, 'block');
    }
    if (this.hp <= 0) {
      this.hp = 0;
      this.destroy();
      return true;
    }
    return false;
  }

  /** Bloque en caída: hace daño (como bala) y atraviesa entidades. */
  isFallingHazard() {
    return this.alive && !this.static && this.gravityEnabled && this.vy > 80 && !this.onGround;
  }

  isDamagedEnoughToFall() {
    return this.hp <= this.maxHp * 0.75;
  }

  isOnFloor(game) {
    const floorY = (game.worldHeight ?? game.height) - 16;
    return this.bottom >= floorY - 0.5;
  }

  hasStaticNeighbor(game) {
    const gx = Math.floor(this.x / 16);
    const gy = Math.floor(this.y / 16);
    const neighbors = [
      [gx - 1, gy],
      [gx + 1, gy],
      [gx, gy - 1],
      [gx, gy + 1]
    ];
    for (const [nx, ny] of neighbors) {
      const b = game.getBlockAtGrid(nx, ny);
      if (b && b !== this && b.alive && b.static) return true;
    }
    return false;
  }

  trySettle(game) {
    // Si toca piso => se asienta (sin gravedad ni fisicas)
    if (this.isOnFloor(game)) {
      this.snapToGrid(game);
      return;
    }

    // Si no está dañado al 75% y está quieto, intentar asentarse en grilla
    // (por ejemplo apoyado sobre otro bloque con vecino estático)
    if (this.isDamagedEnoughToFall()) return;
    if (Math.abs(this.vy) >= 0.5 || Math.abs(this.vx) >= 0.5) return;

    const gx = Math.round((this.x - 8) / 16);
    const gy = Math.round((this.y - 8) / 16);
    const key = game.blockKey(gx, gy);
    const existing = game.blockGrid.get(key);
    if (existing && existing !== this) return;

    // Probar si en esa celda tendría soporte de vecino estático (o bloque
    // estático justo debajo por contacto: cubre el caso de apoyarse sobre
    // otro bloque estático aunque el redondeo de grilla no coincida).
    const neighbors = [
      [gx - 1, gy],
      [gx + 1, gy],
      [gx, gy - 1],
      [gx, gy + 1]
    ];
    const hasSupport = neighbors.some(([nx, ny]) => {
      const b = game.getBlockAtGrid(nx, ny);
      return b && b !== this && b.alive && b.static;
    }) || this.hasStaticBlockBelow(game);
    if (hasSupport) {
      this.snapToGrid(game);
    }
  }

  /** Se apoya en grilla si está alineado y soportado. */
  canBeStatic(game) {
    // Si toca el piso: sin gravedad ni fisicas (regla explicita)
    if (this.isOnFloor(game)) return true;

    // Si llegó al 75% de vida (o menos), cae
    if (this.isDamagedEnoughToFall()) return false;

    // Debe estar alineado a grilla para considerarse soportado por vecino estático
    const alignedX = Math.abs((this.x - 8) % 16);
    const alignedY = Math.abs((this.y - 8) % 16);
    const isAligned = (alignedX < 0.01 || Math.abs(alignedX - 16) < 0.01) &&
                      (alignedY < 0.01 || Math.abs(alignedY - 16) < 0.01);
    if (!isAligned) return false;

    // Si al menos un vecino (4 lados) es estático, o hay bloque estático
    // justo debajo por contacto => estable.
    return this.hasStaticNeighbor(game) || this.hasStaticBlockBelow(game);
  }

  snapToGrid(game) {
    const gx = Math.round((this.x - 8) / 16);
    const gy = Math.round((this.y - 8) / 16);
    this.x = gx * 16 + 8;
    this.y = gy * 16 + 8;
    this.gridX = gx;
    this.gridY = gy;
    this.vx = 0;
    this.vy = 0;
    this.static = true;
    this.gravityEnabled = false;
    this.onGround = true;
    const key = game.blockKey(gx, gy);
    const existing = game.blockGrid.get(key);
    if (!existing || existing === this) {
      game.blockGrid.set(key, this);
      this._gridKey = key;
      // Al estabilizarse recupera vida al 100% (y deja de generar deltas de hp).
      this.hp = this.maxHp;
    } else {
      // Celda ocupada: quedarse dinámico
      this.static = false;
      this.gravityEnabled = true;
      this.onGround = false;
      this._gridKey = null;
    }
  }

  update(dt, game) {
    if (!this.alive) return;

    // Sin daño durante 2s => se pega a la grilla más cercana y queda estático
    if (!this.static) {
      this.timeSinceDamage += dt;
      if (this.timeSinceDamage >= 2) {
        const gx = Math.round((this.x - 8) / 16);
        const gy = Math.round((this.y - 8) / 16);
        const occupied = game.getBlockAtGrid(gx, gy);
        if (occupied && occupied !== this) {
          this.timeSinceDamage = 0; // celda ocupada: reintenta en 2s
        } else {
          this.snapToGrid(game);
          if (this.static) return;
        }
      }
    }

    // Si es estático, verificar soporte (vecinos / daño 75%)
    if (this.static) {
      // Si tocó piso, siempre estático (sin física)
      if (this.isOnFloor(game)) {
        this.vx = 0; this.vy = 0; this.gravityEnabled = false; this.onGround = true;
        return;
      }
      // Si pierde soporte o llega a 75% de vida => cae
      if (!this.canBeStatic(game)) {
        game.removeBlockFromGrid(this);
        this.makeDynamic();
      } else {
        this.vx = 0; this.vy = 0; this.gravityEnabled = false;
        return;
      }
    }

    if (!this.gravityEnabled) return;

    // Gravedad: si está apoyado, no se acumula (evita micro-rebote/tiembló)
    if (this.onGround && this.vy >= 0 && this.hasGroundBelow(game)) {
      this.vy = 0;
    } else {
      this.vy += (game.gravity ?? 1200) * dt;
    }

    // Integrar
    this.x += this.vx * dt;
    this.y += this.vy * dt;

    // Fricción simple en suelo
    if (this.onGround) {
      this.vx *= Math.max(0, 1 - 8 * dt);
      if (Math.abs(this.vx) < 1) this.vx = 0;
    }

    // Colisión con límites del mundo (horizontal fijo, vertical mundo)
    const halfW = this.w / 2;
    const halfH = this.h / 2;
    if (this.x - halfW < 0) { this.x = halfW; this.vx = 0; }
    if (this.x + halfW > game.width) { this.x = game.width - halfW; this.vx = 0; }

    // Suelo del mundo
    const worldH = game.worldHeight ?? game.height;
    const floorY = worldH - 16; // banda de 16px: alineada a la grilla
    this.onGround = false;
    if (this.y + halfH >= floorY) {
      this.y = floorY - halfH;
      this.vy = 0;
      this.onGround = true;
      // Si toca el piso: sin gravedad ni fisicas (se asienta)
      this.trySettle(game);
      return;
    }
    if (this.y - halfH < 0) {
      this.y = halfH;
      this.vy = 0;
    }

    // Colisión con otros bloques (resolución simple)
    game.resolveBlockCollisions(this);

    // Apoyado (contacto o tolerancia): quieto, sin micro-rebote y asentarse
    if (Math.abs(this.vy) < 0.5 && (this.onGround || this.hasGroundBelow(game))) {
      this.onGround = true;
      this.trySettle(game);
    }
  }

  /** ¿Hay suelo (piso u otro bloque) justo debajo? (tolerancia 1px) */
  hasGroundBelow(game) {
    const tol = 1;
    const bottom = this.bottom;
    const worldH = game.worldHeight ?? game.height;
    const floorY = worldH - 16;
    if (bottom >= floorY - tol) return true;
    for (const o of game.blocks) {
      if (o === this || !o.alive) continue;
      if (bottom < o.top - tol || bottom > o.top + tol) continue;
      if (this.right <= o.left || this.left >= o.right) continue;
      return true;
    }
    return false;
  }

  /** ¿Hay un BLOQUE ESTÁTICO justo debajo? (soporte real para asentarse) */
  hasStaticBlockBelow(game) {
    const tol = 1;
    const bottom = this.bottom;
    for (const o of game.blocks) {
      if (o === this || !o.alive || !o.static) continue;
      if (bottom < o.top - tol || bottom > o.top + tol) continue;
      if (this.right <= o.left || this.left >= o.right) continue;
      return true;
    }
    return false;
  }

  draw(ctx) {
    const x = this.left;
    const y = this.top;
    // cuerpo
    ctx.fillStyle = this.color;
    ctx.fillRect(x, y, this.w, this.h);
    // borde
    ctx.strokeStyle = this.static ? '#5a4432' : '#d9b38c';
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, this.w - 1, this.h - 1);

    // barra/indicador de daño
    if (this.hp < this.maxHp) {
      const ratio = Math.max(0, this.hp / this.maxHp);
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      ctx.fillRect(x + 2, y + this.h - 4, this.w - 4, 2);
      ctx.fillStyle = ratio > 0.5 ? '#7CFC7C' : ratio > 0.25 ? '#ffd27a' : '#ff7a7a';
      ctx.fillRect(x + 2, y + this.h - 4, (this.w - 4) * ratio, 2);
    }
  }
}
