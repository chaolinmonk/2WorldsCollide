/**
 * Raíz del motor (repo con index.html + js/). Se usa desde los route
 * handlers de Next para servir el motor SIN copiarlo.
 */
import * as fs from 'fs';
import * as path from 'path';

let cached: string | null = null;

export function findEngineRoot(): string {
  if (cached && fs.existsSync(path.join(cached, 'index.html'))) return cached;

  // 1) subir desde el cwd (apps/web durante `next dev`)
  let dir = process.cwd();
  for (let i = 0; i < 10; i++) {
    if (
      fs.existsSync(path.join(dir, 'index.html')) &&
      fs.existsSync(path.join(dir, 'js'))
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
  if (fs.existsSync(path.join(dir, 'index.html'))) {
    cached = dir;
    return dir;
  }

  throw new Error('No se encontró la raíz del motor (index.html + js/)');
}
