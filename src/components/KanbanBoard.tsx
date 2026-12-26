import React, { useMemo, useState } from 'react';
import {
  KanbanCard,
  KanbanColumn,
  parseKanbanBoard,
  serializeKanbanBoard,
} from '../lib/vaultTree';
import { IconCheckAnimated, IconPlus, IconTrash } from './Icons';

interface KanbanBoardProps {
  content: string;
  onChangeContent: (nextMarkdown: string) => void;
  onOpenWikilink?: (target: string) => void;
}

function renderCardText(text: string, onOpenWikilink?: (target: string) => void): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  const re = /(\[\[[^\]\n]+\]\]|@\{\d{4}-\d{2}-\d{2}\})/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;

  while ((m = re.exec(text)) !== null) {
    if (m.index > last) {
      out.push(<React.Fragment key={`t_${k++}`}>{text.slice(last, m.index)}</React.Fragment>);
    }
    const token = m[0];
    if (token.startsWith('[[')) {
      const inner = token.slice(2, -2);
      const [left, alias] = inner.split('|');
      const [target] = left.split('#');
      out.push(
        <button
          key={`w_${k++}`}
          type="button"
          className="wikilink-btn"
          onClick={(e) => {
            e.stopPropagation();
            onOpenWikilink?.(target.trim());
          }}
        >
          {alias?.trim() || target.trim()}
        </button>
      );
    } else if (token.startsWith('@{')) {
      const dateStr = token.slice(2, -1);
      out.push(
        <span key={`d_${k++}`} className="kanban-date-chip font-mono">
          {dateStr}
        </span>
      );
    }
    last = m.index + token.length;
  }

  if (last < text.length) {
    out.push(<React.Fragment key={`t_${k++}`}>{text.slice(last)}</React.Fragment>);
  }
  return out;
}

export const KanbanBoard: React.FC<KanbanBoardProps> = ({
  content,
  onChangeContent,
  onOpenWikilink,
}) => {
  const board = useMemo(() => parseKanbanBoard(content), [content]);
  const [dragging, setDragging] = useState<{ colId: string; cardId: string } | null>(null);
  const [dragOverCol, setDragOverCol] = useState<string | null>(null);
  const [addingInCol, setAddingInCol] = useState<string | null>(null);
  const [newCardText, setNewCardText] = useState('');
  const [newColTitle, setNewColTitle] = useState('');
  const [addingCol, setAddingCol] = useState(false);

  const commitColumns = (columns: KanbanColumn[]) => {
    onChangeContent(serializeKanbanBoard({ ...board, columns }));
  };

  const toggleCard = (colId: string, cardId: string) => {
    const nextCols = board.columns.map((col) =>
      col.id !== colId
        ? col
        : {
            ...col,
            cards: col.cards.map((c) => (c.id === cardId ? { ...c, checked: !c.checked } : c)),
          }
    );
    commitColumns(nextCols);
  };

  const deleteCard = (colId: string, cardId: string) => {
    const nextCols = board.columns.map((col) =>
      col.id !== colId ? col : { ...col, cards: col.cards.filter((c) => c.id !== cardId) }
    );
    commitColumns(nextCols);
  };

  const addCard = (colId: string) => {
    const txt = newCardText.trim();
    if (!txt) {
      setAddingInCol(null);
      return;
    }
    const newCard: KanbanCard = {
      id: `kcard_new_${Date.now()}`,
      text: txt,
      checked: false,
    };
    const nextCols = board.columns.map((col) =>
      col.id !== colId ? col : { ...col, cards: [...col.cards, newCard] }
    );
    commitColumns(nextCols);
    setNewCardText('');
    setAddingInCol(null);
  };

  const addColumn = () => {
    const title = newColTitle.trim();
    if (!title) {
      setAddingCol(false);
      return;
    }
    const nextCol: KanbanColumn = {
      id: `kcol_new_${Date.now()}`,
      headingLine: title,
      displayTitle: title,
      isCompleteMarker: false,
      completeMarkerIndex: -1,
      cards: [],
      extraLines: [],
    };
    commitColumns([...board.columns, nextCol]);
    setNewColTitle('');
    setAddingCol(false);
  };

  const moveCardToColumn = (targetColId: string) => {
    if (!dragging || dragging.colId === targetColId) {
      setDragging(null);
      setDragOverCol(null);
      return;
    }
    let movedCard: KanbanCard | null = null;
    const stripped = board.columns.map((col) => {
      if (col.id !== dragging.colId) return col;
      const found = col.cards.find((c) => c.id === dragging.cardId);
      if (found) movedCard = found;
      return { ...col, cards: col.cards.filter((c) => c.id !== dragging.cardId) };
    });
    if (!movedCard) {
      setDragging(null);
      setDragOverCol(null);
      return;
    }
    const cardToMove = movedCard as KanbanCard;
    const finalCols = stripped.map((col) => {
      if (col.id !== targetColId) return col;
      const autoCheck = col.isCompleteMarker ? { ...cardToMove, checked: true } : cardToMove;
      return { ...col, cards: [...col.cards, autoCheck] };
    });
    commitColumns(finalCols);
    setDragging(null);
    setDragOverCol(null);
  };

  return (
    <div className="obsidian-kanban-wrap">
      <div className="obsidian-kanban-grid">
        {board.columns.map((col) => (
          <div
            key={col.id}
            className={`board-col obsidian-kanban-col ${dragOverCol === col.id ? 'drag-over' : ''}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragOverCol(col.id);
            }}
            onDragLeave={() => setDragOverCol((id) => (id === col.id ? null : id))}
            onDrop={(e) => {
              e.preventDefault();
              moveCardToColumn(col.id);
            }}
          >
            <div className="obsidian-kanban-col-head">
              <span className="font-display" style={{ fontSize: 16.5, fontWeight: 500 }}>
                {col.displayTitle}
              </span>
              <span className="font-mono tabular" style={{ fontSize: 11, color: 'var(--ink-faint)' }}>
                {col.cards.length}
              </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 9, marginTop: 10 }}>
              {col.cards.map((card) => (
                <div
                  key={card.id}
                  className="board-card obsidian-kanban-card"
                  draggable
                  onDragStart={() => setDragging({ colId: col.id, cardId: card.id })}
                  onDragEnd={() => {
                    setDragging(null);
                    setDragOverCol(null);
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 9 }}>
                    <button
                      type="button"
                      className={`check-box ${card.checked ? 'checked' : ''}`}
                      style={{ width: 16, height: 16, marginTop: 3 }}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleCard(col.id, card.id);
                      }}
                      aria-label={card.checked ? 'Uncheck card' : 'Check card'}
                    >
                      {card.checked && <IconCheckAnimated size={10} />}
                    </button>
                    <div
                      className={`task-title-wrap ${card.checked ? 'done' : ''}`}
                      style={{ flex: 1, fontSize: 13.5, lineHeight: 1.5, minWidth: 0, wordBreak: 'break-word' }}
                    >
                      {renderCardText(card.text, onOpenWikilink)}
                    </div>
                    <button
                      type="button"
                      className="vault-icon-btn danger obsidian-kanban-del"
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteCard(col.id, card.id);
                      }}
                      aria-label="Delete card"
                    >
                      <IconTrash size={11} />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {addingInCol === col.id ? (
              <form
                style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 6 }}
                onSubmit={(e) => {
                  e.preventDefault();
                  addCard(col.id);
                }}
              >
                <input
                  autoFocus
                  className="field-input"
                  style={{ padding: '7px 10px', fontSize: 13, background: 'var(--paper-card)' }}
                  placeholder="Task… (supports @{YYYY-MM-DD} or [[Note]])"
                  value={newCardText}
                  onChange={(e) => setNewCardText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setAddingInCol(null);
                      setNewCardText('');
                    }
                  }}
                />
                <div style={{ display: 'flex', gap: 6 }}>
                  <button type="submit" className="btn btn-xs btn-primary">
                    Add
                  </button>
                  <button
                    type="button"
                    className="btn btn-xs btn-soft"
                    onClick={() => {
                      setAddingInCol(null);
                      setNewCardText('');
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                className="btn btn-ghost btn-xs"
                style={{ marginTop: 10, width: '100%', justifyContent: 'flex-start' }}
                onClick={() => {
                  setAddingInCol(col.id);
                  setNewCardText('');
                }}
              >
                <IconPlus size={12} /> Add card
              </button>
            )}
          </div>
        ))}

        {/* Add Column */}
        <div className="obsidian-kanban-add-col">
          {addingCol ? (
            <form
              style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
              onSubmit={(e) => {
                e.preventDefault();
                addColumn();
              }}
            >
              <input
                autoFocus
                className="field-input"
                style={{ padding: '7px 10px', fontSize: 13 }}
                placeholder="Column title…"
                value={newColTitle}
                onChange={(e) => setNewColTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setAddingCol(false);
                    setNewColTitle('');
                  }
                }}
              />
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="submit" className="btn btn-xs btn-primary">
                  Create
                </button>
                <button type="button" className="btn btn-xs btn-soft" onClick={() => setAddingCol(false)}>
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            <button
              type="button"
              className="btn btn-soft btn-sm"
              style={{ width: '100%', justifyContent: 'center' }}
              onClick={() => {
                setAddingCol(true);
                setNewColTitle('');
              }}
            >
              <IconPlus size={13} /> Add column
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
