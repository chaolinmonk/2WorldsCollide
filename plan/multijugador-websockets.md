# Plan: Multijugador con WebSockets (NestJS + Next.js)

> Rect Shooter — migración de single-player local a servidor autoritativo.
> Alcance v1 decidido: **todo el gameplay incluyendo inventario/armas**, optimizado para **2-4 jugadores**.
> Plan mode: este documento es solo planificación; nada de esto está implementado.

---

## 1. Veredicto de factibilidad — el motor ya es casi portable

Análisis de los 29 archivos `.js` bajo `js/`:

| Bloque | Estado en Node |
|---|---|
| `combat.js`, `entity.js`, `statManager.js`, 8 behaviours, `spread.js`, `weapon.js`, `bulletEngine.js`, `block.js` | ✅ **100% puro**, carga tal cual |
| `player.js`, `enemy.js`, `projectile.js` | ✅ `update()` puro; solo `draw(ctx)` toca canvas. Usan el singleton `SPRITES` |
| `game.js` | ✅ `update(dt)` puro. El constructor pide `canvas.getContext` y hace `controls.attach()` |
| `arsenal.js`, `spriteEngine.js`, `backgroundEngine.js`, `floatingText.js` | ⚠️ Cargan JSON/PNG con XHR síncrono + `new Image()` (con **fallbacks embebidos ya diseñados**) |
| `main.js`, `controls.js`, `loop.js`, `inventoryUI.js`, `debugUI.js` | ❌ Solo navegador (no se cargan en el servidor) |

**Solo hacen falta 5 shims, cero reescritura de lógica:**
1. `XMLHttpRequest` → shim con `fs.readFileSync` (el código ya acepta `status 0` y cae a fallback embebido).
2. `Image` → stub (`src`, `onload`, `onerror`); como `onload` nunca dispara, `ready=false` y el motor **ya degrada a rects/gradientes sin romper** (`spriteEngine.js:81`, `backgroundEngine.js:281`).
3. `window` / `document` / canvas falso (`{width, height, getContext: () => stub}`) para el constructor de `Game`.
4. `requestAnimationFrame` / `performance.now` → stepper manual con `dt` fijo (además hace la simulación **determinista**).
5. Paths relativos (`js/ui/*.json`, `assets/**`) resueltos contra la raíz del repo.

**Hallazgo clave (verificado con `vm.runInThisContext` en Node):** los scripts usan `class`/`const` top-level, que en Node **sí comparten scope global** entre evaluaciones consecutivas (igual que los `<script>` clásicos del navegador). Se pueden cargar **en el orden exacto de `index.html`** sin concatener ni convertir a módulos. `require()` NO funciona (aisla el scope).

**No determinismo:** `Math.random` (`combat.js:41`, `game.js:263-329`, `enemy.js:14`, `floatingText.js:41`) — aceptable; opcionalmente monkey-patch con PRNG sembrado por sala.

---

## 2. Arquitectura: server-authoritative con snapshots + interpolación

```
┌─ Cliente (Next.js) ─────────────┐      ┌─ Servidor (NestJS) ──────────────┐
│ Controls (teclado/ratón)        │      │ Gateway WebSocket (socket.io)    │
│   → envía solo INPUTS ──────────┼─────▶│ Room por partida (2-4 jug.)      │
│                                 │      │  ┌ Simulación (motor actual) ──┐  │
│ NetworkedGame (extiende Game)   │      │  │ Game.update(1/60) fijo      │  │
│  ← recibe SNAPSHOTS ◀───────────┼──────┼─▶│ Player lee input virtual     │  │
│  interpolación (render 60fps)   │      │  │ entity.id + broadcast       │  │
│  draw() del motor actual        │      │  └────────────┬───────────────┘  │
└─────────────────────────────────┘      │  snapshot 20-30 Hz → broadcast ──┘
                                         └──────────────────────────────────┘
```

- **Servidor simula** con el motor actual (`Game.update(dt)` a `dt` fijo = 1/60 s), nunca dibuja.
- **Cliente solo manda inputs** (estado de teclas + ratón) y **recibe snapshots** con posiciones/vida de TODAS las entidades (jugadores, enemigos, balas, bloques).
- **Cliente dibuja** reutilizando `Game.draw()` completo (fondo, sprites, HUD, flotantes) sobre un espejo del mundo interpolado entre los 2 últimos snapshots (retraso ~100 ms).

Por qué no autoridad del cliente: server-authoritative es el único modelo sin reconciliación de deriva/cheats y encaja exactamente con "el servidor posee todas las posiciones".

---

## 3. Estructura (monorepo mínimo, motor sin mover)

```
newGame/
├─ js/  assets/  index.html        ← motor ACTUAL, intacto (single source of truth)
├─ package.json                    ← workspaces: apps/*
├─ apps/
│  ├─ server/                      ← NestJS
│  │  ├─ src/engine/engineLoader.ts   ← carga js/** con vm + shims (orden de index.html)
│  │  ├─ src/gateway/game.gateway.ts  ← socket.io: join/input/weaponEdit → snapshot/event
│  │  ├─ src/room/room.ts             ← Game por partida + tick fijo + broadcast
│  │  └─ src/protocol/                ← tipos de mensajes (TS, fuente única)
│  └─ web/                         ← Next.js
│     └─ app/engine/[...path]/route.ts ← sirve js/** y assets/** desde la raíz (sin copias, OK Windows)
```

- El motor **no se mueve ni se duplica**: el servidor lo lee desde la raíz; Next.js lo sirve con un route handler estático.
- La lista de scripts (orden de `index.html`) se extrae a **una sola fuente** (p. ej. `engine/scripts.json`) consumida por el `index.html` estático (si se conserva) y por el loader del cliente.

---

## 4. Cambios mínimos al motor (todo lo demás queda igual)

1. **`Entity`**: `this.id = ++entityIdCounter` (contador de módulo) → clave de sincronización en snapshots.
2. **`Player`**: recibe su propia instancia de `Controls` (virtual). Cambio de 1 línea: `game.controls.keys` → `this.controls.keys`. En single-player `this.controls = game.controls` (comportamiento idéntico).
3. **`Game`**: aceptar canvas falso en servidor y no llamar `.attach()`; mantener `game.players = Map<id, Player>` además de `game.player` (referencia que ya usan behaviours y cámara).
4. **Multi-jugador**:
   - Behaviours `(g) => g.player` → `g.primaryTarget(entity)` (servidor: jugador vivo más cercano; cliente: el jugador local). Cambio localizado en `seek.js`/`orbit.js`/`spawnEnemy`.
   - Spawn de enemigos relativo a un jugador vivo (hoy usa la cámara del jugador único).
   - `onPlayerDeath()` deja de parar el loop global → **respawn/eliminación por jugador**.
   - Cámara: servidor actualiza con jugador ancla; cliente sigue **su** jugador (`updateCamera()` ya usa `this.player`).
5. **`Floaters`**: el servidor genera eventos `{x, y, amount, kind}`; el cliente los spawnnea localmente (la animación es del cliente).
6. **Armas/inventario (incluido en la v1)**: la edición de armas (`InventoryUI`, `Weapon.slots`, `refreshWeapon`, `StatManager`) pasa a ser **servidor-autoritativa**:
   - Mensajes `weaponEdit {weaponId, slots[]}`, `weaponEquip {weaponId}`, `weaponCreate {name}` → el servidor muta sus `Weapon`/`Stats` y emite el estado resultante al dueño (y opcionalmente a la sala si es relevante para UI).
   - El cliente mantiene una copia solo para pintar la UI (E); las mejoras aplicadas al disparar se deciden en el servidor.
   - JSONs editables (`balas.json`, `upgrades.json`, `behaviours.json`) se leen **también en el servidor** (mismo `loadJsonSync` con shim) → balance compartido sin duplicar.

**Nada de esto toca la lógica de combate, balas, behaviours ni los JSONs editables** — siguen exactamente como están.

---

## 5. Protocolo WebSocket (socket.io)

**Cliente → Servidor**
- `join {room}` → `joined {playerId, tickRate, snapshotRate, world:{width,height,worldHeight}}`
- `input {seq, keys: string[], mouse:{x,y} /*coordenadas de pantalla*/, buttons:number[]}` — se envía **en cada cambio** o a 30 Hz (con `seq` para orden); el servidor lo vuelca al `Controls` virtual del jugador. Ratón en pantalla: el servidor hace `screenToWorld` con **su** cámara (así la cámara/zoom del cliente no infieren en el apunte).
- `weaponCreate/weaponEdit/weaponEquip {…}` — ver §4.6.

**Servidor → Cliente**
- `snapshot {tick, t, players[], enemies[], bullets[], blocks[], score, timeOfDay, cameraAnchor}` — JSON versionado (fase 1; si late, MessagePack/binario en fase 6 sin tocar la lógica).
- `event[]` incremental: `{type:'floater'|'death'|'playerJoined'|'playerLeft'|'shootFx'|'weaponState', ...}` (efectos que no afectan la simulación van aquí, fuera de los snapshots).
- `weaponState {…}` de vuelta al dueño tras cada edición.

**Frecuencias**: **simulación 60 Hz fija, snapshots 20-30 Hz** (configurable). El cliente renderiza a 60 fps con `requestAnimationFrame` (el `GameLoop` actual sirve tal cual).

**Cliente**: buffer de 2 snapshots, renderiza en `serverTime − 100 ms`, interpola `x/y/angle` linealmente; `hp`, `alive`, `score`, `timeOfDay` se aplican de inmediato (sin interpolación).

---

## 6. Cliente Next.js

- Página con `<canvas id="game">` (reusa `style.css`/`ui.css`).
- Loader que inyecta los `<script>` **en el orden exacto de `index.html`** desde la lista fuente única. `class`/`const` comparten scope global en scripts clásicos → idéntico al navegador.
- **`NetworkedGame extends Game`**: reutiliza constructor, `draw()`, HUD, fondo, flotantes, preview de bloques; **sobrescribe `update(dt)`** por: aplicar interpolación de snapshots + `sprite.update(dt)` + `floaters.update(dt)` + `background.update(dt)` + `timeOfDay`. Los controles locales siguen vivos solo para crosshair y envío de inputs.
- Balas/enemigos **no se simulan localmente**: se dibujan desde el snapshot (sin colisiones locales).
- UI de inventario (E): se reutiliza `InventoryUI` apuntando a la copia local; las ediciones se envían al servidor y el `weaponState` de vuelta reconcilia.

---

## 7. Fases de implementación (verificación en cada una)

| # | Fase | Entregable / verificación |
|---|---|---|
| **0** | Scaffold monorepo: `package.json` workspaces, `apps/server` (NestJS + socket.io), `apps/web` (Next.js), lista fuente de scripts | `npm run dev` arranca ambos |
| **1** | `engineLoader.ts` (vm + shims XHR/Image/window/canvas + paths) | Test Node: crear `Game` headless y correr `update(1/60)` × 600 ticks sin errores → **el motor simula en el servidor** |
| **2** | Protocolo + Room + tick fijo + `entity.id` + input virtual + snapshot | Test: 2 clientes fake (ws) ven las mismas posiciones que la sim del servidor |
| **3** | Adaptación multi-jugador (players map, target por entidad, respawn, spawn relativo, cámara ancla) | 2 jugadores en la misma sala ven/bloquean/disparan juntos |
| **4** | Next.js: loader de scripts, `NetworkedGame` + interpolación, envío de inputs | Jugable en 2 pestañas con movimiento suave, sin rubber-banding apreciable |
| **5** | **Sincronización de armas/inventario** (mensajes weaponEdit/Equip/Create + `weaponState`), eventos (flotantes, muertes), desconexiones | Editar un arma en un cliente afecta a SU disparo en el servidor; re-validar `testCombat.js` / `testIntegration.js` |
| **6** (opcional) | Predicción de input propio + balas propias; snapshots binarios/MessagePack; PRNG sembrado | Latencia percibida ~0 al disparar |

---

## 8. Riesgos / decisiones abiertas

1. **`Math.random` en el servidor** (spawn, `rollDamage`): aceptable; PRNG sembrado por sala solo si se quiere determinismo (fase 6).
2. **Contadores globales** (`bulletGroupCounter`, `weaponIdCounter`): globales por proceso — siguen únicos; reiniciarlos por sala es trivial si se desea.
3. **Ventana de interpolación** = 100 ms (2 snapshots a 20 Hz): más suave = más retraso; dial ajustable.
4. **Latencia al disparar**: v1 se siente con ~RTT; fase 6 lo elimina con predicción.
5. **Coordinación de edición de armas**: por ahora solo el dueño edita su arma (sin conflictos multi-editor). Si en el futuro se permite ver el inventario ajeno, añadir `weaponState` broadcast a la sala.
6. **`file://` y JSONs**: el juego se servirá desde Next/NestJS (http), así que el problema XHR de `file://` desaparece; los JSONs siguen siendo editables a mano (cuidado con trailing commas → el shim server-side debe tolerar falla y caer al fallback embebido, como ya hace el código).

---

## 9. Referencia de archivos relevantes

- `index.html` — orden de scripts (fuente del loader).
- `js/main.js` — entrypoint actual (no se porta; lo sustituye el loader del cliente).
- `js/game.js` — `update(dt)` (líneas 341-401) = simulación del servidor; `draw()` (479-662) = render del cliente.
- `js/controls.js` — estado de input a replicar como `Controls` virtual por jugador.
- `js/entity.js` — añadir `id`; `prevX/prevY` ya existen para interpolación/bloqueo.
- `js/bullets/bulletEngine.js` — colisiones centralizadas, corre server-side tal cual.
- `js/weapons/weapon.js` — armas/stats, ahora servidor-autoritativo (§4.6). **`weapon.js.new` es WIP del usuario: NO referenciar.**
- `js/ui/arsenal.js` — `loadJsonSync` (shim XHR) + JSONs de armas compartidos cliente/servidor.
- `js/loop.js` — se usa en el cliente; el servidor hace stepper propio.
- `C:\Users\diego\AppData\Local\Temp\opencode\testCombat.js` / `testIntegration.js` — pruebas existentes para re-validar tras cada fase.
