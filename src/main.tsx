import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

type Snapshot = { type: 'snapshot'; version: number; shapes: { id: string; x: number; y: number }[] };
type Rejection = { type: 'rejected'; reason: string };
const room = new URLSearchParams(location.search).get('room') ?? 'lobby';

function Board() {
  const socket = useRef<WebSocket | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [status, setStatus] = useState('Connecting');
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState('original');
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const connection = new WebSocket(protocol + '//' + location.host + '/board?room=' + encodeURIComponent(room));
    socket.current = connection;
    connection.onmessage = (event) => {
      const message = JSON.parse(event.data) as Snapshot | Rejection;
      if (message.type === 'rejected') {
        setFeedback(message.reason);
        return;
      }
      setFeedback('');
      setSnapshot(message);
      setStatus('Connected');
    };
    connection.onclose = () => setStatus('Disconnected');
    return () => {
      connection.onmessage = null;
      connection.onclose = null;
      connection.close();
    };
  }, [attempt]);

  function place(event: MouseEvent<HTMLButtonElement>) {
    const connection = socket.current;
    if (connection?.readyState !== WebSocket.OPEN || !snapshot) return;
    const area = event.currentTarget.getBoundingClientRect();
    const clamp = (value: number) => Math.max(0, Math.min(100, value));
    const x = event.detail === 0 ? 50 : clamp(100 * (event.clientX - area.left) / area.width);
    const y = event.detail === 0 ? 50 : clamp(100 * (event.clientY - area.top) / area.height);
    connection.send(JSON.stringify({ type: 'place', id: selected, x, y }));
  }

  return <main>
    <header>
      <div><h1>Shared whiteboard</h1><p>Select a shape and click the board to move it.</p></div>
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
      disabled={status !== 'Connected'} onClick={place}>
      {snapshot?.shapes.map((shape) => <span key={shape.id}
        className={shape.id === selected ? 'shape selected' : 'shape'}
        style={{ left: shape.x + '%', top: shape.y + '%' }} />)}
    </button>
    {status === 'Disconnected' && <button type="button" onClick={() => {
      setStatus('Connecting');
      setAttempt(attempt + 1);
    }}>Reconnect</button>}
  </main>;
}

createRoot(document.getElementById('root')!).render(<Board />);
