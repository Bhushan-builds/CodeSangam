import { useEffect, useRef, useState } from 'react';
import Button from './Button';

const MAX_CHAT_LENGTH = 500;

function formatTime(iso) {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export default function RoomChatPanel({ roomId, onFilesUpdated }) {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [status, setStatus] = useState('connecting');
  const [chatError, setChatError] = useState('');
  const wsRef = useRef(null);
  const listEndRef = useRef(null);
  const filesCallbackRef = useRef(onFilesUpdated);

  useEffect(() => {
    filesCallbackRef.current = onFilesUpdated;
  }, [onFilesUpdated]);

  useEffect(() => {
    setMessages([]);
    setChatError('');
    setStatus('connecting');

    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsBase = `${wsProtocol}//${window.location.host}/ws/chat/${roomId}`;

    let ws;
    let closedByCleanup = false;
    let reconnectTimer = null;

    const connect = () => {
      ws = new WebSocket(wsBase);
      wsRef.current = ws;

      ws.onopen = () => {
        setStatus('connected');
        setChatError('');
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === 'history' && Array.isArray(data.messages)) {
            setMessages(data.messages);
          } else if (data.type === 'message' && data.message) {
            setMessages((prev) => [...prev, data.message]);
          } else if (data.type === 'files_updated') {
            filesCallbackRef.current?.();
          } else if (data.type === 'error' && data.error) {
            setChatError(data.error);
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onclose = (event) => {
        if (closedByCleanup) return;
        if (event.code === 4001 || event.code === 4003) {
          setStatus('offline');
          setChatError(
            event.code === 4003
              ? 'Chat disconnected: you were removed from this room.'
              : 'Chat disconnected: session ended.'
          );
          return;
        }
        setStatus('reconnecting');
        reconnectTimer = setTimeout(connect, 2000);
      };
    };

    connect();

    return () => {
      closedByCleanup = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) ws.close();
      wsRef.current = null;
    };
  }, [roomId]);

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'auto' });
  }, [messages.length]);

  const handleSend = (e) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed) return;
    if (trimmed.length > MAX_CHAT_LENGTH) {
      setChatError(`Message exceeds ${MAX_CHAT_LENGTH} character limit.`);
      return;
    }
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setChatError('Chat is not connected.');
      return;
    }
    setChatError('');
    ws.send(JSON.stringify({ type: 'message', content: trimmed }));
    setInput('');
  };

  return (
    <section className="chat-panel" aria-label="Room chat">
      <div className="chat-header">
        <span className="exec-label">Room Chat</span>
        <span
          className={`status-pill ${
            status === 'connected' ? 'status-connected' : 'status-warning'
          }`}
        >
          {status === 'connected'
            ? 'Connected'
            : status === 'offline'
              ? 'Offline'
              : 'Reconnecting...'}
        </span>
      </div>

      {chatError ? (
        <div className="alert-warning" role="alert">
          {chatError}
        </div>
      ) : null}

      <div className="chat-messages" role="log" aria-live="polite">
        {messages.length === 0 ? (
          <p className="exec-pre exec-pre-muted">
            No messages yet. Say hello to your room collaborators.
          </p>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} className="chat-msg">
              <div className="chat-msg-meta">
                <span className="chat-sender">{msg.username}</span>
                <span className="chat-time">{formatTime(msg.createdAt)}</span>
              </div>
              <p className="chat-text">{msg.content}</p>
            </div>
          ))
        )}
        <div ref={listEndRef} />
      </div>

      <form className="chat-form" onSubmit={handleSend}>
        <input
          type="text"
          className="field-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          maxLength={MAX_CHAT_LENGTH}
          placeholder="Send a plain-text message..."
          aria-label="Chat message"
          disabled={status !== 'connected'}
        />
        <Button
          type="submit"
          variant="primary"
          className="btn btn-primary btn-sm"
          disabled={status !== 'connected' || !input.trim()}
        >
          Send
        </Button>
      </form>
    </section>
  );
}
