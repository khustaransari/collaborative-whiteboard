import express from 'express';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';

export function createBoardServer() {
  const app = express();
  app.use(express.static(fileURLToPath(new URL('./dist', import.meta.url))));
  const server = createServer(app);
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  let state = { type: 'snapshot', version: 0, shape: { x: 50, y: 50 } };

  server.on('upgrade', (request, socket, head) => {
    const origin = request.headers.origin;
    const scheme = process.env.PUBLIC_ORIGIN ?? ('http://' + request.headers.host);
    if (request.url !== '/board' || (origin !== undefined && origin !== scheme)
        || sockets.clients.size >= 32) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    sockets.handleUpgrade(request, socket, head, (client) => {
      sockets.emit('connection', client);
    });
  });

  sockets.on('connection', (client) => {
    client.on('error', () => client.terminate());
    client.send(JSON.stringify(state));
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
      if (binary || message?.type !== 'place' || !validCoordinate(message.x)
          || !validCoordinate(message.y)) {
        client.close(1008, 'Invalid placement');
        return;
      }

      state = {
        type: 'snapshot',
        version: state.version + 1,
        shape: { x: message.x, y: message.y },
      };
      const snapshot = JSON.stringify(state);
      for (const peer of sockets.clients) {
        if (peer.bufferedAmount > 64 * 1024) {
          peer.terminate();
        } else if (peer.readyState === WebSocket.OPEN) {
          peer.send(snapshot);
        }
      }
    });
  });

  server.on('close', () => sockets.close());
  return server;
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 3000);
  createBoardServer().listen(port, process.env.HOST ?? '127.0.0.1', () => {
    console.log('Whiteboard listening on port', port);
  });
}
