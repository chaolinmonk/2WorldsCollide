import { Controller, Get } from '@nestjs/common';

/**
 * Health check para Render (y cualquier hosting con health check HTTP).
 *
 * Render valida `GET /` en cada deploy y cuando el servicio despierta:
 * sin esta ruta Nest devuelve 404 y Render marcaría el deploy como fallido.
 */
@Controller()
export class HealthController {
  @Get()
  root() {
    return { status: 'ok' };
  }

  @Get('health')
  health() {
    return { status: 'ok' };
  }
}
