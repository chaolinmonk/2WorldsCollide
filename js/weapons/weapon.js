/**
 * Weapon: motor de armas.
 *
 * - Lee sus stats del StatManager del juego (cambian en vivo con items):
 *     fireCooldown -> segundos entre disparos
 *     multishot    -> numero de balas por disparo (repartidas en 180°)
 *     bulletSpeed  -> velocidad de las balas
 * - `slots` (WEAPON_SLOTS casillas) contienen la secuencia composicional
 *   que arma el jugador en la UI del inventario. El sistema es
 *   SECUENCIAL: se lee de izquierda a derecha y TODO modificador va
 *   ANTES de la bala que configura:
 *
 *     [behaviour] [xN] [trigger] -> bala -> [behaviour] [xN] [trigger] -> bala -> ...
 *
 *   Regla uniforme: behaviour, xN y trigger se acumulan y aplican a la
 *   PRÓXIMA bala de la secuencia; si no hay bala detrás, a la última.
 *   Cada bala cierra un eslabón (stage) con todo lo acumulado.
 *
 *   Un behavior va ANTES de la bala que configura (o al final → la última).
 *   Cada bala (incluidas PD/ML, que son balas con props) cierra una
 *   etapa de la cadena.
 *
 *   Un eslabón sin trigger después = sus balas son simples (fin de la cadena).
 *   Si el eslabón tiene trigger, este lanza las balas del eslabón siguiente
 *   (cadena anidada).
 *
 *   Las mejoras (kind 'upgrade') NO van en la secuencia: viven en
 *   `upgradeSlots` (UPGRADE_SLOTS casillas aparte) y se recolectan como
 *   upgradeMods con source = weapon; solo aplican mientras el arma está
 *   equipada (ver Game.equipWeapon / Game.refreshWeapon). También se
 *   recolecta el cooldownMod de los triggers temporizador de la secuencia.
 *
 *   Cada item de la secuencia tiene un timeCost (en ms) que se acumula
 *   antes de que el arma pueda volver a disparar. Los valores por defecto:
 *   - bala: 10ms, xN: 30ms, behaviour: 0ms, trigger: 0ms,
 *   - pared: 100ms, melee: 10ms.
 *
 *   Además, coolDownReduction (en ms) permite reducir el cooldown final,
 *   con un mínimo de 5ms siempre.
 *
 * - Weapon.combine(a, b) fusiona dos armas (secuencial: ambas cadenas).
 */

// Nº de slots de la secuencia por arma (fila superior de la UI).
// La UI muestra 6 por fila; si hay más, crea filas debajo con scroll.
const WEAPON_SLOTS = 12;
// Nº de slots de MEJORAS por arma: fila aparte (solo kind 'upgrade'),
// fuera de la secuencia.
const UPGRADE_SLOTS = 6;
// Ítem 'bala' canónico. Lo usa el arsenal (biblioteca) y es el que
// lleva toda arma nueva en su slot 0: SIN 'bala' el arma no dispara.
// Pared y Melee también son balas (kind 'bullet' con props).
const BALA_ITEM = {
  id: 'bala',
  kind: 'bullet',
  name: 'Bala (la munición base del arma)',
  icon: '●',
  // Daño a jugadores/criaturas (js/combat.js: DEFAULT_BULLET_DAMAGE)
  props: { damage: 40 }
};

class Weapon {
  constructor(options = {}) {
    // id explícito en multijugador (el cliente propone el id del arma);
    // sin opciones.id se usa el contador global (single-player)
    this.id = options.id ?? weaponIdCounter++;
    // Jugador DUEÑO de esta arma (multijugador: sus stats mandan al disparar)
    this.ownerPlayer = options.ownerPlayer ?? null;
    this.name = options.name ?? 'Pistola';
    this.icon = options.icon ?? 1; // número 1-9 que se muestra en la UI
    this.cooldownStat = options.cooldownStat ?? 'fireCooldown';
    this.multishotStat = options.multishotStat ?? 'multishot';
    this.speedStat = options.speedStat ?? 'bulletSpeed';
    this.slots = options.slots ?? null; // array de WEAPON_SLOTS items o null (arma sin UI)
    this.upgradeSlots = options.upgradeSlots ?? new Array(UPGRADE_SLOTS).fill(null); // mejoras aparte de la secuencia
    this.triggers = options.triggers ?? [];
    this.cooldown = 0; // iniciar en 0 para que ready sea true al nacer
    this.lastFireTime = 0; // tiempo ms del último disparo
    this.coolDownReduction = 0; // reducción de coolDown en ms (empieza en 0)
    this.timeCosts = []; // timeCosts acumulados por slot (en ms)
    this.upgradeMods = [];
    this.chainSummary = ''; // resumen legible de la secuencia (HUD)
    this.bulletBehaviour = null; // factory del behaviour de las balas
    this.bulletProps = null;     // props de la 1ª bala (melee, pared...)
    // Sin 'bala' en los slots el arma NO dispara (se recalcula en
    // syncFromSlots; las armas sin UI —solo triggers— sí pueden disparar)
    this.hasBullet = true;

    if (this.slots) this.syncFromSlots();
  }

  /** Source única de los modificadores de esta arma en el StatManager. */
  get statSource() {
    return 'weapon-' + this.id;
  }

  /**
   * Interpreta los slots como secuencia SECUENCIAL de izquierda a derecha.
   */
  syncFromSlots() {
    if (!this.slots) return;

    // 1) Recorrido secuencial acumulativo
    const stages = [];
    let pendBehaviour = null; // behaviour → próxima 'bala'
    let pendProps = [];       // items 'property' → próxima 'bala'
    let pendTrigger = null;   // { item: triggerSlot, count: undefined, spread?: number } o null
    let pendCount = null;     // ×N suelto (para cuando no hay trigger inmediato)
    let pendSpread = null;    // spread (grados) del ×N suelto
    let lastGroup = null;     // último grupo trigger colocado
    const slotTimeCosts = []; // timeCosts acumulados por slot (en ms)

    // Consume el trigger/×N pendiente en un stage, creando/actualizando group
    const consume = (stage) => {
      if (!pendTrigger) { 
        // Sin trigger: el ×N suelto se interpreta como multiplicador de disparo de la etapa
        if (pendCount != null) {
          stage.shotCount = (stage.shotCount || 1) * pendCount;
          if (pendSpread != null) stage.spread = pendSpread;
        }
        pendCount = null; 
        pendSpread = null;
        return; 
      }
      const c = (pendTrigger.count !== undefined ? pendTrigger.count : pendCount) ?? 1;
      const spread = (pendTrigger.spread !== undefined ? pendTrigger.spread : pendSpread) ?? 180;
      if (stage.triggers.length > 0) {
        stage.triggers[stage.triggers.length - 1].count = c;
        stage.triggers[stage.triggers.length - 1].spread = spread;
      } else {
        stage.triggers.push({ item: pendTrigger.item, count: c, spread });
      }
      lastGroup = stage.triggers[stage.triggers.length - 1];
      pendTrigger = null;
      pendCount = null;
      pendSpread = null;
    };

    for (const item of this.slots) {
      if (!item) continue;

      // Coste de tiempo del slot (ms). Preferir el valor definido en el item.
      const defaultCost =
        item.kind === 'multi' ? 30 :
        item.kind === 'bullet' ? (item.timeCost ?? 10) :
        0;
      slotTimeCosts.push(item.timeCost ?? defaultCost);

      if (item.kind === 'behaviour') {
        pendBehaviour = item; // se aplica a la próxima 'bala'
      } else if (item.kind === 'property') {
        pendProps.push(item); // se acumulan hasta la próxima 'bala'
      } else if (item.kind === 'trigger') {
        // Estándarizar a {item, count: undefined} para que el xN pueda pegarse después
        pendTrigger = { item: item, count: undefined };
        lastGroup = null;
            } else if (item.kind === 'multi') {
        // xN: si hay trigger pendiente sin count asignado, pegarlo a el;
        // si hay ultimo group sin count, actualizar su count;
        // otherwise, guardar pendiente para la proxima bala.
        const spread = item.spread ?? 180;
        if (pendTrigger && pendTrigger.count === undefined) {
          pendTrigger.count = item.count;
          pendTrigger.spread = spread;
        } else if (lastGroup && lastGroup.count === undefined) {
          lastGroup.count = item.count;
          lastGroup.spread = spread;
        } else {
          pendCount = item.count;
          pendSpread = spread;
        }
      } else if (item.kind === 'bullet') {
        // La bala cierra el eslabón: consumir trigger/×N pendientes en la etapa actual
        if (stages.length === 0 && pendTrigger) {
          // Hueco inicial: el trigger pertenece a esta primera bala
          const ownProps = item.props ? [{ props: item.props }] : [];
          const allProps = [...pendProps, ...ownProps];
          const ccount = (pendTrigger.count !== undefined ? pendTrigger.count : pendCount) ?? 1;
          const cspread = (pendTrigger.spread !== undefined ? pendTrigger.spread : pendSpread) ?? 180;
          const stage = {
            triggers: [{ item: pendTrigger.item, count: ccount, spread: cspread }],
            behaviour: pendBehaviour || item.defaultBehaviour || null,
            bulletIcon: item.icon || '●',
            shotCount: 1,
            spread: 180,
            props: allProps.length
              ? Object.assign({}, ...allProps.map((p) => p.props))
              : null,
            propIcons: pendProps.map((p) => p.icon)
          };
          stages.push(stage);
          pendTrigger = null;
          pendCount = null;
          pendSpread = null;
          lastGroup = null;
          continue;
        }
        if (stages.length > 0) {
          consume(stages[stages.length - 1]);
          // El trigger consumido pertenece a la etapa ANTERIOR; no debe
          // filtrarse a la nueva etapa que estamos creando.
          lastGroup = null;
        }

        // ×N suelto sin trigger antes de esta bala => multiplica disparo de esta etapa
        let shotCount = 1;
        let shotSpread = 180;
        if (pendCount != null) { shotCount = pendCount; pendCount = null; }
        if (pendSpread != null) { shotSpread = pendSpread; pendSpread = null; }

        const ownProps = item.props ? [{ props: item.props }] : [];
        const allProps = [...pendProps, ...ownProps];
        const stage = {
          triggers: [],
          behaviour: pendBehaviour || item.defaultBehaviour || null,
          bulletIcon: item.icon || '●',
          shotCount: shotCount,
          spread: shotSpread,
          props: allProps.length
            ? Object.assign({}, ...allProps.map((p) => p.props))
            : null,
          propIcons: pendProps.map((p) => p.icon)
        };
        stages.push(stage);

        pendBehaviour = null;
        pendProps = [];
        pendTrigger = null;
        pendCount = null;
        lastGroup = null;
      }
      // 'upgrade' NO va en la secuencia: vive en upgradeSlots (paso 3)
    }

    // Trigger/behaviour al FINAL de la secuencia (sin bala detrás):
    // van al ÚLTIMO eslabón. Así [bala, CT], [bala, melee] o
    // [bala, zigzag] también funcionan.
    // Solo aplicar si hay al menos un eslabón creado.
    if (stages.length > 0 && (pendTrigger || pendBehaviour || pendProps.length)) {
      const last = stages[stages.length - 1];
      if (last) {
        if (pendTrigger) {
          const spread = (pendTrigger.spread !== undefined ? pendTrigger.spread : pendSpread) ?? 180;
          if (last.triggers.length > 0) {
            last.triggers[last.triggers.length - 1].count = pendCount ?? last.triggers[last.triggers.length - 1].count;
            last.triggers[last.triggers.length - 1].spread = spread;
          } else {
            last.triggers.push({ item: pendTrigger.item, count: pendCount ?? 1, spread });
          }
        }
        if (pendBehaviour) last.behaviour = pendBehaviour;
        if (pendProps.length) {
          last.props = Object.assign({}, last.props || {}, ...pendProps.map((p) => p.props));
          last.propIcons = [...(last.propIcons || []), ...pendProps.map((p) => p.icon)];
        }
      }
      // Sin ningún eslabón (arma sin 'bala') los modificadores se ignoran
    }

    // ¿Tiene 'bala'? Sin ella el arma no puede disparar
    this.hasBullet = stages.length > 0;

    // Almacenar los timeCosts para usar en el sistema de cooldown
    this.timeCosts = slotTimeCosts;

    // 2) Construir la cadena desde el final: los triggers de cada etapa
    //    lanzan las balas de la ETAPA SIGUIENTE (que llevan los triggers
    //    de esa etapa); si la siguiente no tiene trigger, son simples.
    let chain = []; // triggers que llevan las balas de la etapa i+1
    for (let i = stages.length - 1; i >= 0; i--) {
      const stage = stages[i];
      const next = stages[i + 1];
      chain = stage.triggers.map((g) => {
        const trigger = {
          type: g.item.type,
          count: g.count,
          spread: g.spread ?? 180,
          children: chain,
          behaviour: next && next.behaviour ? next.behaviour.create : null,
          props: next && next.props ? next.props : null
        };
        if (g.item.type === 'timer') trigger.time = g.item.time;
        return trigger;
      });
      // etapa sin triggers → chain = [] (sus balas spawn son simples)
    }
    this.triggers = chain; // lo que llevan las balas que dispara el arma

    // Behaviour y props de las balas que dispara el arma (la primera 'bala')
    const first = stages[0];
    this.bulletBehaviour = first && first.behaviour ? first.behaviour.create : null;
    this.bulletProps = first && first.props ? first.props : null;
    this.baseShotCount = (first && first.shotCount) || 1;
    this.baseShotSpread = (first && first.spread) ?? 180;

    // 3) Mejoras: SOLO de los slots de mejora aparte (upgradeSlots)
    //    + cooldown de los triggers temporizador de la secuencia
    this.upgradeMods = [];
    for (const item of this.upgradeSlots) {
      if (item && item.kind === 'upgrade') {
        for (const mod of item.modifiers) {
          this.upgradeMods.push({ ...mod, source: this.statSource });
        }
      }
    }
    for (const stage of stages) {
      for (const g of stage.triggers) {
        const mod = g.item.cooldownMod;
        if (mod) {
          this.upgradeMods.push({ stat: 'fireCooldown', ...mod, source: this.statSource });
        }
      }
    }

    // 4) Resumen legible de la secuencia para el HUD
    this.chainSummary = stages.length === 0
      ? '⚠ sin bala: no dispara'
      : stages
          .map((s) => {
            const tags = [];
            if (s.behaviour) tags.push(s.behaviour.icon);
            for (const ic of s.propIcons || []) tags.push(ic);
            const prefix = tags.length ? tags.join('+') + '+' : '';
            const bulletWord = s.bulletIcon === '●' ? 'bala' : s.bulletIcon;
            if (!s.triggers.length) return prefix + bulletWord;
            const labels = s.triggers.map((g) => {
              const label = g.item.type === 'timer' ? `temp ${g.item.time}s` : 'contacto';
              return `${label}×${g.count}`;
            });
            return `${prefix}${bulletWord}→${labels.join('+')}`;
          })
          .join(' ');
  }

  /** Calcula el tiempo total acumulado (en ms) que debe esperar el arma
   * antes de poder volver a disparar, basándose en los timeCosts de
   * cada slot en la secuencia (izquierda → derecha). */
  calculateTotalTime() {
    if (!this.slots || this.timeCosts.length === 0) return 0;
    let total = 0;
    for (const cost of this.timeCosts) {
      total += cost; // cada cost ya está en ms
    }
    return total;
  }

  /** Avanza el cooldown; llamar una vez por frame. */
  update(dt) {
    this.cooldown -= dt;
  }

  get ready() {
    return this.cooldown <= 0;
  }

  /**
   * Dispara `multishot` balas en abanico de 180° centrado en aimAngle.
   * @returns {boolean} true si disparó (false si aún está en cooldown)
   */
  fire(game, x, y, aimAngle) {
    // Regla: sin item 'bala' en los slots, el arma no dispara
    if (!this.hasBullet) return false;
    if (!this.ready) return false;

    // Stats del DUEÑO del arma (multijugador); en single-player ownerPlayer
    // es el único jugador y equivale a game.stats de siempre
    const stats = (this.ownerPlayer && this.ownerPlayer.stats) || game.stats;

    // Cooldown basado en la secuencia de slots (ms) + mínimo 5ms.
    // Se respeta también el fireCooldown del StatManager (segundos).
    const totalTimeMs = this.calculateTotalTime();
    const seqCooldownSec = Math.max(5, totalTimeMs - (this.coolDownReduction || 0)) / 1000;
    this.cooldown = Math.max(seqCooldownSec, stats.get(this.cooldownStat));

    const baseCount = Math.max(1, Math.round(stats.get(this.multishotStat)));
    const count = Math.max(1, baseCount * (this.baseShotCount || 1));
    const speed = stats.get(this.speedStat);
    const spreadDeg = this.baseShotSpread ?? 180;
    const angles = computeSpread(count, aimAngle, (spreadDeg * Math.PI) / 180);
    const grp = nextBulletGroup(); // el abanico: un solo grupo (no se pega)

    for (const angle of angles) {
      game.spawnProjectile(x, y, angle, {
        speed,
        triggers: this.triggers,
        spawnGroup: grp,
        // Dueño de la bala (fuego amigo: daña a otros jugadores, no a él)
        sourcePlayer: this.ownerPlayer || game.player || null,
        // Behaviour de la primera 'bala' de la secuencia (factory)
        behaviour: this.bulletBehaviour ? this.bulletBehaviour() : undefined,
        // Props de la primera 'bala' (melee, pared...): van al final,
        // así que mandan sobre speed/triggers por defecto
        ...(this.bulletProps || {})
      });
    }
    return true;
  }

  /**
   * Combina dos armas en una nueva: fusiona sus slots (o sus cadenas de
   * triggers si alguna no tiene UI). Las stats sigue aportándolas el
   * StatManager del juego.
   */
  static combine(a, b) {
    const weapon = new Weapon({
      name: `${a.name} + ${b.name}`,
      icon: a.icon,
      cooldownStat: a.cooldownStat,
      multishotStat: a.multishotStat,
      speedStat: a.speedStat
    });

    if (a.slots && b.slots) {
      const merged = [];
      for (const slot of [...a.slots, ...b.slots]) {
        if (slot && merged.length < WEAPON_SLOTS) merged.push(slot);
      }
      while (merged.length < WEAPON_SLOTS) merged.push(null);
      weapon.slots = merged;

      // Las mejoras también se fusionan (fila aparte)
      const mergedUp = [];
      for (const up of [...(a.upgradeSlots || []), ...(b.upgradeSlots || [])]) {
        if (up && mergedUp.length < UPGRADE_SLOTS) mergedUp.push(up);
      }
      while (mergedUp.length < UPGRADE_SLOTS) mergedUp.push(null);
      weapon.upgradeSlots = mergedUp;

      weapon.syncFromSlots();
    } else {
      weapon.triggers = [...a.triggers, ...b.triggers];
    }

    return weapon;
  }
}

/** Contador interno para ids únicos (sources de stat por arma). */
let weaponIdCounter = 0;
