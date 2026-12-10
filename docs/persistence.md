# Persist board revisions in PostgreSQL

The app defaults to in-memory rooms. To retain edits across server restarts, create a disposable PostgreSQL database, apply the schema once, and use the same database URL each time the server starts.

```sh
psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 -f db/001_boards.sql
npm ci
npm run build
npm start
```

Set and export `DATABASE_URL` before running these commands. Open a room, move a square, restart the Node process, and reconnect. Inspect the original revision with a request such as `GET /api/rooms/design/versions/0`. Missing revisions return 404. Run the restart test with `TEST_DATABASE_URL="$DATABASE_URL" node --test tests/persistence.test.ts` against the disposable database.

```mermaid
sequenceDiagram
    participant Tab
    participant Node
    participant DB as PostgreSQL
    Tab->>Node: Drop square with expected revision
    Node->>DB: Update room head and append version
    DB-->>Node: Commit
    Node-->>Tab: Send committed snapshot
```

The head row supports one read when a client reconnects. The history table has one immutable snapshot per committed revision, including revision zero. A conditional update guards the room version. One SQL statement updates the head and inserts the history row. If either write fails, PostgreSQL rolls both back and the server does not broadcast an uncommitted edit.

Shape revisions detect same-square conflicts. The room head version protects against competing gateway writes. A gateway that loses the head update reloads and asks the editor to retry. This slice broadcasts only to local sockets. Redis fan-out, authorization for room history, and retention are follow-up work. Full snapshots are simple to read at this demo's 64-shape limit. Larger boards can store operations between periodic snapshots.

**Interview follow-up.** What if PostgreSQL commits but the process crashes before broadcasting? The next connection reads the committed head, so the edit survives. Clients already connected to another gateway need a notification or a version check to discover the change.
