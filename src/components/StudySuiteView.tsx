import React, { useEffect } from 'react';
import {
  CalendarEvent,
  Course,
  NoteItem,
  StudyCard,
  StudyState,
  StudyTabId,
  TaskItem,
} from '../types';
import { isCardDue } from '../lib/fsrs';
import { playDrawerClose, playDrawerOpen } from '../lib/libraryAudio';
import { IconArrowLeft, IconBook, IconX } from './Icons';
import { CardsTab, CramTab } from './study/CardsAndCramTabs';
import { BlurtTab, PlatesTab } from './study/BlurtAndPlatesTabs';
import { LedgerTab } from './study/LedgerTab';

interface StudySuiteViewProps {
  activeTab: StudyTabId;
  onChangeTab: (tab: StudyTabId) => void;
  study: StudyState;
  courses: Course[];
  notes: NoteItem[];
  events: CalendarEvent[];
  tasks: TaskItem[];
  mode: 'page' | 'overlay';
  onUpdateStudy: (updater: (prev: StudyState) => StudyState) => void;
  onSyncFromNotes: () => void;
  onAddCards: (cards: StudyCard[]) => void;
  onAskArchivistCard?: (prompt: string, defaultCourseId?: string) => Promise<void> | void;
  onLogActivity: (entry: {
    minutes: number;
    cardsReviewed: number;
    courseId?: string;
    kind: 'focus' | 'cards' | 'blurt' | 'cram' | 'plates';
  }) => void;
  onOpenNote: (noteId: string) => void;
  onOpenLibrary?: () => void;
  onClose?: () => void;
  onShowToast: (text: string) => void;
}

const CATALOG_TABS: Array<{ id: StudyTabId; label: string; drawerNo: string; desc: string }> = [
  { id: 'cards', label: 'Card Stacks', drawerNo: 'I', desc: 'Smart flashcards from your notes & Archivist (spaced repetition)' },
  { id: 'cram', label: 'Cram Folio', drawerNo: 'II', desc: 'Exam countdown, practice sprints & 1-page printable cheat sheet' },
  { id: 'blurt', label: 'Recall Sheet', drawerNo: 'III', desc: 'Hide a note, type what you remember & check gaps in red ink' },
  { id: 'plates', label: 'Trace Plates', drawerNo: 'IV', desc: 'Diagram hide-and-quiz: cover labels on any image & test yourself' },
  { id: 'ledger', label: 'Desk Ledger', drawerNo: 'V', desc: 'Study heatmap, course hours & daily wrap-up log' },
];

export const StudySuiteView: React.FC<StudySuiteViewProps> = ({
  activeTab,
  onChangeTab,
  study,
  courses,
  notes,
  events,
  tasks,
  mode,
  onUpdateStudy,
  onSyncFromNotes,
  onAddCards,
  onAskArchivistCard,
  onLogActivity,
  onOpenNote,
  onOpenLibrary,
  onClose,
  onShowToast,
}) => {
  useEffect(() => {
    if (mode !== 'overlay' || !onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        playDrawerClose();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, onClose]);

  const dueCount = study.cards.filter((c) => isCardDue(c.fsrs)).length;
  const activeMeta = CATALOG_TABS.find((t) => t.id === activeTab) ?? CATALOG_TABS[0];

  const handleSelectTab = (next: StudyTabId) => {
    if (next === activeTab) return;
    playDrawerOpen();
    onChangeTab(next);
  };

  const inner = (
    <div className={`study-suite-shell ${mode === 'overlay' ? 'is-overlay' : 'is-page view-enter'}`}>
      {/* Header */}
      <header className="study-suite-head no-print">
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
            <span className="eyebrow" style={{ color: 'var(--accent-ink)' }}>
              Card Catalog · Drawer {activeMeta.drawerNo}
            </span>
            <span className="tag" style={{ fontSize: 9.5 }}>
              Pro Preview · Free Locally
            </span>
          </div>
          <h1 className={mode === 'overlay' ? 'display-sm' : 'display-md'}>
            {activeMeta.label}
          </h1>
          <p style={{ fontSize: 13, color: 'var(--ink-muted)', marginTop: 3 }}>
            {activeMeta.desc} — stored locally in your browser &amp; linked straight to Vault notes.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flexShrink: 0 }}>
          {dueCount > 0 && (
            <span className="tag tag-accent font-mono">
              {dueCount} due
            </span>
          )}
          {mode === 'page' && onOpenLibrary && (
            <button type="button" className="btn btn-xs btn-soft" onClick={onOpenLibrary}>
              <IconBook size={13} /> Open in 3D Library
            </button>
          )}
          {mode === 'overlay' && onClose && (
            <button
              type="button"
              className="btn btn-xs btn-soft"
              onClick={() => {
                playDrawerClose();
                onClose();
              }}
              aria-label="Close card catalog"
            >
              <IconArrowLeft size={13} /> Back to Library <IconX size={13} />
            </button>
          )}
        </div>
      </header>

      {/* Brass-label Drawer Divider Tabs */}
      <nav className="study-drawer-tabs no-print" aria-label="Card catalog drawers">
        {CATALOG_TABS.map((t) => {
          const isActive = t.id === activeTab;
          return (
            <button
              key={t.id}
              type="button"
              className={`study-drawer-tab ${isActive ? 'active' : ''}`}
              onClick={() => handleSelectTab(t.id)}
            >
              <span className="font-mono study-drawer-no">{t.drawerNo}</span>
              <span className="study-drawer-lbl">{t.label}</span>
              {t.id === 'cards' && dueCount > 0 && (
                <span className="study-drawer-dot" aria-label={`${dueCount} due`} />
              )}
            </button>
          );
        })}
      </nav>

      {/* Active Drawer Body */}
      <div key={activeTab} className="study-suite-body pane-enter">
        {activeTab === 'cards' && (
          <CardsTab
            study={study}
            courses={courses}
            notes={notes}
            onUpdateStudy={onUpdateStudy}
            onSyncFromNotes={onSyncFromNotes}
            onAskArchivistCard={onAskArchivistCard}
            onOpenNote={onOpenNote}
            onLogActivity={onLogActivity}
            onShowToast={onShowToast}
          />
        )}

        {activeTab === 'cram' && (
          <CramTab
            study={study}
            courses={courses}
            events={events}
            onUpdateStudy={onUpdateStudy}
            onLogActivity={onLogActivity}
            onOpenNote={onOpenNote}
            onShowToast={onShowToast}
          />
        )}

        {activeTab === 'blurt' && (
          <BlurtTab
            notes={notes}
            courses={courses}
            onAddCards={onAddCards}
            onLogActivity={onLogActivity}
            onOpenNote={onOpenNote}
            onShowToast={onShowToast}
          />
        )}

        {activeTab === 'plates' && (
          <PlatesTab
            study={study}
            courses={courses}
            onUpdateStudy={onUpdateStudy}
            onLogActivity={onLogActivity}
            onShowToast={onShowToast}
          />
        )}

        {activeTab === 'ledger' && (
          <LedgerTab
            study={study}
            courses={courses}
            tasks={tasks}
            onUpdateStudy={onUpdateStudy}
            onShowToast={onShowToast}
          />
        )}
      </div>
    </div>
  );

  if (mode === 'overlay') {
    return (
      <div
        className="study-overlay-backdrop"
        role="dialog"
        aria-modal="true"
        aria-label="Almanac Card Catalog Study Suite"
        onClick={() => {
          playDrawerClose();
          onClose?.();
        }}
      >
        <div className="study-overlay-frame" onClick={(e) => e.stopPropagation()}>
          {inner}
        </div>
      </div>
    );
  }

  return inner;
};
