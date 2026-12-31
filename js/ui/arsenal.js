/**
 * Arsenal: catalogo de la biblioteca (municiones y mejoras).
 *
 * Las definiciones de balas, behaviours y upgrades se cargan desde JSON
 * separados (reutilizables / editables sin tocar codigo):
 *   - js/ui/balas.json
 *   - js/ui/behaviours.json
 *   - js/ui/upgrades.json
 *
 * La municion es COMPOSICIONAL: los slots del arma se leen en orden como
 * una secuencia SECUENCIAL, y todo modificador va ANTES de la bala que
 * configura.
 */

function loadJsonSync(url) {
  try {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url, false); // sync (ok para archivos locales pequenos)
    xhr.send(null);
    if ((xhr.status >= 200 && xhr.status < 300) || (xhr.status === 0 && xhr.responseText)) {
      return JSON.parse(xhr.responseText);
    }
    console.warn('[arsenal] No se pudo cargar JSON:', url, 'status:', xhr.status);
  } catch (e) {
    console.warn('[arsenal] No se pudo cargar JSON:', url, e);
  }
  return null;
}

function nearestEnemyFrom(game, x, y) {
  let best = null;
  let bestD = Infinity;
  for (const e of game.entities) {
    if (!(e instanceof Enemy) || !e.alive) continue;
    const d = Math.hypot(e.x - x, e.y - y);
    if (d < bestD) {
      bestD = d;
      best = e;
    }
  }
  return best;
}

function buildBehaviour(spec) {
  if (!spec) return null;
  switch (spec.type) {
    case 'straight':
      return new Straight();
    case 'seek':
      if (spec.target === 'nearestEnemy') {
        return new Seek((game, self) => nearestEnemyFrom(game, self.x, self.y));
      }
      return new Seek((g, self) => (g.primaryTarget ? g.primaryTarget(self) : g.player));
    case 'gravityHoming':
      if (spec.target === 'nearestEnemy') {
        return new GravityHoming(
          (game, self) => nearestEnemyFrom(game, self.x, self.y),
          { range: spec.range ?? 350, strength: spec.strength ?? 2200 }
        );
      }
      return new GravityHoming(
        (g, self) => (g.primaryTarget ? g.primaryTarget(self) : g.player),
        { range: spec.range ?? 350, strength: spec.strength ?? 2200 }
      );
    case 'gravity':
      return new Gravity({ gravity: spec.gravity });
    case 'orbit':
      return new Orbit(spec.x ?? null, spec.y ?? null, {
        radius: spec.radius,
        speed: spec.speed,
        spiral: !!spec.spiral
      });
    case 'wave': {
      const base = buildBehaviour(spec.base || { type: 'straight' });
      return new Wave(base, {
        amplitude: spec.amplitude ?? 30,
        wavelength: spec.wavelength ?? 60
      });
    }
    default:
      console.warn('[arsenal] Behaviour type desconocido:', spec.type);
      return new Straight();
  }
}

function behaviourFactory(spec) {
  return () => buildBehaviour(spec);
}

function hydrateBehaviours(items) {
  return (items || []).map((item) => {
    if (item.kind !== 'behaviour') return item;
    const spec = item.behaviour || { type: 'straight' };
    return {
      ...item,
      create: behaviourFactory(spec)
    };
  });
}

function resolveBehaviourSpec(item, behaviourById) {
  if (!item) return null;
  if (item.behaviour && typeof item.behaviour === 'object') return item.behaviour;
  if (typeof item.behaviour === 'string' && behaviourById) {
    const ref = behaviourById.get(item.behaviour);
    if (ref && ref.behaviour) return ref.behaviour;
  }
  if (item.behaviourId && behaviourById) {
    const ref = behaviourById.get(item.behaviourId);
    if (ref && ref.behaviour) return ref.behaviour;
  }
  return null;
}

function hydrateBullets(items, behaviourById) {
  return (items || []).map((item) => {
    if (item.kind !== 'bullet') return item;
    const spec = resolveBehaviourSpec(item, behaviourById);
    if (!spec) return item;
    return {
      ...item,
      // Personalidad por defecto de la bala (puede ser sobreescrita por un behaviour en la secuencia)
      defaultBehaviour: { create: behaviourFactory(spec), spec }
    };
  });
}

// Cargar datos desde JSON (editables sin tocar codigo)
// (mantener en sync con js/ui/balas.json: "damage" por item + property Mining)
const _DEFAULT_AMMO = [
  { id: 'bala', kind: 'bullet', name: 'Bala (la municion base del arma) — dano 40', icon: '●', props: { damage: 40 }, timeCost: 10 },
  { id: 'pared_veloz', kind: 'bullet', name: 'Pared: 5 balas redondas r20, pen 20, solidas y veloces — dano 35', icon: 'PV', props: { formation: 'wall', damage: 35, bulletPenetration: 20, isSolid: true, speed: 300, w: 40, h: 40 }, timeCost: 100 },
  { id: 'Laser', kind: 'bullet', name: 'Laser: Literalmente bala muy rapida y dura poco — dano 50', icon: 'LA', props: { shape: 'square', damage: 50, bulletPenetration: 20, isSolid: true, speed: 3000, w: 100, h: 10, lifetime: 100 }, timeCost: 100 },
  { id: 'pared', kind: 'bullet', name: 'Pared: 5 balas redondas r20, pen 20, solidas y estaticas — dano 30', icon: 'PD', props: { formation: 'wall', damage: 30, bulletPenetration: 20, isSolid: true, speed: 0, w: 40, h: 40 }, timeCost: 100 },
  { id: 'melee', kind: 'bullet', name: 'Melee: cuadrado 20x20 a 300px/s (lifetime 200ms) — dano 45', icon: 'ML', props: { shape: 'square', damage: 45, w: 20, h: 20, speed: 300, lifetime: 200 }, timeCost: 10 },
  { id: 'bala-homing', kind: 'bullet', name: 'Bala con homing gravitacional (personalidad propia) — dano 40', icon: 'H●', props: { w: 20, h: 20, damage: 40, speed: 400, lifetime: 2000 }, timeCost: 10, behaviourId: 'gravity-homing' },
  { id: 'bala_rebote', kind: 'bullet', name: 'Bala rebote: rebota en bloques y bordes (bouncy) — dano 35', icon: 'RB', props: { damage: 35, bouncy: true, bouncynessRatio: 0.8, lifetime: 3000 }, timeCost: 15 },
  { id: 'mining', kind: 'property', name: 'Mining: la munitura rompe y empuja bloques (sin el, no los toca)', icon: 'M', props: { Mining: true }, timeCost: 0 },
  { id: 'trig-contact', kind: 'trigger', name: 'Trigger: contacto (al chocar)', icon: 'CT', type: 'contact', timeCost: 0 },
  { id: 'timer100', kind: 'trigger', name: 'Trigger: temporizador 0.1s (recarga +50%)', icon: '100', type: 'timer', time: 0.1, cooldownMod: { op: 'mul', value: 1.5 }, timeCost: 0 },
  { id: 'timer300', kind: 'trigger', name: 'Trigger: temporizador 0.3s (recarga +20%)', icon: '300', type: 'timer', time: 0.3, cooldownMod: { op: 'mul', value: 1.2 }, timeCost: 0 },
  { id: 'timer600', kind: 'trigger', name: 'Trigger: temporizador 0.6s (recarga -20%)', icon: '600', type: 'timer', time: 0.6, cooldownMod: { op: 'mul', value: 0.8 }, timeCost: 0 },
  { id: 'timer1k', kind: 'trigger', name: 'Trigger: temporizador 1s (recarga -50%)', icon: '1K', type: 'timer', time: 1, cooldownMod: { op: 'mul', value: 0.5 }, timeCost: 0 },
  { id: 'multi2', kind: 'multi', name: 'Multiplicar x2 balas (180°)', icon: 'x2', count: 2, spread: 180, timeCost: 30 },
  { id: 'multi3', kind: 'multi', name: 'Multiplicar x3 balas (180°)', icon: 'x3', count: 3, spread: 180, timeCost: 30 },
  { id: 'multi5', kind: 'multi', name: 'Multiplicar x5 balas (180°)', icon: 'x5', count: 5, spread: 180, timeCost: 30 },
  { id: 'multi9', kind: 'multi', name: 'Multiplicar x9 balas (180°)', icon: 'x9', count: 9, spread: 180, timeCost: 30 },
  { id: 'multi4-360', kind: 'multi', name: 'Multiplicar x4 balas (360° anillo)', icon: 'O4', count: 4, spread: 360, timeCost: 30 },
  { id: 'multi8-360', kind: 'multi', name: 'Multiplicar x8 balas (360° anillo)', icon: 'O8', count: 8, spread: 360, timeCost: 30 },
  { id: 'multi3-90', kind: 'multi', name: 'Multiplicar x3 balas (90° cono)', icon: 'c3', count: 3, spread: 90, timeCost: 30 }
];
const _DEFAULT_UPGRADES = [
  { id: 'ms1', kind: 'upgrade', name: '+1 proyectil por disparo', icon: '+1', modifiers: [{ stat: 'multishot', op: 'add', value: 1 }] },
  { id: 'ms2', kind: 'upgrade', name: '+2 proyectiles por disparo', icon: '+2', modifiers: [{ stat: 'multishot', op: 'add', value: 2 }] },
  { id: 'cd8', kind: 'upgrade', name: '-20% enfriamiento de disparo', icon: 'C8', modifiers: [{ stat: 'fireCooldown', op: 'mul', value: 0.8 }] },
  { id: 'cd5', kind: 'upgrade', name: '-50% enfriamiento de disparo', icon: 'C5', modifiers: [{ stat: 'fireCooldown', op: 'mul', value: 0.5 }] },
  { id: 'bs5', kind: 'upgrade', name: '+50% velocidad de bala', icon: 'B5', modifiers: [{ stat: 'bulletSpeed', op: 'mul', value: 1.5 }] },
  { id: 'bs2', kind: 'upgrade', name: '+100% velocidad de bala', icon: 'B2', modifiers: [{ stat: 'bulletSpeed', op: 'mul', value: 2 }] }
];
const _DEFAULT_BEHAVIOURS = [
  { id: 'zigzag', kind: 'behaviour', name: 'Zigzag: onda perpendicular suave', icon: 'ZG', behaviour: { type: 'wave', base: { type: 'straight' }, amplitude: 30, wavelength: 60 } },
  { id: 'wave50', kind: 'behaviour', name: 'Onda fuerte: amplitud 50px, onda 20px', icon: 'WD', behaviour: { type: 'wave', base: { type: 'straight' }, amplitude: 50, wavelength: 20 } },
  { id: 'homing', kind: 'behaviour', name: 'Persecucion (homing): va al enemigo mas cercano', icon: 'HM', behaviour: { type: 'seek', target: 'nearestEnemy' } },
  { id: 'gravity-homing', kind: 'behaviour', name: 'Homing gravitacional (hoyo negro): atraccion suave, mas fuerte de cerca', icon: 'GH', behaviour: { type: 'gravityHoming', target: 'nearestEnemy', range: 350, strength: 2200 } },
  { id: 'orbitb', kind: 'behaviour', name: 'Orbita en espiral desde el disparo', icon: 'OR', behaviour: { type: 'orbit', x: null, y: null, spiral: true } },
  { id: 'zigzag-homing', kind: 'behaviour', name: 'Homing zigzagueante', icon: 'ZH', behaviour: { type: 'wave', base: { type: 'seek', target: 'nearestEnemy' }, amplitude: 40, wavelength: 50 } },
  { id: 'gravity', kind: 'behaviour', name: 'Gravedad: cae como el jugador (arco balistico)', icon: 'GV', behaviour: { type: 'gravity' } }
];

const _rawBehaviours = loadJsonSync('js/ui/behaviours.json') || _DEFAULT_BEHAVIOURS;
const ARSENAL_BEHAVIOURS = hydrateBehaviours(_rawBehaviours);
const _behaviourById = new Map(_rawBehaviours.map((b) => [b.id, b]));
const ARSENAL_AMMO = hydrateBullets(loadJsonSync('js/ui/balas.json') || _DEFAULT_AMMO, _behaviourById);
const ARSENAL_UPGRADES = loadJsonSync('js/ui/upgrades.json') || _DEFAULT_UPGRADES;

// Biblioteca completa (lo que se muestra en la columna derecha).
const ARSENAL_ITEMS = [
  ...ARSENAL_BEHAVIOURS,
  ...ARSENAL_AMMO,
  ...ARSENAL_UPGRADES
];

// Indice rapido por id.
const ARSENAL_BY_ID = new Map(ARSENAL_ITEMS.map((item) => [item.id, item]));
