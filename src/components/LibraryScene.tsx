import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { ClassFile, Course, NoteItem, ThemePackId } from '../types';
import {
  extractFrontmatter,
  extractInlineTags,
  extractWikilinks,
  normalizeFolderPath,
  resolveWikilink,
} from '../lib/vaultTree';

export interface LibraryItemRef {
  id: string;
  label: string;
  kind: 'note' | 'file';
  folderPath: string;
  bayName: string;
  noteId?: string;
  fileId?: string;
  isKanban?: boolean;
  preview?: string;
  tags?: string[];
  sizeBytes?: number;
  connectedIds: string[];
  worldPos: THREE.Vector3;
  pullDir: THREE.Vector3;
}

interface LibrarySceneProps {
  notes: NoteItem[];
  files: ClassFile[];
  courses: Course[];
  vaultFolders: string[];
  resolvedTheme: 'light' | 'dark';
  themePack: ThemePackId;
  folderFilter: string;
  includeFiles: boolean;
  includeWikilinks: boolean;
  selectedId: string | null;
  searchTargetId: string | null;
  onSelectItem: (item: LibraryItemRef | null) => void;
  onItemsBuilt: (items: LibraryItemRef[], bayNames: string[]) => void;
  resetSignal: number;
}

const BOOK_CLOTH_PALETTE: Record<ThemePackId, string[]> = {
  almanac: ['#9E3F24', '#2F4858', '#3F634B', '#7C4B2A', '#5F435E', '#485A5E', '#8F5B3C', '#6B3D37'],
  oxford: ['#233D63', '#6E2B38', '#2F574A', '#5C4B3B', '#3E4C63', '#7A5E2B', '#4B3C5A', '#2B4E5C'],
  botanical: ['#2E5C46', '#6F5839', '#3E5A63', '#8B5A3C', '#4D6B43', '#5E4B52', '#3A6B62', '#7D6A3B'],
  plum: ['#7A2940', '#384152', '#4D5C48', '#7A5038', '#52344E', '#6E3A3E', '#3D4F54', '#7D5C44'],
  amber: ['#9B611D', '#3E4A4D', '#5D3C2C', '#4C5E44', '#7D4E28', '#5E4A36', '#8C5B2E', '#474352'],
  mono: ['#2F3033', '#494B50', '#63666B', '#3C3E42', '#55575C', '#707378', '#2B2C2E', '#4F5156'],
};

const ACCENT_HEX: Record<ThemePackId, { light: number; dark: number }> = {
  almanac: { light: 0xc94a22, dark: 0xe06338 },
  oxford: { light: 0x284b7a, dark: 0x6292d1 },
  botanical: { light: 0x2f6b4f, dark: 0x5ca882 },
  plum: { light: 0x8b2e46, dark: 0xcf637f },
  amber: { light: 0xb3731f, dark: 0xe0a146 },
  mono: { light: 0x3a3a3d, dark: 0xc8c8cc },
};

function makePlaqueTexture(text: string, isDark: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = isDark ? '#3a2c1c' : '#8b6a3b';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle brass bevel border
  ctx.strokeStyle = isDark ? '#c6a064' : '#e8cf9b';
  ctx.lineWidth = 6;
  ctx.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);

  ctx.fillStyle = isDark ? '#f4e3bd' : '#fff7e6';
  ctx.font = '600 32px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const label = text.length > 22 ? text.slice(0, 21) + '…' : text;
  ctx.fillText(label.toUpperCase(), canvas.width / 2, canvas.height / 2 + 1);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeSpineTexture(title: string, colorHex: string, isKanban: boolean, isFile: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = colorHex;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Subtle cloth weave shade on edges
  const grad = ctx.createLinearGradient(0, 0, canvas.width, 0);
  grad.addColorStop(0, 'rgba(0,0,0,0.22)');
  grad.addColorStop(0.18, 'rgba(255,255,255,0.06)');
  grad.addColorStop(0.82, 'rgba(255,255,255,0.04)');
  grad.addColorStop(1, 'rgba(0,0,0,0.26)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Gold stamped bands
  const bandColor = isKanban ? '#f2c166' : 'rgba(232, 208, 155, 0.78)';
  ctx.fillStyle = bandColor;
  ctx.fillRect(10, 38, canvas.width - 20, isKanban ? 8 : 5);
  ctx.fillRect(10, canvas.height - 46, canvas.width - 20, isKanban ? 8 : 5);
  if (isFile) {
    ctx.fillRect(10, 52, canvas.width - 20, 2);
  }

  // Title rotated vertically down the spine
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = isFile ? '#f4efe4' : '#f8f3e8';
  ctx.font = '600 28px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const clean = title.replace(/\.(md|markdown)$/i, '');
  const trimmed = clean.length > 22 ? clean.slice(0, 21) + '…' : clean;
  ctx.fillText(trimmed, 0, 0);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeFloorTexture(isDark: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = isDark ? '#1a1510' : '#d8cab4';
  ctx.fillRect(0, 0, 512, 512);

  for (let row = 0; row < 8; row++) {
    const y = row * 64;
    ctx.fillStyle = row % 2 === 0
      ? isDark ? 'rgba(255,235,205,0.028)' : 'rgba(110,80,45,0.06)'
      : isDark ? 'rgba(0,0,0,0.08)' : 'rgba(255,248,232,0.08)';
    ctx.fillRect(0, y, 512, 62);
    ctx.fillStyle = isDark ? 'rgba(0,0,0,0.35)' : 'rgba(95,70,40,0.16)';
    ctx.fillRect(0, y + 62, 512, 2);
    const seamX = ((row * 173) % 420) + 40;
    ctx.fillRect(seamX, y, 2, 64);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 8);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeWoodTexture(isDark: boolean, lighter = false): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = isDark
    ? lighter ? '#3b2b1e' : '#2a1e15'
    : lighter ? '#b9956b' : '#8f6b44';
  ctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 42; i++) {
    const y = (i * 6.2) % 256;
    ctx.fillStyle = i % 2 === 0
      ? 'rgba(0,0,0,0.08)'
      : 'rgba(255,230,190,0.06)';
    ctx.fillRect(0, y, 256, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function cleanSnippet(content: string): string {
  const fm = extractFrontmatter(content);
  return fm.body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\$[^$\n]+\$/g, ' ')
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target, alias) => (alias || target).trim())
    .replace(/@\{\d{4}-\d{2}-\d{2}\}/g, '')
    .replace(/[#>*_`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

interface BayShelfEntry {
  itemId: string;
  label: string;
  kind: 'note' | 'file';
  folderPath: string;
  noteId?: string;
  fileId?: string;
  isKanban: boolean;
  preview?: string;
  tags?: string[];
  sizeBytes?: number;
  lengthScore: number;
}

interface BookMeshRecord {
  item: LibraryItemRef;
  group: THREE.Group;
  spineMat: THREE.MeshStandardMaterial;
  restLocalZ: number;
  targetPull: number;
  currentPull: number;
}

export const LibraryScene: React.FC<LibrarySceneProps> = ({
  notes,
  files,
  courses,
  resolvedTheme,
  themePack,
  folderFilter,
  includeFiles,
  includeWikilinks,
  selectedId,
  searchTargetId,
  onSelectItem,
  onItemsBuilt,
  resetSignal,
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const [webglFailed, setWebglFailed] = useState(false);
  const selectedIdRef = useRef<string | null>(selectedId);
  const hoveredIdRef = useRef<string | null>(null);
  const onSelectItemRef = useRef(onSelectItem);
  const onItemsBuiltRef = useRef(onItemsBuilt);
  const defaultCamRef = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 }>({
    pos: new THREE.Vector3(0, 16, 56),
    target: new THREE.Vector3(0, 8, -4),
  });
  const cameraGoalRef = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null);
  const itemMapRef = useRef<Map<string, LibraryItemRef>>(new Map());
  selectedIdRef.current = selectedId;
  onSelectItemRef.current = onSelectItem;
  onItemsBuiltRef.current = onItemsBuilt;

  // Group notes + files into bays (top-level folder or course) and shelves (nested subfolders)
  const bayData = useMemo(() => {
    const filterNorm = normalizeFolderPath(folderFilter);
    const inFilter = (fp: string | undefined, courseId?: string) => {
      if (!filterNorm) return true;
      const n = normalizeFolderPath(fp);
      if (n === filterNorm || n.startsWith(`${filterNorm}/`)) return true;
      const parts = n ? n.split('/') : [];
      const course = courseId ? courses.find((c) => c.id === courseId) : undefined;
      const bayName = parts[0] || course?.code || 'General';
      return bayName.toLowerCase() === filterNorm.toLowerCase();
    };

    const visNotes = notes.filter((n) => inFilter(n.folderPath, n.courseId));
    const visFiles = includeFiles ? files.filter((f) => inFilter(f.folderPath, f.courseId)) : [];

    // Link adjacency
    const links: Array<{ source: string; target: string }> = [];
    const connected = new Map<string, Set<string>>();
    const addLink = (a: string, b: string) => {
      if (a === b) return;
      links.push({ source: a, target: b });
      if (!connected.has(a)) connected.set(a, new Set());
      if (!connected.has(b)) connected.set(b, new Set());
      connected.get(a)!.add(b);
      connected.get(b)!.add(a);
    };

    if (includeWikilinks) {
      for (const note of visNotes) {
        const refs = extractWikilinks(note.content);
        for (const ref of refs) {
          const hit = resolveWikilink(ref.target, visNotes);
          if (hit) addLink(`note::${note.id}`, `note::${hit.id}`);
        }
      }
    }

    const bayMap = new Map<string, Map<string, BayShelfEntry[]>>();
    const addEntry = (bayName: string, shelfName: string, entry: BayShelfEntry) => {
      if (!bayMap.has(bayName)) bayMap.set(bayName, new Map());
      const shelves = bayMap.get(bayName)!;
      if (!shelves.has(shelfName)) shelves.set(shelfName, []);
      shelves.get(shelfName)!.push(entry);
    };

    for (const note of visNotes) {
      const fp = normalizeFolderPath(note.folderPath);
      const parts = fp ? fp.split('/') : [];
      const course = note.courseId ? courses.find((c) => c.id === note.courseId) : undefined;
      const bayName = parts[0] || course?.code || 'General';
      const shelfName = parts.length > 1 ? parts.slice(1).join(' / ') : course?.code && parts[0] !== course.code ? course.code : 'Volumes';
      const fm = extractFrontmatter(note.content);
      addEntry(bayName, shelfName, {
        itemId: `note::${note.id}`,
        label: note.title,
        kind: 'note',
        folderPath: fp,
        noteId: note.id,
        isKanban: fm.isKanban,
        preview: cleanSnippet(note.content),
        tags: Array.from(new Set([...(note.tags ?? []), ...extractInlineTags(note.content)])),
        lengthScore: Math.min(1, note.content.length / 1800),
      });
    }

    for (const file of visFiles) {
      const fp = normalizeFolderPath(file.folderPath);
      const parts = fp ? fp.split('/') : [];
      const course = file.courseId ? courses.find((c) => c.id === file.courseId) : undefined;
      const bayName = parts[0] || course?.code || 'Archives';
      const shelfName = parts.length > 1 ? parts.slice(1).join(' / ') : 'Folios';
      addEntry(bayName, shelfName, {
        itemId: `file::${file.id}`,
        label: file.name,
        kind: 'file',
        folderPath: fp,
        fileId: file.id,
        isKanban: false,
        preview: file.note || file.kind,
        sizeBytes: file.sizeBytes,
        lengthScore: 0.35,
      });
    }

    // Ensure at least one showcase bookcase even if empty
    if (bayMap.size === 0) {
      bayMap.set('Almanac Library', new Map([['Volumes', []]]));
    }

    return {
      bays: Array.from(bayMap.entries()).sort(([a], [b]) => a.localeCompare(b)),
      links,
      connected,
    };
  }, [notes, files, courses, folderFilter, includeFiles, includeWikilinks]);

  // Fly camera to searched node
  useEffect(() => {
    if (!searchTargetId) return;
    const item = itemMapRef.current.get(searchTargetId);
    if (!item) return;
    const camPos = item.worldPos
      .clone()
      .addScaledVector(item.pullDir, 15.5)
      .add(new THREE.Vector3(0, 2.2, 0));
    cameraGoalRef.current = { pos: camPos, target: item.worldPos.clone() };
  }, [searchTargetId]);

  // Reset camera signal
  useEffect(() => {
    if (resetSignal === 0) return;
    cameraGoalRef.current = {
      pos: defaultCamRef.current.pos.clone(),
      target: defaultCamRef.current.target.clone(),
    };
  }, [resetSignal]);

  useEffect(() => {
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
    const bgHex = isDark ? 0x110e0b : 0xefe9dd;
    const clothPalette = BOOK_CLOTH_PALETTE[themePack] ?? BOOK_CLOTH_PALETTE.almanac;
    const accentHex = (ACCENT_HEX[themePack] ?? ACCENT_HEX.almanac)[isDark ? 'dark' : 'light'];

    const width = container.clientWidth || 900;
    const height = container.clientHeight || 600;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.setClearColor(bgHex, 1);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(bgHex, 0.0115);

    const camera = new THREE.PerspectiveCamera(44, width / height, 0.5, 220);
    camera.position.set(0, 14.5, 42);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 7.2, -6);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.minDistance = 8;
    controls.maxDistance = 78;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.update();

    const disposables: Array<{ dispose: () => void }> = [];
    const track = <T extends { dispose: () => void }>(d: T): T => {
      disposables.push(d);
      return d;
    };

    // Reading room lighting
    scene.add(new THREE.AmbientLight(isDark ? 0xffead1 : 0xfff8ec, isDark ? 0.62 : 0.92));
    const keyLight = new THREE.DirectionalLight(isDark ? 0xffe4bc : 0xfffaf0, isDark ? 1.25 : 0.95);
    keyLight.position.set(14, 28, 22);
    keyLight.castShadow = true;
    scene.add(keyLight);

    const warmFill = new THREE.PointLight(accentHex, isDark ? 18 : 10, 85, 1.4);
    warmFill.position.set(0, 18, 12);
    scene.add(warmFill);

    const backRim = new THREE.DirectionalLight(isDark ? 0xc6a064 : 0xfff0d4, 0.42);
    backRim.position.set(-18, 12, -16);
    scene.add(backRim);

    // Warm plank floor
    const floorTex = track(makeFloorTexture(isDark));
    const floorGeo = track(new THREE.PlaneGeometry(180, 180));
    const floorMat = track(
      new THREE.MeshStandardMaterial({
        map: floorTex,
        roughness: isDark ? 0.72 : 0.82,
        metalness: 0.05,
      })
    );
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    // Subtle reading-room runner rug in front of the alcove
    const rugGeo = track(new THREE.BoxGeometry(34, 0.12, 16));
    const rugMat = track(
      new THREE.MeshStandardMaterial({
        color: isDark ? 0x261d17 : 0xcbbda6,
        roughness: 0.95,
      })
    );
    const rug = new THREE.Mesh(rugGeo, rugMat);
    rug.position.set(0, 0.06, 12);
    scene.add(rug);

    // Wood & brass materials
    const darkWoodTex = track(makeWoodTexture(isDark, false));
    const shelfWoodTex = track(makeWoodTexture(isDark, true));
    const frameMat = track(new THREE.MeshStandardMaterial({ map: darkWoodTex, roughness: 0.62, metalness: 0.06 }));
    const shelfMat = track(new THREE.MeshStandardMaterial({ map: shelfWoodTex, roughness: 0.56, metalness: 0.08 }));
    const brassMat = track(new THREE.MeshStandardMaterial({ color: isDark ? 0xc9a059 : 0xbc914a, roughness: 0.28, metalness: 0.78 }));
    const pageMat = track(new THREE.MeshStandardMaterial({ color: isDark ? 0xd9cdb5 : 0xf6efdf, roughness: 0.9 }));

    const bayCount = bayData.bays.length;
    const bayWidth = 9.4;
    const bayDepth = 3.0;
    const shelfGap = 4.4;
    const baseHeight = 1.5;
    const totalSpanWidth = bayCount * (bayWidth + 1.8);
    const arcRadius = Math.max(24, totalSpanWidth * 0.72);
    const angleSpan = bayCount <= 1 ? 0 : Math.min(Math.PI * 0.62, ((bayCount - 1) * (bayWidth + 2.0)) / arcRadius);

    const aspect = Math.max(0.75, width / height);
    const fitDist = Math.max(32, (Math.min(bayCount, 5) * 11.2) / Math.min(aspect, 1.45) + 8);
    const defaultPos = new THREE.Vector3(0, 12.5 + Math.min(6, bayCount * 0.7), fitDist);
    const defaultTarget = new THREE.Vector3(0, 8.2, -8);
    defaultCamRef.current = { pos: defaultPos, target: defaultTarget };

    camera.position.copy(defaultPos);
    controls.target.copy(defaultTarget);
    controls.maxDistance = Math.max(95, fitDist * 1.9);
    controls.update();

    scene.fog = new THREE.FogExp2(bgHex, Math.max(0.0055, Math.min(0.011, 0.42 / fitDist)));

    const records: BookMeshRecord[] = [];
    const recordById = new Map<string, BookMeshRecord>();
    const meshToId = new Map<THREE.Object3D, string>();
    const builtItems: LibraryItemRef[] = [];

    bayData.bays.forEach(([bayName, shelvesMap], bayIdx) => {
      const shelves = Array.from(shelvesMap.entries());
      // Paginate shelves dynamically by cumulative book width so books NEVER overflow bay walls
      const interiorWidth = bayWidth - 1.1;
      const visualShelves: Array<{ label: string; entries: BayShelfEntry[] }> = [];
      for (const [sLabel, entries] of shelves) {
        if (entries.length === 0) {
          visualShelves.push({ label: sLabel, entries: [] });
          continue;
        }
        let chunk: BayShelfEntry[] = [];
        let usedW = 0;
        let part = 0;
        for (const entry of entries) {
          const isFile = entry.kind === 'file';
          const estW = (isFile ? 0.96 : 0.78 + entry.lengthScore * 0.48) + (isFile ? 0.22 : 0.14);
          if (chunk.length > 0 && usedW + estW > interiorWidth) {
            visualShelves.push({
              label: part === 0 ? sLabel : `${sLabel} (cont.)`,
              entries: chunk,
            });
            chunk = [];
            usedW = 0;
            part++;
          }
          chunk.push(entry);
          usedW += estW;
        }
        if (chunk.length > 0) {
          visualShelves.push({
            label: part === 0 ? sLabel : `${sLabel} (cont.)`,
            entries: chunk,
          });
        }
      }
      const numRows = Math.max(3, visualShelves.length);
      const bayHeight = baseHeight + numRows * shelfGap + 1.4;

      const bayGroup = new THREE.Group();
      const t = bayCount === 1 ? 0 : bayIdx / (bayCount - 1) - 0.5;
      const angle = t * angleSpan;
      const cx = Math.sin(angle) * arcRadius;
      const cz = -Math.cos(angle) * arcRadius + arcRadius - 12;
      bayGroup.position.set(cx, 0, cz);
      bayGroup.rotation.y = -angle;
      scene.add(bayGroup);

      const pullDir = new THREE.Vector3(Math.sin(-angle), 0, Math.cos(-angle)).normalize();

      // Side uprights, back panel, crown molding, and plinth base
      const sideGeo = track(new THREE.BoxGeometry(0.45, bayHeight, bayDepth));
      const leftSide = new THREE.Mesh(sideGeo, frameMat);
      leftSide.position.set(-bayWidth / 2, bayHeight / 2, 0);
      bayGroup.add(leftSide);
      const rightSide = new THREE.Mesh(sideGeo, frameMat);
      rightSide.position.set(bayWidth / 2, bayHeight / 2, 0);
      bayGroup.add(rightSide);

      const backGeo = track(new THREE.BoxGeometry(bayWidth, bayHeight, 0.28));
      const backMesh = new THREE.Mesh(backGeo, frameMat);
      backMesh.position.set(0, bayHeight / 2, -bayDepth / 2 + 0.14);
      bayGroup.add(backMesh);

      const crownGeo = track(new THREE.BoxGeometry(bayWidth + 1.0, 0.65, bayDepth + 0.7));
      const crown = new THREE.Mesh(crownGeo, frameMat);
      crown.position.set(0, bayHeight + 0.15, 0.25);
      bayGroup.add(crown);

      const baseGeo = track(new THREE.BoxGeometry(bayWidth + 0.6, baseHeight, bayDepth + 0.2));
      const base = new THREE.Mesh(baseGeo, frameMat);
      base.position.set(0, baseHeight / 2, 0.1);
      bayGroup.add(base);

      // Mounted Brass Section Plaque
      const plaqueTex = track(makePlaqueTexture(bayName, isDark));
      const plaqueMat = track(new THREE.MeshStandardMaterial({ map: plaqueTex, roughness: 0.35, metalness: 0.45 }));
      const plaqueGeo = track(new THREE.BoxGeometry(6.8, 1.15, 0.14));
      const plaque = new THREE.Mesh(plaqueGeo, plaqueMat);
      plaque.position.set(0, bayHeight + 0.92, bayDepth / 2 - 0.15);
      bayGroup.add(plaque);

      // Horizontal shelves + books
      const plankGeo = track(new THREE.BoxGeometry(bayWidth - 0.3, 0.32, bayDepth - 0.15));
      const trimGeo = track(new THREE.BoxGeometry(bayWidth - 0.3, 0.08, 0.06));

      for (let r = 0; r < numRows; r++) {
        const shelfY = baseHeight + r * shelfGap;
        const plank = new THREE.Mesh(plankGeo, shelfMat);
        plank.position.set(0, shelfY, 0.05);
        bayGroup.add(plank);

        const trim = new THREE.Mesh(trimGeo, brassMat);
        trim.position.set(0, shelfY, bayDepth / 2 - 0.02);
        bayGroup.add(trim);

        // Put top visual shelf on the highest row for natural eye-level reading
        const rowFromTop = numRows - 1 - r;
        const shelfData = visualShelves[rowFromTop];
        if (!shelfData || shelfData.entries.length === 0) continue;

        let cursorX = -bayWidth / 2 + 0.85;
        shelfData.entries.forEach((entry, entryIdx) => {
          const isFile = entry.kind === 'file';
          const colorHex = isFile
            ? isDark ? '#544e46' : '#857b6e'
            : clothPalette[(bayIdx * 3 + entryIdx) % clothPalette.length];

          const bookW = isFile ? 0.96 : 0.78 + entry.lengthScore * 0.48;
          const bookH = isFile ? 2.55 : entry.isKanban ? 3.55 : 2.95 + (entryIdx % 3) * 0.24;
          const bookD = isFile ? 2.1 : 2.35;

          const bookGroup = new THREE.Group();
          const xPos = cursorX + bookW / 2;
          const yPos = shelfY + 0.16 + bookH / 2;
          const zRest = 0.28;
          bookGroup.position.set(xPos, yPos, zRest);

          // Subtle organic leaning on last book of a partial shelf
          if (entryIdx === shelfData.entries.length - 1 && shelfData.entries.length < 7 && !isFile) {
            bookGroup.rotation.z = -0.09;
            bookGroup.position.x += 0.16;
          }

          const spineTex = track(makeSpineTexture(entry.label, colorHex, entry.isKanban, isFile));
          const spineMat = track(
            new THREE.MeshStandardMaterial({
              map: spineTex,
              roughness: 0.52,
              metalness: 0.08,
              emissive: new THREE.Color(colorHex),
              emissiveIntensity: isDark ? 0.1 : 0.02,
              transparent: true,
              opacity: 1,
            })
          );
          const coverMat = track(
            new THREE.MeshStandardMaterial({
              color: new THREE.Color(colorHex),
              roughness: 0.62,
              metalness: 0.06,
              transparent: true,
              opacity: 1,
            })
          );

          const boxGeo = track(new THREE.BoxGeometry(bookW, bookH, bookD));
          const bookMesh = new THREE.Mesh(boxGeo, [coverMat, coverMat, pageMat, coverMat, spineMat, coverMat]);
          bookMesh.castShadow = true;
          bookGroup.add(bookMesh);

          // Subtle brass bookmark ribbon sticking out of Kanban boards
          if (entry.isKanban) {
            const ribGeo = track(new THREE.BoxGeometry(0.14, 0.52, 0.04));
            const ribMat = track(new THREE.MeshBasicMaterial({ color: accentHex }));
            const rib = new THREE.Mesh(ribGeo, ribMat);
            rib.position.set(0, -bookH / 2 + 0.05, bookD / 2 + 0.03);
            bookGroup.add(rib);
          }

          bayGroup.add(bookGroup);

          const worldPos = new THREE.Vector3();
          bookGroup.getWorldPosition(worldPos);

          const itemRef: LibraryItemRef = {
            id: entry.itemId,
            label: entry.label,
            kind: entry.kind,
            folderPath: entry.folderPath,
            bayName,
            noteId: entry.noteId,
            fileId: entry.fileId,
            isKanban: entry.isKanban,
            preview: entry.preview,
            tags: entry.tags,
            sizeBytes: entry.sizeBytes,
            connectedIds: Array.from(bayData.connected.get(entry.itemId) ?? []),
            worldPos,
            pullDir,
          };
          builtItems.push(itemRef);
          meshToId.set(bookMesh, entry.itemId);

          const rec: BookMeshRecord = {
            item: itemRef,
            group: bookGroup,
            spineMat,
            restLocalZ: zRest,
            targetPull: 0,
            currentPull: 0,
          };
          records.push(rec);
          recordById.set(entry.itemId, rec);

          cursorX += bookW + (isFile ? 0.22 : 0.14);
        });
      }
    });

    // Save items map for search / camera fly-to
    const m = new Map<string, LibraryItemRef>();
    builtItems.forEach((it) => m.set(it.id, it));
    itemMapRef.current = m;
    onItemsBuiltRef.current(builtItems, bayData.bays.map(([name]) => name));

    // Graceful 3D silk-thread wikilink arcs offset along averaged bay normal (prevents clipping outer curved bays)
    const linkLines: Array<{ source: string; target: string; line: THREE.Line; mat: THREE.LineBasicMaterial }> = [];
    for (const l of bayData.links) {
      const a = recordById.get(l.source);
      const b = recordById.get(l.target);
      if (!a || !b) continue;
      const start = a.item.worldPos.clone().addScaledVector(a.item.pullDir, 1.45);
      const end = b.item.worldPos.clone().addScaledVector(b.item.pullDir, 1.45);
      const avgDir = a.item.pullDir.clone().add(b.item.pullDir).normalize();
      const mid = start.clone().lerp(end, 0.5);
      const dist = start.distanceTo(end);
      mid.addScaledVector(avgDir, Math.min(8, 2.2 + dist * 0.22));
      mid.y += Math.min(4, 1.2 + dist * 0.08);
      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const pts = curve.getPoints(28);
      const geo = track(new THREE.BufferGeometry().setFromPoints(pts));
      const mat = track(
        new THREE.LineBasicMaterial({
          color: accentHex,
          transparent: true,
          opacity: isDark ? 0.42 : 0.48,
        })
      );
      const line = new THREE.Line(geo, mat);
      scene.add(line);
      linkLines.push({ source: l.source, target: l.target, line, mat });
    }

    // Raycasting hover & click
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2(-99, -99);
    const downPt = { x: 0, y: 0 };

    const updatePointer = (ev: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const onPointerMove = (ev: PointerEvent) => {
      updatePointer(ev);
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(Array.from(meshToId.keys()), false);
      const hitId = hits.length > 0 ? meshToId.get(hits[0].object) ?? null : null;
      hoveredIdRef.current = hitId;
      renderer.domElement.style.cursor = hitId ? 'pointer' : 'grab';
    };

    const onPointerDown = (ev: PointerEvent) => {
      downPt.x = ev.clientX;
      downPt.y = ev.clientY;
      cameraGoalRef.current = null;
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (Math.hypot(ev.clientX - downPt.x, ev.clientY - downPt.y) > 5) return;
      updatePointer(ev);
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(Array.from(meshToId.keys()), false);
      if (hits.length > 0) {
        const id = meshToId.get(hits[0].object);
        const rec = id ? recordById.get(id) : undefined;
        if (rec) {
          onSelectItemRef.current(rec.item);
          const camPos = rec.item.worldPos
            .clone()
            .addScaledVector(rec.item.pullDir, 15.5)
            .add(new THREE.Vector3(0, 2.2, 0));
          cameraGoalRef.current = { pos: camPos, target: rec.item.worldPos.clone() };
          return;
        }
      }
      onSelectItemRef.current(null);
    };

    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const handleSize = () => {
      const w = container.clientWidth || 900;
      const h = container.clientHeight || 600;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleSize) : null;
    ro?.observe(container);
    window.addEventListener('resize', handleSize);

    let animId = 0;
    const animate = () => {
      animId = requestAnimationFrame(animate);
      if (document.hidden) return;

      if (cameraGoalRef.current) {
        camera.position.lerp(cameraGoalRef.current.pos, 0.08);
        controls.target.lerp(cameraGoalRef.current.target, 0.09);
        if (
          camera.position.distanceTo(cameraGoalRef.current.pos) < 0.25 &&
          controls.target.distanceTo(cameraGoalRef.current.target) < 0.2
        ) {
          cameraGoalRef.current = null;
        }
      }
      controls.update();

      const focusId = hoveredIdRef.current ?? selectedIdRef.current;
      const focusedRec = focusId ? recordById.get(focusId) : undefined;
      const connectedSet = new Set(focusedRec?.item.connectedIds ?? []);

      for (const rec of records) {
        const isSel = rec.item.id === selectedIdRef.current;
        const isHov = rec.item.id === hoveredIdRef.current;
        const isConn = connectedSet.has(rec.item.id);
        rec.targetPull = isSel ? 1.55 : isHov ? 0.95 : isConn ? 0.55 : 0;
        rec.currentPull += (rec.targetPull - rec.currentPull) * 0.14;
        rec.group.position.z = rec.restLocalZ + rec.currentPull;

        const dim = !!focusId && !isSel && !isHov && !isConn;
        rec.spineMat.emissiveIntensity = isSel || isHov ? 0.36 : isConn ? 0.24 : isDark ? 0.09 : 0.02;
        rec.spineMat.opacity = dim ? 0.48 : 1;
      }

      for (const ll of linkLines) {
        const active = !!focusId && (ll.source === focusId || ll.target === focusId);
        ll.mat.opacity = focusId ? (active ? 0.95 : 0.08) : isDark ? 0.42 : 0.48;
      }

      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(animId);
      ro?.disconnect();
      window.removeEventListener('resize', handleSize);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
    };
  }, [bayData, resolvedTheme, themePack]);

  if (webglFailed) {
    return (
      <div className="mindmap-canvas" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 32, textAlign: 'center', color: 'var(--ink-muted)' }}>
        <div>
          <div className="font-display" style={{ fontSize: 22, color: 'var(--ink)', marginBottom: 6 }}>
            3D Library unavailable on this device
          </div>
          <p style={{ fontSize: 13.5 }}>WebGL could not initialize. Open your Vault to browse and edit notes normally.</p>
        </div>
      </div>
    );
  }

  return <div ref={stageRef} className="mindmap-canvas" />;
};
