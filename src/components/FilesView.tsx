import React, { useRef, useState } from 'react';
import { ClassFile, Course, FileKind } from '../types';
import { formatBytes, formatTimestamp } from '../lib/date';
import { getFileBlob } from '../lib/storage';
import { IconDownload, IconTrash, IconUpload, IconX } from './Icons';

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
  const [preview, setPreview] = useState<{ file: ClassFile; text?: string; url?: string } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const courseCode = (id?: string) => courses.find((c) => c.id === id)?.code ?? 'General';

  const filtered = files
    .filter((f) => courseFilter === 'all' || f.courseId === courseFilter)
    .filter((f) => kindFilter === 'all' || f.kind === kindFilter)
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.uploadedAt.localeCompare(a.uploadedAt));

  const handleFiles = async (list: FileList | null) => {
    if (!list) return;
    for (const f of Array.from(list)) {
      await onUploadFile(f, uploadCourse || undefined, uploadKind);
    }
  };

  const openPreview = async (f: ClassFile) => {
    if (f.hasBlob) {
      const blob = await getFileBlob(f.id);
      if (blob) {
        if (f.mimeType.startsWith('text/') || f.mimeType === 'application/json' || /\.(md|txt|csv)$/i.test(f.name)) {
          const text = await blob.text();
          setPreview({ file: f, text });
          return;
        }
        const url = URL.createObjectURL(blob);
        setPreview({ file: f, url });
        return;
      }
    }
    setPreview({
      file: f,
      text: f.generatedContent ?? 'File metadata saved locally. Upload a file to preview binary contents.',
    });
  };

  const closePreview = () => {
    if (preview?.url) URL.revokeObjectURL(preview.url);
    setPreview(null);
  };

  return (
    <div className="page-pad">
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
            Stored offline in your browser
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
          padding: '18px 20px',
          border: `1px dashed ${dragActive ? 'var(--accent)' : 'var(--rule-soft)'}`,
          background: dragActive ? 'var(--accent-wash)' : 'var(--paper-tint)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ fontSize: 13.5, color: 'var(--ink-muted)' }}>
          Drop PDFs, lecture slides, problem sets, or images here. Files save locally via IndexedDB for instant phone or laptop access.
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
            className={`btn btn-xs ${courseFilter === 'all' ? 'btn-primary' : 'btn-soft'}`}
            onClick={() => setCourseFilter('all')}
          >
            All courses
          </button>
          {courses.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`btn btn-xs ${courseFilter === c.id ? 'btn-primary' : 'btn-soft'}`}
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

      {/* Editorial Ledger */}
      <div>
        {filtered.length === 0 ? (
          <div style={{ padding: '36px 0', color: 'var(--ink-muted)', fontSize: 14 }}>
            No class downloads match these filters.
          </div>
        ) : (
          filtered.map((f) => (
            <div key={f.id} className="file-row">
              <span className="font-mono" style={{ fontSize: 11, color: f.pinned ? 'var(--accent-ink)' : 'var(--ink-muted)' }}>
                {courseCode(f.courseId)}
              </span>

              <div style={{ minWidth: 0 }}>
                <button
                  type="button"
                  onClick={() => openPreview(f)}
                  style={{
                    fontWeight: 500,
                    fontSize: 14.5,
                    display: 'block',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    maxWidth: '100%',
                  }}
                >
                  {f.name}
                </button>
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

              <div className="file-row-actions" style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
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
                <button
                  type="button"
                  className="btn btn-xs btn-soft"
                  onClick={() => onDeleteFile(f.id)}
                  aria-label={`Delete ${f.name}`}
                >
                  <IconTrash size={12} />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Preview Modal */}
      {preview && (
        <div className="backdrop" onClick={closePreview}>
          <div className="modal-panel" style={{ maxWidth: 720 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, marginBottom: 14 }}>
              <div style={{ minWidth: 0 }}>
                <div className="eyebrow">{courseCode(preview.file.courseId)} · {KIND_LABELS[preview.file.kind]}</div>
                <h2 className="display-sm" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {preview.file.name}
                </h2>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="btn btn-xs btn-primary" onClick={() => onDownloadFile(preview.file)}>
                  <IconDownload size={12} /> Download
                </button>
                <button type="button" onClick={closePreview} aria-label="Close preview">
                  <IconX size={18} />
                </button>
              </div>
            </div>

            {preview.text !== undefined ? (
              <pre
                className="font-mono"
                style={{
                  whiteSpace: 'pre-wrap',
                  fontSize: 12.5,
                  lineHeight: 1.6,
                  padding: 16,
                  background: 'var(--paper-tint)',
                  border: '1px solid var(--rule-soft)',
                  maxHeight: '62vh',
                  overflowY: 'auto',
                }}
              >
                {preview.text}
              </pre>
            ) : preview.url && preview.file.mimeType.startsWith('image/') ? (
              <img
                src={preview.url}
                alt={preview.file.name}
                style={{ maxWidth: '100%', maxHeight: '64vh', border: '1px solid var(--rule-soft)' }}
              />
            ) : preview.url && preview.file.mimeType === 'application/pdf' ? (
              <iframe
                src={preview.url}
                title={preview.file.name}
                style={{ width: '100%', height: '65vh', border: '1px solid var(--rule-soft)' }}
              />
            ) : (
              <div style={{ padding: 24, border: '1px solid var(--rule-soft)', color: 'var(--ink-muted)', fontSize: 14 }}>
                Inline preview isn’t available for this file type. Click <strong>Download</strong> to open it.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
