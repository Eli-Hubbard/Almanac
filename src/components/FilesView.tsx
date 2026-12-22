import React, { useEffect, useRef, useState } from 'react';
import { ClassFile, Course, FileKind } from '../types';
import { formatBytes, formatTimestamp } from '../lib/date';
import { getFileBlob } from '../lib/storage';
import {
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconCopy,
  IconDownload,
  IconExpand,
  IconTrash,
  IconUpload,
  IconX,
} from './Icons';

interface FilesViewProps {
  courses: Course[];
  files: ClassFile[];
  onUploadFile: (file: File, courseId?: string, kind?: FileKind) => Promise<void>;
  onDownloadFile: (file: ClassFile) => void;
  onTogglePin: (id: string) => void;
  onDeleteFile: (id: string) => void;
}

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

export const FilesView: React.FC<FilesViewProps> = ({
  courses,
  files,
  onUploadFile,
  onDownloadFile,
  onTogglePin,
  onDeleteFile,
}) => {
  const [courseFilter, setCourseFilter] = useState('all');
  const [kindFilter, setKindFilter] = useState('all');
  const [uploadCourse, setUploadCourse] = useState('');
  const [uploadKind, setUploadKind] = useState<FileKind>('handout');
  const [dragActive, setDragActive] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [inlinePreview, setInlinePreview] = useState<Record<string, { text?: string; url?: string }>>({});
  const [fullView, setFullView] = useState<PreviewData | null>(null);
  const [copied, setCopied] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const courseCode = (id?: string) => courses.find((c) => c.id === id)?.code ?? 'General';

  const filtered = files
    .filter((f) => courseFilter === 'all' || f.courseId === courseFilter)
    .filter((f) => kindFilter === 'all' || f.kind === kindFilter)
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.uploadedAt.localeCompare(a.uploadedAt));

  const loadFilePreview = async (f: ClassFile): Promise<{ text?: string; url?: string }> => {
    if (f.hasBlob) {
      const blob = await getFileBlob(f.id);
      if (blob) {
        if (f.mimeType.startsWith('text/') || f.mimeType === 'application/json' || /\.(md|txt|csv)$/i.test(f.name)) {
          return { text: await blob.text() };
        }
        return { url: URL.createObjectURL(blob) };
      }
    }
    return {
      text: f.generatedContent ?? 'File metadata saved locally. Upload a document to read its full contents here.',
    };
  };

  const toggleExpand = async (f: ClassFile) => {
    if (expandedId === f.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(f.id);
    if (!inlinePreview[f.id]) {
      const data = await loadFilePreview(f);
      setInlinePreview((prev) => ({ ...prev, [f.id]: data }));
    }
  };

  const openFullView = async (f: ClassFile) => {
    setCopied(false);
    const cached = inlinePreview[f.id];
    const data = cached ?? (await loadFilePreview(f));
    if (!cached) setInlinePreview((prev) => ({ ...prev, [f.id]: data }));
    setFullView({ file: f, ...data });
  };

  const stepFullView = (dir: -1 | 1) => {
    if (!fullView || filtered.length <= 1) return;
    const idx = filtered.findIndex((x) => x.id === fullView.file.id);
    const next = filtered[(idx + dir + filtered.length) % filtered.length];
    if (next) openFullView(next);
  };

  // Keyboard arrows & escape inside expanded reader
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

  const handleFiles = async (list: FileList | null) => {
    if (!list) return;
    for (const f of Array.from(list)) {
      await onUploadFile(f, uploadCourse || undefined, uploadKind);
    }
  };

  const fullIdx = fullView ? filtered.findIndex((x) => x.id === fullView.file.id) : -1;

  return (
    <div className="page-pad view-enter">
      <header
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-end',
          flexWrap: 'wrap',
          gap: 14,
          paddingBottom: 18,
          borderBottom: '1px solid var(--rule)',
        }}
      >
        <div>
          <div className="eyebrow" style={{ marginBottom: 6 }}>
            Click any file row to expand preview
          </div>
          <h1 className="display-md">Class Downloads</h1>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <select
            className="field-select"
            style={{ width: 'auto', padding: '6px 9px', fontSize: 12 }}
            value={uploadCourse}
            onChange={(e) => setUploadCourse(e.target.value)}
          >
            <option value="">General course</option>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code}
              </option>
            ))}
          </select>
          <select
            className="field-select"
            style={{ width: 'auto', padding: '6px 9px', fontSize: 12 }}
            value={uploadKind}
            onChange={(e) => setUploadKind(e.target.value as FileKind)}
          >
            {Object.entries(KIND_LABELS).map(([k, lbl]) => (
              <option key={k} value={k}>
                {lbl}
              </option>
            ))}
          </select>
          <input
            ref={inputRef}
            type="file"
            multiple
            style={{ display: 'none' }}
            onChange={(e) => {
              handleFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <button type="button" className="btn btn-sm btn-primary" onClick={() => inputRef.current?.click()}>
            <IconUpload size={13} /> Upload file
          </button>
        </div>
      </header>

      {/* Drag & drop dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragActive(true);
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          handleFiles(e.dataTransfer.files);
        }}
        style={{
          marginTop: 18,
          padding: '16px 18px',
          border: `1px dashed ${dragActive ? 'var(--accent)' : 'var(--rule-soft)'}`,
          borderRadius: 'var(--radius)',
          background: dragActive ? 'var(--accent-wash)' : 'var(--paper-tint)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
          transition: 'border-color 150ms var(--ease), background-color 150ms var(--ease)',
        }}
      >
        <div style={{ fontSize: 13.5, color: 'var(--ink-muted)' }}>
          Drop PDFs, slides, problem sets, or images here. Stored offline in your browser via IndexedDB.
        </div>
        <button type="button" className="btn btn-xs" onClick={() => inputRef.current?.click()}>
          Choose files
        </button>
      </div>

      {/* Filters */}
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginTop: 20, paddingBottom: 12, borderBottom: '1px solid var(--rule)' }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`chip-btn ${courseFilter === 'all' ? 'active' : ''}`}
            onClick={() => setCourseFilter('all')}
          >
            All courses
          </button>
          {courses.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`chip-btn ${courseFilter === c.id ? 'active' : ''}`}
              onClick={() => setCourseFilter(c.id)}
            >
              {c.code}
            </button>
          ))}
        </div>

        <select
          className="field-select"
          style={{ width: 'auto', padding: '4px 8px', fontSize: 12 }}
          value={kindFilter}
          onChange={(e) => setKindFilter(e.target.value)}
        >
          <option value="all">All types</option>
          {Object.entries(KIND_LABELS).map(([k, lbl]) => (
            <option key={k} value={k}>
              {lbl}
            </option>
          ))}
        </select>
      </div>

      {/* Expandable Editorial Ledger */}
      <div style={{ marginTop: 4 }}>
        {filtered.length === 0 ? (
          <div style={{ padding: '36px 0', color: 'var(--ink-muted)', fontSize: 14 }}>
            No class downloads match these filters.
          </div>
        ) : (
          filtered.map((f) => {
            const isExpanded = expandedId === f.id;
            const data = inlinePreview[f.id];
            return (
              <div key={f.id} className={`file-item ${isExpanded ? 'expanded' : ''}`}>
                <div
                  className="file-row"
                  onClick={() => toggleExpand(f)}
                  role="button"
                  tabIndex={0}
                  aria-expanded={isExpanded}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleExpand(f);
                    }
                  }}
                >
                  <span className="font-mono" style={{ fontSize: 11, color: f.pinned ? 'var(--accent-ink)' : 'var(--ink-muted)', fontWeight: f.pinned ? 600 : 400 }}>
                    {courseCode(f.courseId)}
                  </span>

                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span
                        style={{
                          fontWeight: 500,
                          fontSize: 14.5,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {f.name}
                      </span>
                      <span className="file-chevron" aria-hidden="true">
                        <IconChevronDown size={14} />
                      </span>
                    </div>
                    {f.note && (
                      <div style={{ fontSize: 12.5, color: 'var(--ink-muted)', marginTop: 2 }}>{f.note}</div>
                    )}
                  </div>

                  <span className="tag file-row-meta" style={{ justifySelf: 'start' }}>
                    {KIND_LABELS[f.kind]}
                  </span>

                  <span className="font-mono tabular file-row-meta" style={{ fontSize: 11, color: 'var(--ink-faint)' }}>
                    {formatBytes(f.sizeBytes)} · {formatTimestamp(f.uploadedAt)}
                  </span>

                  <div
                    className="file-row-actions"
                    style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="btn btn-xs btn-soft"
                      onClick={() => openFullView(f)}
                      title="Open expanded full-screen reader"
                    >
                      <IconExpand size={12} /> Expand
                    </button>
                    <button
                      type="button"
                      className={`btn btn-xs ${f.pinned ? 'btn-accent' : 'btn-soft'}`}
                      onClick={() => onTogglePin(f.id)}
                    >
                      {f.pinned ? 'Pinned' : 'Pin'}
                    </button>
                    <button type="button" className="btn btn-xs" onClick={() => onDownloadFile(f)}>
                      <IconDownload size={12} /> Save
                    </button>
                  </div>
                </div>

                {/* Smooth Inline Expanded Drawer */}
                <div className={`accordion ${isExpanded ? 'open' : ''}`}>
                  <div className="accordion-inner">
                    <div
                      style={{
                        padding: '0 14px 16px',
                        borderTop: '1px solid var(--rule-soft)',
                        paddingTop: 14,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 10, flexWrap: 'wrap' }}>
                        <span className="eyebrow">
                          Quick preview · {KIND_LABELS[f.kind]} · {formatBytes(f.sizeBytes)}
                        </span>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button type="button" className="btn btn-xs btn-primary" onClick={() => openFullView(f)}>
                            <IconExpand size={12} /> Open full view
                          </button>
                          <button
                            type="button"
                            className="btn btn-xs btn-soft"
                            style={{ color: 'var(--accent-ink)' }}
                            onClick={() => {
                              setExpandedId(null);
                              onDeleteFile(f.id);
                            }}
                          >
                            <IconTrash size={12} /> Remove
                          </button>
                        </div>
                      </div>

                      {!data ? (
                        <div className="font-mono" style={{ fontSize: 12, color: 'var(--ink-muted)', padding: '12px 0' }}>
                          Loading preview…
                        </div>
                      ) : data.text !== undefined ? (
                        <pre
                          className="font-mono"
                          style={{
                            whiteSpace: 'pre-wrap',
                            fontSize: 12.5,
                            lineHeight: 1.6,
                            padding: 14,
                            background: 'var(--paper)',
                            border: '1px solid var(--rule-soft)',
                            borderRadius: 'var(--radius)',
                            maxHeight: 240,
                            overflowY: 'auto',
                            margin: 0,
                          }}
                        >
                          {data.text}
                        </pre>
                      ) : data.url && f.mimeType.startsWith('image/') ? (
                        <img
                          src={data.url}
                          alt={f.name}
                          style={{ maxWidth: '100%', maxHeight: 260, borderRadius: 'var(--radius)', border: '1px solid var(--rule-soft)' }}
                        />
                      ) : (
                        <div style={{ fontSize: 13.5, color: 'var(--ink-muted)', padding: '10px 0' }}>
                          Click <strong>Open full view</strong> or <strong>Save</strong> to inspect this file.
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Full Expanded Reader Modal */}
      {fullView && (
        <div className="backdrop" onClick={() => setFullView(null)}>
          <div className="modal-panel modal-expanded" onClick={(e) => e.stopPropagation()}>
            {/* Header bar */}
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
              <div style={{ minWidth: 0 }}>
                <div className="eyebrow">
                  {courseCode(fullView.file.courseId)} · {KIND_LABELS[fullView.file.kind]} · {formatBytes(fullView.file.sizeBytes)}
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

                {fullView.text !== undefined && (
                  <button
                    type="button"
                    className="btn btn-xs btn-soft"
                    onClick={() => {
                      navigator.clipboard?.writeText(fullView.text ?? '').then(() => setCopied(true));
                    }}
                  >
                    <IconCopy size={12} /> {copied ? 'Copied' : 'Copy'}
                  </button>
                )}

                <button type="button" className="btn btn-xs btn-primary" onClick={() => onDownloadFile(fullView.file)}>
                  <IconDownload size={12} /> Download
                </button>
                <button
                  type="button"
                  onClick={() => setFullView(null)}
                  aria-label="Close expanded view"
                  style={{ padding: 6 }}
                >
                  <IconX size={18} />
                </button>
              </div>
            </div>

            {/* Body */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '22px clamp(16px, 4vw, 44px)', background: 'var(--paper)' }}>
              {fullView.file.note && (
                <div
                  style={{
                    borderLeft: '3px solid var(--accent)',
                    background: 'var(--paper-tint)',
                    padding: '10px 14px',
                    borderRadius: '0 var(--radius) var(--radius) 0',
                    marginBottom: 18,
                    fontSize: 13.5,
                    color: 'var(--ink-muted)',
                  }}
                >
                  {fullView.file.note}
                </div>
              )}

              {fullView.text !== undefined ? (
                <pre
                  className="font-mono"
                  style={{
                    whiteSpace: 'pre-wrap',
                    fontSize: 13.5,
                    lineHeight: 1.72,
                    maxWidth: '82ch',
                    margin: '0 auto',
                  }}
                >
                  {fullView.text}
                </pre>
              ) : fullView.url && fullView.file.mimeType.startsWith('image/') ? (
                <div style={{ textAlign: 'center' }}>
                  <img
                    src={fullView.url}
                    alt={fullView.file.name}
                    style={{ maxWidth: '100%', maxHeight: '72vh', borderRadius: 'var(--radius)', border: '1px solid var(--rule-soft)' }}
                  />
                </div>
              ) : fullView.url && fullView.file.mimeType === 'application/pdf' ? (
                <iframe
                  src={fullView.url}
                  title={fullView.file.name}
                  style={{ width: '100%', height: '100%', minHeight: 520, border: '1px solid var(--rule-soft)', borderRadius: 'var(--radius)' }}
                />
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
