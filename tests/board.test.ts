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

  async function connect(room = 'lobby') {
    const client = new WebSocket('ws://127.0.0.1:' + port + '/board?room=' + room);
    clients.push(client);
    const [raw] = await once(client, 'message');
    return { client, state: JSON.parse(raw.toString()) };
  }

  const first = await connect();
  const second = await connect();
  const elsewhere = await connect('other');
  assert.equal(first.state.version, 0);
  assert.deepEqual(second.state, first.state);
  const sent = once(first.client, 'message');
  const received = once(second.client, 'message');
  first.client.send(JSON.stringify({ type: 'place', x: 20, y: 30 }));
  const [raw] = await received;
  const snapshot = JSON.parse(raw.toString());
  assert.deepEqual(snapshot, {
    type: 'snapshot', version: 1, shape: { x: 20, y: 30 },
    shapes: [{ id: 'original', x: 20, y: 30, revision: 1 }],
  });
  assert.deepEqual(JSON.parse((await sent)[0].toString()), snapshot);

  const otherMessages: unknown[] = [];
  elsewhere.client.on('message', (message) => otherMessages.push(message));
  const add = { type: 'add', id: 'square-2', x: 40, y: 48 };
  const added = once(second.client, 'message');
  const senderUpdate = once(first.client, 'message');
  first.client.send(JSON.stringify(add));
  const withTwo = JSON.parse((await added)[0].toString());
  await senderUpdate;
  assert.equal(withTwo.version, 2);
  assert.deepEqual(withTwo.shapes[1], { id: 'square-2', x: 40, y: 48, revision: 0 });

  const replay = once(first.client, 'message');
  first.client.send(JSON.stringify(add));
  assert.deepEqual(JSON.parse((await replay)[0].toString()), withTwo);

  const moved = once(second.client, 'message');
  first.client.send(JSON.stringify({ type: 'place', id: 'square-2', x: 70, y: 60, expectedRevision: 0 }));
  const final = JSON.parse((await moved)[0].toString());
  assert.equal(final.version, 3);
  assert.deepEqual(final.shapes, [
    { id: 'original', x: 20, y: 30, revision: 1 },
    { id: 'square-2', x: 70, y: 60, revision: 1 },
  ]);
  const stale = once(second.client, 'message');
  second.client.send(JSON.stringify({
    type: 'place', id: 'square-2', x: 10, y: 10, expectedRevision: 0,
  }));
  assert.match(JSON.parse((await stale)[0].toString()).reason, /square changed/);
  assert.deepEqual((await connect()).state, final);
  const pong = once(elsewhere.client, 'pong');
  elsewhere.client.ping();
  await pong;
  const cursor = once(second.client, 'message');
  first.client.send(JSON.stringify({ type: 'cursor', x: 22, y: 35, previewShape: 'square-2' }));
  const presence = JSON.parse((await cursor)[0].toString());
  assert.match(presence.peerId, /^[a-f0-9-]{36}$/);
  assert.deepEqual(presence, { type: 'cursor', peerId: presence.peerId, x: 22, y: 35, previewShape: 'square-2' });
  assert.deepEqual((await connect()).state, final);

  const otherPong = once(elsewhere.client, 'pong');
  elsewhere.client.ping();
  await otherPong;
  assert.equal(otherMessages.length, 0);
  assert.deepEqual((await connect('other')).state, elsewhere.state);

  const cursorLeft = once(second.client, 'message');
  const closed = once(first.client, 'close');
  first.client.send(JSON.stringify({ type: 'place', x: 101, y: 30 }));
  assert.equal((await closed)[0], 1008);
  assert.deepEqual(JSON.parse((await cursorLeft)[0].toString()),
    { type: 'cursor-left', peerId: presence.peerId });
  assert.deepEqual((await connect()).state, final);
});
