import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

type Snapshot = { type: 'snapshot'; version: number; shapes: { id: string; x: number; y: number; revision: number }[] };
type Position = { x: number; y: number };
type Presence = { type: 'cursor'; peerId: string; previewShape?: string } & Position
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
  const [selected, setSelected] = useState('original');
  const [feedback, setFeedback] = useState('');
  const [cursors, setCursors] = useState<Record<string, Position & { previewShape?: string }>>({});
  const drag = useRef<{ pointerId: number; shapeId: string; revision: number } | null>(null);
  const [preview, setPreview] = useState<(Position & { shapeId: string }) | null>(null);
  const lastCursor = useRef(-Infinity);

  useEffect(() => {
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    let timer: ReturnType<typeof setTimeout> | undefined;
    let retries = 0;
    function connect() {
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
        retries = 0;
        setStatus('Connected');
      };
      connection.onclose = () => {
        drag.current = null;
        setCursors({});
        setPreview(null);
        setStatus('Reconnecting');
        const delay = Math.min(8_000, 500 * 2 ** Math.min(retries++, 4));
        timer = setTimeout(connect, delay);
      };
    }
    connect();
    return () => {
      clearTimeout(timer);
      const connection = socket.current;
      if (connection) {
        connection.onmessage = null;
        connection.onclose = null;
        connection.close();
      }
    };
  }, []);

  function send(message: object) {
    const connection = socket.current;
    if (connection?.readyState === WebSocket.OPEN) {
      connection.send(JSON.stringify(message));
    }
  }

  function place(shapeId: string, revision: number, point: Position) {
    send({ type: 'place', id: shapeId, expectedRevision: revision, ...point });
  }

  function trackPointer(event: PointerEvent<HTMLButtonElement>) {
    const now = performance.now();
    const point = position(event);
    const active = drag.current?.pointerId === event.pointerId ? drag.current : null;
    if (active) setPreview({ ...point, shapeId: active.shapeId });
    if (now - lastCursor.current >= intervalMs) {
      send({ type: 'cursor', ...point, previewShape: active?.shapeId });
      lastCursor.current = now;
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
        const shape = snapshot?.shapes.find((item) => item.id === selected);
        if (event.detail === 0 && shape) place(shape.id, shape.revision, { x: 50, y: 50 });
      }}
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0 || drag.current) return;
        const shape = snapshot?.shapes.find((item) => item.id === selected);
        if (!shape) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { pointerId: event.pointerId, shapeId: shape.id, revision: shape.revision };
      }}
      onPointerMove={trackPointer}
      onPointerUp={(event) => {
        if (drag.current?.pointerId !== event.pointerId) return;
        place(drag.current.shapeId, drag.current.revision, position(event));
        send({ type: 'cursor-left' });
        drag.current = null;
        setPreview(null);
      }}
      onLostPointerCapture={(event) => {
        if (drag.current?.pointerId !== event.pointerId) return;
        drag.current = null;
        setPreview(null);
        send({ type: 'cursor-left' });
      }}
      onPointerLeave={() => send({ type: 'cursor-left' })}>
      {snapshot?.shapes.map((shape) => <span key={shape.id}
        className={shape.id === selected ? 'shape selected' : 'shape'}
        style={{ left: shape.x + '%', top: shape.y + '%' }} />)}
      {preview && <span className="shape drag-preview" aria-hidden="true"
        style={{ left: preview.x + '%', top: preview.y + '%' }} />}
      {Object.entries(cursors).map(([id, point]) => <span key={id} className={point.previewShape ? 'shape drag-preview' : 'peer-cursor'}
        aria-hidden="true" style={{ left: point.x + '%', top: point.y + '%' }} />)}
    </button>
  </main>;
}

createRoot(document.getElementById('root')!).render(<Board />);
