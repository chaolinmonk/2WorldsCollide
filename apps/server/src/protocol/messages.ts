/**
 * Protocolo WebSocket (socket.io) — fuente única de tipos.
 *
 * Cliente → Servidor:
 *   join           { room }
 *   input          { seq, keys: string[], buttons: number[], mouse: {x,y} }
 *                  - mouse en coordenadas de MUNDO (el cliente calcula con SU
 *                    cámara/zoom): el apunte no depende de la cámara servidor.
 *   weaponCreate   { weaponId, name }        (id propuesto = max+1 del dueño)
 *   weaponEdit     { weaponId, slots: (string|null)[], upgradeSlots: (string|null)[] }
 *   weaponEquip    { weaponId }
 *   weaponSelect   { weaponId: number|null }  (arma seleccionada para editar)
 *   spawnToggle    { enabled }
 *   setTime        { h, running?: boolean }
 *   setFriendlyFire { enabled }        (toggle fuego amigo del debug)
 *
 * Servidor → Cliente:
 *   joined         JoinedMessage  (unicast al que entra)
 *   snapshot       SnapshotMessage (broadcast por sala, 20 Hz)
 *   weaponState    WeaponStateMessage (unicast al dueño)
 *   event          RoomEvent (también viaja DENTRO de snapshot.events)
 *   error          { message }
 */

export interface JoinedMessage {
  playerId: string; // socket.id del jugador (identidad de conexión)
  entityId: number; // id numérico de SU Player en la simulación
  spawn: { x: number; y: number };
  tickRate: number; // 60
  snapshotRate: number; // 20
  world: { width: number; height: number; worldHeight: number };
  weaponState: WeaponStateMessage | null;
}

export interface InputMessage {
  seq: number;
  keys: string[]; // e.code: 'KeyA', 'Space'...
  buttons: number[]; // 0 izq, 1 medio, 2 der
  mouse: { x: number; y: number }; // coordenadas de MUNDO
}

export interface PlayerSnap {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  aimAngle: number;
  facing: number;
  flash: number;
  onGround: boolean;
  weaponId: number | null;
}

export interface EnemySnap {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  type: string; // 'walker' | 'flyer'
  facing: number;
  color: string;
  canShoot: boolean;
}

export interface BulletSnap {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  w: number;
  h: number;
  color: string;
  shape: string; // 'circle' | 'square'
  owner: string; // 'player' | 'enemy'
}

export interface BlockSnap {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  hp: number;
  maxHp: number;
  color: string;
  static: boolean;
}

export interface SnapshotMessage {
  tick: number;
  t: number; // Date.now() del servidor (reloj de interpolación)
  players: PlayerSnap[];
  enemies: EnemySnap[];
  bullets: BulletSnap[];
  blocks: BlockSnap[];
  /** true = `blocks` es la lista completa (keyframe). false/omitido = delta. */
  blocksFull?: boolean;
  /** ids de bloques eliminados (solo cuando blocksFull es false). */
  blocksRemoved?: number[];
  score: number;
  timeOfDay: number;
  day: number; // días transcurridos (crece el spawn rate y la vida enemiga)
  timeRunning: boolean;
  spawnEnemiesEnabled: boolean;
  friendlyFire: boolean;
  anchorId: number | null;
  events: RoomEvent[];
}

export type RoomEvent =
  | { type: 'floater'; x: number; y: number; amount: number; kind: string }
  | { type: 'playerJoined'; entityId: number }
  | { type: 'playerLeft'; entityId: number }
  | { type: 'playerDied'; entityId: number }
  | { type: 'playerRespawned'; entityId: number; x: number; y: number };

export interface WeaponStateMessage {
  reason: 'join' | 'ack';
  entityId: number; // dueño
  selectedWeaponId: number | null;
  weapons: Array<{
    id: number;
    name: string;
    icon: number;
    equipped: boolean;
    slots: Array<string | null>; // ids de ARSENAL_BY_ID (o null)
    upgradeSlots: Array<string | null>;
  }>;
}
