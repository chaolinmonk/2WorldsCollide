#!/usr/bin/env node
/**
 * copy-engine.mjs — copia el motor estático (raíz del repo) a apps/web/public/
 * para que Vercel lo sirva desde el CDN.
 *
 * Por qué: en Vercel (serverless) los route handlers con fs.readFileSync no
 * ven los archivos del repo en runtime → 500 en todos los assets. En su
 * lugar, next.config.mjs ejecuta este script durante `next build` y Next
 * sirve public/ como estáticos (los estáticos tienen prioridad sobre las
 * rutas dinámicas, así que en producción nunca llegan a los route handlers).
 *
 * En `next dev` NO se copia nada (se pasa --clean): los route handlers
 * sirven los archivos VIVOS del repo, de modo que editar un JSON de
 * sprites/fondos se refleja al instante, como hasta ahora.
 *
 * Genera también public/engine-manifest.json (lista de scripts en orden de
 * index.html, sin js/main.js) — misma fuente que /api/engine/manifest.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(WEB_DIR, 'public');

/** Artefactos generados por este script (NO tocar public/net/). */
const GENERATED = ['js', 'assets', 'style.css', 'ui.css', 'engine-manifest.json'];

/** Sube desde apps/web buscando index.html + js/ (la raíz del repo). */
function findEngineRoot() {
  let dir = WEB_DIR;
  for (let i = 0; i < 10; i++) {
    if (fs.existsSync(path.join(dir, 'index.html')) && fs.existsSync(path.join(dir, 'js'))) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error('[copy-engine] No se encontró la raíz del motor (index.html + js/)');
}

/** Borra las copias generadas (usado en dev para no sombrear los archivos vivos). */
function removeGenerated() {
  for (const rel of GENERATED) {
    fs.rmSync(path.join(PUBLIC_DIR, rel), { recursive: true, force: true });
  }
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dst, entry.name);
    if (entry.isDirectory()) copyDir(from, to);
    else fs.copyFileSync(from, to);
  }
}

function main() {
  if (process.argv.includes('--clean')) {
    removeGenerated();
    console.log('[copy-engine] copias generadas eliminadas (dev sirve los archivos vivos)');
    return;
  }

  const root = findEngineRoot();
  removeGenerated(); // por si quedó algo de un build anterior

  copyDir(path.join(root, 'js'), path.join(PUBLIC_DIR, 'js'));
  copyDir(path.join(root, 'assets'), path.join(PUBLIC_DIR, 'assets'));
  fs.copyFileSync(path.join(root, 'style.css'), path.join(PUBLIC_DIR, 'style.css'));
  fs.copyFileSync(path.join(root, 'ui.css'), path.join(PUBLIC_DIR, 'ui.css'));

  // Manifest de scripts: idéntico al route handler /api/engine/manifest
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script\s+src="([^"]+)"/g)]
    .map((m) => m[1])
    .filter((s) => s !== 'js/main.js'); // entrypoint de navegador
  fs.writeFileSync(path.join(PUBLIC_DIR, 'engine-manifest.json'), JSON.stringify({ scripts }));

  console.log(`[copy-engine] ${scripts.length} scripts + assets copiados a public/`);
}

main();
