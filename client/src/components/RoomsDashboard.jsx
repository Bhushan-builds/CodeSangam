import { useCallback, useEffect, useRef, useState } from 'react';
import { authApi, roomsApi } from '../services/api';
import Button from './Button';
import CollaborativeEditor from './CollaborativeEditor';
import DashboardGalaxyBg from './DashboardGalaxyBg';

function extractToken(rawInput) {
  const trimmed = rawInput.trim();
  try {
    const url = new URL(trimmed);
    return url.searchParams.get('invite') || trimmed;
  } catch {
    return trimmed;
  }
}

export default function RoomsDashboard({
  user,
  initialInviteToken = '',
  onSessionMismatch,
  onLogout,
  onRoomChange
}) {
  const [rooms, setRooms] = useState([]);
  const [selectedRoom, setSelectedRoom] = useState(null);
  const [files, setFiles] = useState([]);
  const [activeFileId, setActiveFileId] = useState('');
  const [fileError, setFileError] = useState('');
  const [inviteTokenDisplay, setInviteTokenDisplay] = useState('');
  const [membersMenuOpen, setMembersMenuOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [title, setTitle] = useState('');
  const [language, setLanguage] = useState('python');
  const [joinInput, setJoinInput] = useState(initialInviteToken);
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');
  const titleInputRef = useRef(null);

  const verifyCurrentUser = useCallback(async () => {
    try {
      const me = await authApi.me();
      if (me.user.id !== user.id) {
        onSessionMismatch?.(me.user);
        return false;
      }
      return true;
    } catch {
      onSessionMismatch?.(null);
      return false;
    }
  }, [user.id, onSessionMismatch]);

  const loadRooms = useCallback(async () => {
    try {
      const data = await roomsApi.list();
      setRooms(data.rooms);
    } catch (err) {
      setError(err.message);
      await verifyCurrentUser();
    }
  }, [verifyCurrentUser]);

  useEffect(() => {
    loadRooms();
  }, [loadRooms]);

  useEffect(() => {
    onRoomChange?.(Boolean(selectedRoom));
  }, [selectedRoom, onRoomChange]);

  const loadFiles = useCallback(async (roomId) => {
    try {
      const data = await roomsApi.listFiles(roomId);
      setFiles(data.files);
      setActiveFileId((prev) => {
        if (prev && data.files.some((f) => f.id === prev && !f.is_folder)) return prev;
        return data.files.find((f) => !f.is_folder)?.id || '';
      });
    } catch (err) {
      setFileError(err.message);
    }
  }, []);

  const openRoom = useCallback(async (roomId) => {
    setError('');
    setFileError('');
    try {
      const data = await roomsApi.getOne(roomId);
      setSelectedRoom(data.room);
      setInviteTokenDisplay('');
      await loadFiles(roomId);
    } catch (err) {
      setSelectedRoom(null);
      setFiles([]);
      setActiveFileId('');
      setError(err.message);
      await verifyCurrentUser();
    }
  }, [verifyCurrentUser, loadFiles]);

  // Keep member list fresh while a room is open so newly joined members appear with Remove button
  useEffect(() => {
    if (!selectedRoom?.id) return undefined;
    const timer = setInterval(() => {
      roomsApi
        .getOne(selectedRoom.id)
        .then((data) => {
          setSelectedRoom(data.room);
        })
        .catch(async () => {
          setSelectedRoom(null);
          await loadRooms();
          await verifyCurrentUser();
        });
    }, 4000);
    return () => clearInterval(timer);
  }, [selectedRoom?.id, loadRooms, verifyCurrentUser]);

  const handleCreateRoom = async (e) => {
    e.preventDefault();
    setError('');
    setStatusMsg('');
    try {
      const data = await roomsApi.create({ title, language });
      setTitle('');
      setStatusMsg('Private room created. Share the invite link below with collaborators.');
      await loadRooms();
      const details = await roomsApi.getOne(data.room.id);
      setSelectedRoom(details.room);
      setInviteTokenDisplay(data.inviteToken);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleJoinRoom = async (e) => {
    e.preventDefault();
    setError('');
    setStatusMsg('');
    try {
      const token = extractToken(joinInput);
      const data = await roomsApi.join(token);
      setJoinInput('');
      setStatusMsg(`Joined "${data.room.title}".`);
      await loadRooms();
      await openRoom(data.room.id);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleResetInvite = async () => {
    if (!selectedRoom) return;
    setError('');
    setStatusMsg('');
    try {
      const data = await roomsApi.resetInvite(selectedRoom.id);
      setInviteTokenDisplay(data.inviteToken);
      setStatusMsg('Invite link reset. Previous invite links are now invalid.');
    } catch (err) {
      setError(err.message);
    }
  };

  const handleRemoveMember = async (memberId) => {
    if (!selectedRoom) return;
    setError('');
    setStatusMsg('');
    try {
      const data = await roomsApi.removeMember(selectedRoom.id, memberId);
      if (data.inviteToken) {
        setInviteTokenDisplay(data.inviteToken);
      }
      setStatusMsg(
        'Member removed, disconnected, and invite link reset so they cannot rejoin with the old link.'
      );
      await openRoom(selectedRoom.id);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleToggleComplete = async () => {
    if (!selectedRoom) return;
    setError('');
    setStatusMsg('');
    try {
      const isCompleted = selectedRoom.status === 'completed';
      const data = isCompleted
        ? await roomsApi.reopen(selectedRoom.id)
        : await roomsApi.complete(selectedRoom.id);
      setSelectedRoom((prev) =>
        prev ? { ...prev, status: data.room.status, completed_at: data.room.completed_at } : prev
      );
      setStatusMsg(
        isCompleted
          ? 'Room reopened. Editing is enabled again.'
          : 'Room marked completed. Pending edits saved and room is now read-only.'
      );
      loadRooms();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleLeaveRoom = async () => {
    if (!selectedRoom) return;
    setError('');
    setStatusMsg('');
    try {
      await roomsApi.leave(selectedRoom.id);
      setSelectedRoom(null);
      setFiles([]);
      setActiveFileId('');
      setMembersMenuOpen(false);
      setStatusMsg('You left the room.');
      await loadRooms();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleDeleteRoom = async () => {
    if (!selectedRoom) return;
    setError('');
    setStatusMsg('');
    try {
      await roomsApi.deleteRoom(selectedRoom.id, deleteConfirmText);
      setSelectedRoom(null);
      setFiles([]);
      setActiveFileId('');
      setMembersMenuOpen(false);
      setDeleteConfirmText('');
      setStatusMsg('Room deleted.');
      await loadRooms();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleRoomDeleted = useCallback(() => {
    setSelectedRoom(null);
    setFiles([]);
    setActiveFileId('');
    setMembersMenuOpen(false);
    setStatusMsg('This room was deleted by the owner.');
    loadRooms();
  }, [loadRooms]);

  const handleCreateFile = async (name, isFolder = false) => {
    if (!selectedRoom) return false;
    setFileError('');
    try {
      const data = await roomsApi.createFile(selectedRoom.id, name, isFolder);
      await loadFiles(selectedRoom.id);
      if (!data.file.is_folder) {
        setActiveFileId(data.file.id);
      }
      return true;
    } catch (err) {
      setFileError(err.message);
      return false;
    }
  };

  const handleRenameFile = async (fileId, name) => {
    if (!selectedRoom) return false;
    setFileError('');
    try {
      await roomsApi.renameFile(selectedRoom.id, fileId, name);
      await loadFiles(selectedRoom.id);
      return true;
    } catch (err) {
      setFileError(err.message);
      return false;
    }
  };

  const handleDeleteFile = async (fileId) => {
    if (!selectedRoom) return;
    setFileError('');
    try {
      await roomsApi.deleteFile(selectedRoom.id, fileId);
      await loadFiles(selectedRoom.id);
    } catch (err) {
      setFileError(err.message);
    }
  };

  const handleBackToRooms = () => {
    setSelectedRoom(null);
    setFiles([]);
    setActiveFileId('');
    setFileError('');
    setStatusMsg('');
    setError('');
    setMembersMenuOpen(false);
    loadRooms();
  };

  const activeFile =
    files.find((f) => f.id === activeFileId && !f.is_folder) ||
    files.find((f) => !f.is_folder) ||
    null;

  const inviteUrl = inviteTokenDisplay
    ? `${window.location.origin}/?invite=${inviteTokenDisplay}`
    : '';

  if (selectedRoom) {
    const membersMenu = (
      <div className="workspace-menu-wrap">
        <Button
          type="button"
          variant="secondary"
          className="btn btn-secondary btn-sm"
          onClick={() => setMembersMenuOpen((prev) => !prev)}
        >
          Members ({selectedRoom.members.length}) &amp; Invite ▾
        </Button>

        {membersMenuOpen ? (
          <div className="members-popover panel" role="dialog" aria-label="Room members and invite">
            <div className="explorer-header" style={{ marginBottom: '0.5rem' }}>
              <span className="exec-label">Members ({selectedRoom.members.length})</span>
              <div className="file-item-actions">
                <Button
                  type="button"
                  variant="secondary"
                  className="btn btn-secondary btn-sm"
                  onClick={() => openRoom(selectedRoom.id)}
                >
                  Refresh
                </Button>
                {selectedRoom.role === 'owner' ? (
                  <Button
                    type="button"
                    variant="secondary"
                    className="btn btn-secondary btn-sm"
                    onClick={handleResetInvite}
                  >
                    Reset invite
                  </Button>
                ) : null}
              </div>
            </div>

            {inviteUrl ? (
              <div className="invite-box" style={{ marginBottom: '0.6rem' }}>
                <span>{inviteUrl}</span>
                <Button
                  type="button"
                  variant="primary"
                  className="btn btn-primary btn-sm"
                  onClick={() => navigator.clipboard?.writeText(inviteUrl)}
                >
                  Copy
                </Button>
              </div>
            ) : null}

                <div className="stack-md" style={{ gap: '0.4rem' }}>
                  {selectedRoom.members.map((member) => (
                    <div key={member.id} className="member-row">
                      <div>
                        <strong>{member.username}</strong>{' '}
                        <span className="room-meta">({member.role})</span>
                      </div>
                      {selectedRoom.role === 'owner' &&
                      selectedRoom.owner_id === user.id &&
                      member.id !== selectedRoom.owner_id ? (
                        <Button
                          type="button"
                          variant="secondary"
                          className="btn btn-secondary btn-sm btn-remove"
                          onClick={() => handleRemoveMember(member.id)}
                        >
                          Remove
                        </Button>
                      ) : null}
                    </div>
                  ))}
                </div>

                <div className="popover-actions">
                  <a
                    className="btn btn-secondary btn-sm btn-block"
                    href={roomsApi.exportZipUrl(selectedRoom.id)}
                    download
                  >
                    Download ZIP
                  </a>

                  {selectedRoom.role === 'owner' ? (
                    <>
                      <Button
                        type="button"
                        variant="secondary"
                        className="btn btn-secondary btn-sm btn-block"
                        onClick={handleToggleComplete}
                      >
                        {selectedRoom.status === 'completed'
                          ? 'Reopen room'
                          : 'Mark completed'}
                      </Button>

                      <div className="delete-room-box">
                        <input
                          type="text"
                          className="field-input file-input-sm"
                          placeholder={`Type "${selectedRoom.title}" to delete`}
                          value={deleteConfirmText}
                          onChange={(e) => setDeleteConfirmText(e.target.value)}
                          aria-label="Confirm room name to delete"
                        />
                        <Button
                          type="button"
                          variant="secondary"
                          className="btn btn-secondary btn-sm btn-remove btn-block"
                          disabled={deleteConfirmText.trim() !== selectedRoom.title.trim()}
                          onClick={handleDeleteRoom}
                        >
                          Delete room
                        </Button>
                      </div>
                    </>
                  ) : (
                    <Button
                      type="button"
                      variant="secondary"
                      className="btn btn-secondary btn-sm btn-remove btn-block"
                      onClick={handleLeaveRoom}
                    >
                      Leave room
                    </Button>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        );

        return (
          <section className="workspace-shell">
            <CollaborativeEditor
              roomId={selectedRoom.id}
              roomTitle={selectedRoom.title}
              roomRole={selectedRoom.role}
              roomStatus={selectedRoom.status || 'active'}
              user={user}
              files={files}
              activeFile={activeFile}
              onBack={handleBackToRooms}
              onLogout={onLogout}
              membersMenu={membersMenu}
              errorBanner={error}
              statusBanner={statusMsg}
              onSelectFile={setActiveFileId}
              onCreateFile={handleCreateFile}
              onRenameFile={handleRenameFile}
              onDeleteFile={handleDeleteFile}
              fileError={fileError}
              onDismissFileError={() => setFileError('')}
              onFilesUpdated={() => loadFiles(selectedRoom.id)}
              onRoomDeleted={handleRoomDeleted}
              onCollaboratorsChange={() => {
                roomsApi.getOne(selectedRoom.id).then((d) => setSelectedRoom(d.room)).catch(() => {});
              }}
            />
          </section>
        );
  }

  const ownedCount = rooms.filter((r) => r.role === 'owner').length;

  return (
    <section className="section-pad dashboard-page">
      <DashboardGalaxyBg />
      <div className="dash-container dashboard-content">
        {/* Row 1: Greeting left, stats right */}
        <header className="dash-row-1">
          <div>
            <h1 className="dash-greeting">
              Welcome back, <span className="dash-username">{user.username}</span>
            </h1>
            <p className="dash-sub">Pick a room and start building.</p>
          </div>

          <div className="dash-stats" aria-label="Room statistics">
            <div className="dash-stat-box">
              <span className="dash-stat-num">{rooms.length}</span>
              <span className="dash-stat-label">Total rooms</span>
            </div>
            <div className="dash-stat-box">
              <span className="dash-stat-num">{ownedCount}</span>
              <span className="dash-stat-label">Rooms you own</span>
            </div>
          </div>
        </header>

        {/* Row 2: Your rooms full width, 3-col grid */}
        <div className="panel dashboard-panel-glass">
          {error ? (
            <div className="alert-warning" role="alert" style={{ marginBottom: '1rem' }}>
              {error}
            </div>
          ) : null}
          {statusMsg ? (
            <div className="alert-accent" role="status" style={{ marginBottom: '1rem' }}>
              {statusMsg}
            </div>
          ) : null}

          <h2 className="section-heading" style={{ marginBottom: '1rem' }}>
            Your rooms ({rooms.length})
          </h2>

          {rooms.length === 0 ? (
            <div className="dash-empty-state">
              <p className="feature-desc">
                You haven&apos;t joined any rooms yet. Create a private room or paste an
                invite link below to get started.
              </p>
            </div>
          ) : (
            <div className="room-cards-3col">
              {rooms.map((room) => (
                <button
                  key={room.id}
                  type="button"
                  className="room-card-row room-card-tile"
                  onClick={() => openRoom(room.id)}
                >
                  <div className="room-card-top">
                    <span className="room-lang-badge">
                      {room.language === 'cpp' ? 'C++' : 'Py'}
                    </span>
                    <div className="room-card-badges">
                      {room.status === 'completed' ? (
                        <span className="room-completed-badge">Completed</span>
                      ) : null}
                      <span className="room-role-badge">{room.role}</span>
                    </div>
                  </div>
                  <div className="room-card-title">{room.title}</div>
                  <div className="room-card-open" aria-hidden="true">
                    Open →
                  </div>
                </button>
              ))}
              <button
                type="button"
                className="room-card-new"
                onClick={() => titleInputRef.current?.focus()}
              >
                <span>+ New room</span>
              </button>
            </div>
          )}
        </div>

        {/* Row 3: Create & Join side by side, equal height */}
        <div className="dash-row-3">
          <div className="panel dashboard-panel-glass dash-action-card">
            <h2 className="section-heading dash-panel-heading">
              <span className="dash-icon" aria-hidden="true">＋</span>
              Create private room
            </h2>
            <form className="form-stack dash-action-form" onSubmit={handleCreateRoom}>
              <label className="field-label">
                <span>Room title</span>
                <input
                  ref={titleInputRef}
                  className="field-input"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Graph Traversal Pair Session"
                  required
                  minLength={2}
                  maxLength={80}
                />
              </label>

              <label className="field-label">
                <span>Language</span>
                <select
                  className="field-select"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                >
                  <option value="python">Python</option>
                  <option value="cpp">C++</option>
                </select>
              </label>

              <div className="dash-action-footer">
                <Button type="submit" variant="primary" className="btn btn-primary btn-block">
                  Create room
                </Button>
              </div>
            </form>
          </div>

          <div className="panel dashboard-panel-glass dash-action-card">
            <h2 className="section-heading dash-panel-heading">
              <span className="dash-icon" aria-hidden="true">↗</span>
              Join by invite link
            </h2>
            <form className="form-stack dash-action-form" onSubmit={handleJoinRoom}>
              <label className="field-label">
                <span>Invite link or token</span>
                <input
                  className="field-input"
                  type="text"
                  value={joinInput}
                  onChange={(e) => setJoinInput(e.target.value)}
                  placeholder="Paste invite URL or token"
                  required
                />
              </label>
              <div className="dash-action-footer">
                <Button type="submit" variant="secondary" className="btn btn-secondary btn-block">
                  Join room
                </Button>
              </div>
            </form>
          </div>
        </div>
      </div>
    </section>
  );
}
