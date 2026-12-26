import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ClassFile, Course, FileKind, LocalVaultInfo } from '../types';
import { expandAncestorFolders } from '../lib/vaultTree';
import { MarkdownNote } from './MarkdownNote';
import {
  IconChevronLeft,
  IconChevronRight,
  IconCopy,
  IconDownload,
  IconEdit,
  IconFolder,
  IconPin,
  IconTrash,
  IconUpload,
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
  onOpenFileInNotes: (file: ClassFile, editMode: boolean) => void;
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

interface PreviewData {
  file: ClassFile;
  text?: string;
  url?: string;
}

type ScopeFilter = 'all' | 'media' | 'text';

type VisualType = 'PDF' | 'Slides' | 'Image' | 'Lab' | 'Reading' | 'Doc';

const VISUAL_TONES: Record<VisualType, { fg: string; tint: string; badge: string }> = {
  PDF: {
    fg: '#b84222',
    tint: 'color-mix(in srgb, #c94a22 11%, var(--paper-elevated))',
    badge: 'color-mix(in srgb, #c94a22 14%, var(--paper-card))',
  },
  Slides: {
    fg: '#9e6616',
    tint: 'color-mix(in srgb, #c48520 12%, var(--paper-elevated))',
    badge: 'color-mix(in srgb, #c48520 15%, var(--paper-card))',
  },
  Image: {
    fg: '#2e6f52',
    tint: 'color-mix(in srgb, #388060 12%, var(--paper-elevated))',
    badge: 'color-mix(in srgb, #388060 14%, var(--paper-card))',
  },
  Lab: {
    fg: '#266173',
    tint: 'color-mix(in srgb, #2e768c 12%, var(--paper-elevated))',
    badge: 'color-mix(in srgb, #2e768c 14%, var(--paper-card))',
  },
  Reading: {
    fg: '#7a3752',
    tint: 'color-mix(in srgb, #914061 11%, var(--paper-elevated))',
    badge: 'color-mix(in srgb, #914061 14%, var(--paper-card))',
  },
  Doc: {
    fg: 'var(--ink-muted)',
    tint: 'var(--paper-tint)',
    badge: 'var(--paper-deep)',
  },
};

const isImageFile = (f: ClassFile) =>
  f.mimeType.startsWith('image/') || /\.(png|jpe?g|webp|gif|svg|heic)$/i.test(f.name);

const isPdfFile = (f: ClassFile) =>
  f.mimeType === 'application/pdf' || /\.pdf$/i.test(f.name);

const isEditableText = (f: ClassFile) =>
  /\.(md|markdown|txt)$/i.test(f.name) || f.mimeType === 'text/markdown';

const isMarkdownFile = (f: ClassFile) =>
  /\.(md|markdown)$/i.test(f.name) || f.mimeType === 'text/markdown';

const isTextDoc = (f: ClassFile) =>
  /\.(md|markdown|txt|csv|r|py|json)$/i.test(f.name) || f.mimeType.startsWith('text/');

function getVisualType(f: ClassFile): VisualType {
  if (isImageFile(f)) return 'Image';
  if (isPdfFile(f)) return 'PDF';
  if (f.kind === 'slides' || /\.(pptx?|key|odp)$/i.test(f.name)) return 'Slides';
  if (f.kind === 'lab') return 'Lab';
  if (f.kind === 'reading') return 'Reading';
  return 'Doc';
}

function getFriendlyTitle(name: string): string {
  const withoutExt = name.replace(/\.(pdf|md|markdown|txt|pptx?|key|docx?|xlsx?|csv|png|jpe?g|webp|gif|svg|json|py|r)$/i, '');
  const cleaned = withoutExt.replace(/[_]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  return cleaned || name;
}

export const FilesView: React.FC<FilesViewProps> = ({
  files,
  vaultFolders,
  embedded = false,
  onUploadFiles,
  onReadFileBlob,
  onOpenFileInNotes,
  onMoveFile,
  onDownloadFile,
  onTogglePin,
  onDeleteFile,
}) => {
  const [scope, setScope] = useState<ScopeFilter>('all');
  const [dragActive, setDragActive] = useState(false);
  const dragDepthRef = useRef(0);
  const previewReqRef = useRef(0);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const [fullView, setFullView] = useState<PreviewData | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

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
        .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.uploadedAt.localeCompare(a.uploadedAt)),
    [files, scope]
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
      text: f.generatedContent ?? 'Preview is not available yet. Click Download to open this file.',
    };
  };

  const openPreview = async (f: ClassFile) => {
    const reqId = ++previewReqRef.current;
    setCopied(false);
    setConfirmDeleteId(null);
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
      if (e.key === 'Escape') {
        setConfirmDeleteId(null);
        setFullView(null);
      } else if (e.key === 'ArrowRight') {
        stepFullView(1);
      } else if (e.key === 'ArrowLeft') {
        stepFullView(-1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullView, filtered]);

  // Keep modal file state fresh if pinned/moved externally
  const activeModalFile = useMemo(() => {
    if (!fullView) return null;
    return files.find((x) => x.id === fullView.file.id) ?? fullView.file;
  }, [fullView, files]);

  const mediaCount = files.filter((f) => !isTextDoc(f)).length;
  const textCount = files.filter((f) => isTextDoc(f)).length;
  const fullIdx = fullView ? filtered.findIndex((x) => x.id === fullView.file.id) : -1;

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
          onUploadFiles(e.dataTransfer.files, '');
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
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 12,
          }}
        >
          <h1 className="display-md">Attachments</h1>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              ref={uploadInputRef}
              type="file"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  onUploadFiles(e.target.files, '');
                }
                e.target.value = '';
              }}
            />
            <button type="button" className="btn btn-sm btn-primary" onClick={() => uploadInputRef.current?.click()}>
              <IconUpload size={13} /> Upload files
            </button>
          </div>
        </header>
      )}

      <div
        className={`files-vault-main ${dragActive ? 'files-drop-active' : ''}`}
        style={{
          padding: '20px clamp(16px, 3vw, 36px) 64px',
          minHeight: 'calc(100vh - 160px)',
          borderRadius: dragActive ? 'var(--radius-lg)' : undefined,
          background: dragActive ? 'var(--accent-wash)' : undefined,
          outline: dragActive ? '2px dashed var(--accent)' : undefined,
          outlineOffset: dragActive ? -10 : undefined,
          transition: 'background-color 220ms var(--ease-lux)',
        }}
      >
        {/* Calm filter bar */}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
            marginBottom: 20,
          }}
        >
          <div className="seg-group">
            <button type="button" className={`seg-btn ${scope === 'all' ? 'active' : ''}`} onClick={() => setScope('all')}>
              All ({files.length})
            </button>
            <button type="button" className={`seg-btn ${scope === 'media' ? 'active' : ''}`} onClick={() => setScope('media')}>
              PDFs &amp; Images ({mediaCount})
            </button>
            <button type="button" className={`seg-btn ${scope === 'text' ? 'active' : ''}`} onClick={() => setScope('text')}>
              Docs ({textCount})
            </button>
          </div>

          <span style={{ fontSize: 12.5, color: 'var(--ink-faint)' }}>
            {dragActive ? 'Release to add files' : 'Drag files anywhere to add them'}
          </span>
        </div>

        {/* Calm Visual Card Grid — zero folder paths, zero inline controls */}
        {filtered.length === 0 ? (
          <div
            style={{
              padding: '64px 20px',
              textAlign: 'center',
              color: 'var(--ink-muted)',
              fontSize: 14.5,
              borderRadius: 'var(--radius-lg)',
              background: 'var(--paper-elevated)',
              border: '1px dashed var(--rule)',
            }}
          >
            No files here yet. Drag files onto this page or click <strong>Upload files</strong>.
          </div>
        ) : (
          <div
            className="attachments-grid"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
              gap: 14,
            }}
          >
            {filtered.map((f) => {
              const editable = isEditableText(f);
              const vType = getVisualType(f);
              const tone = VISUAL_TONES[vType];
              const title = getFriendlyTitle(f.name);

              return (
                <div
                  key={f.id}
                  className="attachment-card"
                  style={{
                    position: 'relative',
                    display: 'flex',
                    flexDirection: 'column',
                    borderRadius: 'var(--radius-lg)',
                    background: 'var(--paper-card)',
                    border: '1px solid var(--rule-soft)',
                    overflow: 'hidden',
                    boxShadow: 'var(--shadow-soft)',
                  }}
                >
                  {/* Visual Pushpin Badge when pinned */}
                  {f.pinned && (
                    <span
                      className="attachment-pin-badge"
                      title="Pinned"
                      aria-label="Pinned"
                      style={{
                        position: 'absolute',
                        top: 10,
                        right: 10,
                        zIndex: 3,
                        width: 26,
                        height: 26,
                        borderRadius: '999px',
                        background: 'var(--accent)',
                        color: '#fff',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        boxShadow: '0 4px 12px rgba(24, 22, 20, 0.22)',
                        pointerEvents: 'none',
                      }}
                    >
                      <IconPin size={13} filled />
                    </span>
                  )}

                  {/* Clickable Card Body */}
                  <button
                    type="button"
                    onClick={() => (editable ? onOpenFileInNotes(f, false) : void openPreview(f))}
                    title={editable ? `Open "${title}"` : `View "${title}"`}
                    style={{
                      display: 'flex',
                      flexDirection: 'column',
                      width: '100%',
                      flex: 1,
                      textAlign: 'left',
                    }}
                  >
                    {/* Big Visual File-Type Tile */}
                    <div
                      className="attachment-tile"
                      style={{
                        height: 112,
                        width: '100%',
                        background: tone.tint,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderBottom: '1px solid var(--rule-soft)',
                      }}
                    >
                      <div
                        style={{
                          padding: '10px 18px',
                          borderRadius: 'var(--radius)',
                          background: 'var(--paper-card)',
                          border: '1px solid var(--rule-soft)',
                          boxShadow: '0 4px 14px rgba(24, 22, 20, 0.06)',
                          color: tone.fg,
                          fontFamily: 'var(--font-display)',
                          fontSize: 22,
                          fontWeight: 500,
                          letterSpacing: '-0.02em',
                          lineHeight: 1,
                        }}
                      >
                        {vType}
                      </div>
                    </div>

                    {/* Minimal Friendly Caption */}
                    <div
                      style={{
                        padding: '14px 15px 15px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 9,
                        flex: 1,
                      }}
                    >
                      <div
                        style={{
                          fontWeight: 500,
                          fontSize: 14.5,
                          lineHeight: 1.32,
                          color: 'var(--ink)',
                          display: '-webkit-box',
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden',
                        }}
                      >
                        {title}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 'auto' }}>
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            padding: '2px 9px',
                            borderRadius: 'var(--radius-pill)',
                            background: tone.badge,
                            color: tone.fg,
                            fontSize: 11,
                            fontWeight: 500,
                            lineHeight: 1.35,
                          }}
                        >
                          {vType}
                        </span>
                      </div>
                    </div>
                  </button>

                  {/* Quiet Edit Button ONLY for editable text/markdown cards */}
                  {editable && (
                    <button
                      type="button"
                      className="attachment-edit-btn btn btn-xs btn-soft"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenFileInNotes(f, true);
                      }}
                      title={`Edit "${title}" in Notes`}
                      aria-label={`Edit ${title}`}
                      style={{
                        position: 'absolute',
                        bottom: 12,
                        right: 12,
                        zIndex: 2,
                      }}
                    >
                      <IconEdit size={11} /> Edit
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Expanded Viewer Modal — ALL management controls live cleanly inside here */}
      {fullView && activeModalFile && (
        <div
          className="backdrop"
          onClick={() => {
            setConfirmDeleteId(null);
            setFullView(null);
          }}
        >
          <div
            className="modal-panel modal-expanded"
            role="dialog"
            aria-modal="true"
            aria-label={getFriendlyTitle(activeModalFile.name)}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              style={{
                padding: '16px 22px',
                borderBottom: '1px solid var(--rule-soft)',
                background: 'var(--paper-elevated)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 14,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ minWidth: 0, display: 'flex', alignItems: 'center', gap: 10 }}>
                <span
                  style={{
                    padding: '3px 10px',
                    borderRadius: 'var(--radius-pill)',
                    background: VISUAL_TONES[getVisualType(activeModalFile)].badge,
                    color: VISUAL_TONES[getVisualType(activeModalFile)].fg,
                    fontSize: 11,
                    fontWeight: 500,
                    flexShrink: 0,
                  }}
                >
                  {getVisualType(activeModalFile)}
                </span>
                <h2
                  className="display-sm"
                  style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  {getFriendlyTitle(activeModalFile.name)}
                </h2>
              </div>

              <div style={{ display: 'flex', gap: 7, alignItems: 'center', flexWrap: 'wrap' }}>
                {filtered.length > 1 && (
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginRight: 2 }}>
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

                <button
                  type="button"
                  className={`btn btn-xs ${activeModalFile.pinned ? 'btn-accent' : 'btn-soft'}`}
                  onClick={() => onTogglePin(activeModalFile.id)}
                >
                  <IconPin size={12} filled={!!activeModalFile.pinned} />
                  {activeModalFile.pinned ? 'Pinned' : 'Pin'}
                </button>

                <label
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, color: 'var(--ink-muted)' }}
                  title="Move file to folder"
                >
                  <IconFolder size={13} />
                  <select
                    className="field-select"
                    style={{ width: 'auto', maxWidth: 155, padding: '4px 8px', fontSize: 11.5, fontFamily: 'var(--font-mono)' }}
                    value={activeModalFile.folderPath ?? ''}
                    onChange={(e) => onMoveFile(activeModalFile.id, e.target.value)}
                    aria-label="Folder"
                  >
                    <option value="">Root folder</option>
                    {allFolderOptions.map((fp) => (
                      <option key={fp} value={fp}>
                        /{fp}
                      </option>
                    ))}
                  </select>
                </label>

                {isEditableText(activeModalFile) && (
                  <button
                    type="button"
                    className="btn btn-xs btn-primary"
                    onClick={() => {
                      const f = activeModalFile;
                      setFullView(null);
                      onOpenFileInNotes(f, true);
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

                <button type="button" className="btn btn-xs btn-soft" onClick={() => onDownloadFile(activeModalFile)}>
                  <IconDownload size={12} /> Download
                </button>

                {confirmDeleteId === activeModalFile.id ? (
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                    <button
                      type="button"
                      className="btn btn-xs btn-accent"
                      onClick={() => {
                        const id = activeModalFile.id;
                        setConfirmDeleteId(null);
                        setFullView(null);
                        onDeleteFile(id);
                      }}
                    >
                      Confirm remove
                    </button>
                    <button type="button" className="btn btn-xs btn-ghost" onClick={() => setConfirmDeleteId(null)}>
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn btn-xs btn-ghost"
                    style={{ color: 'var(--ink-muted)' }}
                    onClick={() => setConfirmDeleteId(activeModalFile.id)}
                    title="Remove file"
                  >
                    <IconTrash size={12} /> Remove
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setConfirmDeleteId(null);
                    setFullView(null);
                  }}
                  aria-label="Close preview"
                  style={{ padding: 6 }}
                >
                  <IconX size={18} />
                </button>
              </div>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '22px clamp(16px, 4vw, 44px)', background: 'var(--paper)' }}>
              {fullView.text !== undefined && isMarkdownFile(activeModalFile) ? (
                <div style={{ maxWidth: '76ch', margin: '0 auto', fontSize: 15.5 }}>
                  <MarkdownNote content={fullView.text} onToggleCheckbox={() => undefined} />
                </div>
              ) : fullView.text !== undefined ? (
                <pre className="font-mono" style={{ whiteSpace: 'pre-wrap', fontSize: 13.5, lineHeight: 1.72, maxWidth: '82ch', margin: '0 auto' }}>
                  {fullView.text}
                </pre>
              ) : fullView.url && isImageFile(activeModalFile) ? (
                <div style={{ textAlign: 'center' }}>
                  <img
                    src={fullView.url}
                    alt={getFriendlyTitle(activeModalFile.name)}
                    style={{ maxWidth: '100%', maxHeight: '72vh', borderRadius: 'var(--radius)', border: '1px solid var(--rule-soft)' }}
                  />
                </div>
              ) : fullView.url && isPdfFile(activeModalFile) ? (
                <iframe
                  src={fullView.url}
                  title={getFriendlyTitle(activeModalFile.name)}
                  style={{ width: '100%', height: '100%', minHeight: 520, border: '1px solid var(--rule-soft)', borderRadius: 'var(--radius)' }}
                />
              ) : (
                <div style={{ padding: 36, textAlign: 'center', color: 'var(--ink-muted)', fontSize: 14 }}>
                  Preview isn’t available for this file type. Click <strong>Download</strong> to open it.
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
