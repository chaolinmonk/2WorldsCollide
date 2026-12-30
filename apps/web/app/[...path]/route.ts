/**
 * Sirve el motor estático desde la raíz del repo (sin copias):
 *   /js/**, /assets/**, /style.css, /ui.css
 * Allowlist + resolución contra path traversal.
 */
import { NextRequest, NextResponse } from 'next/server';
import * as fs from 'fs';
import * as path from 'path';
import { findEngineRoot } from '@/lib/engine-root';

export const dynamic = 'force-dynamic';

const ALLOWED = [
  /^js\/[A-Za-z0-9_\-./]+$/,
  /^assets\/[A-Za-z0-9_\-./]+$/,
  /^style\.css$/,
  /^ui\.css$/
];

const MIME: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

export async function GET(
  _req: NextRequest,
  ctx: { params: Promise<{ path: string[] }> }
) {
  const { path: parts } = await ctx.params;
  const rel = parts.join('/');

  if (!ALLOWED.some((re) => re.test(rel))) {
    return new NextResponse('Forbidden', { status: 403 });
  }

  const root = findEngineRoot();
  const abs = path.resolve(root, rel);
  if (!abs.startsWith(path.resolve(root) + path.sep)) {
    return new NextResponse('Forbidden', { status: 403 });
  }

  let buf: Buffer;
  try {
    buf = fs.readFileSync(/*turbopackIgnore: true*/ abs);
  } catch {
    return new NextResponse('Not found', { status: 404 });
  }

  const ext = path.extname(abs).toLowerCase();
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store'
    }
  });
}
