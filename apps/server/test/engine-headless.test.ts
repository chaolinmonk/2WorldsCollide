/**
 * Fase 1: el motor carga en Node y simula headless.
 * Uso: npx tsx test/engine-headless.test.ts
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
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
assert.strictEqual(p1.weapons.length, 2, 'jugador inicia con 2 armas');
  const w1 = game.createWeapon('Prueba', p1);
  assert.ok(w1, 'createWeapon devuelve arma');
  assert.strictEqual(w1.ownerPlayer, p1);
  assert.strictEqual(w1.id, 2, 'id del arma del jugador = 2 (tras 2 iniciales)');
  game.equipWeapon(w1, p1);
  assert.strictEqual(p1.equippedWeapon, w1);
  assert.ok(w1.hasBullet, 'arma nueva con bala en slot 0 dispara');
  assert.strictEqual(p1.weapons.length, 3);

  const w2 = game.createWeapon('Otra', p1);
  assert.strictEqual(w2.id, 3, 'siguiente arma id = 3');
  const w3 = game.createWeapon('DeB', p2);
  assert.strictEqual(w3.id, 2, 'las armas son por jugador (id 2 para p2, tras 2 iniciales)');

// stats del DUEÑO al disparar
p1.stats.add({ stat: 'multishot', op: 'add', value: 2, source: 'test' });
assert.strictEqual(p1.stats.get('multishot'), 3);
assert.strictEqual(p2.stats.get('multishot'), 1, 'stats aislados por jugador');

// ------------------------------------------------- target multi-jugador
const t = game.primaryTarget(p1);
assert.ok(t && (t === p1 || t === p2), 'primaryTarget devuelve un jugador vivo');

// ------------------------------------ spawn rate por hora/día (JSON)
assert.ok(
  fs.existsSync(path.join(E.__root, 'js/config/spawnrate.json')),
  'js/config/spawnrate.json existe'
);
const scfg = E.spawnConfig();
assert.strictEqual(scfg.minSpawnRate, 0.1, 'mínimo (12:00) = 0.1/s');
assert.strictEqual(scfg.maxSpawnRate, 0.5, 'máximo (00:00, día 0) = 0.5/s');
assert.strictEqual(scfg.maxSpawnRateCap, 4, 'tope del máximo = 4/s');
assert.strictEqual(scfg.dailyMaxIncrease, 1, 'el máximo sube +1 por día');
assert.strictEqual(scfg.enemyHpGrowthPerDay, 0.05, 'vida enemiga +5% por día');
assert.strictEqual(scfg.walkerHp, 85, 'walker = 85 hp al empezar');
assert.strictEqual(scfg.flyerHp, 60, 'flyer = 60 hp al empezar');

game.day = 0;
game.setTime(0);
assert.ok(Math.abs(game.enemySpawnRate() - 0.5) < 1e-9, '00:00 → 0.5/s');
game.setTime(12);
assert.ok(Math.abs(game.enemySpawnRate() - 0.1) < 1e-9, '12:00 → 0.1/s');
game.setTime(6);
assert.ok(Math.abs(game.enemySpawnRate() - 0.3) < 1e-9, '06:00 → 0.3/s (intermedio)');

// el máximo crece +1 cada día y se topa en 4
game.setTime(0);
game.day = 3;
assert.ok(Math.abs(game.enemySpawnRate() - 3.5) < 1e-9, 'día 3 → 3.5/s');
game.day = 10;
assert.ok(Math.abs(game.enemySpawnRate() - 4) < 1e-9, 'día 10 → tope 4/s');

// vida de enemigos: base por tipo +5% compuesto por día, aplicada al nacer
game.day = 0;
assert.ok(Math.abs(game.enemyHp('walker') - 85) < 1e-9, 'día 0 → walker 85 hp');
assert.ok(Math.abs(game.enemyHp('flyer') - 60) < 1e-9, 'día 0 → flyer 60 hp');
game.day = 2;
assert.ok(
  Math.abs(game.enemyHp('walker') - 85 * 1.05 * 1.05) < 1e-6,
  'día 2 → +5% compuesto'
);
game.spawnEnemy();
const newborn = game.entities[game.entities.length - 1];
assert.ok(newborn instanceof E.Enemy, 'spawnEnemy añade un enemigo');
assert.ok(
  Math.abs(newborn.maxHp - game.enemyHp(newborn.type)) < 1e-6,
  `spawnEnemy aplica la vida del día (${newborn.type} → ${newborn.maxHp})`
);
game.day = 0;

// la medianoche natural (reloj dando la vuelta) incrementa el día
game.setTime(23.9999);
const dayBefore = game.day;
game.update(1 / 60);
assert.strictEqual(game.day, dayBefore + 1, 'vuelta de medianoche → día+1');

// bloques: vida ×3 (120 → 360)
assert.strictEqual(new E.Block(32, 32).maxHp, 360, 'bloque con 360 hp');

console.log('OK engine-headless\n');
