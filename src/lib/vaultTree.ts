import { ClassFile, Course, NoteItem } from '../types';
import { stripLatexForPreview } from './utils';

export function normalizeFolderPath(raw?: string): string {
  if (!raw) return '';
  return raw
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s && s !== '.' && s !== '..')
    .join('/');
}

export function sanitizeSegment(name: string): string {
  return name
    .trim()
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/^\.+$/, '')
    .trim();
}

export function joinPath(folderPath: string, name: string): string {
  const dir = normalizeFolderPath(folderPath);
  return dir ? `${dir}/${name}` : name;
}

export function getParentFolder(path?: string): string {
  const clean = normalizeFolderPath(path);
  if (!clean) return '';
  const idx = clean.lastIndexOf('/');
  return idx === -1 ? '' : clean.slice(0, idx);
}

export function getBaseName(path: string): string {
  const clean = normalizeFolderPath(path);
  const idx = clean.lastIndexOf('/');
  return idx === -1 ? clean : clean.slice(idx + 1);
}

export function stripMdExt(filename: string): string {
  return filename.replace(/\.(md|markdown)$/i, '');
}

export function noteFileName(title: string): string {
  const cleaned = sanitizeSegment(title) || 'Untitled';
  return /\.(md|markdown)$/i.test(cleaned) ? cleaned : `${cleaned}.md`;
}

export function getNoteVaultPath(note: NoteItem): string {
  if (note.vaultPath) return normalizeFolderPath(note.vaultPath);
  return joinPath(note.folderPath ?? '', noteFileName(note.title));
}

export function getFileVaultPath(file: ClassFile): string {
  if (file.vaultPath) return normalizeFolderPath(file.vaultPath);
  return joinPath(file.folderPath ?? '', file.name);
}

export function expandAncestorFolders(folders: string[]): string[] {
  const set = new Set<string>();
  for (const raw of folders) {
    const clean = normalizeFolderPath(raw);
    if (!clean) continue;
    const parts = clean.split('/');
    let acc = '';
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      set.add(acc);
    }
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

export interface FolderTreeNode {
  path: string; // full normalized folder path
  name: string; // segment name
  depth: number;
  directCount: number;
  totalCount: number;
  children: FolderTreeNode[];
}

export function buildFolderTree(
  explicitFolders: string[],
  itemFolders: Array<string | undefined>
): FolderTreeNode[] {
  const directCounts = new Map<string, number>();
  const allFolderInputs = [...explicitFolders];

  for (const raw of itemFolders) {
    const fp = normalizeFolderPath(raw);
    if (!fp) continue;
    allFolderInputs.push(fp);
    directCounts.set(fp, (directCounts.get(fp) ?? 0) + 1);
  }

  const allPaths = expandAncestorFolders(allFolderInputs);
  const nodeMap = new Map<string, FolderTreeNode>();
  const roots: FolderTreeNode[] = [];

  for (const path of allPaths) {
    const parts = path.split('/');
    const node: FolderTreeNode = {
      path,
      name: parts[parts.length - 1],
      depth: parts.length - 1,
      directCount: directCounts.get(path) ?? 0,
      totalCount: 0,
      children: [],
    };
    nodeMap.set(path, node);
    const parentPath = getParentFolder(path);
    if (parentPath && nodeMap.has(parentPath)) {
      nodeMap.get(parentPath)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const computeTotals = (node: FolderTreeNode): number => {
    let sum = node.directCount;
    for (const child of node.children) {
      sum += computeTotals(child);
    }
    node.totalCount = sum;
    return sum;
  };

  for (const root of roots) {
    computeTotals(root);
  }

  const sortNodes = (nodes: FolderTreeNode[]) => {
    nodes.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    for (const n of nodes) sortNodes(n.children);
  };
  sortNodes(roots);

  return roots;
}

// --- YAML Frontmatter & Obsidian Metadata Parsing ---

export interface ParsedFrontmatter {
  raw: string;
  fields: Record<string, string>;
  tags: string[];
  isKanban: boolean;
  body: string;
}

export function extractFrontmatter(content: string): ParsedFrontmatter {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) {
    return { raw: '', fields: {}, tags: [], isKanban: false, body: content };
  }

  const rawBlock = match[1];
  const body = content.slice(match[0].length);
  const fields: Record<string, string> = {};
  const tags: string[] = [];

  const lines = rawBlock.split(/\r?\n/);
  let inTagsList = false;

  for (const line of lines) {
    if (inTagsList) {
      const li = line.match(/^\s*-\s*(.+)$/);
      if (li) {
        const t = li[1].trim().replace(/^["'#]+|["']+$/g, '');
        if (t) tags.push(t);
        continue;
      }
      if (line.trim() !== '') inTagsList = false;
    }

    const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1].trim().toLowerCase();
    const val = kv[2].trim();
    fields[key] = val.replace(/^["']|["']$/g, '');

    if (key === 'tags' || key === 'tag') {
      if (!val) {
        inTagsList = true;
      } else if (val.startsWith('[') && val.endsWith(']')) {
        val
          .slice(1, -1)
          .split(',')
          .map((s) => s.trim().replace(/^["'#]+|["']+$/g, ''))
          .filter(Boolean)
          .forEach((t) => tags.push(t));
      } else {
        val
          .split(/[\s,]+/)
          .map((s) => s.trim().replace(/^["'#]+|["']+$/g, ''))
          .filter(Boolean)
          .forEach((t) => tags.push(t));
      }
    }
  }

  const kbVal = (fields['kanban-plugin'] ?? '').toLowerCase();
  const isKanban = kbVal.length > 0 && kbVal !== 'false' && kbVal !== 'off' && kbVal !== 'no';

  return { raw: match[0], fields, tags: Array.from(new Set(tags)), isKanban, body };
}

export function isKanbanNote(content: string): boolean {
  return extractFrontmatter(content).isKanban;
}

// --- Obsidian Kanban Round-Trip Parser / Serializer ---

export interface KanbanCard {
  id: string;
  text: string;
  checked: boolean;
  date?: string; // extracted @{YYYY-MM-DD}
}

export interface KanbanColumn {
  id: string;
  headingLine: string; // exact heading text after "##" (can be empty string!)
  displayTitle: string;
  isCompleteMarker: boolean;
  completeMarkerIndex: number; // position relative to raw items
  extraLines: string[]; // preserve non-card content (notes, subheadings, indented subtasks, ***, etc.)
  cards: KanbanCard[];
}

export interface ParsedKanbanBoard {
  frontmatter: string;
  preamble: string;
  columns: KanbanColumn[];
  footer: string;
}

export function parseKanbanBoard(content: string): ParsedKanbanBoard {
  const fm = extractFrontmatter(content);
  const lines = fm.body.split(/\r?\n/);

  const columns: KanbanColumn[] = [];
  const preambleLines: string[] = [];
  const footerLines: string[] = [];
  let current: KanbanColumn | null = null;
  let inFooter = false;
  let colIdx = 0;
  let cardIdx = 0;

  for (const line of lines) {
    if (/^%%\s*kanban:settings/.test(line.trim())) {
      inFooter = true;
    }
    if (inFooter) {
      footerLines.push(line);
      continue;
    }

    const headingMatch = line.match(/^##(?:\s+(.*))?$/);
    if (headingMatch) {
      const rawTitle = (headingMatch[1] ?? '').trim();
      colIdx += 1;
      current = {
        id: `kcol_${colIdx}`,
        headingLine: rawTitle,
        displayTitle: rawTitle || `Column ${colIdx}`,
        isCompleteMarker: false,
        completeMarkerIndex: -1,
        extraLines: [],
        cards: [],
      };
      columns.push(current);
      continue;
    }

    if (!current) {
      preambleLines.push(line);
      continue;
    }

    if (/^\*\*Complete\*\*$/i.test(line.trim())) {
      current.isCompleteMarker = true;
      current.completeMarkerIndex = current.cards.length;
      if (!current.headingLine) {
        current.displayTitle = 'Complete';
      }
      continue;
    }

    const cardMatch = line.match(/^[-*]\s+\[([ xX])\](?:\s+(.*))?$/);
    if (cardMatch) {
      const checked = cardMatch[1].toLowerCase() === 'x';
      const rawText = (cardMatch[2] ?? '').trim();
      const dateMatch = rawText.match(/@\{(\d{4}-\d{2}-\d{2})\}/);
      cardIdx += 1;
      current.cards.push({
        id: `kcard_${cardIdx}`,
        text: rawText,
        checked,
        date: dateMatch?.[1],
      });
      continue;
    }

    // Preserve any non-empty unrecognized lines (notes, subheadings, indented subtasks, *** archive dividers)
    if (line.trim() !== '') {
      current.extraLines.push(line);
    }
  }

  return {
    frontmatter: fm.raw || '---\nkanban-plugin: board\n---\n',
    preamble: preambleLines.join('\n').trim(),
    columns,
    footer: footerLines.join('\n').trim(),
  };
}

export function serializeKanbanBoard(board: ParsedKanbanBoard): string {
  const parts: string[] = [];
  const fm = board.frontmatter.endsWith('\n') ? board.frontmatter : `${board.frontmatter}\n`;
  parts.push(fm);

  if (board.preamble) {
    parts.push(`\n${board.preamble}\n`);
  }

  for (const col of board.columns) {
    parts.push(col.headingLine ? `\n## ${col.headingLine}\n\n` : '\n## \n\n');
    if (col.isCompleteMarker && col.completeMarkerIndex <= 0) {
      parts.push('**Complete**\n');
    }
    col.cards.forEach((card, idx) => {
      parts.push(`- [${card.checked ? 'x' : ' '}] ${card.text}\n`);
      if (col.isCompleteMarker && col.completeMarkerIndex === idx + 1) {
        parts.push('**Complete**\n');
      }
    });
    if (col.extraLines.length > 0) {
      parts.push(`\n${col.extraLines.join('\n')}\n`);
    }
  }

  if (board.footer) {
    parts.push(`\n${board.footer}\n`);
  }

  return parts.join('');
}

// --- Wikilinks & Inline Tags ---

export interface WikilinkRef {
  raw: string;
  target: string; // normalized note/path target without #heading or |alias
  alias?: string;
}

function stripCodeBlocks(content: string): string {
  return content
    .replace(/```[\s\S]*?```/g, '')
    .replace(/`[^`\n]+`/g, '')
    .replace(/\$\$[\s\S]*?\$\$/g, '');
}

export function extractWikilinks(content: string): WikilinkRef[] {
  const cleaned = stripCodeBlocks(extractFrontmatter(content).body);
  const refs: WikilinkRef[] = [];
  // Skip Obsidian embeds (![[image.png]]) so attachments don't become fake note links
  const re = /(?<!!)\[\[([^\]\n]+)\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cleaned)) !== null) {
    const inner = m[1].trim();
    if (!inner) continue;
    const [left, alias] = inner.split('|');
    const [targetRaw] = left.split('#');
    const target = targetRaw.trim();
    if (!target) continue;
    refs.push({ raw: m[0], target, alias: alias?.trim() || undefined });
  }
  return refs;
}

export function extractInlineTags(content: string): string[] {
  const fm = extractFrontmatter(content);
  const cleaned = stripCodeBlocks(fm.body)
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^#{1,6}\s+.*$/gm, '');
  const set = new Set<string>(fm.tags);
  const re = /(?:^|[\s,(])#([a-zA-Z][a-zA-Z0-9_/-]{1,32})\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cleaned)) !== null) {
    set.add(m[1].toLowerCase());
  }
  return Array.from(set);
}

export function resolveWikilink(target: string, notes: NoteItem[]): NoteItem | undefined {
  const norm = normalizeFolderPath(target).toLowerCase();
  const baseNoExt = stripMdExt(getBaseName(norm));

  // 1. Exact vaultPath match (with or without .md)
  const byPath = notes.find((n) => {
    const vp = stripMdExt(getNoteVaultPath(n)).toLowerCase();
    return vp === norm || vp === stripMdExt(norm);
  });
  if (byPath) return byPath;

  // 2. Exact title match
  const byTitle = notes.find((n) => n.title.trim().toLowerCase() === baseNoExt);
  if (byTitle) return byTitle;

  // 3. Basename match
  return notes.find((n) => stripMdExt(getBaseName(getNoteVaultPath(n))).toLowerCase() === baseNoExt);
}

// --- 3D Mind Map Graph Builder ---

export type GraphNodeKind = 'root' | 'folder' | 'note' | 'file' | 'tag';
export type GraphEdgeKind = 'hierarchy' | 'wikilink' | 'tag';

export interface GraphNode {
  id: string;
  label: string;
  kind: GraphNodeKind;
  folderPath: string;
  courseId?: string;
  noteId?: string;
  fileId?: string;
  isKanban?: boolean;
  degree: number;
  clusterIndex: number;
  preview?: string;
  tags?: string[];
  sizeBytes?: number;
}

export interface GraphEdge {
  source: string;
  target: string;
  kind: GraphEdgeKind;
}

export interface MindMapOptions {
  includeFolders: boolean;
  includeFiles: boolean;
  includeWikilinks: boolean;
  includeTags: boolean;
  vaultName: string;
  folderFilter?: string; // '' = all
}

export function buildMindMapGraph(
  notes: NoteItem[],
  files: ClassFile[],
  explicitFolders: string[],
  courses: Course[],
  options: MindMapOptions
): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const filterPrefix = normalizeFolderPath(options.folderFilter);
  const matchesFilter = (fp?: string) => {
    if (!filterPrefix) return true;
    const norm = normalizeFolderPath(fp);
    return norm === filterPrefix || norm.startsWith(`${filterPrefix}/`);
  };

  const visibleNotes = notes.filter((n) => matchesFilter(n.folderPath));
  const visibleFiles = options.includeFiles ? files.filter((f) => matchesFilter(f.folderPath)) : [];

  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const nodeIds = new Set<string>();
  const edgeKeys = new Set<string>();

  const addEdge = (source: string, target: string, kind: GraphEdgeKind) => {
    if (source === target) return;
    if (!nodeIds.has(source) || !nodeIds.has(target)) return;
    const key = kind === 'wikilink' ? `${source}->${target}:${kind}` : [source, target].sort().join('--') + `:${kind}`;
    if (edgeKeys.has(key)) return;
    edgeKeys.add(key);
    edges.push({ source, target, kind });
  };

  // Assign cluster index based on top-level folder or courseId
  const clusterMap = new Map<string, number>();
  const getCluster = (key: string): number => {
    if (!clusterMap.has(key)) clusterMap.set(key, clusterMap.size);
    return clusterMap.get(key)!;
  };
  courses.forEach((c) => getCluster(`course:${c.id}`));

  const rootId = 'root::vault';
  if (options.includeFolders) {
    nodes.push({
      id: rootId,
      label: options.vaultName || 'Almanac Vault',
      kind: 'root',
      folderPath: '',
      degree: 0,
      clusterIndex: 0,
      preview: `${visibleNotes.length} notes · ${visibleFiles.length} files`,
    });
    nodeIds.add(rootId);
  }

  // Folder nodes
  const folderPaths = expandAncestorFolders([
    ...explicitFolders.filter((f) => matchesFilter(f)),
    ...visibleNotes.map((n) => n.folderPath ?? ''),
    ...visibleFiles.map((f) => f.folderPath ?? ''),
  ]);

  if (options.includeFolders) {
    for (const fp of folderPaths) {
      const top = fp.split('/')[0];
      const id = `folder::${fp}`;
      nodes.push({
        id,
        label: getBaseName(fp),
        kind: 'folder',
        folderPath: fp,
        degree: 0,
        clusterIndex: getCluster(`top:${top}`),
      });
      nodeIds.add(id);
    }
    for (const fp of folderPaths) {
      const parent = getParentFolder(fp);
      const id = `folder::${fp}`;
      if (parent && nodeIds.has(`folder::${parent}`)) {
        addEdge(`folder::${parent}`, id, 'hierarchy');
      } else {
        addEdge(rootId, id, 'hierarchy');
      }
    }
  }

  // Note nodes
  for (const note of visibleNotes) {
    const fp = normalizeFolderPath(note.folderPath);
    const top = fp ? fp.split('/')[0] : '';
    const clusterKey = note.courseId ? `course:${note.courseId}` : top ? `top:${top}` : 'root';
    const noteTags = Array.from(new Set([...(note.tags ?? []), ...extractInlineTags(note.content)]));
    const fm = extractFrontmatter(note.content);
    const plainPreview = stripLatexForPreview(fm.body).slice(0, 140);
    const id = `note::${note.id}`;
    nodes.push({
      id,
      label: note.title,
      kind: 'note',
      folderPath: fp,
      courseId: note.courseId,
      noteId: note.id,
      isKanban: fm.isKanban,
      degree: 0,
      clusterIndex: getCluster(clusterKey),
      preview: plainPreview,
      tags: noteTags,
    });
    nodeIds.add(id);

    if (options.includeFolders) {
      const parentId = fp && nodeIds.has(`folder::${fp}`) ? `folder::${fp}` : rootId;
      addEdge(parentId, id, 'hierarchy');
    }
  }

  // File nodes
  for (const file of visibleFiles) {
    const fp = normalizeFolderPath(file.folderPath);
    const top = fp ? fp.split('/')[0] : '';
    const clusterKey = file.courseId ? `course:${file.courseId}` : top ? `top:${top}` : 'files';
    const id = `file::${file.id}`;
    nodes.push({
      id,
      label: file.name,
      kind: 'file',
      folderPath: fp,
      courseId: file.courseId,
      fileId: file.id,
      degree: 0,
      clusterIndex: getCluster(clusterKey),
      preview: file.note || file.kind,
      sizeBytes: file.sizeBytes,
    });
    nodeIds.add(id);

    if (options.includeFolders) {
      const parentId = fp && nodeIds.has(`folder::${fp}`) ? `folder::${fp}` : rootId;
      addEdge(parentId, id, 'hierarchy');
    }
  }

  // Wikilink edges between notes
  if (options.includeWikilinks) {
    for (const note of visibleNotes) {
      const refs = extractWikilinks(note.content);
      for (const ref of refs) {
        const target = resolveWikilink(ref.target, visibleNotes);
        if (target) {
          addEdge(`note::${note.id}`, `note::${target.id}`, 'wikilink');
        }
      }
    }
  }

  // Tag nodes & edges
  if (options.includeTags) {
    const tagCounts = new Map<string, string[]>();
    for (const node of nodes) {
      if (node.kind !== 'note' || !node.tags) continue;
      for (const tag of node.tags) {
        const key = tag.toLowerCase();
        const list = tagCounts.get(key) ?? [];
        list.push(node.id);
        tagCounts.set(key, list);
      }
    }
    for (const [tag, noteIds] of tagCounts.entries()) {
      const id = `tag::${tag}`;
      nodes.push({
        id,
        label: `#${tag}`,
        kind: 'tag',
        folderPath: '',
        degree: 0,
        clusterIndex: getCluster(`tag:${tag}`),
      });
      nodeIds.add(id);
      for (const nid of noteIds) {
        addEdge(id, nid, 'tag');
      }
    }
  }

  // Degree counts
  const deg = new Map<string, number>();
  for (const e of edges) {
    deg.set(e.source, (deg.get(e.source) ?? 0) + 1);
    deg.set(e.target, (deg.get(e.target) ?? 0) + 1);
  }
  for (const n of nodes) {
    n.degree = deg.get(n.id) ?? 0;
  }

  return { nodes, edges };
}
