import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PHASE_DEVELOPMENT_SERVER, PHASE_PRODUCTION_BUILD } from 'next/constants.js';

const copyScript = fileURLToPath(new URL('./scripts/copy-engine.mjs', import.meta.url));

function runCopy(args) {
  execSync(`"${process.execPath}" "${copyScript}" ${args}`, { stdio: 'inherit' });
}

/**
 * @type {(phase: string) => import('next').NextConfig}
 *
 * - Build (local o en Vercel): copia el motor a public/ → lo sirve el CDN.
 *   Los route handlers con fs NO funcionan en serverless, así que sin esta
 *   copia todos los assets darían 500 en Vercel.
 * - Dev: elimina las copias para que los route handlers sirvan los archivos
 *   VIVOS del repo (editar un JSON se refleja al instante, sin reiniciar).
 */
export default (phase) => {
  if (phase === PHASE_PRODUCTION_BUILD) runCopy('');
  else if (phase === PHASE_DEVELOPMENT_SERVER) runCopy('--clean');

  // El motor usa scripts clásicos globales con estado (window.__engineLoaded);
  // el doble montaje de Strict Mode cargaría el motor dos veces.
  return { reactStrictMode: false };
};
