import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { createBoardServer } from '../server.ts';

test('PostgreSQL restores committed state and exposes immutable revisions', {
  skip: !process.env.TEST_DATABASE_URL,
  timeout: 12_000,
}, async () => {
  const room = randomUUID();

  async function withServer(run: (url: string, client: WebSocket) => Promise<void>) {
    const server = createBoardServer(process.env.TEST_DATABASE_URL).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    assert(address && typeof address === 'object');
    const url = '127.0.0.1:' + address.port;
    const client = new WebSocket('ws://' + url + '/board?room=' + room);
    try {
      await run(url, client);
    } finally {
      client.terminate();
      await new Promise<void>((resolve, reject) => server.close((error) => {
        if (error) reject(error);
        else resolve();
      }));
    }
  }

  await withServer(async (_url, client) => {
    assert.equal(JSON.parse((await once(client, 'message'))[0].toString()).version, 0);
    const update = once(client, 'message');
    client.send(JSON.stringify({ type: 'place', id: 'original', x: 25, y: 30, expectedRevision: 0 }));
    assert.equal(JSON.parse((await update)[0].toString()).version, 1);
  });

  await withServer(async (url, client) => {
    const snapshot = JSON.parse((await once(client, 'message'))[0].toString());
    assert.equal(snapshot.version, 1);
    assert.deepEqual(snapshot.shapes, [{ id: 'original', x: 25, y: 30, revision: 1 }]);
    const history = await fetch('http://' + url + '/api/rooms/' + room + '/versions/0');
    assert.equal(history.status, 200);
    assert.deepEqual(await history.json(), {
      version: 0, shapes: [{ id: 'original', x: 50, y: 50, revision: 0 }],
    });
    assert.equal((await fetch('http://' + url + '/api/rooms/' + room + '/versions/99')).status, 404);
  });
});
