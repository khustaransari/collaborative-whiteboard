# Room-scoped whiteboard

Each WebSocket joins one room through `/board?room=design`. Room names use lowercase ASCII letters, digits, and hyphens, up to 40 characters. Omitting the query parameter joins the lobby. A fresh room starts with one square, and a reconnect receives the latest in-memory snapshot.

| Direction | Message | Meaning |
| --- | --- | --- |
| Client to server | `{"type":"add","id":"square-2","x":20,"y":30}` | Create a square with a stable client-generated identifier. |
| Client to server | `{"type":"place","id":"square-2","x":35,"y":45,"expectedRevision":0}` | Move an existing square if its revision matches. Legacy clients can omit the revision for arrival-order writes. An omitted ID moves the original square. |
| Server to client | `{"type":"snapshot","version":2,"shapes":[...]}` | Current room revision and complete list of shapes. The legacy `shape` field contains the original square coordinates. |
| Server to client | `{"type":"rejected","reason":"Unknown shape"}` | A valid command referenced a missing square or exceeded the room capacity. |

```mermaid
sequenceDiagram
    participant A as Editor in design
    participant S as Node server
    participant B as Peer in design
    A->>S: Add square
    S->>S: Check ID and advance room revision
    S-->>A: Room snapshot
    S-->>B: Same room snapshot
```

Each room owns a peer set, shape map, and revision counter. The server binds a socket to its room during the upgrade. Edit messages cannot select a different destination room. The server applies accepted edits synchronously in arrival order and sends a full snapshot to peers in that room. Repeating an add with the same ID returns the current snapshot without creating a duplicate or changing the revision. The React client uses per-square optimistic concurrency on drop.

The demo caps the process at 32 connected sockets and 64 rooms. Each room holds up to 64 shapes. Closed sockets leave the peer set. Rooms survive disconnects until the process restarts. Room names route messages and carry no access control. Authentication and cross-process fan-out are separate milestones.

**Interview follow-up.** Can Redis Pub/Sub alone make revisions reliable across replicas? It can distribute updates to gateways, but a disconnected subscriber needs a durable way to recover edits. Store board revisions and operations in PostgreSQL with a per-board ordering boundary. A gateway can then use Redis for fast fan-out and fetch a snapshot or missing revisions after reconnect.

## Drag previews and conflict detection

The browser captures a square's revision when a drag starts. Intermediate positions are displayed locally and sent as transient cursor messages with a `previewShape` identifier at most once per 50 ms. A preview changes neither the board state nor the revision. Releasing the pointer sends one placement immediately with the captured revision.

If two editors start dragging the same square at revision 4, the first accepted release changes it to revision 5. The second release still expects 4, so the server rejects it and the UI asks the editor to retry. Moving a different square does not invalidate that release. Omitting the version remains available for legacy clients in this demo.

The browser reconnects after socket closure with exponential delays from 500 ms up to 8 seconds. Editing resumes after the server sends a fresh snapshot. Unacknowledged offline edits are discarded locally rather than replayed over newer state. If a drop reached the server before transport closed, its result is visible in the reconnect snapshot. In-memory rooms reset on server restart. PostgreSQL mode restores committed snapshots. See [persistence](persistence.md).

**Interview follow-up.** Why use per-square revisions in addition to a room revision? A room revision orders snapshots, while a square revision identifies the specific state a user edited. A concurrent change elsewhere in the room should not reject that user's move.
