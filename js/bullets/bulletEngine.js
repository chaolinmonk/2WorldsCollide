/**
 * BulletEngine: motor de balas — aquí se manejan los proyectiles de
 * JUGADOR y ENEMIGOS.
 *
 * - spawn(game, x, y, angle, options): crea balas aplicando los defaults
 *   del motor (owner, selfDamage, damage, bulletPenetration, Mining,
 *   isSolid, lifetime, shape) e interpretando formaciones (pared de 5 balas).
 * - resolveCollisions(game): todo el choque de proyectiles:
 *     1) bala ↔ bala: DAÑO CRUZADO DE PENETRACIÓN. Cada bala recibe como
 *        daño la penetración de la otra (valores pre-impacto):
 *          A=20, B=4  →  A=16, B=-16 (B desaparece)
 *        Gana la de más penetración; en empate mueren las dos. Así las
 *        paredes (pen 20) aguantan 20 golpes de balas normales (pen 1)
 *        y NO son indestructibles.
 *     2) bala ↔ bloques: usan `damage` (NO la penetración):
 *        - jugador sin "Mining": ni rompe ni empuja;
 *        - jugador con "Mining": rompe y empuja;
 *        - enemigo: siempre rompe, con daño -30%.
 *     3) bala ↔ entidades: matriz de daño por owner/selfDamage; el daño
 *        a jugadores/criaturas es `damage` (95%–105% rodado en
 *        takeDamage, que además muestra el número flotante). Con
 *        `game.friendlyFire` (toggle del debug) la bala de un jugador
 *        SÍ daña a los demás jugadores (nunca a su dueño).
 *     4) balas sólidas (isSolid): jugador y enemigos no las traspasan
 *        (retroceso por eje → deslizamiento por la bala)
 *
 * Todas las balas chocan entre sí (fuego cruzado: pen 1 vs pen 1 → las
 * dos desaparecen), SALVO:
 *   - las hermanas de un mismo disparo (mismo `spawnGroup`): si no, una
 *     formación o un abanico naciendo solapado se autodestruiría;
 *   - balas MUY jóvenes por ambos lados (gracia de spawn): un instante
 *     para separarse tras nacer en el mismo punto.
 */
const BULLET_SPAWN_GRACE = 0.1; // segundos

class BulletEngine {
  constructor() {}

  /**
   * Crea una bala (o una formación) aplicando los defaults del motor.
   * @returns {Projectile|null} primera bala creada (null si hay tope)
   */
  spawn(game, x, y, angle, options = {}) {
    const opts = {
      owner: 'player',
      selfDamage: false,
      damage: DEFAULT_BULLET_DAMAGE, // daño a jugadores/criaturas
      bulletPenetration: 1,          // daño a otras balas
      Mining: false,                 // ¿rompe bloques? (solo si el item lo dice)
      isSolid: false,
      lifetime: Infinity,
      shape: 'circle',
      ...options
    };
    // Grupo del disparo: las balas creadas aquí comparten grupo
    opts.spawnGroup = options.spawnGroup ?? nextBulletGroup();

    // Formación 'wall': 5 balas redondas de radio 20 (hitbox 40×40),
    // pen 20, sólidas y ESTÁTICAS (speed 0), en fila perpendicular al
    // disparo y contiguas (separación = 40px) → un muro de 200px.
    // Son los defaults de la pared; una opción explícita del llamador
    // (p. ej. el item Pared) puede sobrescribirlos.
    if (opts.formation === 'wall') {
      const wall = {
        ...opts,
        bulletPenetration: options.bulletPenetration ?? 20,
        isSolid: options.isSolid ?? true,
        speed: options.speed ?? 0,
        w: options.w ?? 40,
        h: options.h ?? 40
      };
      const perpX = -Math.sin(angle);
      const perpY = Math.cos(angle);
      const step = wall.w; // 40px: contiguas, sin huecos
      let first = null;
      for (let i = -2; i <= 2; i++) {
        const b = this._create(
          game,
          x + perpX * i * step,
          y + perpY * i * step,
          angle,
          wall
        );
        if (!b) break; // tope de proyectiles
        if (!first) first = b;
      }
      return first;
    }

    return this._create(game, x, y, angle, opts);
  }

  /** Crea una bala simple respetando el tope global de proyectiles. */
  _create(game, x, y, angle, opts) {
    let count = 0;
    for (const e of game.entities) if (e instanceof Projectile) count++;
    if (count >= game.maxProjectiles) return null;

    const projectile = new Projectile(x, y, angle, opts);
    game.add(projectile);
    return projectile;
  }

  /** Recoge todas las balas vivas del mundo. */
  _bullets(game) {
    const list = [];
    for (const e of game.entities) {
      if (e instanceof Projectile && e.alive) list.push(e);
    }
    return list;
  }

  /**
   * Resuelve todos los choques de proyectiles del frame.
   * Llamar DESPUÉS de actualizar las entidades (usa prevX/prevY para
   * el bloqueo de las balas sólidas).
   */
  resolveCollisions(game) {
    const bullets = this._bullets(game);

    // ---- 1) bala ↔ bala: daño cruzado de penetración ----
    for (let i = 0; i < bullets.length; i++) {
      const a = bullets[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < bullets.length; j++) {
        const b = bullets[j];
        if (!b.alive || !a.alive) continue;
        // Mismo disparo → hermanas: no chocan entre sí
        if (a.spawnGroup === b.spawnGroup) continue;
        // Ambas recién nacidas: gracia para separarse del punto de spawn
        if (a.age < BULLET_SPAWN_GRACE && b.age < BULLET_SPAWN_GRACE) continue;
        if (!a.intersects(b)) continue;

        // Cada una recibe la penetración de la otra (valores pre-impacto)
        const dmgToA = b.bulletPenetration;
        const dmgToB = a.bulletPenetration;
        a.bulletPenetration -= dmgToA;
        b.bulletPenetration -= dmgToB;
        if (a.bulletPenetration <= 0) a.destroy();
        if (b.bulletPenetration <= 0) b.destroy();
      }
    }

    // ---- 2) bala ↔ bloques ----
    // REGLAS:
    //   - bala del JUGADOR sin "Mining": NO rompe NI empuja el bloque
    //     (la bala simplemente muere al chocar, como siempre).
    //   - bala del JUGADOR con "Mining": rompe y empuja (daño completo).
    //   - bala ENEMIGA: siempre rompe, con el daño -30%.
    // El bloque recibe `damage` (no bulletPenetration: eso es bala↔bala).
    for (const bullet of bullets) {
      if (!bullet.alive) continue;
      for (const block of game.blocks) {
        if (!block.alive) continue;
        if (!bullet.intersects(block)) continue;

        const isEnemyBullet = bullet.owner === 'enemy';
        const canBreak = isEnemyBullet || bullet.Mining === true;

        if (canBreak) {
          const base = typeof bullet.damage === 'number'
            ? bullet.damage
            : DEFAULT_BULLET_DAMAGE;
          const amount = isEnemyBullet
            ? base * ENEMY_BLOCK_DAMAGE_FACTOR  // enemigos: -30%
            : base;

          // Daño al bloque (95%–105% rodado dentro de takeBulletDamage)
          const destroyed = block.takeBulletDamage(amount, game);

          // Empujar px en dirección de la bala y activar física si sale de grilla
          const dirX = bullet.dirX ?? Math.cos(bullet.angle || 0);
          const dirY = bullet.dirY ?? Math.sin(bullet.angle || 0);
          const mag = Math.hypot(dirX, dirY) || 1;
          block.push((dirX / mag) * 1, (dirY / mag) * 1);

          // Si el bloque era estático y lo movimos, sacarlo de la grilla
          if (!block.static) {
            game.removeBlockFromGrid(block);
          }
          // Si murió, también quitarlo de la grilla
          if (destroyed) {
            game.removeBlockFromGrid(block);
          }

          // Si rompió el bloque, la bala sigue (no rebota ni se destruye).
          if (destroyed) {
            continue;
          }
        }

        // Bala bouncy: rebota contra el bloque (no se destruye).
        if (bullet.bouncy) {
          const overlapX1 = bullet.right - block.left;
          const overlapX2 = block.right - bullet.left;
          const overlapY1 = bullet.bottom - block.top;
          const overlapY2 = block.bottom - bullet.top;
          const minX = Math.min(overlapX1, overlapX2);
          const minY = Math.min(overlapY1, overlapY2);
          const ratio = Math.max(0, bullet.bouncynessRatio ?? 1);
          if (minX < minY) {
            // rebote horizontal (normal en X)
            bullet.x += (overlapX1 < overlapX2 ? -overlapX1 : overlapX2);
            bullet.bounce('x', ratio);
          } else {
            // rebote vertical (normal en Y)
            bullet.y += (overlapY1 < overlapY2 ? -overlapY1 : overlapY2);
            bullet.bounce('y', ratio);
          }
          break;
        }

        // La bala impacta contra el bloque: dispara trigger de contacto y muere
        // (también sin Mining: el bloque sigue siendo sólido para las balas)
        bullet.onContact(game);
        break;
      }
    }

    // ---- 3) bala ↔ entidades: matriz de daño ----
    // Regla de jugadores: la banda 'player' no daña a jugadores salvo
    //   - selfDamage (bala que daña también a su dueño), o
    //   - fuego amigo (game.friendlyFire): solo contra OTROS jugadores
    //     (bullet.sourcePlayer = quien disparó; nunca se daña a sí mismo).
    const friendlyFire = game.friendlyFire === true;
    for (const bullet of bullets) {
      if (!bullet.alive) continue;

      // Bala vs jugadores
      const players = game.alivePlayers
        ? game.alivePlayers()
        : (game.player ? [game.player] : []);
      let hitPlayer = false;
      for (const player of players) {
        if (!player.alive || !bullet.intersects(player)) continue;
        const hurtsPlayer =
          bullet.owner !== 'player' ||
          bullet.selfDamage ||
          (friendlyFire &&
            bullet.sourcePlayer != null &&
            player !== bullet.sourcePlayer);
        if (hurtsPlayer) {
          // takeDamage rueda el 95%–105% y muestra el número flotante
          player.takeDamage(bullet.damage, game);
          bullet.destroy();
          hitPlayer = true;
        }
        break; // con esta bala ya no hay más jugadores que comprobar
      }
      if (hitPlayer) continue;

      // Bala vs enemigos: la del enemigo no les hace daño (salvo selfDamage)
      for (const enemy of game.entities) {
        if (!(enemy instanceof Enemy) || !enemy.alive) continue;
        if (!bullet.intersects(enemy)) continue;

        if (bullet.owner !== 'enemy' || bullet.selfDamage) {
          // Daño con números flotantes; la muerte suma puntos (dentro)
          enemy.takeDamage(bullet.damage, game);
          // Triggers de contacto en (x,y) + muere la bala
          bullet.onContact(game);
        }
        break; // con esta bala ya no hay más enemigos que comprobar
      }
    }

    // ---- 3) balas sólidas: bloquean a jugador y enemigos ----
    for (const bullet of bullets) {
      if (!bullet.alive || !bullet.isSolid) continue;
      for (const ent of game.entities) {
        if (ent === bullet) continue;
        if (!(ent instanceof Player || ent instanceof Enemy)) continue;
        if (!ent.alive || ent.prevX === undefined) continue;
        if (!ent.intersects(bullet)) continue;

        // Retrocede el eje que provocó el solape → se desliza por la bala
        const curX = ent.x;
        const curY = ent.y;
        ent.x = ent.prevX;
        if (!ent.intersects(bullet)) continue; // bloqueo en X: sigue en Y
        ent.x = curX;
        ent.y = ent.prevY;
        if (!ent.intersects(bullet)) continue; // bloqueo en Y: sigue en X
        ent.x = ent.prevX; // atascado por diagonal: retroceso total
        ent.y = ent.prevY;
      }
    }
  }
}
