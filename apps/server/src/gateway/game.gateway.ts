/**
 * GameGateway: puente socket.io ↔ RoomManager.
 *
 * - join        → añade el jugador a la sala y responde `joined`
 *                 (incluye weaponState inicial) + evento playerJoined al resto
 * - input       → se vuelca al Controls virtual del jugador
 * - weapon*     → mutan el arsenal del DUEÑO y responden `weaponState`
 * - snapshots   → broadcast por sala (20 Hz) vía Room.onBroadcast
 * - disconnect  → retira al jugador (evento playerLeft) y destruye salas vacías
 */
import { Inject, OnModuleDestroy } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  OnGatewayDisconnect,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { MAX_PLAYERS, Room } from '../room/room';
import { RoomManager } from '../room/room-manager';

@WebSocketGateway({ cors: { origin: '*' } })
export class GameGateway
  implements OnGatewayConnection, OnGatewayDisconnect, OnModuleDestroy
{
  @WebSocketServer() server!: Server;

  private socketRooms = new Map<string, string>(); // socketId -> roomId

  // @Inject explícito: tsx/esbuild no emite emitDecoratorMetadata
  constructor(@Inject(RoomManager) private readonly rooms: RoomManager) {
    // Lazy: this.server se asigna tras inicializar el gateway
    this.rooms.setEmitter((roomId, msg) => {
      if (this.server) this.server.to(roomId).emit('snapshot', msg);
    });
  }

  private roomOf(socket: Socket): Room | null {
    const roomId = this.socketRooms.get(socket.id);
    return roomId ? this.rooms.get(roomId) : null;
  }

  // ------------------------------------------------------------ conexión

  handleConnection(_socket: Socket) {
    // El cliente debe emitir 'join' para entrar en una sala
  }

  @SubscribeMessage('join')
  join(@ConnectedSocket() socket: Socket, @MessageBody() body: any) {
    const roomId = String(body?.room || 'default');
    const existing = this.rooms.get(roomId);
    if (existing && existing.playerCount >= MAX_PLAYERS) {
      socket.emit('error', { message: `Sala llena (máx. ${MAX_PLAYERS})` });
      return;
    }
    if (this.socketRooms.has(socket.id)) return; // ya en una sala
    const room = this.rooms.getOrCreate(roomId);

    socket.join(roomId);
    this.socketRooms.set(socket.id, roomId);

    const joined = room.addPlayer(socket.id);
    socket.emit('joined', joined);
    socket.to(roomId).emit('event', { type: 'playerJoined', entityId: joined.entityId });
  }

  // --------------------------------------------------------------- input

  @SubscribeMessage('input')
  input(@ConnectedSocket() socket: Socket, @MessageBody() body: any) {
    const room = this.roomOf(socket);
    if (room) room.handleInput(socket.id, body);
  }

  // --------------------------------------------------------------- armas

  @SubscribeMessage('weaponCreate')
  weaponCreate(@ConnectedSocket() socket: Socket, @MessageBody() body: any) {
    const room = this.roomOf(socket);
    if (!room) return;
    const ws = room.handleWeaponCreate(socket.id, body);
    if (ws) socket.emit('weaponState', ws);
  }

  @SubscribeMessage('weaponEdit')
  weaponEdit(@ConnectedSocket() socket: Socket, @MessageBody() body: any) {
    const room = this.roomOf(socket);
    if (!room) return;
    const ws = room.handleWeaponEdit(socket.id, body);
    if (ws) socket.emit('weaponState', ws);
  }

  @SubscribeMessage('weaponEquip')
  weaponEquip(@ConnectedSocket() socket: Socket, @MessageBody() body: any) {
    const room = this.roomOf(socket);
    if (!room) return;
    const ws = room.handleWeaponEquip(socket.id, body);
    if (ws) socket.emit('weaponState', ws);
  }

  @SubscribeMessage('weaponSelect')
  weaponSelect(@ConnectedSocket() socket: Socket, @MessageBody() body: any) {
    const room = this.roomOf(socket);
    if (!room) return;
    const ws = room.handleWeaponSelect(socket.id, body);
    if (ws) socket.emit('weaponState', ws);
  }

  // ------------------------------------------------- debug (TAB en cliente)

  @SubscribeMessage('spawnToggle')
  spawnToggle(@ConnectedSocket() socket: Socket, @MessageBody() body: any) {
    const room = this.roomOf(socket);
    if (room) room.game.spawnEnemiesEnabled = !!body?.enabled;
  }

  @SubscribeMessage('setTime')
  setTime(@ConnectedSocket() socket: Socket, @MessageBody() body: any) {
    const room = this.roomOf(socket);
    if (room) room.handleSetTime(body);
  }

  @SubscribeMessage('setFriendlyFire')
  setFriendlyFire(@ConnectedSocket() socket: Socket, @MessageBody() body: any) {
    const room = this.roomOf(socket);
    if (room) room.game.friendlyFire = !!body?.enabled;
  }

  // --------------------------------------------------------- desconexión

  handleDisconnect(socket: Socket) {
    const roomId = this.socketRooms.get(socket.id);
    this.socketRooms.delete(socket.id);
    if (!roomId) return;
    const room = this.rooms.get(roomId);
    if (!room) return;
    room.removePlayer(socket.id); // emite playerLeft con el siguiente snapshot
    if (room.playerCount === 0) this.rooms.destroy(roomId);
  }

  onModuleDestroy() {
    this.rooms.destroyAll();
  }
}
