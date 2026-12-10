import express from 'express';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { BoardStore, type BoardState, type Shape } from './board-store.ts';

export function createBoardServer(databaseUrl = process.env.DATABASE_URL) {
  const app = express();
  const store = databaseUrl ? new BoardStore(databaseUrl) : undefined;
  const roomName = /^[a-z0-9-]{1,40}$/;

  app.get('/api/rooms/:room/versions/:version', async (request, response) => {
    const { room, version } = request.params;
    if (!roomName.test(room) || !/^\d{1,10}$/.test(version) || Number(version) > 2_147_483_647) {
      response.sendStatus(400);
      return;
    }
    const revision = await store?.history(room, Number(version));
    if (!revision) response.sendStatus(404);
    else response.json(revision);
  });

  app.use(express.static(fileURLToPath(new URL('./dist', import.meta.url))));
  const server = createServer(app);
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  type Room = {
    version: number; shapes: Map<string, Shape>; peers: Set<WebSocket>;
    queued: number; tasks: Promise<void>;
  };
  const rooms = new Map<string, Room>();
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

  function broadcast(room: Room, update: string, except?: WebSocket) {
    for (const peer of room.peers) {
      if (peer === except) continue;
      if (peer.bufferedAmount > 64 * 1024) {
        peer.terminate();
      } else if (peer.readyState === WebSocket.OPEN) {
        peer.send(update);
      }
    }
  }

  function applyState(room: Room, state: BoardState) {
    room.version = state.version;
    room.shapes = new Map(state.shapes.map((shape) => [shape.id, shape]));
  }

  function enqueue(room: Room, client: WebSocket, task: () => Promise<void>) {
    if (room.queued >= 128) {
      client.close(1013, 'Room is busy');
      return;
    }
    room.queued++;
    room.tasks = room.tasks.then(async () => {
      if (client.readyState === WebSocket.OPEN) await task();
    }).catch(() => {
      client.close(1011, 'Board storage unavailable');
    }).finally(() => {
      room.queued--;
    });
  }

  function join(client: WebSocket, name: string) {
    let room = rooms.get(name);
    if (!room) {
      room = {
        version: 0,
        shapes: new Map([['original', { id: 'original', x: 50, y: 50, revision: 0 }]]),
        peers: new Set(),
        queued: 0,
        tasks: Promise.resolve(),
      };
      rooms.set(name, room);
    }
    const board = room;
    board.peers.add(client);
    const peerId = randomUUID();
    let lastCursorAt = -Infinity;
    let cursorVisible = false;
    function clearCursor() {
      if (!cursorVisible) return;
      cursorVisible = false;
      broadcast(board, JSON.stringify({ type: 'cursor-left', peerId }), client);
    }
    client.on('close', () => {
      board.peers.delete(client);
      clearCursor();
    });
    client.on('error', () => client.terminate());
    const initial: BoardState = {
      version: 0, shapes: [{ id: 'original', x: 50, y: 50, revision: 0 }],
    };
    enqueue(board, client, async () => {
      if (store) applyState(board, await store.load(name, initial));
      client.send(snapshot(board));
    });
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
      if (!binary && message?.type === 'cursor-left') {
        clearCursor();
        return;
      }
      if (!binary && message?.type === 'cursor'
          && validCoordinate(message.x) && validCoordinate(message.y)) {
        const now = performance.now();
        if (now - lastCursorAt < 50) return;
        lastCursorAt = now;
        cursorVisible = true;
        const previewShape = typeof message.previewShape === 'string'
          && board.shapes.has(message.previewShape) ? message.previewShape : undefined;
        broadcast(board, JSON.stringify({
          type: 'cursor', peerId, x: message.x, y: message.y, previewShape,
        }), client);
        return;
      }
      const id = message?.id === undefined && message?.type === 'place' ?
        'original' : message?.id;
      const adding = message?.type === 'add';
      if (binary || (!adding && message?.type !== 'place') || typeof id !== 'string'
          || !shapeId.test(id) || !validCoordinate(message.x) || !validCoordinate(message.y)) {
        client.close(1008, 'Invalid placement');
        return;
      }

      enqueue(board, client, async () => {
        if (adding && board.shapes.has(id)) {
          client.send(snapshot(board));
          return;
        }
        if (adding ? board.shapes.size >= 64 : !board.shapes.has(id)) {
          client.send(JSON.stringify({ type: 'rejected', reason: adding ? 'Board is full' : 'Unknown shape' }));
          return;
        }

        const previous = board.shapes.get(id);
        if (previous && message.expectedRevision !== undefined
            && message.expectedRevision !== previous.revision) {
          client.send(JSON.stringify({
            type: 'rejected', reason: 'This square changed. Try moving it again.',
          }));
          return;
        }

        const shapes = new Map(board.shapes);
        shapes.set(id, { id, x: message.x, y: message.y,
          revision: previous ? previous.revision + 1 : 0 });
        const next = { version: board.version + 1, shapes: [...shapes.values()] };
        if (store && !await store.save(name, board.version, next)) {
          applyState(board, await store.load(name, initial));
          broadcast(board, snapshot(board));
          client.send(JSON.stringify({ type: 'rejected', reason: 'Board changed. Try again.' }));
          return;
        }
        applyState(board, next);
        broadcast(board, snapshot(board));
      });
    });
  }

  server.on('close', () => {
    sockets.close();
    if (store) void store.close();
  });
  return server;
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 3000);
  createBoardServer().listen(port, process.env.HOST ?? '127.0.0.1', () => {
    console.log('Whiteboard listening on port', port);
  });
}
