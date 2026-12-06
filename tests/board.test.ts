import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { WebSocket } from 'ws';
import { createBoardServer } from '../server.ts';

test('placement reaches another client and a reconnect receives the current snapshot', {
  timeout: 5000,
}, async (context) => {
  const server = createBoardServer().listen(0, '127.0.0.1');
  const clients: WebSocket[] = [];
  context.after(() => {
    for (const client of clients) client.terminate();
    server.close();
  });
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  const { port } = address;

  async function connect() {
    const client = new WebSocket('ws://127.0.0.1:' + port + '/board');
    clients.push(client);
    const [raw] = await once(client, 'message');
    return { client, state: JSON.parse(raw.toString()) };
  }

  const first = await connect();
  const second = await connect();
  assert.equal(first.state.version, 0);
  assert.deepEqual(second.state, first.state);
  const sent = once(first.client, 'message');
  const received = once(second.client, 'message');
  first.client.send(JSON.stringify({ type: 'place', x: 20, y: 30 }));
  const [raw] = await received;
  const snapshot = JSON.parse(raw.toString());
  assert.deepEqual(snapshot, { type: 'snapshot', version: 1, shape: { x: 20, y: 30 } });
  assert.deepEqual(JSON.parse((await sent)[0].toString()), snapshot);

  const closed = once(first.client, 'close');
  first.client.send(JSON.stringify({ type: 'place', x: 101, y: 30 }));
  assert.equal((await closed)[0], 1008);
  assert.deepEqual((await connect()).state, snapshot);
});
