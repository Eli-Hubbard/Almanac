import React, { useEffect, useMemo, useRef, useState } from 'react';
import { LocalVaultInfo } from '../types';
import { buildFolderTree, FolderTreeNode, getBaseName, getParentFolder, joinPath, sanitizeSegment } from '../lib/vaultTree';
import {
  IconChevronRight,
  IconFolder,
  IconFolderOpen,
  IconFolderPlus,
  IconHardDrive,
  IconRefresh,
  IconTrash,
  IconUpload,
} from './Icons';

export const FOLDER_DRAG_MIME = 'application/x-almanac-folder';

interface FolderTreeProps {
  label: string; // "Notes" or "Files"
  folders: string[];
  itemFolders: Array<string | undefined>;
  selectedFolder: string | null; // null = All, "" = Root only, "a/b" = folder & subfolders
  onSelectFolder: (folder: string | null) => void;
  onCreateFolder: (fullPath: string) => void;
  onMoveFolder?: (srcFolder: string, targetParent: string) => void;
  onDeleteFolder?: (fullPath: string) => void;
  onDropItemOnFolder: (dragPayload: string, targetFolder: string) => void;
  dragMimeType: string; // e.g. 'application/x-almanac-note' or 'application/x-almanac-file'
  vaultInfo: LocalVaultInfo;
  onConnectVault: () => void;
  onReconnectVault: () => void;
  onSyncVault: () => void;
  onImportFolder: (files: FileList) => void;
  onUploadFiles?: (files: FileList, targetFolder: string) => void;
  onDisconnectVault: () => void;
  vaultBusy?: boolean;
}

export const FolderTree: React.FC<FolderTreeProps> = ({
  label,
  folders,
  itemFolders,
  selectedFolder,
  onSelectFolder,
  onCreateFolder,
  onMoveFolder,
  onDeleteFolder,
  onDropItemOnFolder,
  dragMimeType,
  vaultInfo,
  onConnectVault,
  onReconnectVault,
  onSyncVault,
  onImportFolder,
  onUploadFiles,
  onDisconnectVault,
  vaultBusy = false,
}) => {
  const [expanded, setExpanded] = useState<Set<string>>(() => {
    const s = new Set<string>();
    folders.forEach((f) => {
      const top = f.split('/')[0];
      if (top) s.add(top);
    });
    return s;
  });
  const [creatingParent, setCreatingParent] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState('');
  const [dragOverPath, setDragOverPath] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const isDiskConnected = vaultInfo.mode === 'disk' && !vaultInfo.needsPermission;
  const [vaultExpanded, setVaultExpanded] = useState<boolean>(() => !isDiskConnected);
  const prevDiskConnectedRef = useRef(isDiskConnected);
  const draggingFolderRef = useRef<string | null>(null);
  const cancelledRef = useRef(false);
  const importInputRef = useRef<HTMLInputElement>(null);
  const uploadInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!prevDiskConnectedRef.current && isDiskConnected) {
      setVaultExpanded(false);
    } else if (prevDiskConnectedRef.current && !isDiskConnected) {
      setVaultExpanded(true);
    }
    prevDiskConnectedRef.current = isDiskConnected;
  }, [isDiskConnected]);

  const tree = useMemo(() => buildFolderTree(folders, itemFolders), [folders, itemFolders]);
  const rootOnlyCount = useMemo(() => itemFolders.filter((f) => !f || !f.trim()).length, [itemFolders]);

  const toggleExpand = (path: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const commitNewFolder = () => {
    if (cancelledRef.current) {
      cancelledRef.current = false;
      setNewFolderName('');
      setCreatingParent(null);
      return;
    }
    if (creatingParent === null) return;
    const clean = sanitizeSegment(newFolderName);
    if (clean) {
      const full = joinPath(creatingParent, clean);
      onCreateFolder(full);
      setExpanded((prev) => {
        const next = new Set(prev);
        if (creatingParent) next.add(creatingParent);
        next.add(full);
        return next;
      });
      onSelectFolder(full);
    }
    setNewFolderName('');
    setCreatingParent(null);
  };

  const isValidFolderDrop = (src: string | null, targetPath: string): boolean => {
    if (!src) return false;
    if (targetPath === src || targetPath.startsWith(`${src}/`)) return false;
    if (getParentFolder(src) === targetPath) return false;
    return true;
  };

  const handleDragOver = (e: React.DragEvent, targetPath: string) => {
    const types = Array.from(e.dataTransfer.types);
    if (types.includes(dragMimeType)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (dragOverPath !== targetPath) setDragOverPath(targetPath);
      return;
    }
    if (onMoveFolder && types.includes(FOLDER_DRAG_MIME) && isValidFolderDrop(draggingFolderRef.current, targetPath)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (dragOverPath !== targetPath) setDragOverPath(targetPath);
    }
  };

  const handleDrop = (e: React.DragEvent, targetPath: string) => {
    const srcFolder = e.dataTransfer.getData(FOLDER_DRAG_MIME);
    draggingFolderRef.current = null;
    setDragOverPath(null);
    if (srcFolder && onMoveFolder) {
      e.preventDefault();
      if (isValidFolderDrop(srcFolder, targetPath)) {
        const nextFolder = joinPath(targetPath, getBaseName(srcFolder));
        const hasCollision = [...folders, ...itemFolders]
          .filter((f): f is string => Boolean(f))
          .some((f) => f.toLowerCase() === nextFolder.toLowerCase() || f.toLowerCase().startsWith(`${nextFolder.toLowerCase()}/`));
        if (targetPath) setExpanded((prev) => new Set(prev).add(targetPath));
        onMoveFolder(srcFolder, targetPath);
        if (!hasCollision) {
          if (selectedFolder === srcFolder) {
            onSelectFolder(nextFolder);
          } else if (selectedFolder?.startsWith(`${srcFolder}/`)) {
            onSelectFolder(`${nextFolder}${selectedFolder.slice(srcFolder.length)}`);
          }
        }
      }
      return;
    }
    const id = e.dataTransfer.getData(dragMimeType);
    if (id) {
      e.preventDefault();
      onDropItemOnFolder(id, targetPath);
    }
  };

  const renderNode = (node: FolderTreeNode): React.ReactNode => {
    const isOpen = expanded.has(node.path);
    const isSelected = selectedFolder === node.path;
    const isDropTarget = dragOverPath === node.path;

    return (
      <div key={node.path}>
        <div
          className={`vault-tree-row ${isSelected ? 'active' : ''} ${isDropTarget ? 'drop-target' : ''}`}
          style={{ paddingLeft: 10 + node.depth * 14 }}
          draggable={Boolean(onMoveFolder)}
          onDragStart={(e) => {
            if (!onMoveFolder) return;
            e.stopPropagation();
            draggingFolderRef.current = node.path;
            e.dataTransfer.setData(FOLDER_DRAG_MIME, node.path);
            e.dataTransfer.effectAllowed = 'move';
          }}
          onDragEnd={() => {
            draggingFolderRef.current = null;
            setDragOverPath(null);
          }}
          onDragOver={(e) => handleDragOver(e, node.path)}
          onDragLeave={() => setDragOverPath((p) => (p === node.path ? null : p))}
          onDrop={(e) => handleDrop(e, node.path)}
        >
          <button
            type="button"
            className={`vault-tree-chevron ${isOpen ? 'open' : ''}`}
            style={{ visibility: node.children.length > 0 ? 'visible' : 'hidden' }}
            onClick={() => toggleExpand(node.path)}
            aria-label={isOpen ? `Collapse ${node.name}` : `Expand ${node.name}`}
          >
            <IconChevronRight size={11} />
          </button>

          <button
            type="button"
            className="vault-tree-main-btn"
            onClick={() => onSelectFolder(node.path)}
          >
            <span className="vault-tree-icon" aria-hidden="true">
              {isOpen && node.children.length > 0 ? <IconFolderOpen size={13} /> : <IconFolder size={13} />}
            </span>
            <span className="vault-tree-name">{node.name}</span>
          </button>

          <span className="vault-tree-count font-mono tabular">{node.totalCount}</span>

          <span className="vault-tree-actions">
            <button
              type="button"
              className="vault-icon-btn"
              title={`New subfolder in ${node.name}`}
              aria-label={`New subfolder in ${node.name}`}
              onClick={() => {
                cancelledRef.current = false;
                setExpanded((prev) => new Set(prev).add(node.path));
                setCreatingParent(node.path);
                setNewFolderName('');
              }}
            >
              <IconFolderPlus size={12} />
            </button>
            {onDeleteFolder && (
              <button
                type="button"
                className="vault-icon-btn danger"
                title={`Delete folder ${node.name}`}
                aria-label={`Delete folder ${node.name}`}
                onClick={() => setConfirmDelete(confirmDelete === node.path ? null : node.path)}
              >
                <IconTrash size={11} />
              </button>
            )}
          </span>
        </div>

        {confirmDelete === node.path && onDeleteFolder && (
          <div className="vault-confirm-bar" style={{ marginLeft: 18 + node.depth * 14 }}>
            <span>Delete “{node.name}”{node.totalCount > 0 ? ` (${node.totalCount})` : ''}?</span>
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="btn btn-xs btn-accent"
                onClick={() => {
                  onDeleteFolder(node.path);
                  if (selectedFolder === node.path || selectedFolder?.startsWith(`${node.path}/`)) {
                    onSelectFolder(null);
                  }
                  setConfirmDelete(null);
                }}
              >
                Delete
              </button>
              <button type="button" className="btn btn-xs btn-soft" onClick={() => setConfirmDelete(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {creatingParent === node.path && (
          <form
            className="vault-new-folder-form"
            style={{ paddingLeft: 26 + node.depth * 14 }}
            onSubmit={(e) => {
              e.preventDefault();
              commitNewFolder();
            }}
          >
            <input
              autoFocus
              className="field-input"
              style={{ padding: '4px 8px', fontSize: 12 }}
              placeholder="Subfolder name…"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  cancelledRef.current = true;
                  setCreatingParent(null);
                  setNewFolderName('');
                }
              }}
              onBlur={commitNewFolder}
            />
          </form>
        )}

        {isOpen && node.children.map((child) => renderNode(child))}
      </div>
    );
  };

  return (
    <div className="vault-panel">
      {/* Local Vault Status Bar (collapses cleanly once local access is granted) */}
      <div className="vault-status-card">
        <button
          type="button"
          className="vault-status-toggle"
          aria-expanded={vaultExpanded}
          onClick={() => setVaultExpanded((v) => !v)}
          title={vaultExpanded ? 'Collapse vault controls' : 'Expand vault controls'}
        >
          <span style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0, flex: 1 }}>
            <span
              className="vault-status-dot"
              style={{
                background:
                  vaultInfo.mode === 'disk' && !vaultInfo.needsPermission
                    ? 'var(--tone-ok)'
                    : vaultInfo.needsPermission
                      ? 'var(--accent)'
                      : 'var(--ink-faint)',
              }}
            />
            <IconHardDrive size={12} />
            <span
              style={{
                fontSize: 12,
                fontWeight: 500,
                color: 'var(--ink)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
              title={vaultInfo.name}
            >
              {vaultInfo.connected ? vaultInfo.name : 'Browser Vault'}
            </span>
          </span>
          <span className={`vault-status-chevron ${vaultExpanded ? 'open' : ''}`} aria-hidden="true">
            <IconChevronRight size={12} />
          </span>
        </button>

        <input
          ref={importInputRef}
          type="file"
          multiple
          style={{ display: 'none' }}
          // eslint-disable-next-line @typescript-eslint/ban-ts-comment
          // @ts-ignore webkitdirectory is supported across desktop browsers
          webkitdirectory=""
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onImportFolder(e.target.files);
            }
            e.target.value = '';
          }}
        />

        <input
          ref={uploadInputRef}
          type="file"
          multiple
          style={{ display: 'none' }}
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0 && onUploadFiles) {
              const target = selectedFolder && selectedFolder.length > 0 ? selectedFolder : '';
              onUploadFiles(e.target.files, target);
            }
            e.target.value = '';
          }}
        />

        {vaultExpanded && (
          <div style={{ marginTop: 6 }}>
            <div className="font-mono" style={{ fontSize: 10, color: 'var(--ink-faint)' }}>
              {vaultInfo.mode === 'disk'
                ? vaultInfo.needsPermission
                  ? 'Permission needed to sync disk'
                  : 'Synced locally · Obsidian-compatible'
                : vaultInfo.mode === 'imported'
                  ? 'Imported copy · stored in browser'
                  : vaultInfo.supported
                    ? 'Local-only in browser · link a folder'
                    : 'Nested folders saved in browser'}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5, marginTop: 9 }}>
              {vaultInfo.mode === 'disk' && vaultInfo.needsPermission ? (
                <button type="button" className="btn btn-xs btn-primary" style={{ gridColumn: '1 / -1' }} onClick={onReconnectVault} disabled={vaultBusy}>
                  Grant access
                </button>
              ) : vaultInfo.mode === 'disk' ? (
                <button type="button" className="btn btn-xs btn-soft" onClick={onSyncVault} disabled={vaultBusy}>
                  <IconRefresh size={11} /> {vaultBusy ? 'Sync…' : 'Sync'}
                </button>
              ) : vaultInfo.supported ? (
                <button type="button" className="btn btn-xs btn-primary" onClick={onConnectVault} disabled={vaultBusy} title="Connect a local Obsidian vault folder for two-way sync">
                  <IconHardDrive size={11} /> Open
                </button>
              ) : null}

              <button
                type="button"
                className="btn btn-xs btn-soft"
                style={vaultInfo.mode !== 'disk' && !vaultInfo.supported ? { gridColumn: '1 / -1' } : undefined}
                onClick={() => importInputRef.current?.click()}
                disabled={vaultBusy}
                title="Import a folder copy into Almanac"
              >
                <IconFolder size={11} /> Import
              </button>

              {onUploadFiles && (
                <button
                  type="button"
                  className="btn btn-xs btn-soft"
                  style={{ gridColumn: '1 / -1' }}
                  onClick={() => uploadInputRef.current?.click()}
                  disabled={vaultBusy}
                  title={`Upload files into ${selectedFolder ? `/${selectedFolder}` : '/ (root)'}`}
                >
                  <IconUpload size={11} /> Upload files
                </button>
              )}
            </div>

            {vaultInfo.connected && (
              <button
                type="button"
                className="btn btn-xs btn-ghost"
                style={{ width: '100%', marginTop: 4, fontSize: 10.5, color: 'var(--ink-faint)', justifyContent: 'center' }}
                onClick={onDisconnectVault}
                title="Disconnect local folder"
              >
                Unlink “{vaultInfo.name}”
              </button>
            )}
          </div>
        )}
      </div>

      {/* Tree Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px 6px' }}>
        <span className="eyebrow" style={{ fontSize: 10 }}>
          Folders
        </span>
        <button
          type="button"
          className="vault-icon-btn"
          title="New folder"
          aria-label="New folder"
          onClick={() => {
            cancelledRef.current = false;
            setCreatingParent('');
            setNewFolderName('');
          }}
        >
          <IconFolderPlus size={13} />
        </button>
      </div>

      {/* All & Root Entries */}
      <div className="vault-tree-scroll">
        <button
          type="button"
          className={`vault-tree-row ${selectedFolder === null ? 'active' : ''}`}
          style={{ paddingLeft: 12 }}
          onClick={() => onSelectFolder(null)}
        >
          <span className="vault-tree-name">All {label}</span>
          <span className="vault-tree-count font-mono tabular">{itemFolders.length}</span>
        </button>

        <button
          type="button"
          className={`vault-tree-row ${selectedFolder === '' ? 'active' : ''} ${dragOverPath === '' ? 'drop-target' : ''}`}
          style={{ paddingLeft: 12 }}
          onClick={() => onSelectFolder('')}
          onDragOver={(e) => handleDragOver(e, '')}
          onDragLeave={() => setDragOverPath((p) => (p === '' ? null : p))}
          onDrop={(e) => handleDrop(e, '')}
        >
          <span className="vault-tree-icon" aria-hidden="true">
            <IconFolder size={12} />
          </span>
          <span className="vault-tree-name" style={{ color: 'var(--ink-muted)' }}>
            Unfiled (root)
          </span>
          <span className="vault-tree-count font-mono tabular">{rootOnlyCount}</span>
        </button>

        {creatingParent === '' && (
          <form
            className="vault-new-folder-form"
            style={{ paddingLeft: 14 }}
            onSubmit={(e) => {
              e.preventDefault();
              commitNewFolder();
            }}
          >
            <input
              autoFocus
              className="field-input"
              style={{ padding: '4px 8px', fontSize: 12 }}
              placeholder="New folder name…"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  cancelledRef.current = true;
                  setCreatingParent(null);
                  setNewFolderName('');
                }
              }}
              onBlur={commitNewFolder}
            />
          </form>
        )}

        <div style={{ height: 4 }} />

        {tree.length === 0 ? (
          <div style={{ padding: '8px 12px', fontSize: 11.5, color: 'var(--ink-faint)' }}>
            Create a folder or open your local Obsidian vault.
          </div>
        ) : (
          tree.map((node) => renderNode(node))
        )}
      </div>
    </div>
  );
};
