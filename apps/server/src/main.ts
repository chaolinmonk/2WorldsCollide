import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableCors({ origin: '*' });
  const port = Number(process.env.PORT || 3001);
  await app.listen(port);
  console.log(`[server] Rect Shooter multijugador escuchando en http://localhost:${port}`);
}

bootstrap();
