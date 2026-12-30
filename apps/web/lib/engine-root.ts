/**
 * Raíz del motor (repo con index.html + js/). Se usa desde los route
 * handlers de Next para servir el motor SIN copiarlo.
 */
import * as fs from 'fs';
import * as path from 'path';

let cached: string | null = null;

export function findEngineRoot(): string {
  // turbopackIgnore: este código es SOLO de desarrollo (en producción los
  // sirve el CDN desde public/). Sin él, Turbopack traza el fs dinámico y
  // empaqueta todo el proyecto en la función serverless (warnings + peso).
  if (cached && fs.existsSync(/*turbopackIgnore: true*/ path.join(cached, 'index.html'))) return cached;

  // 1) subir desde el cwd (apps/web durante `next dev`)
  let dir = process.cwd();
  for (let i = 0; i < 10; i++) {
    if (
      fs.existsSync(/*turbopackIgnore: true*/ path.join(dir, 'index.html')) &&
      fs.existsSync(/*turbopackIgnore: true*/ path.join(/*turbopackIgnore: true*/ dir, 'js'))
    ) {
      cached = dir;
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  // 2) subir desde este archivo (lib/ -> apps/web -> apps -> raíz)
  dir = path.resolve(__dirname, '../../..');
  if (fs.existsSync(/*turbopackIgnore: true*/ path.join(dir, 'index.html'))) {
    cached = dir;
    return dir;
  }

  throw new Error('No se encontró la raíz del motor (index.html + js/)');
}
