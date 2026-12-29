import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { AmbientSound, CalendarEvent, ClassFile, Course, EventCategory, LocalVaultInfo, NoteItem, StudyAtmosphere, StudyTabId, ThemePackId } from '../types';
import { fetchLocalAtmosphere, openQuietRoomChannel, QuietRoomPeer, resolveAtmosphere } from '../lib/creativeFeatures';
import { setAmbientSound, stopAmbientSound } from '../lib/ambientAudio';
import { QuietRoomPanel } from './QuietRoomPanel';
import {
  buildMindMapGraph,
  expandAncestorFolders,
  GraphEdge,
  GraphNode,
} from '../lib/vaultTree';
import { formatBytes, formatDateShort, formatMin, formatRelativeDay, parseDateKey, todayKey, toDateKey } from '../lib/date';
import { isSoundMuted, setSoundMuted } from '../lib/libraryAudio';
import { LibraryItemRef, LibraryScene } from './LibraryScene';
import {
  IconArrowLeft,
  IconArrowRight,
  IconBoard,
  IconBook,
  IconCalendar,
  IconChevronLeft,
  IconChevronRight,
  IconEdit,
  IconFolder,
  IconGraph,
  IconHardDrive,
  IconNote,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconVolume,
  IconVolumeOff,
  IconX,
} from './Icons';

interface MindMapViewProps {
  notes: NoteItem[];
  files: ClassFile[];
  courses: Course[];
  vaultFolders: string[];
  events?: CalendarEvent[];
  dueCardsCount?: number;
  nextExamLabel?: string;
  vaultInfo: LocalVaultInfo;
  resolvedTheme: 'light' | 'dark';
  themePack: ThemePackId;
  initialFolderFilter?: string;
  studyOverlayOpen?: boolean;
  standUpSignal?: number;
  onOpenNote: (noteId: string, editMode?: boolean) => void;
  onPeekNote: (noteId: string) => void;
  onOpenFiles: () => void;
  onConnectVault: () => void;
  onExitLibrary?: () => void;
  onCreateFolder?: (fullPath: string) => void;
  onOpenStudyDesk?: () => void;
  onOpenStudySuite?: (tab?: StudyTabId) => void;
  onOpenFullCalendar?: (dateKey?: string) => void;
  onAddCalendarEvent?: (preset?: Partial<CalendarEvent>) => void;
  onTrackExamInCram?: (ev: CalendarEvent) => void;
  atmospherePref?: StudyAtmosphere;
  onChangeAtmosphere?: (a: StudyAtmosphere) => void;
  ambientSound?: AmbientSound;
  onChangeAmbientSound?: (s: AmbientSound) => void;
  dueCourseIds?: string[];
  examSoonCourseIds?: string[];
  onShowToast?: (text: string) => void;
}

const ROMAN_NUMERALS = new Set(['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X']);

function cleanFolderSuggestion(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .replace(/\/{2,}/g, '/')
    .replace(/\s+/g, ' ');
  if (!cleaned) return 'New Shelf';
  const isAllCaps = cleaned === cleaned.toUpperCase() && /[A-Z]/.test(cleaned);
  if (!isAllCaps) return cleaned;
  return cleaned
    .split('/')
    .map((seg) =>
      seg
        .trim()
        .split(' ')
        .map((word) => {
          const upper = word.toUpperCase();
          if (ROMAN_NUMERALS.has(upper)) return upper;
          return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
        })
        .join(' ')
    )
    .filter(Boolean)
    .join('/');
}

interface PositionedNode {
  node: GraphNode;
  pos: THREE.Vector3;
  radius: number;
  mesh: THREE.Mesh;
  halo?: THREE.Mesh;
}

const LIGHT_PALETTE = ['#C94A22', '#2E5A88', '#3A7254', '#8C5A2B', '#6B4C7A', '#4A6B6E'];
const DARK_PALETTE = ['#E06338', '#5A94CE', '#63AE84', '#D09155', '#A580B8', '#6EA2A7'];

function seededRandom(seedStr: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let s = h >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function runForceLayout(nodes: GraphNode[], edges: GraphEdge[], seedSalt: number): Map<string, THREE.Vector3> {
  const positions = new Map<string, THREE.Vector3>();
  const velocities = new Map<string, THREE.Vector3>();
  const rand = seededRandom(`almanac-3d-${seedSalt}-${nodes.length}`);
  const nCount = Math.max(1, nodes.length);
  const spread = Math.min(240, 68 + Math.sqrt(nCount) * 18);

  nodes.forEach((n, idx) => {
    if (n.kind === 'root') {
      positions.set(n.id, new THREE.Vector3(0, 0, 0));
    } else {
      const goldenAngle = Math.PI * (3 - Math.sqrt(5));
      const y = 1 - ((idx + 0.5) / nCount) * 2;
      const rRing = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = goldenAngle * idx + n.clusterIndex * 0.7;
      const shell = n.kind === 'folder' ? spread * 0.42 : n.kind === 'note' ? spread * (0.68 + rand() * 0.25) : spread * 0.9;
      positions.set(n.id, new THREE.Vector3(Math.cos(theta) * rRing * shell, y * shell * 0.8, Math.sin(theta) * rRing * shell));
    }
    velocities.set(n.id, new THREE.Vector3());
  });

  const iterations = Math.min(200, nCount > 120 ? 110 : 175);
  const delta = new THREE.Vector3();
  for (let iter = 0; iter < iterations; iter++) {
    const temp = 1 - iter / iterations;
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      const pa = positions.get(a.id)!;
      const va = velocities.get(a.id)!;
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const pb = positions.get(b.id)!;
        const vb = velocities.get(b.id)!;
        delta.subVectors(pa, pb);
        const distSq = delta.lengthSq() + 18;
        if (distSq > 78400) continue;
        const force = (3200 / distSq) * (0.35 + temp * 0.65);
        delta.multiplyScalar(force / Math.sqrt(distSq));
        if (a.kind !== 'root') va.add(delta);
        if (b.kind !== 'root') vb.sub(delta);
      }
    }
    for (const e of edges) {
      const pa = positions.get(e.source);
      const pb = positions.get(e.target);
      const va = velocities.get(e.source);
      const vb = velocities.get(e.target);
      if (!pa || !pb || !va || !vb) continue;
      delta.subVectors(pb, pa);
      const dist = Math.max(1, delta.length());
      const targetLen = e.kind === 'hierarchy' ? 42 : e.kind === 'wikilink' ? 62 : 76;
      const strength = e.kind === 'hierarchy' ? 0.055 : e.kind === 'wikilink' ? 0.036 : 0.018;
      delta.multiplyScalar(((dist - targetLen) * strength) / dist);
      if (!e.source.startsWith('root::')) va.add(delta);
      if (!e.target.startsWith('root::')) vb.sub(delta);
    }
    for (const n of nodes) {
      if (n.kind === 'root') continue;
      const p = positions.get(n.id)!;
      const v = velocities.get(n.id)!;
      v.addScaledVector(p, -0.0085).multiplyScalar(0.84);
      if (v.length() > 14) v.multiplyScalar(14 / v.length());
      p.add(v);
    }
  }
  return positions;
}

const EVENT_CATEGORY_COLOR: Record<EventCategory, string> = {
  exam: 'var(--accent)',
  class: 'var(--ink)',
  study: '#2f6b4f',
  personal: 'var(--ink-faint)',
  extracurricular: '#6b4c7a',
  free: 'var(--rule)',
};

export const MindMapView: React.FC<MindMapViewProps> = ({
  notes,
  files,
  courses,
  vaultFolders,
  events = [],
  dueCardsCount = 0,
  nextExamLabel,
  vaultInfo,
  resolvedTheme,
  themePack,
  initialFolderFilter = '',
  studyOverlayOpen = false,
  standUpSignal = 0,
  onOpenNote,
  onPeekNote,
  onOpenFiles,
  onConnectVault,
  onExitLibrary,
  onCreateFolder,
  onOpenStudyDesk,
  onOpenStudySuite,
  onOpenFullCalendar,
  onAddCalendarEvent,
  onTrackExamInCram,
  atmospherePref = 'auto',
  onChangeAtmosphere,
  ambientSound = 'off',
  onChangeAmbientSound,
  dueCourseIds = [],
  examSoonCourseIds = [],
  onShowToast,
}) => {
  const [roomPanelOpen, setRoomPanelOpen] = useState(false);
  const [libraryHelpOpen, setLibraryHelpOpen] = useState(false);
  const [roomCode, setRoomCode] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('room')?.toUpperCase() || null;
  });
  const [roomName, setRoomName] = useState('Reader');
  const [roomPeers, setRoomPeers] = useState<QuietRoomPeer[]>([]);
  const roomPeerIdRef = useRef(`peer_${Math.random().toString(36).slice(2, 8)}`);
  const effectiveAtmosphere = resolveAtmosphere(atmospherePref);

  useEffect(() => {
    setAmbientSound(ambientSound);
    return () => {
      stopAmbientSound();
    };
  }, [ambientSound]);

  useEffect(() => {
    if (!roomCode) {
      setRoomPeers([]);
      return;
    }
    const ch = openQuietRoomChannel(roomCode, setRoomPeers);
    const beat = () =>
      ch.broadcast({
        id: roomPeerIdRef.current,
        name: roomName,
        seat: 1,
        goal: 'Studying',
        updatedAt: Date.now(),
      });
    beat();
    const timer = window.setInterval(beat, 5000);
    return () => {
      window.clearInterval(timer);
      ch.broadcast(
        { id: roomPeerIdRef.current, name: roomName, seat: 1, goal: '', updatedAt: Date.now() },
        'leave'
      );
      ch.close();
    };
  }, [roomCode, roomName]);
  // Default to the signature 3D Almanac Library & Bookshelf!
  const [sceneMode, setSceneMode] = useState<'library' | 'graph'>('library');
  const [includeFolders, setIncludeFolders] = useState(true);
  const [includeFiles, setIncludeFiles] = useState(true);
  const [includeWikilinks, setIncludeWikilinks] = useState(true);
  const [includeTags, setIncludeTags] = useState(false);
  const [showLabels, setShowLabels] = useState(true);
  const [folderFilter, setFolderFilter] = useState(initialFolderFilter);
  const [searchQuery, setSearchQuery] = useState('');
  const [seedSalt, setSeedSalt] = useState(1);
  const [resetSignal, setResetSignal] = useState(0);
  const [webglFailed, setWebglFailed] = useState(false);

  // Library selection state
  const [libItems, setLibItems] = useState<LibraryItemRef[]>([]);
  const [allBayNames, setAllBayNames] = useState<string[]>([]);
  const [focusedBay, setFocusedBay] = useState<string | null>(null);
  const [selectedLibItem, setSelectedLibItem] = useState<LibraryItemRef | null>(null);
  const [searchTargetLibId, setSearchTargetLibId] = useState<string | null>(null);
  const [reservePrompt, setReservePrompt] = useState<string | null>(null);
  const [reserveFolderName, setReserveFolderName] = useState('');
  const [wallCalendarOpen, setWallCalendarOpen] = useState(false);
  const [calMonthOffset, setCalMonthOffset] = useState(0);
  const [calSelectedDate, setCalSelectedDate] = useState<string>(() => todayKey());
  const [hoveredProp, setHoveredProp] = useState<string | null>(null);
  const [soundMuted, setSoundMutedState] = useState(() => isSoundMuted());
  const reserveInputRef = useRef<HTMLInputElement>(null);

  const toggleSound = () => {
    setSoundMutedState((prev) => {
      const next = !prev;
      setSoundMuted(next);
      return next;
    });
  };

  const handleSelectDesk = useCallback(() => {
    setSelectedLibItem(null);
    setReservePrompt(null);
    setWallCalendarOpen(false);
    onOpenStudyDesk?.();
  }, [onOpenStudyDesk]);

  const handleSelectCalendar = useCallback(() => {
    setSelectedLibItem(null);
    setReservePrompt(null);
    setCalMonthOffset(0);
    setCalSelectedDate(todayKey());
    setWallCalendarOpen(true);
  }, []);

  const handleOpenStudySuite = useCallback((tab?: StudyTabId) => {
    setSelectedLibItem(null);
    setReservePrompt(null);
    setWallCalendarOpen(false);
    onOpenStudySuite?.(tab);
  }, [onOpenStudySuite]);

  useEffect(() => {
    if (reservePrompt !== null) {
      const id = requestAnimationFrame(() => {
        reserveInputRef.current?.focus();
        reserveInputRef.current?.select();
      });
      return () => cancelAnimationFrame(id);
    }
  }, [reservePrompt]);

  const handleSelectReserveBay = useCallback((name: string) => {
    setSelectedLibItem(null);
    setReservePrompt(name);
    setReserveFolderName(cleanFolderSuggestion(name));
  }, []);

  const handleCreateReserveFolder = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = reserveFolderName
      .trim()
      .replace(/^\/+|\/+$/g, '')
      .replace(/\/{2,}/g, '/');
    if (!cleanName) return;
    onCreateFolder?.(cleanName);
    setReservePrompt(null);
    setReserveFolderName('');
  };

  // Escape clears reserve card / selected item / focused shelf and walks back; R resets entrance vista
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const isTyping =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(target?.isContentEditable);

      if (e.key === 'Escape') {
        if (studyOverlayOpen) return;
        if (wallCalendarOpen) {
          setWallCalendarOpen(false);
          if (isTyping && target instanceof HTMLElement) target.blur();
          return;
        }
        if (reservePrompt !== null || selectedLibItem || focusedBay) {
          setReservePrompt(null);
          setReserveFolderName('');
          setSelectedLibItem(null);
          setFocusedBay(null);
          setResetSignal((s) => s + 1);
          if (isTyping && target instanceof HTMLElement) target.blur();
        }
        return;
      }

      if (isTyping || e.metaKey || e.ctrlKey || e.altKey || studyOverlayOpen || wallCalendarOpen) return;
      if (e.key.toLowerCase() === 'r' && sceneMode === 'library') {
        setReservePrompt(null);
        setReserveFolderName('');
        setSelectedLibItem(null);
        setFocusedBay(null);
        setResetSignal((s) => s + 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sceneMode, selectedLibItem, focusedBay, reservePrompt, studyOverlayOpen, wallCalendarOpen]);

  // Graph selection state
  const [selectedGraphId, setSelectedGraphId] = useState<string | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const labelRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const selectedIdRef = useRef<string | null>(null);
  const hoveredIdRef = useRef<string | null>(null);
  const showLabelsRef = useRef(showLabels);
  const graphOverlayOpen = studyOverlayOpen || reservePrompt !== null || wallCalendarOpen;
  const graphOverlayOpenRef = useRef(graphOverlayOpen);
  const graphLoopCtrlRef = useRef<{ pause: () => void; wake: () => void } | null>(null);
  const autoRotateRef = useRef(true);
  const cameraGoalRef = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null);
  const nodePosMapRef = useRef<Map<string, THREE.Vector3>>(new Map());

  selectedIdRef.current = selectedGraphId;
  showLabelsRef.current = showLabels;
  graphOverlayOpenRef.current = graphOverlayOpen;

  useEffect(() => {
    if (graphOverlayOpen) {
      hoveredIdRef.current = null;
      graphLoopCtrlRef.current?.pause();
    } else {
      graphLoopCtrlRef.current?.wake();
    }
  }, [graphOverlayOpen]);

  const handleLibraryItemsBuilt = useCallback((items: LibraryItemRef[], bayNames: string[]) => {
    setLibItems(items);
    if (!folderFilter) {
      setAllBayNames(bayNames);
    }
  }, [folderFilter]);

  const allFolders = useMemo(
    () =>
      expandAncestorFolders([
        ...vaultFolders,
        ...notes.map((n) => n.folderPath ?? ''),
        ...files.map((f) => f.folderPath ?? ''),
      ]),
    [vaultFolders, notes, files]
  );

  const shelfOptions = useMemo(() => {
    const courseBays = notes
      .map((n) => (!n.folderPath?.trim() && n.courseId ? courses.find((c) => c.id === n.courseId)?.code ?? 'General' : ''))
      .filter(Boolean);
    return Array.from(new Set([...allFolders, ...allBayNames, ...courseBays])).sort((a, b) => a.localeCompare(b));
  }, [allFolders, allBayNames, notes, courses]);

  const graph = useMemo(
    () =>
      buildMindMapGraph(notes, files, vaultFolders, courses, {
        includeFolders,
        includeFiles,
        includeWikilinks,
        includeTags,
        vaultName: vaultInfo.connected ? vaultInfo.name : 'Almanac Vault',
        folderFilter,
      }),
    [notes, files, vaultFolders, courses, includeFolders, includeFiles, includeWikilinks, includeTags, vaultInfo.connected, vaultInfo.name, folderFilter]
  );

  const neighborMap = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const n of graph.nodes) m.set(n.id, new Set());
    for (const e of graph.edges) {
      m.get(e.source)?.add(e.target);
      m.get(e.target)?.add(e.source);
    }
    return m;
  }, [graph]);

  const selectedGraphNode = useMemo(
    () => graph.nodes.find((n) => n.id === selectedGraphId) ?? null,
    [graph.nodes, selectedGraphId]
  );

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim().toLowerCase();
    if (!q) return;

    if (sceneMode === 'library') {
      const hit =
        libItems.find((it) => it.label.toLowerCase() === q) ??
        libItems.find((it) => it.label.toLowerCase().includes(q) || it.folderPath.toLowerCase().includes(q));
      if (hit) {
        setSelectedLibItem(hit);
        setSearchTargetLibId(hit.id);
      }
      return;
    }

    const hit =
      graph.nodes.find((n) => n.label.toLowerCase() === q) ??
      graph.nodes.find((n) => n.label.toLowerCase().includes(q) || n.folderPath.toLowerCase().includes(q));
    if (hit) {
      setSelectedGraphId(hit.id);
      autoRotateRef.current = false;
      const p = nodePosMapRef.current.get(hit.id);
      if (p) {
        const dir = p.length() > 1 ? p.clone().normalize() : new THREE.Vector3(0.4, 0.3, 1).normalize();
        cameraGoalRef.current = { pos: p.clone().addScaledVector(dir, 115).add(new THREE.Vector3(0, 26, 0)), target: p.clone() };
      }
    }
  };

  // Constellation Graph WebGL renderer (only runs when sceneMode === 'graph')
  useEffect(() => {
    if (sceneMode !== 'graph') return;
    const container = stageRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
      setWebglFailed(false);
    } catch {
      setWebglFailed(true);
      return;
    }

    const isDark = resolvedTheme === 'dark';
    const bgHex = isDark ? 0x12110f : 0xf6f4ef;
    const palette = isDark ? DARK_PALETTE : LIGHT_PALETTE;
    const accentHex = isDark ? 0xe06338 : 0xc94a22;
    const rootHex = isDark ? 0xf0ede6 : 0x181614;
    const edgeBaseHex = isDark ? 0x625b50 : 0xbcb3a4;

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 560;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.0));
    renderer.setSize(width, height);
    renderer.setClearColor(bgHex, 1);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(bgHex, 0.00145);
    const camera = new THREE.PerspectiveCamera(46, width / height, 1, 2400);
    camera.position.set(0, 125, 310);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.065;
    controls.minDistance = 42;
    controls.maxDistance = 820;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 0.3;

    scene.add(new THREE.AmbientLight(0xffffff, isDark ? 0.85 : 0.95));
    const keyLight = new THREE.DirectionalLight(0xffffff, isDark ? 1.1 : 0.85);
    keyLight.position.set(160, 240, 200);
    scene.add(keyLight);

    const layoutMap = runForceLayout(graph.nodes, graph.edges, seedSalt);
    nodePosMapRef.current = layoutMap;

    const geos: THREE.BufferGeometry[] = [];
    const mats: THREE.Material[] = [];
    const sphereGeo = new THREE.SphereGeometry(1, 20, 20);
    const folderGeo = new THREE.OctahedronGeometry(1, 0);
    const rootGeo = new THREE.IcosahedronGeometry(1, 1);
    const fileGeo = new THREE.BoxGeometry(1.3, 1.3, 1.3);
    const haloGeo = new THREE.TorusGeometry(1.55, 0.12, 10, 32);
    geos.push(sphereGeo, folderGeo, rootGeo, fileGeo, haloGeo);

    const positioned: PositionedNode[] = [];
    const meshToId = new Map<THREE.Object3D, string>();
    const posNodeById = new Map<string, PositionedNode>();

    for (const node of graph.nodes) {
      const pos = (layoutMap.get(node.id) ?? new THREE.Vector3()).clone();
      const baseColor = new THREE.Color(
        node.kind === 'root' ? rootHex : palette[node.clusterIndex % palette.length]
      );
      const radius = node.kind === 'root' ? 9.5 : node.kind === 'folder' ? 6 : node.kind === 'note' ? 4.4 : 2.8;
      const geo = node.kind === 'root' ? rootGeo : node.kind === 'folder' ? folderGeo : node.kind === 'file' ? fileGeo : sphereGeo;
      const mat = new THREE.MeshStandardMaterial({
        color: baseColor,
        roughness: 0.44,
        emissive: baseColor.clone(),
        emissiveIntensity: isDark ? 0.24 : 0.06,
        transparent: true,
        opacity: 1,
      });
      mats.push(mat);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.scale.setScalar(radius);
      mesh.position.copy(pos);
      scene.add(mesh);
      meshToId.set(mesh, node.id);

      let halo: THREE.Mesh | undefined;
      if (node.kind === 'root' || node.isKanban) {
        const hm = new THREE.MeshBasicMaterial({ color: accentHex, transparent: true, opacity: 0.6 });
        mats.push(hm);
        halo = new THREE.Mesh(haloGeo, hm);
        halo.scale.setScalar(radius);
        halo.position.copy(pos);
        halo.rotation.x = Math.PI / 2.2;
        scene.add(halo);
      }
      const pNode = { node, pos, radius, mesh, halo };
      positioned.push(pNode);
      posNodeById.set(node.id, pNode);
    }

    const addLines = (subset: GraphEdge[], color: number, opacity: number) => {
      const verts: number[] = [];
      for (const e of subset) {
        const a = posNodeById.get(e.source);
        const b = posNodeById.get(e.target);
        if (!a || !b) continue;
        verts.push(a.pos.x, a.pos.y, a.pos.z, b.pos.x, b.pos.y, b.pos.z);
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
      const m = new THREE.LineBasicMaterial({ color, transparent: true, opacity });
      geos.push(g);
      mats.push(m);
      scene.add(new THREE.LineSegments(g, m));
      return m;
    };

    const hMat = addLines(graph.edges.filter((e) => e.kind === 'hierarchy'), edgeBaseHex, isDark ? 0.34 : 0.42);
    const wMat = addLines(graph.edges.filter((e) => e.kind === 'wikilink'), accentHex, 0.82);
    const tMat = addLines(graph.edges.filter((e) => e.kind === 'tag'), isDark ? 0x6ea2a7 : 0x4a6b6e, isDark ? 0.42 : 0.38);

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2(-99, -99);
    const downPt = { x: 0, y: 0 };

    const updatePt = (ev: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    };
    const onMove = (ev: PointerEvent) => {
      if (graphOverlayOpenRef.current) return;
      updatePt(ev);
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(positioned.map((p) => p.mesh), false);
      const id = hits.length > 0 ? meshToId.get(hits[0].object) ?? null : null;
      renderer.domElement.style.cursor = id ? 'pointer' : 'grab';
      hoveredIdRef.current = id;
    };
    const onDown = (ev: PointerEvent) => {
      if (graphOverlayOpenRef.current) return;
      downPt.x = ev.clientX;
      downPt.y = ev.clientY;
      cameraGoalRef.current = null;
      autoRotateRef.current = false;
      controls.autoRotate = false;
    };
    const onUp = (ev: PointerEvent) => {
      if (graphOverlayOpenRef.current) return;
      if (Math.hypot(ev.clientX - downPt.x, ev.clientY - downPt.y) > 5) return;
      updatePt(ev);
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(positioned.map((p) => p.mesh), false);
      setSelectedGraphId(hits.length > 0 ? meshToId.get(hits[0].object) ?? null : null);
    };

    renderer.domElement.addEventListener('pointermove', onMove);
    renderer.domElement.addEventListener('pointerdown', onDown);
    renderer.domElement.addEventListener('pointerup', onUp);

    let stageW = width;
    let stageH = height;
    let disposed = false;
    let animId = 0;
    let lastRenderAt = 0;
    let forceRender = true;
    const minFrameMs = 33;

    const proj = new THREE.Vector3();
    const renderFrame = () => {
      controls.autoRotate = autoRotateRef.current;
      if (cameraGoalRef.current) {
        camera.position.lerp(cameraGoalRef.current.pos, 0.08);
        controls.target.lerp(cameraGoalRef.current.target, 0.09);
        if (camera.position.distanceTo(cameraGoalRef.current.pos) < 1) cameraGoalRef.current = null;
      }
      controls.update();

      const focusId = hoveredIdRef.current ?? selectedIdRef.current;
      const activeN = focusId ? neighborMap.get(focusId) : undefined;
      hMat.opacity = focusId ? 0.16 : isDark ? 0.34 : 0.42;
      wMat.opacity = focusId ? 0.55 : 0.82;
      tMat.opacity = focusId ? 0.2 : isDark ? 0.42 : 0.38;

      for (const item of positioned) {
        const isF = item.node.id === focusId;
        const isNb = !!activeN?.has(item.node.id);
        const dim = !!focusId && !isF && !isNb;
        (item.mesh.material as THREE.MeshStandardMaterial).opacity = dim ? 0.36 : 1;
      }

      renderer.render(scene, camera);

      for (const item of positioned) {
        const el = labelRefs.current.get(item.node.id);
        if (!el) continue;
        const show = showLabelsRef.current && (
          !focusId ||
          item.node.id === focusId ||
          item.node.kind === 'root' ||
          item.node.kind === 'folder' ||
          item.node.kind === 'note' ||
          !!activeN?.has(item.node.id)
        );
        if (!show) {
          el.style.opacity = '0';
          continue;
        }
        proj.copy(item.pos);
        proj.y += item.radius + 4;
        proj.project(camera);
        if (proj.z > 1 || proj.z < -1) {
          el.style.opacity = '0';
          continue;
        }
        const sx = (proj.x * 0.5 + 0.5) * stageW;
        const sy = (-proj.y * 0.5 + 0.5) * stageH;
        el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
        el.style.opacity = item.node.id === focusId ? '1' : item.node.kind === 'note' ? '0.78' : '0.88';
        el.dataset.active = item.node.id === focusId ? '1' : '0';
      }
    };

    const pauseLoop = () => {
      if (animId) {
        cancelAnimationFrame(animId);
        animId = 0;
      }
    };

    const tick = (now: number) => {
      animId = 0;
      if (disposed || document.hidden || graphOverlayOpenRef.current) return;
      if (!forceRender && lastRenderAt > 0 && now - lastRenderAt < minFrameMs) {
        animId = requestAnimationFrame(tick);
        return;
      }
      forceRender = false;
      lastRenderAt = now;
      renderFrame();
      if (!disposed && !document.hidden && !graphOverlayOpenRef.current) {
        animId = requestAnimationFrame(tick);
      }
    };

    const wakeLoop = () => {
      if (disposed || document.hidden || graphOverlayOpenRef.current) return;
      if (!animId) {
        forceRender = true;
        animId = requestAnimationFrame(tick);
      }
    };

    const onVisibilityChange = () => {
      if (document.hidden) pauseLoop();
      else wakeLoop();
    };

    const onResize = () => {
      stageW = container.clientWidth || 800;
      stageH = container.clientHeight || 560;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.0));
      camera.aspect = stageW / stageH;
      camera.updateProjectionMatrix();
      renderer.setSize(stageW, stageH);
      forceRender = true;
      if (document.hidden || graphOverlayOpenRef.current) {
        if (!disposed) renderFrame();
      } else {
        wakeLoop();
      }
    };

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
    ro?.observe(container);
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', onVisibilityChange);
    graphLoopCtrlRef.current = { pause: pauseLoop, wake: wakeLoop };

    // Paint initial frame so canvas isn't blank even if mounted behind an overlay
    renderFrame();
    lastRenderAt = performance.now();
    forceRender = false;
    wakeLoop();

    return () => {
      disposed = true;
      pauseLoop();
      graphLoopCtrlRef.current = null;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      ro?.disconnect();
      window.removeEventListener('resize', onResize);
      renderer.domElement.removeEventListener('pointermove', onMove);
      renderer.domElement.removeEventListener('pointerdown', onDown);
      renderer.domElement.removeEventListener('pointerup', onUp);
      controls.dispose();
      geos.forEach((g) => g.dispose());
      mats.forEach((m) => m.dispose());
      renderer.dispose();
    };
  }, [sceneMode, graph, resolvedTheme, seedSalt, neighborMap]);

  const wikilinkCount = graph.edges.filter((e) => e.kind === 'wikilink').length;
  const cleanReservePreview = reserveFolderName
    .trim()
    .replace(/^\/+|\/+$/g, '')
    .replace(/\/{2,}/g, '/');

  // Precompute current/selected month mini-grid & upcoming list for Wall Calendar quick-view
  const todayStr = todayKey();
  const calEventsByDate = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const ev of events) {
      if (!ev?.date) continue;
      const arr = map.get(ev.date);
      if (arr) arr.push(ev);
      else map.set(ev.date, [ev]);
    }
    map.forEach((arr) => arr.sort((a, b) => a.startMin - b.startMin));
    return map;
  }, [events]);

  const calDisplayDate = useMemo(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth() + calMonthOffset, 1, 12, 0, 0);
  }, [calMonthOffset]);

  const calCells = useMemo(() => {
    const y = calDisplayDate.getFullYear();
    const m = calDisplayDate.getMonth();
    const firstDow = new Date(y, m, 1).getDay();
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const cells: Array<{ key: string; day: number } | null> = [];
    for (let i = 0; i < firstDow; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ key: toDateKey(new Date(y, m, d, 12, 0, 0)), day: d });
    }
    return cells;
  }, [calDisplayDate]);

  const selectedDayEvents = useMemo(
    () => calEventsByDate.get(calSelectedDate) ?? [],
    [calEventsByDate, calSelectedDate]
  );

  const upcomingWallEvents = useMemo(
    () =>
      events
        .filter((ev) => ev?.date && ev.date >= todayStr)
        .sort((a, b) => (a.date === b.date ? a.startMin - b.startMin : a.date.localeCompare(b.date)))
        .slice(0, 6),
    [events, todayStr]
  );

  return (
    <div className="library-immersive view-enter">
      {/* Full-Bleed 3D Stage */}
      <div className="mindmap-stage-wrap">
        {sceneMode === 'library' ? (
          <>
          <LibraryScene
            notes={notes}
            files={files}
            courses={courses}
            vaultFolders={vaultFolders}
            events={events}
            dueCardsCount={dueCardsCount}
            nextExamLabel={nextExamLabel}
            resolvedTheme={resolvedTheme}
            themePack={themePack}
            folderFilter={folderFilter}
            includeFiles={includeFiles}
            includeWikilinks={includeWikilinks}
            selectedId={selectedLibItem?.id ?? null}
            searchTargetId={searchTargetLibId}
            onSelectItem={(it) => {
              setSelectedLibItem(it);
              setSearchTargetLibId(null);
              if (it) {
                setReservePrompt(null);
                setWallCalendarOpen(false);
              }
            }}
            onFocusBayChange={setFocusedBay}
            onSelectReserveBay={handleSelectReserveBay}
            onSelectCalendar={handleSelectCalendar}
            onOpenStudySuite={handleOpenStudySuite}
            onSelectDesk={handleSelectDesk}
            onSelectComputer={onExitLibrary}
            onHoverPropChange={setHoveredProp}
            onItemsBuilt={handleLibraryItemsBuilt}
            overlayOpen={graphOverlayOpen}
            standUpSignal={standUpSignal}
            resetSignal={resetSignal}
            atmosphere={effectiveAtmosphere}
            dueCourseIds={dueCourseIds}
            examSoonCourseIds={examSoonCourseIds}
            roomPeers={roomPeers}
          />
          </>
        ) : webglFailed ? (
          <div className="mindmap-canvas" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 32, textAlign: 'center', color: 'var(--ink-muted)' }}>
            <div>
              <div className="font-display" style={{ fontSize: 22, color: 'var(--ink)', marginBottom: 6 }}>
                3D Graph unavailable on this device
              </div>
              <p style={{ fontSize: 13.5 }}>WebGL could not initialize. Open your Vault to browse notes normally.</p>
            </div>
          </div>
        ) : (
          <>
            <div ref={stageRef} className="mindmap-canvas" />
            <div className="mindmap-labels" aria-hidden="true">
              {graph.nodes.map((node) => (
                <div
                  key={node.id}
                  ref={(el) => {
                    if (el) labelRefs.current.set(node.id, el);
                    else labelRefs.current.delete(node.id);
                  }}
                  className={`mindmap-label kind-${node.kind}`}
                >
                  {node.label}
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* Whisper-Thin Floating Translucent Glass HUD */}
      <header className="library-hud-top">
        <div className="library-hud-pill">
          <button
            type="button"
            className="library-hud-btn library-hud-exit"
            onClick={() => onExitLibrary?.()}
            title="Return to Desk"
          >
            <IconArrowLeft size={13} /> Desk
          </button>
          <span className="library-hud-divider" aria-hidden="true" />
          <div className="library-hud-seg" role="tablist" aria-label="Library view mode">
            <button
              type="button"
              role="tab"
              aria-selected={sceneMode === 'library'}
              className={`library-hud-seg-btn ${sceneMode === 'library' ? 'active' : ''}`}
              onClick={() => {
                setSceneMode('library');
                setSelectedGraphId(null);
              }}
            >
              <IconBook size={11} /> Library
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={sceneMode === 'graph'}
              className={`library-hud-seg-btn ${sceneMode === 'graph' ? 'active' : ''}`}
              onClick={() => {
                setSceneMode('graph');
                setSelectedLibItem(null);
                setFocusedBay(null);
                setReservePrompt(null);
                setReserveFolderName('');
              }}
            >
              <IconGraph size={11} /> Graph
            </button>
          </div>
          <span className="library-hud-divider hide-hud-narrow" aria-hidden="true" />
          <span
            className="library-hud-count font-mono hide-hud-narrow"
            title={`${notes.length} notes (cloth books) · ${files.length} attachments (cream archive boxes) · ${wikilinkCount} links`}
          >
            {notes.length} notes · {files.length} files
          </span>
        </div>

        <div className="library-hud-pill library-hud-controls">
          <form onSubmit={handleSearchSubmit} className="library-hud-search">
            <IconSearch size={12} className="mindmap-search-icon" />
            <input
              className="library-hud-input"
              aria-label={sceneMode === 'library' ? 'Find volume' : 'Find node'}
              placeholder={sceneMode === 'library' ? 'Find volume…' : 'Find node…'}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </form>

          <select
            className="library-hud-select"
            aria-label="Filter by shelf"
            value={folderFilter}
            onChange={(e) => {
              setFolderFilter(e.target.value);
              setSelectedLibItem(null);
              setReservePrompt(null);
              setSelectedGraphId(null);
            }}
          >
            <option value="">All shelves</option>
            {shelfOptions.map((fp) => (
              <option key={fp} value={fp}>
                {fp}
              </option>
            ))}
          </select>

          <button
            type="button"
            className={`library-hud-chip ${includeFiles ? 'active' : ''}`}
            onClick={() => setIncludeFiles((v) => !v)}
            title="Toggle cream archival attachment boxes on shelves"
          >
            Files
          </button>
          <button
            type="button"
            className={`library-hud-chip ${includeWikilinks ? 'active-accent' : ''}`}
            onClick={() => setIncludeWikilinks((v) => !v)}
          >
            Threads
          </button>
          {sceneMode === 'library' && (
            <button
              type="button"
              className="library-hud-btn"
              onClick={() => handleOpenStudySuite('cards')}
              title={dueCardsCount > 0 ? `Open Card Catalog (${dueCardsCount} due)` : 'Open Almanac Card Catalog Study Suite'}
            >
              <IconBoard size={11} />
              Catalog
              {dueCardsCount > 0 && (
                <span
                  className="font-mono"
                  style={{
                    fontSize: 9.5,
                    lineHeight: 1,
                    padding: '2px 5px',
                    borderRadius: 999,
                    background: 'var(--accent)',
                    color: '#fffaf2',
                    marginLeft: 2,
                  }}
                >
                  {dueCardsCount}
                </span>
              )}
            </button>
          )}
          {sceneMode === 'library' && (
            <button
              type="button"
              className="library-hud-btn"
              style={{ width: 28, padding: 0, justifyContent: 'center' }}
              onClick={toggleSound}
              aria-label={soundMuted ? 'Unmute library sounds' : 'Mute library sounds'}
              title={soundMuted ? 'Turn sounds on' : 'Mute sounds'}
            >
              {soundMuted ? <IconVolumeOff size={13} /> : <IconVolume size={13} />}
            </button>
          )}
          {sceneMode === 'library' && onChangeAtmosphere && (
            <select
              className="library-hud-select"
              aria-label="Library atmosphere"
              value={atmospherePref}
              onChange={async (e) => {
                const val = e.target.value as StudyAtmosphere;
                if (val === 'auto') {
                  onChangeAtmosphere('auto');
                  const matched = await fetchLocalAtmosphere();
                  if (matched) {
                    onChangeAtmosphere(matched);
                    onShowToast?.(`Matched library sky to local weather (${matched}).`);
                  }
                } else {
                  onChangeAtmosphere(val);
                }
              }}
              title="Library window atmosphere"
            >
              <option value="auto">Sky: Auto</option>
              <option value="clear">Sky: Clear</option>
              <option value="golden">Sky: Golden</option>
              <option value="rain">Sky: Rain</option>
              <option value="night">Sky: Night</option>
            </select>
          )}
          {sceneMode === 'library' && onChangeAmbientSound && (
            <select
              className="library-hud-select"
              aria-label="Ambient sound"
              value={ambientSound}
              onChange={(e) => onChangeAmbientSound(e.target.value as AmbientSound)}
              title="Ambient study soundscape"
            >
              <option value="off">Audio: Off</option>
              <option value="rain">Audio: Rain</option>
              <option value="fire">Audio: Fire</option>
              <option value="pages">Audio: Pages</option>
            </select>
          )}
          {sceneMode === 'library' && (
            <button
              type="button"
              className={`library-hud-chip ${roomCode ? 'active-accent' : ''}`}
              onClick={() => setRoomPanelOpen((v) => !v)}
              title="Open or join a Quiet Room focus code"
            >
              {roomCode ? `Room ${roomCode}` : 'Room'}
            </button>
          )}
          {sceneMode === 'library' && (
            <button
              type="button"
              className="library-hud-btn"
              style={{ width: 26, padding: 0, justifyContent: 'center' }}
              onClick={() => setLibraryHelpOpen((v) => !v)}
              aria-label="Library controls help"
              title="Controls & reset view"
            >
              ?
            </button>
          )}
          {libraryHelpOpen && sceneMode === 'library' && (
            <div
              style={{
                position: 'absolute',
                top: 'calc(100% + 8px)',
                right: 0,
                zIndex: 41,
                padding: '12px 14px',
                background: 'var(--paper-card)',
                border: '1px solid var(--rule-soft)',
                borderRadius: 'var(--radius)',
                boxShadow: 'var(--shadow-soft)',
                minWidth: 225,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                fontSize: 12,
                color: 'var(--ink-muted)',
              }}
            >
              <div className="eyebrow" style={{ color: 'var(--accent-ink)', fontSize: 10 }}>Library Controls</div>
              <div><strong>WASD / Arrows</strong> — walk</div>
              <div><strong>Drag</strong> — look around</div>
              <div><strong>Click desk</strong> — sit &amp; Pomodoro</div>
              <div><strong>Click calendar</strong> — wall schedule</div>
              <div><strong>Click drawers</strong> — Card Catalog</div>
              <button
                type="button"
                className="btn btn-xs btn-soft"
                style={{ marginTop: 4 }}
                onClick={() => {
                  setResetSignal((n) => n + 1);
                  setLibraryHelpOpen(false);
                }}
              >
                Reset view
              </button>
            </div>
          )}
          {roomPanelOpen && (
            <div style={{ position: 'absolute', top: 'calc(100% + 8px)', right: 0, zIndex: 40 }}>
              <QuietRoomPanel
                activeCode={roomCode}
                peers={roomPeers}
                onJoin={(code, n) => {
                  setRoomName(n);
                  setRoomCode(code);
                  onShowToast?.(`Joined Quiet Room ${code}.`);
                }}
                onLeave={() => {
                  setRoomCode(null);
                  setRoomPanelOpen(false);
                }}
                onShowToast={(msg) => onShowToast?.(msg)}
              />
            </div>
          )}
          {sceneMode === 'graph' && (
            <>
              <button
                type="button"
                className={`library-hud-chip ${includeFolders ? 'active' : ''}`}
                onClick={() => setIncludeFolders((v) => !v)}
              >
                Folders
              </button>
              <button
                type="button"
                className={`library-hud-chip ${includeTags ? 'active' : ''}`}
                onClick={() => setIncludeTags((v) => !v)}
              >
                Tags
              </button>
              <button
                type="button"
                className={`library-hud-chip ${showLabels ? 'active' : ''}`}
                onClick={() => setShowLabels((v) => !v)}
              >
                Labels
              </button>
              <button
                type="button"
                className="library-hud-btn"
                onClick={() => setSeedSalt((s) => s + 1)}
                title="Recompute graph layout"
              >
                <IconRefresh size={11} /> Relayout
              </button>
            </>
          )}

          <button
            type="button"
            className="library-hud-btn"
            onClick={() => {
              if (sceneMode === 'library') {
                setReservePrompt(null);
                setReserveFolderName('');
                setSelectedLibItem(null);
                setFocusedBay(null);
                setResetSignal((s) => s + 1);
              } else {
                cameraGoalRef.current = { pos: new THREE.Vector3(0, 125, 310), target: new THREE.Vector3(0, 0, 0) };
              }
            }}
            title={sceneMode === 'library' ? 'Reset to entrance vista (R)' : 'Reset camera'}
          >
            Reset
            {sceneMode === 'library' && <kbd className="library-hud-kbd">R</kbd>}
          </button>

          {!vaultInfo.connected && vaultInfo.supported && (
            <button type="button" className="library-hud-btn primary" onClick={onConnectVault}>
              <IconHardDrive size={11} /> Open folder
            </button>
          )}
        </div>
      </header>

      {/* VR Walk-Up Shelf Pill */}
      {sceneMode === 'library' && focusedBay && reservePrompt === null && (
        <div className="library-walk-chip">
          <span className="font-mono" style={{ fontSize: 11 }}>
            Shelf: <strong>{focusedBay}</strong>
          </span>
          <button
            type="button"
            className="library-hud-btn primary"
            style={{ height: 24, fontSize: 11 }}
            onClick={() => {
              setSelectedLibItem(null);
              setFocusedBay(null);
              setResetSignal((s) => s + 1);
            }}
          >
            ← Step back
          </button>
        </div>
      )}

      {/* Reserve Bookshelf -> Create Vault Folder Card */}
      {sceneMode === 'library' && reservePrompt !== null && (
        <div
          className="library-reserve-card"
          role="dialog"
          aria-modal="false"
          aria-labelledby="reserve-shelf-title"
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
            <div>
              <div className="eyebrow" style={{ fontSize: 9.5, color: 'var(--accent-ink)' }}>
                Reserve bookshelf
              </div>
              <h2
                id="reserve-shelf-title"
                className="font-display"
                style={{ fontSize: 20, lineHeight: 1.2, marginTop: 3 }}
              >
                Turn this into a Vault folder?
              </h2>
            </div>
            <button
              type="button"
              onClick={() => {
                setReservePrompt(null);
                setReserveFolderName('');
              }}
              aria-label="Cancel"
              style={{ color: 'var(--ink-faint)', padding: 2 }}
            >
              <IconX size={15} />
            </button>
          </div>

          <p style={{ fontSize: 12.5, color: 'var(--ink-muted)', marginTop: 6, lineHeight: 1.45 }}>
            Claim <strong>{reservePrompt}</strong> as a real folder in your Vault.
          </p>

          <form onSubmit={handleCreateReserveFolder} style={{ marginTop: 14 }}>
            <label className="field-label" htmlFor="reserve-folder-input">
              Folder name
            </label>
            <input
              id="reserve-folder-input"
              ref={reserveInputRef}
              className="field-input"
              style={{ padding: '8px 11px', fontSize: 13 }}
              placeholder="e.g. Archive I or School/Reading"
              value={reserveFolderName}
              onChange={(e) => setReserveFolderName(e.target.value)}
            />
            {cleanReservePreview && (
              <div
                className="font-mono"
                style={{ fontSize: 10.5, color: 'var(--ink-faint)', marginTop: 6 }}
              >
                /{cleanReservePreview}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button
                type="button"
                className="btn btn-xs btn-soft"
                onClick={() => {
                  setReservePrompt(null);
                  setReserveFolderName('');
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn btn-xs btn-primary"
                disabled={!cleanReservePreview}
              >
                Create shelf
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Selected Library Volume Inspector */}
      {sceneMode === 'library' && selectedLibItem && (
        <aside className="mindmap-inspector pane-enter">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
            <div style={{ minWidth: 0 }}>
              <div className="eyebrow" style={{ fontSize: 10 }}>
                {selectedLibItem.isKanban ? 'Kanban Board · Note' : selectedLibItem.kind === 'note' ? `Note · ${selectedLibItem.bayName}` : `Attachment · ${selectedLibItem.bayName}`}
              </div>
              <h2 className="font-display" style={{ fontSize: 20, lineHeight: 1.2, marginTop: 2, wordBreak: 'break-word' }}>
                {selectedLibItem.label}
              </h2>
            </div>
            <button type="button" onClick={() => setSelectedLibItem(null)} aria-label="Close inspector">
              <IconX size={15} />
            </button>
          </div>

          {selectedLibItem.folderPath && (
            <div className="font-mono" style={{ fontSize: 11, color: 'var(--ink-faint)', marginTop: 8, display: 'flex', alignItems: 'center', gap: 5 }}>
              <IconFolder size={12} /> /{selectedLibItem.folderPath}
            </div>
          )}

          {selectedLibItem.sizeBytes !== undefined && (
            <div className="font-mono" style={{ fontSize: 11, color: 'var(--ink-faint)', marginTop: 4 }}>
              {formatBytes(selectedLibItem.sizeBytes)}
            </div>
          )}

          {selectedLibItem.preview && (
            <p style={{ fontSize: 13, color: 'var(--ink-muted)', marginTop: 10, lineHeight: 1.55 }}>
              {selectedLibItem.preview}
            </p>
          )}

          {selectedLibItem.tags && selectedLibItem.tags.length > 0 && (
            <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 10 }}>
              {selectedLibItem.tags.map((t) => (
                <span key={t} className="tag font-mono" style={{ fontSize: 10 }}>
                  #{t}
                </span>
              ))}
            </div>
          )}

          <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', marginTop: 14 }}>
            {selectedLibItem.noteId && (
              <>
                <button type="button" className="btn btn-xs btn-primary" onClick={() => onPeekNote(selectedLibItem.noteId!)}>
                  <IconNote size={12} /> Peek
                </button>
                <button type="button" className="btn btn-xs btn-soft" onClick={() => onOpenNote(selectedLibItem.noteId!, true)}>
                  <IconEdit size={12} /> Edit in Vault
                </button>
              </>
            )}
            {selectedLibItem.fileId && (
              <button type="button" className="btn btn-xs btn-primary" onClick={onOpenFiles}>
                <IconFolder size={12} /> Open in Attachments
              </button>
            )}
          </div>

          {selectedLibItem.connectedIds.length > 0 && (
            <div style={{ marginTop: 16, paddingTop: 12, borderTop: '1px solid var(--rule-soft)' }}>
              <div className="eyebrow" style={{ fontSize: 10, marginBottom: 6 }}>
                Linked volumes ({selectedLibItem.connectedIds.length})
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3, maxHeight: 180, overflowY: 'auto' }}>
                {selectedLibItem.connectedIds.map((cid) => {
                  const target = libItems.find((it) => it.id === cid);
                  if (!target) return null;
                  return (
                    <button
                      key={cid}
                      type="button"
                      className="notes-snippet-item"
                      style={{ padding: '5px 8px', fontSize: 12.5 }}
                      onClick={() => {
                        setSelectedLibItem(target);
                        setSearchTargetLibId(target.id);
                      }}
                    >
                      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{target.label}</span>
                      <span className="font-mono" style={{ fontSize: 9.5, color: 'var(--accent-ink)' }}>
                        thread
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </aside>
      )}

      {/* Selected Constellation Graph Node Inspector */}
      {sceneMode === 'graph' && selectedGraphNode && (
        <aside className="mindmap-inspector pane-enter">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
            <div style={{ minWidth: 0 }}>
              <div className="eyebrow" style={{ fontSize: 10 }}>
                {selectedGraphNode.kind}
              </div>
              <h2 className="font-display" style={{ fontSize: 20, lineHeight: 1.2, marginTop: 2 }}>
                {selectedGraphNode.label}
              </h2>
            </div>
            <button type="button" onClick={() => setSelectedGraphId(null)} aria-label="Close inspector">
              <IconX size={15} />
            </button>
          </div>
          {selectedGraphNode.preview && (
            <p style={{ fontSize: 13, color: 'var(--ink-muted)', marginTop: 10, lineHeight: 1.55 }}>
              {selectedGraphNode.preview}
            </p>
          )}
          <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', marginTop: 14 }}>
            {selectedGraphNode.noteId && (
              <>
                <button type="button" className="btn btn-xs btn-primary" onClick={() => onPeekNote(selectedGraphNode.noteId!)}>
                  <IconNote size={12} /> Peek
                </button>
                <button type="button" className="btn btn-xs btn-soft" onClick={() => onOpenNote(selectedGraphNode.noteId!, true)}>
                  <IconEdit size={12} /> Edit
                </button>
              </>
            )}
            {selectedGraphNode.fileId && (
              <button type="button" className="btn btn-xs btn-primary" onClick={onOpenFiles}>
                <IconFolder size={12} /> View in Attachments
              </button>
            )}
          </div>
        </aside>
      )}

      {/* Wall Calendar Quick-View Overlay (paused 3D loop at 0 FPS behind backdrop) */}
      {sceneMode === 'library' && wallCalendarOpen && (
        <div
          className="study-zoom-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="wall-cal-quick-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setWallCalendarOpen(false);
          }}
        >
          <div className="study-zoom-card">
            <div className="study-zoom-head">
              <div>
                <div className="eyebrow" style={{ fontSize: 10, color: 'var(--accent-ink)' }}>
                  Wall Calendar · Reading Room
                </div>
                <h2
                  id="wall-cal-quick-title"
                  className="font-display"
                  style={{ fontSize: 24, lineHeight: 1.15, marginTop: 2 }}
                >
                  {calDisplayDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
                </h2>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-xs btn-soft"
                  aria-label="Previous month"
                  onClick={() => setCalMonthOffset((o) => o - 1)}
                  style={{ padding: '4px 6px' }}
                >
                  <IconChevronLeft size={13} />
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-soft"
                  onClick={() => {
                    setCalMonthOffset(0);
                    setCalSelectedDate(todayStr);
                  }}
                >
                  Today
                </button>
                <button
                  type="button"
                  className="btn btn-xs btn-soft"
                  aria-label="Next month"
                  onClick={() => setCalMonthOffset((o) => o + 1)}
                  style={{ padding: '4px 6px' }}
                >
                  <IconChevronRight size={13} />
                </button>
                <button
                  type="button"
                  aria-label="Close Wall Calendar"
                  onClick={() => setWallCalendarOpen(false)}
                  style={{ marginLeft: 4, padding: 5, color: 'var(--ink-muted)' }}
                >
                  <IconX size={16} />
                </button>
              </div>
            </div>

            <div className="study-zoom-grid" style={{ alignItems: 'start' }}>
              {/* Left: Mini Month Grid */}
              <div>
                <div
                  className="font-mono"
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
                    gap: 4,
                    textAlign: 'center',
                    fontSize: 10,
                    color: 'var(--ink-faint)',
                    marginBottom: 8,
                  }}
                >
                  {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, idx) => (
                    <span key={idx}>{d}</span>
                  ))}
                </div>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
                    gap: 4,
                  }}
                >
                  {calCells.map((cell, idx) => {
                    if (!cell) return <div key={`empty-${idx}`} />;
                    const dayEvs = calEventsByDate.get(cell.key) ?? [];
                    const isToday = cell.key === todayStr;
                    const isSelected = cell.key === calSelectedDate;
                    return (
                      <button
                        key={cell.key}
                        type="button"
                        onClick={() => setCalSelectedDate(cell.key)}
                        style={{
                          position: 'relative',
                          display: 'flex',
                          flexDirection: 'column',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 3,
                          height: 44,
                          borderRadius: 10,
                          border: isSelected
                            ? '1.5px solid var(--accent)'
                            : '1px solid var(--rule-soft)',
                          background: isToday
                            ? 'var(--accent)'
                            : isSelected
                              ? 'var(--accent-wash)'
                              : 'transparent',
                          color: isToday ? '#fffaf2' : 'var(--ink)',
                          cursor: 'pointer',
                          transition: 'background-color 140ms ease, border-color 140ms ease',
                        }}
                      >
                        <span style={{ fontSize: 13, fontWeight: isToday || isSelected ? 700 : 500 }}>
                          {cell.day}
                        </span>
                        <span style={{ display: 'flex', gap: 2.5, height: 5, alignItems: 'center' }}>
                          {dayEvs.slice(0, 3).map((ev) => (
                            <span
                              key={ev.id}
                              style={{
                                width: 4.5,
                                height: 4.5,
                                borderRadius: '50%',
                                background: isToday ? '#fffaf2' : EVENT_CATEGORY_COLOR[ev.category],
                              }}
                            />
                          ))}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Right: Selected Day + Upcoming Events & Exams */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div>
                  <div className="eyebrow" style={{ fontSize: 9.5, marginBottom: 6 }}>
                    {calSelectedDate === todayStr
                      ? `Today · ${formatDateShort(calSelectedDate)}`
                      : formatDateShort(calSelectedDate)}
                  </div>
                  {selectedDayEvents.length === 0 ? (
                    <div
                      style={{
                        fontSize: 12.5,
                        color: 'var(--ink-faint)',
                        padding: '10px 12px',
                        borderRadius: 10,
                        border: '1px dashed var(--rule)',
                      }}
                    >
                      No events scheduled on this day.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {selectedDayEvents.map((ev) => (
                        <div
                          key={ev.id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10,
                            padding: '8px 11px',
                            borderRadius: 10,
                            background: 'var(--paper-tint)',
                            borderLeft: `3px solid ${EVENT_CATEGORY_COLOR[ev.category]}`,
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {ev.title}
                            </div>
                            <div className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-muted)' }}>
                              {formatMin(ev.startMin, true)} – {formatMin(ev.endMin, true)}
                              {ev.location ? ` · ${ev.location}` : ''}
                            </div>
                          </div>
                          {ev.category === 'exam' && (
                            <button
                              type="button"
                              className="btn btn-xs btn-primary"
                              style={{ flexShrink: 0 }}
                              onClick={() => {
                                setWallCalendarOpen(false);
                                onTrackExamInCram?.(ev);
                              }}
                            >
                              Cram this exam
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div style={{ borderTop: '1px solid var(--rule-soft)', paddingTop: 12 }}>
                  <div className="eyebrow" style={{ fontSize: 9.5, marginBottom: 6 }}>
                    Up next
                  </div>
                  {upcomingWallEvents.length === 0 ? (
                    <div style={{ fontSize: 12.5, color: 'var(--ink-faint)' }}>
                      Clear horizon — add a class, study block, or exam below.
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5, maxHeight: 165, overflowY: 'auto' }}>
                      {upcomingWallEvents.map((ev) => (
                        <div
                          key={ev.id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                            padding: '5px 8px',
                            borderRadius: 8,
                            border: '1px solid var(--rule-soft)',
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              const d = parseDateKey(ev.date);
                              const now = new Date();
                              setCalMonthOffset((d.getFullYear() - now.getFullYear()) * 12 + (d.getMonth() - now.getMonth()));
                              setCalSelectedDate(ev.date);
                            }}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 8,
                              minWidth: 0,
                              textAlign: 'left',
                              flex: 1,
                              cursor: 'pointer',
                            }}
                          >
                            <span
                              style={{
                                width: 6,
                                height: 6,
                                borderRadius: '50%',
                                flexShrink: 0,
                                background: EVENT_CATEGORY_COLOR[ev.category],
                              }}
                            />
                            <span style={{ fontSize: 12.5, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {ev.title}
                            </span>
                            <span className="font-mono" style={{ fontSize: 10, color: 'var(--ink-faint)', flexShrink: 0, marginLeft: 'auto' }}>
                              {formatRelativeDay(ev.date)} · {formatMin(ev.startMin, true)}
                            </span>
                          </button>
                          {ev.category === 'exam' && (
                            <button
                              type="button"
                              className="btn btn-xs btn-soft"
                              style={{ flexShrink: 0, fontSize: 10.5, padding: '2px 7px' }}
                              onClick={() => {
                                setWallCalendarOpen(false);
                                onTrackExamInCram?.(ev);
                              }}
                            >
                              Cram this exam
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, paddingTop: 4 }}>
                  <button
                    type="button"
                    className="btn btn-xs btn-primary"
                    onClick={() => {
                      setWallCalendarOpen(false);
                      onAddCalendarEvent?.({ date: calSelectedDate });
                    }}
                  >
                    <IconPlus size={12} /> Add event
                  </button>
                  <button
                    type="button"
                    className="btn btn-xs btn-soft"
                    onClick={() => {
                      setWallCalendarOpen(false);
                      onOpenFullCalendar?.(calSelectedDate);
                    }}
                  >
                    <IconCalendar size={12} /> Open full Calendar
                    <IconArrowRight size={11} />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Subtle hover pill for interactive furniture */}
      {sceneMode === 'library' && hoveredProp && !studyOverlayOpen && reservePrompt === null && !wallCalendarOpen && (
        <div className="library-hud-hover font-mono" aria-live="polite">
          {hoveredProp}
        </div>
      )}

      {/* Ultra-Clean Bottom-Center Control Strip */}
      <div className="library-hud-bottom font-mono" aria-hidden="true">
        {sceneMode === 'library' ? (
          <span>
            <kbd className="library-hud-kbd">WASD</kbd> walk
            <span className="library-hud-sep">·</span>
            <kbd className="library-hud-kbd">Drag</kbd> look
            <span className="library-hud-sep">·</span>
            <kbd className="library-hud-kbd">Click</kbd> desk, shelf, or PC
            <span className="library-hud-sep">·</span>
            <kbd className="library-hud-kbd">R</kbd> reset
          </span>
        ) : (
          <span>
            <kbd className="library-hud-kbd">Drag</kbd> orbit
            <span className="library-hud-sep">·</span>
            <kbd className="library-hud-kbd">Scroll</kbd> zoom
            <span className="library-hud-sep">·</span>
            <kbd className="library-hud-kbd">Click</kbd> node
          </span>
        )}
      </div>
    </div>
  );
};
