# A shared board in one Node.js process

The first slice synchronizes one movable square. The board uses percentages from zero to one hundred so clients with different screen sizes agree on its relative position. A fresh connection receives the latest state held in memory.

| Direction | Message | Meaning |
| --- | --- | --- |
| Client to server | `{"type":"place","x":20,"y":30}` | Request a position through `/board`. |
| Server to client | `{"type":"snapshot","version":1,"shape":{"x":20,"y":30}}` | The authoritative board state, sent on connection and after every accepted write. |

```mermaid
sequenceDiagram
    participant A as Tab A
    participant S as Node server
    participant B as Tab B
    A->>S: Place at 20%, 30%
    S->>S: Validate and advance version
    S-->>A: Snapshot 1
    S-->>B: Snapshot 1
    B->>S: Reconnect
    S-->>B: Latest snapshot
```

## Decision and limits

The server applies updates synchronously in arrival order and broadcasts the new snapshot. Last-arriving placement wins. Whole snapshots make reconnect simple for one shape. As boards grow, sending each edit as a revisioned operation reduces bandwidth. A later snapshot plus replay can recover a client that misses revisions.

The server bounds input size, rejects malformed placements, caps connections at 32 and disconnects peers when their send buffer grows. The browser origin check helps keep cross-site pages away from the local demo. Authentication, room isolation, cross-process fan-out and durable history are planned. Restarting the process resets the board.

**Interview follow-up.** What breaks if two Node.js instances own the same board? Each can assign the same version to a different edit and broadcast only to its own sockets. Keep a single ordering authority per board or assign revisions transactionally in PostgreSQL. Redis can distribute updates between instances. Clients still need durable catch-up when they miss a publish.
