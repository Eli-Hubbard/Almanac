import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ClassFile, Course, FileKind, LocalVaultInfo } from '../types';
import { formatBytes, formatTimestamp } from '../lib/date';
import { expandAncestorFolders, normalizeFolderPath } from '../lib/vaultTree';
import { FolderTree } from './FolderTree';
import { MarkdownNote } from './MarkdownNote';
import {
  IconChevronLeft,
  IconChevronRight,
  IconCopy,
  IconDownload,
  IconEdit,
  IconExpand,
  IconFolder,
  IconTrash,
  IconX,
} from './Icons';

interface FilesViewProps {
  courses: Course[];
  files: ClassFile[];
  vaultFolders: string[];
  vaultInfo: LocalVaultInfo;
  vaultBusy: boolean;
  embedded?: boolean;
  externalSelectedFolder?: string | null;
  onUploadFile: (file: File, courseId?: string, kind?: FileKind, folderPath?: string) => Promise<void>;
  onUploadFiles: (files: FileList, targetFolder: string) => void;
  onReadFileBlob: (file: ClassFile) => Promise<Blob | null>;
  onEditFileInNotes: (file: ClassFile) => void;
  onMoveFile: (fileId: string, targetFolder: string) => void;
  onDownloadFile: (file: ClassFile) => void;
  onTogglePin: (id: string) => void;
  onDeleteFile: (id: string) => void;
  onCreateFolder: (fullPath: string) => void;
  onDeleteFolder: (fullPath: string) => void;
  onConnectVault: () => void;
  onReconnectVault: () => void;
  onSyncVault: () => void;
  onImportFolder: (files: FileList) => void;
  onDisconnectVault: () => void;
  onOpenMindMap: (folderFilter?: string) => void;
}

const FILE_DRAG_MIME = 'application/x-almanac-file';

const KIND_LABELS: Record<FileKind, string> = {
  syllabus: 'Syllabus',
  slides: 'Slides',
  reading: 'Reading',
  problem_set: 'Problem Set',
  lab: 'Lab Sheet',
  handout: 'Handout',
};

interface PreviewData {
  file: ClassFile;
  text?: string;
  url?: string;
}

type ScopeFilter = 'all' | 'media' | 'text';

export const FilesView: React.FC<FilesViewProps> = ({
  courses,
  files,
  vaultFolders,
  vaultInfo,
  vaultBusy,
  embedded = false,
  externalSelectedFolder,
  onUploadFiles,
  onReadFileBlob,
  onEditFileInNotes,
  onMoveFile,
  onDownloadFile,
  onTogglePin,
  onDeleteFile,
  onCreateFolder,
  onDeleteFolder,
  onConnectVault,
  onReconnectVault,
  onSyncVault,
  onImportFolder,
  onDisconnectVault,
}) => {
  const [scope, setScope] = useState<ScopeFilter>('all');
  const [courseFilter, setCourseFilter] = useState('all');
  const [localFolder, setLocalFolder] = useState<string | null>(null);
  const selectedFolder = embedded ? (externalSelectedFolder ?? null) : localFolder;
  const setSelectedFolder = setLocalFolder;
  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);
  const previewReqRef = useRef(0);
  const [fullView, setFullView] = useState<PreviewData | null>(null);
  const [copied, setCopied] = useState(false);

  const courseCode = (id?: string) => courses.find((c) => c.id === id)?.code;
  const isEditableText = (f: ClassFile) => /\.(md|markdown|txt)$/i.test(f.name) || f.mimeType === 'text/markdown';
  const isMarkdownFile = (f: ClassFile) => /\.(md|markdown)$/i.test(f.name) || f.mimeType === 'text/markdown';
  const isTextDoc = (f: ClassFile) => /\.(md|markdown|txt|csv|r|py|json)$/i.test(f.name) || f.mimeType.startsWith('text/');

  // Revoke object URL whenever preview changes or unmounts
  useEffect(() => {
    const urlToRevoke = fullView?.url;
    return () => {
      if (urlToRevoke) URL.revokeObjectURL(urlToRevoke);
    };
  }, [fullView?.url]);

  const allFolderOptions = useMemo(
    () => expandAncestorFolders([...vaultFolders, ...files.map((f) => f.folderPath ?? '')]),
    [vaultFolders, files]
  );

  const filtered = useMemo(
    () =>
      files
        .filter((f) => {
          if (scope === 'media') return !isTextDoc(f);
          if (scope === 'text') return isTextDoc(f);
          return true;
        })
        .filter((f) => {
          if (selectedFolder === null) return true;
          const fp = normalizeFolderPath(f.folderPath);
          if (selectedFolder === '') return fp === '';
          return fp === selectedFolder || fp.startsWith(`${selectedFolder}/`);
        })
        .filter((f) => courseFilter === 'all' || f.courseId === courseFilter)
        .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.uploadedAt.localeCompare(a.uploadedAt)),
    [files, scope, selectedFolder, courseFilter]
  );

  const loadFilePreview = async (f: ClassFile): Promise<{ text?: string; url?: string }> => {
    if (f.hasBlob) {
      const blob = await onReadFileBlob(f);
      if (blob) {
        if (f.mimeType.startsWith('text/') || f.mimeType === 'application/json' || /\.(md|markdown|txt|csv|r|py)$/i.test(f.name)) {
          return { text: await blob.text() };
        }
        return { url: URL.createObjectURL(blob) };
      }
    }
    return {
      text: f.generatedContent ?? 'File metadata saved locally. Connect the local folder or upload a document to view its contents.',
    };
  };

  const openPreview = async (f: ClassFile) => {
    const reqId = ++previewReqRef.current;
    setCopied(false);
    const data = await loadFilePreview(f);
    if (reqId !== previewReqRef.current) {
      if (data.url) URL.revokeObjectURL(data.url);
      return;
    }
    setFullView({ file: f, ...data });
  };

  const stepFullView = (dir: -1 | 1) => {
    if (!fullView || filtered.length <= 1) return;
    const idx = filtered.findIndex((x) => x.id === fullView.file.id);
    const next = filtered[(idx + dir + filtered.length) % filtered.length];
    if (next) void openPreview(next);
  };

  useEffect(() => {
    if (!fullView) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullView(null);
      else if (e.key === 'ArrowRight') stepFullView(1);
      else if (e.key === 'ArrowLeft') stepFullView(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullView, filtered]);

  const mediaCount = files.filter((f) => !isTextDoc(f)).length;
  const textCount = files.filter((f) => isTextDoc(f)).length;
  const fullIdx = fullView ? filtered.findIndex((x) => x.id === fullView.file.id) : -1;

  // Group files cleanly by folder location for a crisp directory index
  const grouped = useMemo(() => {
    const map = new Map<string, ClassFile[]>();
    for (const f of filtered) {
      const key = normalizeFolderPath(f.folderPath);
      const list = map.get(key) ?? [];
      list.push(f);
      map.set(key, list);
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  }, [filtered]);

  return (
    <div
      className={embedded ? '' : 'view-enter'}
      onDragEnter={(e) => {
        if (Array.from(e.dataTransfer.types).includes('Files')) {
          dragDepthRef.current++;
          setDragActive(true);
        }
      }}
      onDragOver={(e) => {
        if (Array.from(e.dataTransfer.types).includes('Files')) {
          e.preventDefault();
        }
      }}
      onDragLeave={() => {
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
        if (dragDepthRef.current === 0) setDragActive(false);
      }}
      onDrop={(e) => {
        dragDepthRef.current = 0;
        setDragActive(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          e.preventDefault();
          const targetFolder = selectedFolder && selectedFolder.length > 0 ? selectedFolder : '';
          onUploadFiles(e.dataTransfer.files, targetFolder);
        }
      }}
      style={{ position: 'relative' }}
    >
      {!embedded && (
        <header
          style={{
            padding: '22px clamp(16px, 3vw, 36px) 16px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <div>
            <div className="eyebrow" style={{ marginBottom: 4 }}>
              Vault index &amp; attachments · PDFs, slides &amp; handouts
            </div>
            <h1 className="display-md">Attachments</h1>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <div className="seg-group">
              <button type="button" className={`seg-btn ${scope === 'all' ? 'active' : ''}`} onClick={() => setScope('all')}>
                All ({files.length})
              </button>
              <button type="button" className={`seg-btn ${scope === 'media' ? 'active' : ''}`} onClick={() => setScope('media')}>
                PDFs &amp; Media ({mediaCount})
              </button>
              <button type="button" className={`seg-btn ${scope === 'text' ? 'active' : ''}`} onClick={() => setScope('text')}>
                Docs &amp; Text ({textCount})
              </button>
            </div>
          </div>
        </header>
      )}

      <div className={`${embedded ? '' : 'files-vault-layout'} ${dragActive ? 'files-drop-active' : ''}`}>
        {!embedded && (
          <aside className="vault-sidebar">
            <FolderTree
              label="files"
              folders={vaultFolders}
              itemFolders={files.map((f) => f.folderPath)}
              selectedFolder={selectedFolder}
              onSelectFolder={setSelectedFolder}
              onCreateFolder={onCreateFolder}
              onDeleteFolder={onDeleteFolder}
              onDropItemOnFolder={(fileId, targetFolder) => onMoveFile(fileId, targetFolder)}
              dragMimeType={FILE_DRAG_MIME}
              vaultInfo={vaultInfo}
              onConnectVault={onConnectVault}
              onReconnectVault={onReconnectVault}
              onSyncVault={onSyncVault}
              onImportFolder={onImportFolder}
              onUploadFiles={onUploadFiles}
              onDisconnectVault={onDisconnectVault}
              vaultBusy={vaultBusy}
            />
          </aside>
        )}

        {/* Clean Directory Index */}
        <div className="files-vault-main">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap', paddingBottom: 14, borderBottom: '1px solid var(--rule-soft)' }}>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              {embedded && (
                <div className="seg-group" style={{ marginRight: 6 }}>
                  <button type="button" className={`seg-btn ${scope === 'all' ? 'active' : ''}`} onClick={() => setScope('all')}>
                    All ({files.length})
                  </button>
                  <button type="button" className={`seg-btn ${scope === 'media' ? 'active' : ''}`} onClick={() => setScope('media')}>
                    PDFs &amp; Media ({mediaCount})
                  </button>
                  <button type="button" className={`seg-btn ${scope === 'text' ? 'active' : ''}`} onClick={() => setScope('text')}>
                    Docs &amp; Text ({textCount})
                  </button>
                </div>
              )}
              <button type="button" className={`chip-btn ${courseFilter === 'all' ? 'active' : ''}`} onClick={() => setCourseFilter('all')}>
                All courses
              </button>
              {courses.map((c) => (
                <button key={c.id} type="button" className={`chip-btn ${courseFilter === c.id ? 'active' : ''}`} onClick={() => setCourseFilter(c.id)}>
                  {c.code}
                </button>
              ))}
            </div>
            <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>
              Drop files anywhere here to upload into {selectedFolder ? `/${selectedFolder}` : '/ (root)'}
            </span>
          </div>

          {grouped.length === 0 ? (
            <div style={{ padding: '48px 0', color: 'var(--ink-muted)', fontSize: 14 }}>
              Nothing here yet. Drag files onto this page, or use <strong>Upload files</strong> in the sidebar.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 22, marginTop: 18 }}>
              {grouped.map(([folderPath, items]) => (
                <section key={folderPath || '__root__'}>
                  <div
                    className="font-mono"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 7,
                      fontSize: 11,
                      color: 'var(--ink-faint)',
                      paddingBottom: 6,
                      borderBottom: '1px solid var(--rule-soft)',
                      marginBottom: 4,
                    }}
                  >
                    <IconFolder size={12} />
                    <span>{folderPath ? `/${folderPath}` : '/ (root)'}</span>
                    <span style={{ opacity: 0.7 }}>· {items.length}</span>
                  </div>

                  {items.map((f) => {
                    const editable = isEditableText(f);
                    return (
                      <div
                        key={f.id}
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData(FILE_DRAG_MIME, f.id);
                          e.dataTransfer.effectAllowed = 'move';
                        }}
                        className="files-dir-row"
                      >
                        <button
                          type="button"
                          className="files-dir-main"
                          onClick={() => (editable ? onEditFileInNotes(f) : void openPreview(f))}
                          title={editable ? 'Open and edit in Notes' : 'Preview file'}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                            <span style={{ fontWeight: 500, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {f.name}
                            </span>
                            {courseCode(f.courseId) && (
                              <span className="font-mono" style={{ fontSize: 10, color: 'var(--ink-faint)', flexShrink: 0 }}>
                                {courseCode(f.courseId)}
                              </span>
                            )}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 2, flexWrap: 'wrap' }}>
                            <span className="tag" style={{ fontSize: 10 }}>
                              {KIND_LABELS[f.kind]}
                            </span>
                            <span className="font-mono tabular" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>
                              {formatBytes(f.sizeBytes)} · {formatTimestamp(f.uploadedAt)}
                            </span>
                            {f.note && (
                              <span style={{ fontSize: 12, color: 'var(--ink-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 320 }}>
                                {f.note}
                              </span>
                            )}
                          </div>
                        </button>

                        <div className="files-dir-actions">
                          {editable ? (
                            <button
                              type="button"
                              className="btn btn-xs btn-primary"
                              onClick={() => onEditFileInNotes(f)}
                              title="Open directly in Notes editor"
                            >
                              <IconEdit size={12} /> Edit in Notes
                            </button>
                          ) : (
                            <button type="button" className="btn btn-xs btn-soft" onClick={() => void openPreview(f)}>
                              <IconExpand size={12} /> Open
                            </button>
                          )}

                          <select
                            className="field-select hide-mobile"
                            style={{ width: 'auto', maxWidth: 130, padding: '3px 7px', fontSize: 10.5, fontFamily: 'var(--font-mono)' }}
                            value={f.folderPath ?? ''}
                            onChange={(e) => onMoveFile(f.id, e.target.value)}
                            title="Move to folder"
                          >
                            <option value="">/</option>
                            {allFolderOptions.map((fp) => (
                              <option key={fp} value={fp}>
                                /{fp}
                              </option>
                            ))}
                          </select>

                          <button
                            type="button"
                            className={`btn btn-xs ${f.pinned ? 'btn-accent' : 'btn-ghost'}`}
                            onClick={() => onTogglePin(f.id)}
                            title={f.pinned ? 'Unpin' : 'Pin'}
                          >
                            {f.pinned ? 'Pinned' : 'Pin'}
                          </button>
                          <button type="button" className="btn btn-xs btn-ghost" onClick={() => onDownloadFile(f)} title="Download">
                            <IconDownload size={12} />
                          </button>
                          <button
                            type="button"
                            className="btn btn-xs btn-ghost"
                            style={{ color: 'var(--ink-faint)' }}
                            onClick={() => onDeleteFile(f.id)}
                            title="Remove file"
                          >
                            <IconTrash size={12} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </section>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Full Expanded Reader Modal */}
      {fullView && (
        <div className="backdrop" onClick={() => setFullView(null)}>
          <div className="modal-panel modal-expanded" role="dialog" aria-modal="true" aria-label={fullView.file.name} onClick={(e) => e.stopPropagation()}>
            <div style={{ padding: '16px 22px', borderBottom: '1px solid var(--rule-soft)', background: 'var(--paper-elevated)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
              <div style={{ minWidth: 0 }}>
                <div className="eyebrow">
                  {fullView.file.folderPath ? `/${fullView.file.folderPath} · ` : ''}
                  {KIND_LABELS[fullView.file.kind]} · {formatBytes(fullView.file.sizeBytes)}
                </div>
                <h2 className="display-sm" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginTop: 2 }}>
                  {fullView.file.name}
                </h2>
              </div>

              <div style={{ display: 'flex', gap: 7, alignItems: 'center', flexWrap: 'wrap' }}>
                {filtered.length > 1 && (
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginRight: 4 }}>
                    <button type="button" className="btn btn-xs btn-soft" onClick={() => stepFullView(-1)} aria-label="Previous file">
                      <IconChevronLeft size={13} />
                    </button>
                    <span className="font-mono tabular" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                      {fullIdx + 1}/{filtered.length}
                    </span>
                    <button type="button" className="btn btn-xs btn-soft" onClick={() => stepFullView(1)} aria-label="Next file">
                      <IconChevronRight size={13} />
                    </button>
                  </div>
                )}

                {isEditableText(fullView.file) && (
                  <button
                    type="button"
                    className="btn btn-xs btn-primary"
                    onClick={() => {
                      const f = fullView.file;
                      setFullView(null);
                      onEditFileInNotes(f);
                    }}
                  >
                    <IconEdit size={12} /> Edit in Notes
                  </button>
                )}

                {fullView.text !== undefined && (
                  <button
                    type="button"
                    className="btn btn-xs btn-soft"
                    onClick={() => navigator.clipboard?.writeText(fullView.text ?? '').then(() => setCopied(true))}
                  >
                    <IconCopy size={12} /> {copied ? 'Copied' : 'Copy'}
                  </button>
                )}

                <button type="button" className="btn btn-xs btn-soft" onClick={() => onDownloadFile(fullView.file)}>
                  <IconDownload size={12} /> Download
                </button>
                <button type="button" onClick={() => setFullView(null)} aria-label="Close expanded view" style={{ padding: 6 }}>
                  <IconX size={18} />
                </button>
              </div>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '22px clamp(16px, 4vw, 44px)', background: 'var(--paper)' }}>
              {fullView.text !== undefined && isMarkdownFile(fullView.file) ? (
                <div style={{ maxWidth: '76ch', margin: '0 auto', fontSize: 15.5 }}>
                  <MarkdownNote content={fullView.text} onToggleCheckbox={() => undefined} />
                </div>
              ) : fullView.text !== undefined ? (
                <pre className="font-mono" style={{ whiteSpace: 'pre-wrap', fontSize: 13.5, lineHeight: 1.72, maxWidth: '82ch', margin: '0 auto' }}>
                  {fullView.text}
                </pre>
              ) : fullView.url && fullView.file.mimeType.startsWith('image/') ? (
                <div style={{ textAlign: 'center' }}>
                  <img src={fullView.url} alt={fullView.file.name} style={{ maxWidth: '100%', maxHeight: '72vh', borderRadius: 'var(--radius)', border: '1px solid var(--rule-soft)' }} />
                </div>
              ) : fullView.url && fullView.file.mimeType === 'application/pdf' ? (
                <iframe src={fullView.url} title={fullView.file.name} style={{ width: '100%', height: '100%', minHeight: 520, border: '1px solid var(--rule-soft)', borderRadius: 'var(--radius)' }} />
              ) : (
                <div style={{ padding: 36, textAlign: 'center', color: 'var(--ink-muted)', fontSize: 14 }}>
                  Inline preview isn’t available for this file format. Click <strong>Download</strong> to open it.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
