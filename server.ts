import express from 'express';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';

export function createBoardServer() {
  const app = express();
  app.use(express.static(fileURLToPath(new URL('./dist', import.meta.url))));
  const server = createServer(app);
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  type Shape = { id: string; x: number; y: number };
  type Room = { version: number; shapes: Map<string, Shape>; peers: Set<WebSocket> };
  const rooms = new Map<string, Room>();
  const roomName = /^[a-z0-9-]{1,40}$/;
  const shapeId = /^[a-zA-Z0-9-]{1,64}$/;

  function snapshot(room: Room) {
    return JSON.stringify({
      type: 'snapshot', version: room.version,
      shape: { x: room.shapes.get('original')!.x, y: room.shapes.get('original')!.y }, shapes: [...room.shapes.values()],
    });
  }

  server.on('upgrade', (request, socket, head) => {
    const origin = request.headers.origin;
    const scheme = process.env.PUBLIC_ORIGIN ?? ('http://' + request.headers.host);
    const url = new URL('http://localhost/' + (request.url ?? '/').slice(1));
    const name = url.searchParams.get('room') ?? 'lobby';
    const existing = rooms.get(name);
    if (!request.url?.startsWith('/') || url.pathname !== '/board' || !roomName.test(name)
        || (origin !== undefined && origin !== scheme)
        || sockets.clients.size >= 32 || (!existing && rooms.size >= 64)) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    sockets.handleUpgrade(request, socket, head, (client) => join(client, name));
  });

  function join(client: WebSocket, name: string) {
    let room = rooms.get(name);
    if (!room) {
      room = {
        version: 0,
        shapes: new Map([['original', { id: 'original', x: 50, y: 50 }]]),
        peers: new Set(),
      };
      rooms.set(name, room);
    }
    const board = room;
    board.peers.add(client);
    client.on('close', () => board.peers.delete(client));
    client.on('error', () => client.terminate());
    client.send(snapshot(board));
    client.on('message', (raw, binary) => {
      let message;
      try {
        message = JSON.parse(raw.toString());
      } catch {
        client.close(1008, 'Invalid JSON');
        return;
      }
      const validCoordinate = (value: unknown) =>
        typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
      const id = message?.id === undefined && message?.type === 'place' ?
        'original' : message?.id;
      const adding = message?.type === 'add';
      if (binary || (!adding && message?.type !== 'place') || typeof id !== 'string'
          || !shapeId.test(id) || !validCoordinate(message.x) || !validCoordinate(message.y)) {
        client.close(1008, 'Invalid placement');
        return;
      }

      if (adding && board.shapes.has(id)) {
        client.send(snapshot(board));
        return;
      }
      if (adding ? board.shapes.size >= 64 : !board.shapes.has(id)) {
        client.send(JSON.stringify({ type: 'rejected', reason: adding ? 'Board is full' : 'Unknown shape' }));
        return;
      }

      board.shapes.set(id, { id, x: message.x, y: message.y });
      board.version++;
      const update = snapshot(board);
      for (const peer of board.peers) {
        if (peer.bufferedAmount > 64 * 1024) {
          peer.terminate();
        } else if (peer.readyState === WebSocket.OPEN) {
          peer.send(update);
        }
      }
    });
  }

  server.on('close', () => sockets.close());
  return server;
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 3000);
  createBoardServer().listen(port, process.env.HOST ?? '127.0.0.1', () => {
    console.log('Whiteboard listening on port', port);
  });
}
