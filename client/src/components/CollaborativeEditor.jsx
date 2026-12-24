import { useEffect, useRef, useState } from 'react';
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import { MonacoBinding } from 'y-monaco';
import { monaco, setupMonaco } from '../utils/monacoTheme';
import { roomsApi } from '../services/api';
import Button from './Button';
import ExecutionPanel from './ExecutionPanel';
import AiAssistantPanel from './AiAssistantPanel';
import FileExplorer from './FileExplorer';
import RoomChatPanel from './RoomChatPanel';

// Strictly Graphite & Lime / warm palette — zero blue, violet, or purple
const CURSOR_COLORS = [
  '#E9F056',
  '#FFB347',
  '#9CCC65',
  '#FF8A65',
  '#FFD54F',
  '#AED581'
];

function pickColor(userId = '') {
  let hash = 0;
  for (let i = 0; i < userId.length; i += 1) {
    hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
  }
  return CURSOR_COLORS[hash % CURSOR_COLORS.length];
}

export default function CollaborativeEditor({
  roomId,
  roomTitle,
  roomRole,
  roomStatus = 'active',
  user,
  files = [],
  activeFile,
  onBack,
  onLogout,
  membersMenu,
  errorBanner,
  statusBanner,
  onSelectFile,
  onCreateFile,
  onRenameFile,
  onDeleteFile,
  fileError,
  onDismissFileError,
  onFilesUpdated,
  onRoomDeleted,
  onCollaboratorsChange
}) {
  const editorContainerRef = useRef(null);
  const editorInstanceRef = useRef(null);
  const styleTagRef = useRef(null);
  const [status, setStatus] = useState('reconnecting');
  const [collaborators, setCollaborators] = useState([]);
  const [revokedMsg, setRevokedMsg] = useState('');
  const [stdin, setStdin] = useState('');
  const [running, setRunning] = useState(false);
  const [execError, setExecError] = useState('');
  const [execResult, setExecResult] = useState(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiResult, setAiResult] = useState(null);
  const [aiTargetRange, setAiTargetRange] = useState(null);
  const [requestedSnapshot, setRequestedSnapshot] = useState(null);
  const [openTabIds, setOpenTabIds] = useState([]);
  const [rightOpen, setRightOpen] = useState(true);
  const [rightTab, setRightTab] = useState('ai');
  const [bottomOpen, setBottomOpen] = useState(false);
  const [cursorPos, setCursorPos] = useState({ line: 1, col: 1 });

  const isCompleted = roomStatus === 'completed';
  const canEdit = (roomRole === 'owner' || roomRole === 'editor') && !isCompleted;
  const activeFileId = activeFile?.id || '';
  const activeLang = activeFile?.language === 'cpp' ? 'cpp' : 'python';

  useEffect(() => {
    setOpenTabIds((prev) => {
      const validIds = new Set(files.filter((f) => !f.is_folder).map((f) => f.id));
      const filtered = prev.filter((id) => validIds.has(id));
      if (activeFileId && validIds.has(activeFileId) && !filtered.includes(activeFileId)) {
        filtered.push(activeFileId);
      }
      return filtered;
    });
  }, [files, activeFileId]);

  useEffect(() => {
    setupMonaco();
    const container = editorContainerRef.current;
    if (!container || !activeFileId) return undefined;

    setRevokedMsg('');
    setStatus('reconnecting');
    setAiResult(null);
    setAiError('');

    const ydoc = new Y.Doc();
    const ytext = ydoc.getText('monaco');

    const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsBaseUrl =
      import.meta.env.VITE_WS_URL ||
      `${wsProtocol}//${window.location.host}/ws/rooms/${roomId}/files`;

    const provider = new WebsocketProvider(wsBaseUrl, activeFileId, ydoc, {
      connect: true
    });

    const myColor = pickColor(user.id);
    provider.awareness.setLocalStateField('user', {
      name: user.username,
      color: myColor
    });

    const editor = monaco.editor.create(container, {
      value: '',
      language: activeLang,
      theme: 'graphite-lime',
      readOnly: !canEdit,
      automaticLayout: true,
      minimap: { enabled: false },
      fontSize: 14,
      fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      lineNumbers: 'on',
      roundedSelection: false,
      scrollBeyondLastLine: false,
      tabSize: activeLang === 'cpp' ? 2 : 4,
      padding: { top: 12, bottom: 12 }
    });
    editorInstanceRef.current = editor;
    setCursorPos({ line: 1, col: 1 });
    const cursorSub = editor.onDidChangeCursorPosition((e) => {
      setCursorPos({ line: e.position.lineNumber, col: e.position.column });
    });

    const binding = new MonacoBinding(
      ytext,
      editor.getModel(),
      new Set([editor]),
      provider.awareness
    );

    const styleEl = document.createElement('style');
    document.head.appendChild(styleEl);
    styleTagRef.current = styleEl;

    const updateAwarenessUI = () => {
      const states = provider.awareness.getStates();
      const usersList = [];
      let cssRules = '';

      states.forEach((state, clientId) => {
        if (!state?.user) return;
        const name = state.user.name || 'Member';
        const color = state.user.color || '#E9F056';
        usersList.push({ clientId, name, color });

        if (clientId !== ydoc.clientID) {
          cssRules += `
            .yRemoteSelection-${clientId} {
              background-color: ${color}33;
            }
            .yRemoteSelectionHead-${clientId} {
              border-left: 2px solid ${color};
              position: relative;
            }
            .yRemoteSelectionHead-${clientId}::after {
              content: "${name.replace(/["\\]/g, '')}";
              position: absolute;
              top: -1.35em;
              left: -2px;
              background: ${color};
              color: #0B0D10;
              font-size: 11px;
              font-weight: 700;
              padding: 1px 5px;
              border-radius: 3px;
              white-space: nowrap;
              pointer-events: none;
              z-index: 10;
            }
          `;
        }
      });

      styleEl.textContent = cssRules;
      setCollaborators(usersList);
      if (onCollaboratorsChange) {
        onCollaboratorsChange(usersList.length);
      }
    };

    provider.awareness.on('change', updateAwarenessUI);
    updateAwarenessUI();

    const handleStatus = ({ status: nextStatus }) => {
      if (nextStatus === 'connected') {
        setStatus('connected');
      } else if (nextStatus === 'connecting') {
        setStatus('reconnecting');
      } else {
        setStatus('offline');
      }
    };

    const handleConnectionClose = (event) => {
      if (event?.code === 4006) {
        provider.shouldConnect = false;
        setStatus('offline');
        onRoomDeleted?.();
        return;
      }
      if (event?.code === 4005) {
        onCollaboratorsChange?.();
        return;
      }
      if (event?.code === 4001 || event?.code === 4003 || event?.code === 4004) {
        provider.shouldConnect = false;
        setStatus('offline');
        setRevokedMsg(
          event.code === 4004
            ? 'This file was deleted.'
            : event.code === 4003
              ? 'Disconnected: you were removed from this room.'
              : 'Disconnected: your session ended.'
        );
      } else if (!navigator.onLine) {
        setStatus('offline');
      } else {
        setStatus('reconnecting');
      }
    };

    const handleOnline = () => setStatus(provider.wsconnected ? 'connected' : 'reconnecting');
    const handleOffline = () => setStatus('offline');

    provider.on('status', handleStatus);
    provider.on('connection-close', handleConnectionClose);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      provider.off('status', handleStatus);
      provider.off('connection-close', handleConnectionClose);
      provider.awareness.off('change', updateAwarenessUI);
      binding.destroy();
      provider.destroy();
      cursorSub.dispose();
      editor.dispose();
      editorInstanceRef.current = null;
      ydoc.destroy();
      if (styleEl.parentNode) {
        styleEl.parentNode.removeChild(styleEl);
      }
    };
  }, [roomId, activeFileId, activeLang, canEdit, user.id, user.username]);

  const flushCurrentFile = async () => {
    if (!canEdit || !activeFileId) return;
    try {
      await roomsApi.saveFile(roomId, activeFileId);
    } catch {
      // Best-effort save before switch/rename/run
    }
  };

  const handleSelectTab = async (fileId) => {
    if (fileId === activeFileId) return;
    await flushCurrentFile();
    onSelectFile(fileId);
  };

  const handleCloseTab = async (e, fileId) => {
    e.stopPropagation();
    if (openTabIds.length <= 1) return;
    if (fileId === activeFileId) {
      await flushCurrentFile();
    }
    const remaining = openTabIds.filter((id) => id !== fileId);
    setOpenTabIds(remaining);
    if (fileId === activeFileId && remaining.length > 0) {
      onSelectFile(remaining[remaining.length - 1]);
    }
  };

  const handleRun = async () => {
    const code = editorInstanceRef.current?.getValue() || '';
    if (!code.trim()) {
      setExecError('Editor is empty.');
      return;
    }
    setRunning(true);
    setExecError('');
    setBottomOpen(true);
    try {
      await flushCurrentFile();
      const data = await roomsApi.execute(roomId, {
        fileId: activeFileId || undefined,
        language: activeLang,
        code,
        stdin
      });
      setExecResult(data.result);
    } catch (err) {
      setExecError(err.message);
      setExecResult(null);
    } finally {
      setRunning(false);
    }
  };

  const getLatestErrorText = () => {
    if (execError) return execError;
    if (!execResult) return '';
    const parts = [];
    if (execResult.compile?.stderr) parts.push(execResult.compile.stderr);
    if (execResult.run?.stderr) parts.push(execResult.run.stderr);
    return parts.join('\n').slice(0, 4000);
  };

  const getTargetCodeAndRange = () => {
    const editor = editorInstanceRef.current;
    if (!editor) return { code: '', selection: null };
    const model = editor.getModel();
    const sel = editor.getSelection();
    if (sel && !sel.isEmpty() && model) {
      return {
        code: model.getValueInRange(sel),
        selection: sel
      };
    }
    return {
      code: editor.getValue(),
      selection: null
    };
  };

  const handleRequestAi = async (action) => {
    const { code, selection } = getTargetCodeAndRange();
    if (!code.trim()) {
      setAiError('Editor is empty.');
      return;
    }

    setAiLoading(true);
    setAiError('');
    setRequestedSnapshot(code);
    setAiTargetRange(selection);

    try {
      const data = await roomsApi.aiAssist(roomId, {
        action,
        language: activeLang,
        code: code.slice(0, 12000),
        errorText: getLatestErrorText()
      });
      setAiResult(data.result);
    } catch (err) {
      setAiError(err.message);
      setAiResult(null);
    } finally {
      setAiLoading(false);
    }
  };

  const getCurrentTargetCode = () => {
    const editor = editorInstanceRef.current;
    if (!editor) return '';
    const model = editor.getModel();
    if (aiTargetRange && model) {
      return model.getValueInRange(aiTargetRange);
    }
    return editor.getValue();
  };

  const handleApplySuggestedCode = (suggestedCode) => {
    if (!canEdit) return;
    const editor = editorInstanceRef.current;
    if (!editor) return;
    const model = editor.getModel();
    if (!model) return;
    const range = aiTargetRange || model.getFullModelRange();
    editor.executeEdits('ai-assistant', [
      {
        range,
        text: suggestedCode,
        forceMoveMarkers: true
      }
    ]);
    setAiResult((prev) => (prev ? { ...prev, suggestedCode: null } : null));
  };

  const statusLabel =
    status === 'connected'
      ? 'Connected'
      : status === 'reconnecting'
        ? 'Reconnecting...'
        : 'Offline';

  return (
    <div className="editor-shell">
      <header className="room-topbar">
        <div className="room-topbar-left">
          <Button
            type="button"
            variant="secondary"
            className="btn btn-secondary btn-sm room-back-btn"
            onClick={onBack}
          >
            ← Back
          </Button>
          <strong className="workspace-room-title" title={roomTitle}>
            {roomTitle}
          </strong>
          <span className="room-role-badge">{roomRole}</span>
          {isCompleted ? <span className="room-completed-badge">Completed</span> : null}
          <span
            className={`status-pill ${status === 'connected' ? 'status-connected' : 'status-warning'}`}
            role="status"
            aria-live="polite"
          >
            {statusLabel}
          </span>
        </div>

        <div className="room-topbar-right">
          <div className="avatar-stack" aria-label="Active collaborators">
            {collaborators.map((c) => (
              <span
                key={c.clientId}
                className="avatar-dot"
                title={c.name}
                style={{ borderColor: c.color, color: c.color }}
              >
                {(c.name || '?').slice(0, 1).toUpperCase()}
                <span className="avatar-online-dot" aria-hidden="true" />
              </span>
            ))}
          </div>

          <Button
            type="button"
            variant="primary"
            className="btn btn-primary btn-sm run-btn"
            onClick={handleRun}
            disabled={running || !activeFileId}
          >
            {running ? (
              <>
                <span className="btn-spinner" aria-hidden="true" />
                Running...
              </>
            ) : (
              '▶ Run'
            )}
          </Button>

          {membersMenu}

          <Button
            type="button"
            variant="secondary"
            className="btn btn-secondary btn-sm"
            onClick={() => setRightOpen((prev) => !prev)}
          >
            {rightOpen ? 'Hide AI & Chat' : 'AI & Chat'}
          </Button>

          {onLogout ? (
            <Button
              type="button"
              variant="secondary"
              className="btn btn-secondary btn-sm"
              onClick={onLogout}
            >
              Log out
            </Button>
          ) : null}
        </div>
      </header>

      {errorBanner ? (
        <div className="alert-warning room-inline-alert" role="alert">
          {errorBanner}
        </div>
      ) : null}
      {statusBanner ? (
        <div className="alert-accent room-inline-alert" role="status">
          {statusBanner}
        </div>
      ) : null}
      {revokedMsg ? (
        <div className="alert-warning room-inline-alert" role="alert">
          {revokedMsg}
        </div>
      ) : null}

      <div className={`vscode-grid ${rightOpen ? '' : 'no-right'}`}>
        <FileExplorer
          files={files}
          activeFileId={activeFileId}
          canEdit={canEdit}
          fileError={fileError}
          onDismissFileError={onDismissFileError}
          onOpenFile={handleSelectTab}
          onCreateEntry={onCreateFile}
          onRenameOrMove={onRenameFile}
          onDeleteEntry={onDeleteFile}
          onFlushActive={flushCurrentFile}
        />

        <div className="vscode-center">
          {/* Closable Editor Tabs */}
          <div className="file-tabs" role="tablist" aria-label="Open files">
            {openTabIds.map((tabId) => {
              const file = files.find((f) => f.id === tabId);
              if (!file) return null;
              return (
                <div
                  key={file.id}
                  className={`file-tab ${file.id === activeFileId ? 'active' : ''}`}
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={file.id === activeFileId}
                    className="file-tab-btn"
                    onClick={() => handleSelectTab(file.id)}
                  >
                    <span
                      className={`file-type-badge tab-type-icon ext-${file.name.split('.').pop()?.toLowerCase() || 'txt'}`}
                      aria-hidden="true"
                    >
                      {file.name.endsWith('.py')
                        ? 'Py'
                        : /\.(cpp|cc|cxx|h|hpp|c)$/i.test(file.name)
                          ? 'C+'
                          : /\.(js|jsx|ts|tsx)$/i.test(file.name)
                            ? 'JS'
                            : file.name.endsWith('.json')
                              ? '{}'
                              : file.name.endsWith('.md')
                                ? 'MD'
                                : '•'}
                    </span>
                    {file.name}
                  </button>
                  {openTabIds.length > 1 ? (
                    <button
                      type="button"
                      className="file-tab-close"
                      aria-label={`Close ${file.name}`}
                      onClick={(e) => handleCloseTab(e, file.id)}
                    >
                      ×
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>

          <div
            ref={editorContainerRef}
            className="editor-container"
            aria-label="Collaborative code editor"
          />

          <ExecutionPanel
            stdin={stdin}
            onStdinChange={setStdin}
            running={running}
            execError={execError}
            result={execResult}
            open={bottomOpen}
            onToggle={() => setBottomOpen((prev) => !prev)}
          />
        </div>

        {rightOpen ? (
          <div className="right-dock">
            <div className="tab-row" style={{ marginBottom: 0 }}>
              <button
                type="button"
                className={`tab-btn ${rightTab === 'ai' ? 'active' : ''}`}
                onClick={() => setRightTab('ai')}
              >
                AI Assistant
              </button>
              <button
                type="button"
                className={`tab-btn ${rightTab === 'chat' ? 'active' : ''}`}
                onClick={() => setRightTab('chat')}
              >
                Room Chat
              </button>
            </div>

            {rightTab === 'ai' ? (
              <AiAssistantPanel
                onRequestAi={handleRequestAi}
                getCurrentTargetCode={getCurrentTargetCode}
                onApplySuggestedCode={handleApplySuggestedCode}
                canApply={canEdit}
                loading={aiLoading}
                aiError={aiError}
                aiResult={aiResult}
                requestedSnapshot={requestedSnapshot}
                onDismissSuggestion={() =>
                  setAiResult((prev) => (prev ? { ...prev, suggestedCode: null } : null))
                }
              />
            ) : (
              <RoomChatPanel roomId={roomId} onFilesUpdated={onFilesUpdated} />
            )}
          </div>
        ) : null}
      </div>

      <footer className="room-statusbar" aria-label="Editor status">
        <div className="room-statusbar-left">
          <span>{activeLang === 'cpp' ? 'C++' : 'Python'}</span>
          <span>
            Ln {cursorPos.line}, Col {cursorPos.col}
          </span>
        </div>
        <div className="room-statusbar-right">
          <span className={`statusbar-conn ${status === 'connected' ? 'is-online' : 'is-warn'}`}>
            ● {statusLabel}
          </span>
        </div>
      </footer>
    </div>
  );
}
