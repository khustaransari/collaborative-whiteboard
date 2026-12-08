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

## Dragging and cursor presence

During a drag, the browser sends at most one intermediate placement per 50 ms. Pointer release sends the final placement immediately, even inside that interval. Pointer capture keeps the drag active when the pointer crosses the board boundary. The server still orders these writes by arrival, so simultaneous drags can override each other.

The browser sends `{"type":"cursor","x":20,"y":30}` for presence. The server assigns the peer ID and sends the same coordinates with a `peerId` to other sockets in the room. It also limits cursor broadcasts to one per 50 ms per connection. A `cursor-left` message or socket closure clears that peer's marker. Cursor messages never advance the board revision and reconnect snapshots contain shapes only.

For a room with 20 active editors, 20 cursor updates per second each would yield up to 400 inbound cursor messages and 7,600 outbound deliveries per second. This is an illustrative estimate at the configured limit. At larger room sizes, gateways could reduce cursor update rates, send only to nearby viewers, or batch latest positions. Redis Pub/Sub is suitable for best-effort presence across gateways. PostgreSQL should store authoritative shape revisions.

**Interview follow-up.** Why send the final drop immediately? Throttling can omit the last intermediate position. Sending the release position ensures peers receive the intended endpoint while the socket remains connected. A later conflict policy must still decide which editor wins when two users move the same square.
