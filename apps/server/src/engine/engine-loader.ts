/**
 * engine-loader: carga el motor del juego (js/**) en Node con vm + shims.
 *
 * - La lista/orden de scripts sale de index.html (fuente única), EXCLUYENDO
 *   js/main.js (entrypoint de navegador: usa document.getElementById).
 * - Los scripts usan class/const top-level, que comparten scope global entre
 *   evaluaciones consecutivas de vm.runInThisContext (igual que los <script>
 *   clásicos del navegador) → se concatenan y evalúan de golpe.
 * - Shims: XMLHttpRequest (→ fs), Image (stub), window/document/requestAnimationFrame.
 * - Rutas relativas (js/ui/*.json, assets/**) se resuelven contra la raíz.
 */
import * as fs from 'fs';
import * as path from 'path';
import * as vm from 'vm';

/** Exporta los símbolos del motor que necesitan servidor y tests. */
const EXPORT_SNIPPET = `
;globalThis.__ENGINE__ = {
  Game, Player, Enemy, Block, Projectile, Weapon, Controls, StatManager,
  FloatingTexts, ARSENAL_BY_ID, ARSENAL_ITEMS, WEAPON_SLOTS, UPGRADE_SLOTS,
  BALA_ITEM, loadJsonSync, spawnConfig
};
`;

export interface EngineApi {
  Game: any;
  Player: any;
  Enemy: any;
  Block: any;
  Projectile: any;
  Weapon: any;
  Controls: any;
  StatManager: any;
  FloatingTexts: any;
  ARSENAL_BY_ID: Map<string, any>;
  ARSENAL_ITEMS: any[];
  WEAPON_SLOTS: number;
  UPGRADE_SLOTS: number;
  BALA_ITEM: any;
  loadJsonSync: (url: string) => any;
  spawnConfig: () => Record<string, any>;
  __root: string;
  __scripts: string[];
}

let cachedRoot: string | null = null;
let cachedEngine: EngineApi | null = null;

/** Sube desde `startDir` buscando index.html + js/ (la raíz del repo). */
export function findEngineRoot(startDir?: string): string {
  if (cachedRoot) return cachedRoot;
  let dir = startDir || process.cwd();
  for (let i = 0; i < 12; i++) {
    if (
      fs.existsSync(path.join(dir, 'index.html')) &&
      fs.existsSync(path.join(dir, 'js'))
    ) {
      cachedRoot = dir;
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error('No se encontró la raíz del motor (index.html + js/)');
}

/** Scripts del motor en orden de index.html, sin js/main.js. */
export function engineScripts(root: string): string[] {
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const out: string[] = [];
  for (const m of html.matchAll(/<script\s+src="([^"]+)"/g)) {
    if (m[1] === 'js/main.js') continue; // entrypoint de navegador
    out.push(m[1]);
  }
  return out;
}

/** Shims de navegador mínimos para que el motor cargue en Node. */
function installShims(root: string): void {
  const g: any = globalThis;
  if (g.__rectShimsInstalled) return;
  g.__rectShimsInstalled = true;

  // JSON/PNG: el código ya tolera 404 → fallback embebido
  g.XMLHttpRequest = class XMLHttpRequest {
    _url = '';
    responseText = '';
    status = 0;
    open(_method: string, url: string) {
      this._url = url;
    }
    send() {
      try {
        this.responseText = fs.readFileSync(path.resolve(root, this._url), 'utf8');
        this.status = 200;
      } catch {
        this.responseText = '';
        this.status = 404;
      }
    }
    setRequestHeader() {}
    abort() {}
  };

  // onload nunca dispara → ready=false → el motor degrada a rects/gradientes
  g.Image = class Image {
    complete = false;
    naturalWidth = 0;
    width = 0;
    height = 0;
    _src = '';
    set src(v: string) {
      this._src = v;
    }
    get src() {
      return this._src;
    }
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    addEventListener() {}
    removeEventListener() {}
  };

  const makeEl = (): any => ({
    style: {},
    classList: { add() {}, remove() {}, toggle() {} },
    dataset: {},
    children: [],
    innerHTML: '',
    textContent: '',
    value: '',
    setAttribute() {},
    getAttribute() {
      return null;
    },
    appendChild() {},
    removeChild() {},
    remove() {},
    addEventListener() {},
    removeEventListener() {},
    focus() {},
    click() {}
  });

  g.window = g.window || {
    addEventListener() {},
    removeEventListener() {},
    location: { href: 'http://localhost/' }
  };
  g.document = g.document || {
    createElement: makeEl,
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    body: makeEl(),
    head: makeEl(),
    addEventListener() {},
    removeEventListener() {}
  };
  g.requestAnimationFrame = () => 0;
  g.cancelAnimationFrame = () => {};
}

/**
 * Canvas falso para el constructor de Game en modo servidor
 * (getContext devuelve un stub: el servidor nunca dibuja).
 */
export function createServerCanvas(width = 1280, height = 720): any {
  const ctx: any = new Proxy(
    {},
    {
      get: (_t, prop) => {
        if (prop === 'canvas') return canvas;
        return () => undefined;
      },
      set: () => true
    }
  );
  const canvas: any = {
    width,
    height,
    style: {},
    getContext: () => ctx,
    addEventListener() {},
    removeEventListener() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
    focus() {}
  };
  return canvas;
}

/** Carga (una sola vez) el motor completo en el proceso. */
export function loadEngine(): EngineApi {
  if (cachedEngine) return cachedEngine;
  const root = findEngineRoot();
  installShims(root);

  const scripts = engineScripts(root);
  const bundle =
    scripts.map((s) => fs.readFileSync(path.join(root, s), 'utf8')).join('\n') +
    EXPORT_SNIPPET;

  vm.runInThisContext(bundle, { filename: 'rect-engine-bundle.js' });

  const api: EngineApi = (globalThis as any).__ENGINE__;
  if (!api || !api.Game) throw new Error('El bundle del motor no exportó Game');
  api.__root = root;
  api.__scripts = scripts;

  cachedEngine = api;
  return api;
}
