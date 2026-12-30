/**
 * Combat: constantes de vida/daño y el rollo de daño del juego.
 *
 * REGLAS DEL JUEGO:
 * - El daño SIEMPRE se rueda entre 95% y 105% del indicado
 *   (rollDamage) — se aplica dentro de cada takeDamage, así todos los
 *   caminos (balas, contacto, bloques en caída) cumplen la regla.
 *
 * - damage         -> daño a JUGADORES Y CRIATURAS (lo usan las entidades).
 * - bulletPenetration -> daño a OTRAS BALAS (choque bala↔bala).
 *   Los bloques reciben daño con `damage`:
 *     * balas del JUGADOR: solo si el item equipado tiene "Mining": true
 *       (ni rompen ni empujan bloques sin Mining).
 *     * balas ENEMIGAS: sí rompen bloques, con el daño -30%
 *       (ENEMY_BLOCK_DAMAGE_FACTOR = 0.7).
 */

// Vidas (HP) de las entidades — fallbacks; la vida de los enemigos es
// editable en js/config/spawnrate.json (walkerHp/flyerHp + crecimiento)
const PLAYER_HP = 340;     // jugador
const ENEMY_HP = 85;       // caminantes (walkers)
const ENEMY_FLYER_HP = 60; // voladores (flyers)

// Daños de los enemigos
const ENEMY_CONTACT_DAMAGE = 60;  // al chocar con el jugador
const ENEMY_BULLET_DAMAGE = 60;   // sus balas al jugador

// Alcance del disparo enemigo: NO disparan si el jugador está a más de
// 24 bloques (bloque = 16 px → 384 px). Más lejos, solo te persiguen.
const ENEMY_SHOOT_RANGE = 24 * 16;

// Daño de un bloque en caída (peligro del mundo)
const FALLING_BLOCK_DAMAGE = 60;

// Balas enemigas contra bloques: -30% de daño
const ENEMY_BLOCK_DAMAGE_FACTOR = 0.7;

// Daño por defecto de una bala de jugador (editable en balas.json
// con "damage" por item; este es el fallback del motor)
const DEFAULT_BULLET_DAMAGE = 40;

/**
 * Daño aleatorio SIEMPRE entre 95% y 105% del valor indicado.
 * @returns {number} daño ya rodado
 */
function rollDamage(amount) {
  return amount * (0.95 + Math.random() * 0.10);
}
