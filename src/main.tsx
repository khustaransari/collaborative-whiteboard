import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

type Snapshot = { type: 'snapshot'; version: number; shapes: { id: string; x: number; y: number }[] };
type Position = { x: number; y: number };
type Presence = { type: 'cursor'; peerId: string } & Position
  | { type: 'cursor-left'; peerId: string };
const intervalMs = 50;

function position(event: PointerEvent<HTMLButtonElement>): Position {
  const area = event.currentTarget.getBoundingClientRect();
  const clamp = (value: number) => Math.max(0, Math.min(100, value));
  return {
    x: clamp(100 * (event.clientX - area.left) / area.width),
    y: clamp(100 * (event.clientY - area.top) / area.height),
  };
}

type Rejection = { type: 'rejected'; reason: string };
const room = new URLSearchParams(location.search).get('room') ?? 'lobby';

function Board() {
  const socket = useRef<WebSocket | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [status, setStatus] = useState('Connecting');
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState('original');
  const [feedback, setFeedback] = useState('');
  const [cursors, setCursors] = useState<Record<string, Position>>({});
  const drag = useRef<{ pointerId: number; shapeId: string } | null>(null);
  const lastMove = useRef(-Infinity);
  const lastCursor = useRef(-Infinity);

  useEffect(() => {
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const connection = new WebSocket(protocol + '//' + location.host + '/board?room=' + encodeURIComponent(room));
    socket.current = connection;
    connection.onmessage = (event) => {
      const message = JSON.parse(event.data) as Snapshot | Rejection | Presence;
      if (message.type === 'cursor' || message.type === 'cursor-left') {
        setCursors((previous) => {
          const updated = { ...previous };
          if (message.type === 'cursor') updated[message.peerId] = message;
          else delete updated[message.peerId];
          return updated;
        });
        return;
      }
      if (message.type === 'rejected') {
        setFeedback(message.reason);
        return;
      }
      setFeedback('');
      setSnapshot(message);
      setStatus('Connected');
    };
    connection.onclose = () => {
      drag.current = null;
      setCursors({});
      setStatus('Disconnected');
    };
    return () => {
      connection.onmessage = null;
      connection.onclose = null;
      connection.close();
    };
  }, [attempt]);

  function send(message: object) {
    const connection = socket.current;
    if (connection?.readyState === WebSocket.OPEN) {
      connection.send(JSON.stringify(message));
    }
  }

  function trackPointer(event: PointerEvent<HTMLButtonElement>) {
    const now = performance.now();
    const point = position(event);
    if (now - lastCursor.current >= intervalMs) {
      send({ type: 'cursor', ...point });
      lastCursor.current = now;
    }
    if (drag.current?.pointerId === event.pointerId && now - lastMove.current >= intervalMs) {
      send({ type: 'place', id: drag.current.shapeId, ...point });
      lastMove.current = now;
    }
  }

  return <main>
    <header>
      <div><h1>Shared whiteboard</h1><p>Select a square, then click or drag on the board.</p></div>
      <p role="status">{status}{snapshot ? ' · Version ' + snapshot.version : ''}</p>
    </header>
    <div className="controls">
      <form method="get">
        <label>Room <input name="room" defaultValue={room} pattern="[a-z0-9\\-]{1,40}" required /></label>
        <button>Join room</button>
      </form>
      <label>Shape <select value={selected} onChange={(event) => setSelected(event.target.value)}>
        {snapshot?.shapes.map((shape, index) =>
          <option key={shape.id} value={shape.id}>Square {index + 1}</option>)}
      </select></label>
      <button type="button" disabled={status !== 'Connected' || !snapshot || snapshot.shapes.length >= 64}
        onClick={() => {
          const offset = (snapshot!.shapes.length % 5) * 8;
          socket.current?.send(JSON.stringify({ type: 'add', id: crypto.randomUUID(), x: 25 + offset, y: 25 }));
        }}>Add square</button>
    </div>
    {feedback && <p role="alert">{feedback}</p>}
    <button type="button" className="board" aria-label="Place shape on board"
      disabled={status !== 'Connected'}
      onClick={(event) => {
        if (event.detail === 0) send({ type: 'place', id: selected, x: 50, y: 50 });
      }}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0 || drag.current) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointerId: event.pointerId, shapeId: selected };
        lastMove.current = -Infinity;
      }}
      onPointerMove={trackPointer}
      onPointerUp={(event) => {
        if (drag.current?.pointerId !== event.pointerId) return;
        send({ type: 'place', id: drag.current.shapeId, ...position(event) });
        drag.current = null;
      }}
      onLostPointerCapture={(event) => {
        if (drag.current?.pointerId === event.pointerId) drag.current = null;
      }}
      onPointerLeave={() => send({ type: 'cursor-left' })}>
      {snapshot?.shapes.map((shape) => <span key={shape.id}
        className={shape.id === selected ? 'shape selected' : 'shape'}
        style={{ left: shape.x + '%', top: shape.y + '%' }} />)}
      {Object.entries(cursors).map(([id, point]) => <span key={id} className="peer-cursor"
        aria-hidden="true" style={{ left: point.x + '%', top: point.y + '%' }} />)}
    </button>
    {status === 'Disconnected' && <button type="button" onClick={() => {
      setStatus('Connecting');
      setAttempt(attempt + 1);
    }}>Reconnect</button>}
  </main>;
}

createRoot(document.getElementById('root')!).render(<Board />);
