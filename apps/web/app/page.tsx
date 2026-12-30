'use client';
/**
 * Página del juego: carga el motor (scripts en orden de index.html),
 * conecta por socket.io y arranca NetworkedGame sobre el canvas.
 */
import { useEffect, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';

const SERVER_URL = process.env.NEXT_PUBLIC_SERVER_URL || 'http://localhost:3001';

type Status = 'loading' | 'ready' | 'connecting' | 'playing' | 'error';

/** Inyecta un script clásico con texto (comparte scope global como <script>). */
function injectSource(source: string): void {
  const s = document.createElement('script');
  s.textContent = source;
  document.head.appendChild(s);
}

/** Inyecta un script por URL (fetch + inyección, para orden y errores). */
async function injectUrl(url: string): Promise<void> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`No se pudo cargar ${url} (${res.status})`);
  injectSource(await res.text());
}

/** Carga el motor completo en orden (una sola vez por página). */
async function loadEngineScripts(): Promise<void> {
  const w = window as any;
  if (w.__engineLoaded) return;

  const res = await fetch('/api/engine/manifest');
  if (!res.ok) throw new Error('No se pudo leer el manifest del motor');
  const { scripts }: { scripts: string[] } = await res.json();

  for (const src of scripts) {
    const r = await fetch(src);
    if (!r.ok) throw new Error(`No se pudo cargar ${src} (${r.status})`);
    injectSource(await r.text());
  }

  // Extensión del cliente (NetworkedGame) — tras el motor
  await injectUrl('/net/networkedGame.js');

  w.__engineLoaded = true;
}

export default function Home() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const socketRef = useRef<Socket | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const [error, setError] = useState('');
  const [room, setRoom] = useState('sala1');
  const [netMsg, setNetMsg] = useState('');

  // Cargar el motor al montar
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await loadEngineScripts();
        if (!cancelled) setStatus('ready');
      } catch (e: any) {
        if (!cancelled) {
          setError(String(e?.message || e));
          setStatus('error');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const connect = async () => {
    if (status !== 'ready' || !canvasRef.current) return;
    setStatus('connecting');
    setError('');
    try {
      const socket = io(SERVER_URL, {
        transports: ['websocket'],
        reconnection: false
      });
      socketRef.current = socket;

      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error('Sin respuesta del servidor')), 8000);
        socket.once('connect', () => {
          clearTimeout(t);
          resolve();
        });
        socket.once('connect_error', (err) => {
          clearTimeout(t);
          reject(err);
        });
      });

      socket.on('disconnect', () => setNetMsg('Conexión perdida'));
      socket.on('error', (m: any) => setNetMsg(m?.message || 'Error del servidor'));

      (window as any).__startNetworkedGame(canvasRef.current, socket, { room });
      setStatus('playing');
    } catch (e: any) {
      setError(String(e?.message || e));
      setStatus('error');
    }
  };

  const overlay = status !== 'playing';

  return (
    <div style={{ position: 'relative' }}>
      <canvas id="game" ref={canvasRef} width={1280} height={720} />

      {overlay && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 12,
            background: 'rgba(8, 10, 20, 0.92)',
            color: '#fff',
            font: '16px sans-serif',
            border: '1px solid #333'
          }}
        >
          <h1 style={{ margin: 0, fontSize: 28 }}>RECT SHOOTER</h1>
          <p style={{ margin: 0, opacity: 0.75 }}>
            Servidor autoritativo · 2-4 jugadores · inventario sincronizado
          </p>

          {status === 'loading' && <p>Cargando motor…</p>}

          {(status === 'ready' || status === 'connecting' || status === 'error') && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <label>Sala:</label>
              <input
                value={room}
                maxLength={20}
                onChange={(e) => setRoom(e.target.value)}
                style={{
                  padding: '6px 10px',
                  background: '#111',
                  color: '#fff',
                  border: '1px solid #444',
                  borderRadius: 4
                }}
              />
              <button
                onClick={connect}
                disabled={status === 'connecting'}
                style={{
                  padding: '8px 18px',
                  background: '#2ea043',
                  color: '#fff',
                  border: 'none',
                  borderRadius: 4,
                  cursor: 'pointer',
                  fontSize: 15
                }}
              >
                {status === 'connecting' ? 'Conectando…' : 'Jugar'}
              </button>
            </div>
          )}

          {error && <p style={{ color: '#ff7a7a', margin: 0 }}>{error}</p>}

          <p style={{ opacity: 0.6, fontSize: 13 }}>
            A/D mover · W saltar · Clic izq disparar · Clic der bloque · E inventario ·
            TAB debug · P spawn
          </p>
        </div>
      )}

      {netMsg && (
        <div
          style={{
            position: 'absolute',
            top: 8,
            right: 12,
            color: '#ffd27a',
            font: '14px sans-serif',
            textShadow: '0 1px 2px #000'
          }}
        >
          {netMsg}
        </div>
      )}
    </div>
  );
}
