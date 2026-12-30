import { Module } from '@nestjs/common';
import { GameGateway } from './gateway/game.gateway';
import { HealthController } from './health.controller';
import { RoomManager } from './room/room-manager';

@Module({
  controllers: [HealthController],
  providers: [RoomManager, GameGateway]
})
export class AppModule {}
