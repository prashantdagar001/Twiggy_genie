import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { test } from 'node:test';
import { setTimeout as wait } from 'node:timers/promises';
import { connectPostgres } from '../src/db/db.ts';

/** Speaks just enough of the Postgres protocol to log in and answer every query with an empty result. */
function fakePostgres(sockets: Socket[]) {
  const message = (type: string, body: Buffer) => {
    const head = Buffer.alloc(5);
    head.write(type);
    head.writeInt32BE(body.length + 4, 1);
    return Buffer.concat([head, body]);
  };
  const ready = message('Z', Buffer.from('I'));
  return createServer((socket) => {
    sockets.push(socket);
    socket.on('error', () => {});
    let loggedIn = false;
    socket.on('data', (data) => {
      if (data[0] === 0x58) return; // goodbye
      if (loggedIn) return void socket.write(Buffer.concat([message('C', Buffer.from('OK\0')), ready]));
      loggedIn = true;
      socket.write(Buffer.concat([message('R', Buffer.alloc(4)), ready]));
    });
  });
}

test('losing the database in the middle of a transaction fails that transaction, not the server', async () => {
  const sockets: Socket[] = [];
  const server = fakePostgres(sockets).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const db = connectPostgres(`postgres://u:p@127.0.0.1:${(server.address() as AddressInfo).port}/d`);
  try {
    await assert.rejects(db.tx(async (query) => {
      sockets[0]!.destroy();
      await wait(100);
      await query('SELECT 1');
    }));
    await db.query('SELECT 1'); // a new connection takes over
    assert.equal(sockets.length, 2);
  } finally {
    await db.close();
    server.close();
  }
});
