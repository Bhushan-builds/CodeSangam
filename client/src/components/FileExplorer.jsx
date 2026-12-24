import { useEffect, useMemo, useState } from 'react';
import Button from './Button';

function fileTypeIcon(name = '') {
  const ext = name.split('.').pop()?.toLowerCase();
  if (ext === 'py') return 'Py';
  if (['cpp', 'cc', 'cxx', 'h', 'hpp', 'c'].includes(ext)) return 'C+';
  if (['js', 'jsx', 'ts', 'tsx'].includes(ext)) return 'JS';
  if (ext === 'json') return '{}';
  if (ext === 'md') return 'MD';
  return '•';
}

function buildTree(entries) {
  const root = { children: [], map: new Map() };
  const sorted = [...entries].sort((a, b) => {
    if (a.is_folder !== b.is_folder) return a.is_folder ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  for (const entry of sorted) {
    const parts = entry.name.split('/');
    let cursor = root;
    for (let i = 0; i < parts.length; i += 1) {
      const seg = parts[i];
      const fullPath = parts.slice(0, i + 1).join('/');
      let node = cursor.map.get(seg);
      if (!node) {
        node = {
          segment: seg,
          path: fullPath,
          entry: i === parts.length - 1 ? entry : null,
          isFolder: i < parts.length - 1 || entry.is_folder,
          children: [],
          map: new Map()
        };
        cursor.map.set(seg, node);
        cursor.children.push(node);
      } else if (i === parts.length - 1) {
        node.entry = entry;
        node.isFolder = entry.is_folder;
      }
      cursor = node;
    }
  }
  return root.children;
}

export default function FileExplorer({
  files,
  activeFileId,
  canEdit,
  fileError,
  onDismissFileError,
  onOpenFile,
  onCreateEntry,
  onRenameOrMove,
  onDeleteEntry,
  onFlushActive
}) {
  const [expanded, setExpanded] = useState(() => new Set());
  const [createState, setCreateState] = useState(null); // { isFolder, prefix, value }
  const [renameState, setRenameState] = useState(null); // { id, mode: 'rename'|'move', value }
  const [confirmDelete, setConfirmDelete] = useState(null); // entry
  const [contextMenu, setContextMenu] = useState(null); // { x, y, entry }

  const tree = useMemo(() => buildTree(files), [files]);
  const nonFolderCount = useMemo(
    () => files.filter((f) => !f.is_folder).length,
    [files]
  );

  useEffect(() => {
    const closeMenu = () => setContextMenu(null);
    window.addEventListener('click', closeMenu);
    return () => window.removeEventListener('click', closeMenu);
  }, []);

  const toggleFolder = (folderPath) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(folderPath)) next.delete(folderPath);
      else next.add(folderPath);
      return next;
    });
  };

  const startCreate = (isFolder, prefix = '') => {
    setContextMenu(null);
    setConfirmDelete(null);
    setRenameState(null);
    if (prefix) {
      setExpanded((prev) => new Set(prev).add(prefix));
    }
    setCreateState({
      isFolder,
      prefix,
      value: prefix ? `${prefix}/` : ''
    });
  };

  const submitCreate = async (e) => {
    e.preventDefault();
    if (!createState?.value.trim()) return;
    await onFlushActive?.();
    const ok = await onCreateEntry(createState.value.trim(), createState.isFolder);
    if (ok) setCreateState(null);
  };

  const submitRenameOrMove = async (e) => {
    e.preventDefault();
    if (!renameState?.value.trim()) return;
    await onFlushActive?.();
    const ok = await onRenameOrMove(renameState.id, renameState.value.trim());
    if (ok) setRenameState(null);
  };

  const handleContextMenu = (e, entry) => {
    if (!entry) return;
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY, entry });
  };

  const renderNodes = (nodes, depth = 0) =>
    nodes.map((node) => {
      const entry = node.entry;
      const isExpanded = expanded.has(node.path);
      const isActive = entry && !node.isFolder && entry.id === activeFileId;

      if (renameState && entry && renameState.id === entry.id) {
        return (
          <form
            key={node.path}
            className="file-rename-form"
            style={{ paddingLeft: `${depth * 12 + 4}px` }}
            onSubmit={submitRenameOrMove}
          >
            <input
              type="text"
              className="field-input file-input-sm"
              value={renameState.value}
              onChange={(e) => setRenameState({ ...renameState, value: e.target.value })}
              aria-label={renameState.mode === 'move' ? 'Move to path' : 'Rename path'}
              maxLength={240}
              autoFocus
            />
            <Button type="submit" variant="primary" className="btn btn-primary btn-sm">
              OK
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="btn btn-secondary btn-sm"
              onClick={() => setRenameState(null)}
            >
              ×
            </Button>
          </form>
        );
      }

      return (
        <div key={node.path}>
          <div
            className={`tree-row ${isActive ? 'active' : ''}`}
            style={{ paddingLeft: `${depth * 12 + 6}px` }}
            onContextMenu={(e) => handleContextMenu(e, entry)}
          >
            <button
              type="button"
              className="tree-label-btn"
              onClick={() => {
                if (node.isFolder) toggleFolder(node.path);
                else if (entry) onOpenFile(entry.id);
              }}
            >
              <span className="tree-icon" aria-hidden="true">
                {node.isFolder ? (
                  <span className="folder-icon-wrap">
                    <span className="folder-chevron">{isExpanded ? '▾' : '▸'}</span>
                    <svg className="folder-svg" width="13" height="13" viewBox="0 0 16 16" fill="currentColor">
                      <path d="M1.5 3.5A1.5 1.5 0 0 1 3 2h3.1l1.4 1.5H13A1.5 1.5 0 0 1 14.5 5v7.5A1.5 1.5 0 0 1 13 14H3a1.5 1.5 0 0 1-1.5-1.5v-9z" />
                    </svg>
                  </span>
                ) : (
                  <span className={`file-type-badge ext-${node.segment.split('.').pop()?.toLowerCase() || 'txt'}`}>
                    {fileTypeIcon(node.segment)}
                  </span>
                )}
              </span>
              <span className="tree-name">{node.segment}</span>
            </button>

            {canEdit && entry ? (
              <div className="file-item-actions tree-row-actions">
                {node.isFolder ? (
                  <button
                    type="button"
                    className="file-action-btn file-icon-btn"
                    title="New file inside folder"
                    aria-label={`New file inside ${node.segment}`}
                    onClick={() => startCreate(false, node.path)}
                  >
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                      <path d="M8 3v10M3 8h10" />
                    </svg>
                  </button>
                ) : null}
                <button
                  type="button"
                  className="file-action-btn file-icon-btn"
                  title="Rename or move"
                  aria-label={`Rename ${node.segment}`}
                  onClick={() =>
                    setRenameState({ id: entry.id, mode: 'rename', value: entry.name })
                  }
                >
                  <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M11.5 2.5l2 2L5 13H3v-2l8.5-8.5z" />
                  </svg>
                </button>
                {(node.isFolder || nonFolderCount > 1) ? (
                  <button
                    type="button"
                    className="file-action-btn file-icon-btn file-action-del"
                    title="Delete"
                    aria-label={`Delete ${node.segment}`}
                    onClick={() => setConfirmDelete(entry)}
                  >
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M2.5 4.5h11M6 4.5V3h4v1.5M4.5 4.5l.7 9h5.6l.7-9" />
                    </svg>
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>

          {node.isFolder && isExpanded && node.children.length > 0
            ? renderNodes(node.children, depth + 1)
            : null}
        </div>
      );
    });

  return (
    <aside className="file-sidebar" aria-label="Project file explorer">
      <div className="explorer-header">
        <span className="exec-label">Explorer ({files.length}/50)</span>
        {canEdit ? (
          <div className="file-item-actions">
            <button
              type="button"
              className="file-action-btn file-icon-btn"
              onClick={() => startCreate(false)}
              title="New File"
              aria-label="New File"
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M9 2H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V6L9 2z" />
                <path d="M8 7v4M6 9h4" />
              </svg>
            </button>
            <button
              type="button"
              className="file-action-btn file-icon-btn"
              onClick={() => startCreate(true)}
              title="New Folder"
              aria-label="New Folder"
            >
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M2 4a1 1 0 0 1 1-1h3.5l1.5 1.5H13a1 1 0 0 1 1 1V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4z" />
                <path d="M8 7v4M6 9h4" />
              </svg>
            </button>
          </div>
        ) : null}
      </div>

      {createState ? (
        <form className="file-create-form" onSubmit={submitCreate}>
          <input
            type="text"
            className="field-input file-input-sm"
            placeholder={createState.isFolder ? 'src/helpers' : 'src/utils.py'}
            value={createState.value}
            onChange={(e) => setCreateState({ ...createState, value: e.target.value })}
            aria-label={createState.isFolder ? 'New folder path' : 'New file path'}
            maxLength={240}
            autoFocus
          />
          <Button type="submit" variant="primary" className="btn btn-primary btn-sm">
            Create
          </Button>
          <Button
            type="button"
            variant="secondary"
            className="btn btn-secondary btn-sm"
            onClick={() => setCreateState(null)}
          >
            Cancel
          </Button>
        </form>
      ) : null}

      {confirmDelete ? (
        <div className="confirm-bar" role="alert">
          <span>
            Delete {confirmDelete.is_folder ? 'folder' : 'file'}{' '}
            <strong>{confirmDelete.name}</strong>?
          </span>
          <div className="file-item-actions">
            <Button
              type="button"
              variant="secondary"
              className="btn btn-secondary btn-sm btn-remove"
              onClick={async () => {
                await onDeleteEntry(confirmDelete.id);
                setConfirmDelete(null);
              }}
            >
              Confirm
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="btn btn-secondary btn-sm"
              onClick={() => setConfirmDelete(null)}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : null}

      {fileError ? (
        <div className="alert-warning alert-dismissible" role="alert">
          <span>{fileError}</span>
          {onDismissFileError ? (
            <button
              type="button"
              className="alert-close"
              aria-label="Dismiss error"
              onClick={onDismissFileError}
            >
              ×
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="file-list">{renderNodes(tree)}</div>

      {contextMenu ? (
        <div
          className="context-menu"
          style={{ top: contextMenu.y, left: contextMenu.x }}
          role="menu"
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.entry.is_folder ? (
            <button
              type="button"
              className="context-item"
              onClick={() => {
                toggleFolder(contextMenu.entry.name);
                setContextMenu(null);
              }}
            >
              {expanded.has(contextMenu.entry.name) ? 'Collapse' : 'Expand'}
            </button>
          ) : (
            <button
              type="button"
              className="context-item"
              onClick={() => {
                onOpenFile(contextMenu.entry.id);
                setContextMenu(null);
              }}
            >
              Open
            </button>
          )}

          {canEdit ? (
            <>
              {contextMenu.entry.is_folder ? (
                <>
                  <button
                    type="button"
                    className="context-item"
                    onClick={() => startCreate(false, contextMenu.entry.name)}
                  >
                    New File Here
                  </button>
                  <button
                    type="button"
                    className="context-item"
                    onClick={() => startCreate(true, contextMenu.entry.name)}
                  >
                    New Folder Here
                  </button>
                </>
              ) : null}
              <button
                type="button"
                className="context-item"
                onClick={() => {
                  setRenameState({
                    id: contextMenu.entry.id,
                    mode: 'rename',
                    value: contextMenu.entry.name
                  });
                  setContextMenu(null);
                }}
              >
                Rename / Move
              </button>
              {(contextMenu.entry.is_folder || nonFolderCount > 1) ? (
                <button
                  type="button"
                  className="context-item context-danger"
                  onClick={() => {
                    setConfirmDelete(contextMenu.entry);
                    setContextMenu(null);
                  }}
                >
                  Delete
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
    </aside>
  );
}
