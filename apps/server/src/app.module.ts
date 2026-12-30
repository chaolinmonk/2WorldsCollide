import { Module } from '@nestjs/common';
import { GameGateway } from './gateway/game.gateway';
import { RoomManager } from './room/room-manager';

@Module({
  providers: [RoomManager, GameGateway]
})
export class AppModule {}
