import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

type Snapshot = { version: number; shape: { x: number; y: number } };

function Board() {
  const socket = useRef<WebSocket | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [status, setStatus] = useState('Connecting');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const connection = new WebSocket(protocol + '//' + location.host + '/board');
    socket.current = connection;
    connection.onmessage = (event) => {
      setSnapshot(JSON.parse(event.data) as Snapshot);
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
    connection.send(JSON.stringify({ type: 'place', x, y }));
  }

  return <main>
    <header>
      <div><h1>Shared whiteboard</h1><p>Click the board to move the shape.</p></div>
      <p role="status">{status}{snapshot ? ' · Version ' + snapshot.version : ''}</p>
    </header>
    <button type="button" className="board" aria-label="Place shape on board"
      disabled={status !== 'Connected'} onClick={place}>
      {snapshot && <span className="shape" style={{
        left: snapshot.shape.x + '%', top: snapshot.shape.y + '%',
      }} />}
    </button>
    {status === 'Disconnected' && <button type="button" onClick={() => {
      setStatus('Connecting');
      setAttempt(attempt + 1);
    }}>Reconnect</button>}
  </main>;
}

createRoot(document.getElementById('root')!).render(<Board />);
