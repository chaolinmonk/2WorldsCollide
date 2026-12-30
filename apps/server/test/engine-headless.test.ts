/**
 * Fase 1: el motor carga en Node y simula headless.
 * Uso: npx tsx test/engine-headless.test.ts
 */
import * as assert from 'assert';
import { loadEngine, createServerCanvas } from '../src/engine/engine-loader';

const E = loadEngine();
console.log('scripts cargados:', E.__scripts.length, '| raíz:', E.__root);
console.log('exports:', Object.keys(E).join(', '));

assert.ok(E.__scripts.length >= 25, 'faltan scripts del index.html');
assert.ok(!E.__scripts.includes('js/main.js'), 'main.js no debe cargarse en el servidor');
assert.strictEqual(typeof E.Game, 'function');
assert.strictEqual(typeof E.WEAPON_SLOTS, 'number');

// ------------------------------------------------- Game en modo servidor
const game = new E.Game(createServerCanvas(), { server: true });
assert.strictEqual(game.serverMode, true, 'serverMode activo');
assert.strictEqual(game.player, null, 'sin jugador local');
assert.strictEqual(game.players.size, 0);

// ------------------------------------------------- jugadores multi
const p1 = game.addPlayer(100, 100, null);
const p2 = game.addPlayer(200, 100, null);
assert.ok(p1.id !== p2.id, 'ids de jugador únicos');
assert.strictEqual(game.players.size, 2);

// ------------------------------------------------- 600 ticks sin errores
const t0 = Date.now();
for (let i = 0; i < 600; i++) game.update(1 / 60);
const ms = Date.now() - t0;
console.log(`600 ticks OK en ${ms} ms | entities: ${game.entities.length} | score: ${game.score}`);
assert.ok(game.entities.length > 0, 'quedan entidades vivas');
assert.ok(ms < 5000, 'la simulación es razonablemente rápida');

// ------------------------------------------------- JSONs cargados (no fallback)
assert.ok(!game.background.usingFallback, 'backgrounds/default.json no se cargó');
assert.ok(!game.floaters.usingFallback, 'damageNumbers.json no se cargó');
assert.ok(E.ARSENAL_ITEMS.length > 0, 'arsenal cargado');
assert.ok(E.ARSENAL_BY_ID.has('bala'), 'ARSENAL_BY_ID tiene bala');

// ------------------------------------------------- armas por jugador
const w1 = game.createWeapon('Prueba', p1);
assert.ok(w1, 'createWeapon devuelve arma');
assert.strictEqual(w1.ownerPlayer, p1);
assert.strictEqual(w1.id, 0, 'id del arma del jugador = 0 (max+1)');
game.equipWeapon(w1, p1);
assert.strictEqual(p1.equippedWeapon, w1);
assert.ok(w1.hasBullet, 'arma nueva con bala en slot 0 dispara');
assert.strictEqual(p1.weapons.length, 1);

const w2 = game.createWeapon('Otra', p1);
assert.strictEqual(w2.id, 1, 'segunda arma id = 1');
const w3 = game.createWeapon('DeB', p2);
assert.strictEqual(w3.id, 0, 'las armas son por jugador (id 0 para p2)');

// stats del DUEÑO al disparar
p1.stats.add({ stat: 'multishot', op: 'add', value: 2, source: 'test' });
assert.strictEqual(p1.stats.get('multishot'), 3);
assert.strictEqual(p2.stats.get('multishot'), 1, 'stats aislados por jugador');

// ------------------------------------------------- target multi-jugador
const t = game.primaryTarget(p1);
assert.ok(t && (t === p1 || t === p2), 'primaryTarget devuelve un jugador vivo');

console.log('OK engine-headless\n');
