# Room-scoped whiteboard

Each WebSocket joins one room through `/board?room=design`. Room names use lowercase ASCII letters, digits, and hyphens, up to 40 characters. Omitting the query parameter joins the lobby. A fresh room starts with one square, and a reconnect receives the latest in-memory snapshot.

| Direction | Message | Meaning |
| --- | --- | --- |
| Client to server | `{"type":"add","id":"square-2","x":20,"y":30}` | Create a square with a stable client-generated identifier. |
| Client to server | `{"type":"place","id":"square-2","x":35,"y":45}` | Move an existing square. An omitted ID moves the original square. |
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

Each room owns a peer set, shape map, and revision counter. The server binds a socket to its room during the upgrade. Edit messages cannot select a different destination room. The server applies accepted edits synchronously in arrival order and sends a full snapshot to peers in that room. Repeating an add with the same ID returns the current snapshot without creating a duplicate or changing the revision. Concurrent moves to the same shape still use arrival order.

The demo caps the process at 32 connected sockets and 64 rooms. Each room holds up to 64 shapes. Closed sockets leave the peer set. Rooms survive disconnects until the process restarts. Room names route messages and carry no access control. Authentication, automatic reconnect, and durable history are separate milestones.

**Interview follow-up.** Can Redis Pub/Sub alone make revisions reliable across replicas? It can distribute updates to gateways, but a disconnected subscriber needs a durable way to recover edits. Store board revisions and operations in PostgreSQL with a per-board ordering boundary. A gateway can then use Redis for fast fan-out and fetch a snapshot or missing revisions after reconnect.
