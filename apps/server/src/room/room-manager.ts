/**
 * RoomManager: crea/destruye salas y enruta el broadcast al gateway.
 */
import { Injectable } from '@nestjs/common';
import { loadEngine, EngineApi } from '../engine/engine-loader';
import { Room } from './room';

@Injectable()
export class RoomManager {
  private rooms = new Map<string, Room>();
  private engine: EngineApi | null = null;
  private emitter: ((roomId: string, msg: any) => void) | null = null;

  /** El gateway conecta aquí el envío por socket.io (se lee en tiempo real). */
  setEmitter(fn: (roomId: string, msg: any) => void) {
    this.emitter = fn;
  }

  get(roomId: string): Room | null {
    return this.rooms.get(roomId) || null;
  }

  getOrCreate(roomId: string): Room {
    let room = this.rooms.get(roomId);
    if (!room) {
      if (!this.engine) this.engine = loadEngine();
      room = new Room(roomId, this.engine);
      room.onBroadcast = (msg) => {
        if (this.emitter) this.emitter(roomId, msg);
      };
      room.start();
      this.rooms.set(roomId, room);
    }
    return room;
  }

  destroy(roomId: string) {
    const room = this.rooms.get(roomId);
    if (!room) return;
    room.stop();
    this.rooms.delete(roomId);
  }

  destroyAll() {
    for (const id of [...this.rooms.keys()]) this.destroy(id);
  }

  get size() {
    return this.rooms.size;
  }
}
