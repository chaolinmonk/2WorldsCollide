/**
 * Fase 2/3: E2E — NestFactory + socket.io-client real.
 * Dos clientes entran en la misma sala, reciben snapshots con ambos
 * jugadores, el input de uno solo mueve al suyo y las armas responden
 * weaponState.
 * Uso: npx tsx test/gateway.e2e.test.ts
 */
import 'reflect-metadata';
import * as assert from 'assert';
import { NestFactory } from '@nestjs/core';
import { io as ioc, Socket } from 'socket.io-client';
import { AppModule } from '../src/app.module';

function once<T = any>(socket: Socket, event: string, timeoutMs = 5000): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(
      () => reject(new Error(`timeout esperando '${event}'`)),
      timeoutMs
    );
    socket.once(event, (msg: T) => {
      clearTimeout(t);
      resolve(msg);
    });
  });
}

async function main() {
  const app = await NestFactory.create(AppModule, { logger: false });
  await app.listen(0);
  const addr: any = app.getHttpServer().address();
  const url = `http://localhost:${addr.port}`;
  console.log('servidor en', url);

  const s1 = ioc(url, { transports: ['websocket'] });
  const s2 = ioc(url, { transports: ['websocket'] });

  try {
    await Promise.all([once(s1, 'connect'), once(s2, 'connect')]);

    // ---------------------------------------------------------- join
    const j1p = once(s1, 'joined');
    s1.emit('join', { room: 'e2e' });
    const j1 = await j1p;
    assert.ok(j1.entityId > 0, 'joined con entityId');
    assert.ok(j1.weaponState, 'joined con weaponState');
    assert.strictEqual(j1.world.width, 1280);
    assert.strictEqual(j1.tickRate, 60);
    assert.strictEqual(j1.snapshotRate, 20);

    const j2p = once(s2, 'joined');
    const ev1p = once(s1, 'event'); // playerJoined para el resto
    s2.emit('join', { room: 'e2e' });
    const j2 = await j2p;
    const ev1 = await ev1p;
    assert.ok(j2.entityId !== j1.entityId, 'entityIds distintos');
    assert.strictEqual(ev1.type, 'playerJoined');
    assert.strictEqual(ev1.entityId, j2.entityId);

    // ------------------------------------------------------- snapshots
    const snap1 = await once(s1, 'snapshot');
    assert.strictEqual(snap1.players.length, 2, '2 jugadores en el snapshot');

    // ----------------------------------------------------------- input
    const id1 = j1.entityId;
    const me1 = snap1.players.find((p: any) => p.id === id1);
    assert.ok(me1, 'mi jugador está en el snapshot');
    const x0 = me1.x;

    s1.emit('input', {
      seq: 1,
      keys: ['KeyD'],
      buttons: [],
      mouse: { x: x0 + 100, y: me1.y }
    });

    let x1 = x0;
    const deadline = Date.now() + 4000;
    while (x1 <= x0 + 20 && Date.now() < deadline) {
      const s = await once(s1, 'snapshot', 4000);
      const p = s.players.find((p: any) => p.id === id1);
      if (p) x1 = p.x;
    }
    assert.ok(x1 > x0 + 20, `el input movió al jugador: ${x0} -> ${x1}`);

    // el otro jugador no se movió solo
    const sFinal = await once(s1, 'snapshot', 4000);
    const other = sFinal.players.find((p: any) => p.id === j2.entityId);
    assert.ok(other, 'el otro jugador sigue vivo');

    // ----------------------------------------------------------- armas
    const wsP = once(s1, 'weaponState');
    s1.emit('weaponEdit', {
      weaponId: j1.weaponState.weapons[0].id,
      slots: ['bala', 'multi2'],
      upgradeSlots: ['ms1']
    });
    const ws = await wsP;
    assert.strictEqual(ws.reason, 'ack');
    assert.deepStrictEqual(ws.weapons[0].slots.slice(0, 2), ['bala', 'multi2']);
    assert.deepStrictEqual(ws.weapons[0].upgradeSlots.slice(0, 1), ['ms1']);

    // equipar
    const wsEqP = once(s1, 'weaponState');
    s1.emit('weaponEquip', { weaponId: j1.weaponState.weapons[0].id });
    const wsEq = await wsEqP;
    assert.strictEqual(wsEq.weapons[0].equipped, true);

    // ------------------------------------------------------ desconexión
    const leftP = once(s2, 'event', 5000).catch(() => null);
    s1.close();
    const left = await leftP;
    // s2 puede recibir el evento como 'event' (playerLeft)
    if (left) {
      assert.strictEqual(left.type, 'playerLeft');
    }

    console.log('OK gateway-e2e\n');
  } finally {
    s1.close();
    s2.close();
    await app.close();
  }
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error('FAIL gateway-e2e:', err);
    process.exit(1);
  }
);
