# Collaborative whiteboard

A shared React canvas backed by a Node.js WebSocket server. Open the same room in two tabs and move any square. Both tabs receive the room's updated shape list and version. Drag previews are shared live, and a stale drop asks the editor to try again.

## Run locally

Use Node.js 24 and npm.

```sh
npm ci
npm run build
npm start
```

Open `http://127.0.0.1:3000` in two tabs. Join the same named room in both tabs. Use **Add square**, select a square, and click or drag on the board to move it. The other tab also shows your cursor while you point at the board. Keyboard users can focus the board and press Enter to center the square. Run `npm test` for the WebSocket integration test.

The Docker image serves the same build from port 3000.

```sh
docker build -t collaborative-whiteboard .
docker run --rm -p 127.0.0.1:3000:3000 collaborative-whiteboard
```

`npm start` uses loopback by default. Set `HOST`, `PORT`, or `PUBLIC_ORIGIN` through the environment. The [.env.example](.env.example) lists the configuration. Node can load a copied file with `node --env-file=.env server.ts`.

[Protocol and architecture](docs/architecture.md)

[PostgreSQL persistence and revision history](docs/persistence.md)
