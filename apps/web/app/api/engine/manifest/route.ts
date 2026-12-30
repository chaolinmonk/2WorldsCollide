/**
 * GET /api/engine/manifest → lista de scripts del motor en orden de
 * index.html (sin js/main.js). Es la fuente única que consume el loader
 * del cliente — idéntico al bundle del servidor.
 */
import { NextResponse } from 'next/server';
import * as fs from 'fs';
import * as path from 'path';
import { findEngineRoot } from '@/lib/engine-root';

export const dynamic = 'force-dynamic';

export async function GET() {
  const root = findEngineRoot();
  const html = fs.readFileSync(/*turbopackIgnore: true*/ path.join(root, 'index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script\s+src="([^"]+)"/g)]
    .map((m) => m[1])
    .filter((s) => s !== 'js/main.js'); // entrypoint de navegador: lo sustituye el loader
  return NextResponse.json({ scripts });
}
