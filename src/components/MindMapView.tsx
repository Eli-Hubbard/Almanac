import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { ClassFile, Course, LocalVaultInfo, NoteItem, ThemePackId } from '../types';
import {
  buildMindMapGraph,
  expandAncestorFolders,
  GraphEdge,
  GraphNode,
} from '../lib/vaultTree';
import { formatBytes } from '../lib/date';
import { LibraryItemRef, LibraryScene } from './LibraryScene';
import {
  IconBook,
  IconEdit,
  IconFolder,
  IconGraph,
  IconHardDrive,
  IconNote,
  IconRefresh,
  IconSearch,
  IconX,
} from './Icons';

interface MindMapViewProps {
  notes: NoteItem[];
  files: ClassFile[];
  courses: Course[];
  vaultFolders: string[];
  vaultInfo: LocalVaultInfo;
  resolvedTheme: 'light' | 'dark';
  themePack: ThemePackId;
  initialFolderFilter?: string;
  onOpenNote: (noteId: string, editMode?: boolean) => void;
  onPeekNote: (noteId: string) => void;
  onOpenFiles: () => void;
  onConnectVault: () => void;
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

export const MindMapView: React.FC<MindMapViewProps> = ({
  notes,
  files,
  courses,
  vaultFolders,
  vaultInfo,
  resolvedTheme,
  themePack,
  initialFolderFilter = '',
  onOpenNote,
  onPeekNote,
  onOpenFiles,
  onConnectVault,
}) => {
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
  const [selectedLibItem, setSelectedLibItem] = useState<LibraryItemRef | null>(null);
  const [searchTargetLibId, setSearchTargetLibId] = useState<string | null>(null);

  // Graph selection state
  const [selectedGraphId, setSelectedGraphId] = useState<string | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const labelRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const selectedIdRef = useRef<string | null>(null);
  const hoveredIdRef = useRef<string | null>(null);
  const showLabelsRef = useRef(showLabels);
  const autoRotateRef = useRef(true);
  const cameraGoalRef = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null);
  const nodePosMapRef = useRef<Map<string, THREE.Vector3>>(new Map());

  selectedIdRef.current = selectedGraphId;
  showLabelsRef.current = showLabels;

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
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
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
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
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
      updatePt(ev);
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(positioned.map((p) => p.mesh), false);
      const id = hits.length > 0 ? meshToId.get(hits[0].object) ?? null : null;
      renderer.domElement.style.cursor = id ? 'pointer' : 'grab';
      hoveredIdRef.current = id;
    };
    const onDown = (ev: PointerEvent) => {
      downPt.x = ev.clientX;
      downPt.y = ev.clientY;
      cameraGoalRef.current = null;
      autoRotateRef.current = false;
      controls.autoRotate = false;
    };
    const onUp = (ev: PointerEvent) => {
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
    const onResize = () => {
      stageW = container.clientWidth || 800;
      stageH = container.clientHeight || 560;
      camera.aspect = stageW / stageH;
      camera.updateProjectionMatrix();
      renderer.setSize(stageW, stageH);
    };
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
    ro?.observe(container);
    window.addEventListener('resize', onResize);

    const proj = new THREE.Vector3();
    let animId = 0;
    const tick = () => {
      animId = requestAnimationFrame(tick);
      if (document.hidden) return;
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
      }
    };
    tick();

    return () => {
      cancelAnimationFrame(animId);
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

  return (
    <div className="mindmap-shell view-enter">
      {/* Top Floating Controls Bar */}
      <header className="mindmap-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <h1 className="display-sm" style={{ fontSize: 21 }}>
            {sceneMode === 'library' ? 'Almanac Library' : 'Constellation'}
          </h1>
          <div className="seg-group">
            <button
              type="button"
              className={`seg-btn ${sceneMode === 'library' ? 'active' : ''}`}
              onClick={() => {
                setSceneMode('library');
                setSelectedGraphId(null);
              }}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
            >
              <IconBook size={12} /> Library
            </button>
            <button
              type="button"
              className={`seg-btn ${sceneMode === 'graph' ? 'active' : ''}`}
              onClick={() => {
                setSceneMode('graph');
                setSelectedLibItem(null);
              }}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
            >
              <IconGraph size={12} /> Graph
            </button>
          </div>
          <span className="font-mono" style={{ fontSize: 10.5, color: 'var(--ink-faint)' }}>
            {notes.length} volumes · {files.length} folios · {wikilinkCount} links
          </span>
        </div>

        <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', alignItems: 'center' }}>
          <form onSubmit={handleSearchSubmit} style={{ display: 'flex', alignItems: 'center', position: 'relative' }}>
            <IconSearch size={13} className="mindmap-search-icon" />
            <input
              className="field-input"
              style={{ width: 165, padding: '6px 10px 6px 28px', fontSize: 12 }}
              placeholder={sceneMode === 'library' ? 'Find volume…' : 'Find node…'}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </form>

          <select
            className="field-select"
            style={{ width: 'auto', padding: '5px 8px', fontSize: 12 }}
            value={folderFilter}
            onChange={(e) => setFolderFilter(e.target.value)}
          >
            <option value="">All shelves</option>
            {shelfOptions.map((fp) => (
              <option key={fp} value={fp}>
                {fp}
              </option>
            ))}
          </select>

          <button type="button" className={`chip-btn ${includeFiles ? 'active' : ''}`} onClick={() => setIncludeFiles((v) => !v)}>
            Folios
          </button>
          <button type="button" className={`chip-btn ${includeWikilinks ? 'active-accent' : ''}`} onClick={() => setIncludeWikilinks((v) => !v)}>
            Threads
          </button>
          {sceneMode === 'graph' && (
            <>
              <button type="button" className={`chip-btn ${includeFolders ? 'active' : ''}`} onClick={() => setIncludeFolders((v) => !v)}>
                Folders
              </button>
              <button type="button" className={`chip-btn ${includeTags ? 'active' : ''}`} onClick={() => setIncludeTags((v) => !v)}>
                Tags
              </button>
              <button type="button" className={`chip-btn ${showLabels ? 'active' : ''}`} onClick={() => setShowLabels((v) => !v)}>
                Labels
              </button>
              <button type="button" className="btn btn-xs btn-soft" onClick={() => setSeedSalt((s) => s + 1)}>
                <IconRefresh size={12} /> Relayout
              </button>
            </>
          )}

          <button
            type="button"
            className="btn btn-xs btn-soft"
            onClick={() => {
              if (sceneMode === 'library') {
                setResetSignal((s) => s + 1);
                setSelectedLibItem(null);
              } else {
                cameraGoalRef.current = { pos: new THREE.Vector3(0, 125, 310), target: new THREE.Vector3(0, 0, 0) };
              }
            }}
          >
            Reset view
          </button>

          {!vaultInfo.connected && vaultInfo.supported && (
            <button type="button" className="btn btn-xs btn-primary" onClick={onConnectVault}>
              <IconHardDrive size={12} /> Open folder
            </button>
          )}
        </div>
      </header>

      {/* 3D Stage */}
      <div className="mindmap-stage-wrap">
        {sceneMode === 'library' ? (
          <LibraryScene
            notes={notes}
            files={files}
            courses={courses}
            vaultFolders={vaultFolders}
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
            }}
            onItemsBuilt={handleLibraryItemsBuilt}
            resetSignal={resetSignal}
          />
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

        {/* Quiet Corner Hint */}
        <div className="mindmap-legend font-mono">
          {sceneMode === 'library' ? (
            <>
              <span>Drag to glide around stacks · Scroll to zoom · Click any spine to pull it out</span>
              <div style={{ display: 'flex', gap: 12, marginTop: 4, flexWrap: 'wrap' }}>
                <span>Hardcover = Note</span>
                <span>Ribbon = Kanban Board</span>
                <span>Slate Folio = File</span>
                <span style={{ color: 'var(--accent-ink)' }}>⌒ Silk thread = [[Wikilink]]</span>
              </div>
            </>
          ) : (
            <span>Drag to orbit · Scroll to zoom · Click a node to inspect</span>
          )}
        </div>

        {/* Selected Library Volume Inspector */}
        {sceneMode === 'library' && selectedLibItem && (
          <aside className="mindmap-inspector pane-enter">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
              <div style={{ minWidth: 0 }}>
                <div className="eyebrow" style={{ fontSize: 10 }}>
                  {selectedLibItem.isKanban ? 'Kanban Board Volume' : selectedLibItem.kind === 'note' ? `Shelf · ${selectedLibItem.bayName}` : `Archival Folio · ${selectedLibItem.bayName}`}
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
      </div>
    </div>
  );
};
