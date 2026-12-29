import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { CalendarEvent, ClassFile, Course, EventCategory, NoteItem, StudyAtmosphere, StudyTabId, ThemePackId } from '../types';
import type { QuietRoomPeer } from '../lib/creativeFeatures';
import {
  extractFrontmatter,
  extractInlineTags,
  extractWikilinks,
  normalizeFolderPath,
  resolveWikilink,
} from '../lib/vaultTree';
import { formatMin, formatRelativeDay, todayKey, toDateKey } from '../lib/date';
import {
  playBookPull,
  playChairSit,
  playChairStand,
  playComputerClick,
  playDrawerOpen,
  playFloorTap,
  playFootstep,
  playPageFlip,
  playShelfTap,
} from '../lib/libraryAudio';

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
  events?: CalendarEvent[];
  dueCardsCount?: number;
  nextExamLabel?: string;
  resolvedTheme: 'light' | 'dark';
  themePack: ThemePackId;
  folderFilter: string;
  includeFiles: boolean;
  includeWikilinks: boolean;
  selectedId: string | null;
  searchTargetId: string | null;
  onSelectItem: (item: LibraryItemRef | null) => void;
  onFocusBayChange?: (bayName: string | null) => void;
  onSelectReserveBay?: (suggestedName: string) => void;
  onSelectCalendar?: () => void;
  onOpenStudySuite?: (tab?: StudyTabId) => void;
  onSelectDesk?: () => void;
  onSelectComputer?: () => void;
  onHoverPropChange?: (label: string | null) => void;
  onItemsBuilt: (items: LibraryItemRef[], bayNames: string[]) => void;
  overlayOpen?: boolean;
  standUpSignal?: number;
  resetSignal: number;
  atmosphere?: Exclude<StudyAtmosphere, 'auto'>;
  dueCourseIds?: string[];
  examSoonCourseIds?: string[];
  roomPeers?: QuietRoomPeer[];
}

const BOOK_CLOTH_PALETTE: Record<ThemePackId, string[]> = {
  almanac: ['#8D321B', '#253D4D', '#32543E', '#6B3E21', '#513751', '#3B4C51', '#7A4A2E', '#5E302B'],
  oxford: ['#1D3557', '#612230', '#26493E', '#503F30', '#334157', '#6E5322', '#413250', '#23424E'],
  botanical: ['#254E3A', '#604A2E', '#334B54', '#794C31', '#415D38', '#513F46', '#2F5C54', '#6C5A30'],
  plum: ['#6D2136', '#2E3746', '#414F3D', '#6B442E', '#462B43', '#613034', '#334348', '#6C4F38'],
  amber: ['#8B5416', '#333F42', '#523223', '#415239', '#6E4321', '#513F2D', '#7C4E25', '#3B3746'],
  mono: ['#28292C', '#404247', '#585B60', '#34363A', '#4A4C52', '#64676D', '#232426', '#44464B'],
};

const ACCENT_HEX: Record<ThemePackId, { light: number; dark: number }> = {
  almanac: { light: 0xc94a22, dark: 0xe06338 },
  oxford: { light: 0x284b7a, dark: 0x6292d1 },
  botanical: { light: 0x2f6b4f, dark: 0x5ca882 },
  plum: { light: 0x8b2e46, dark: 0xcf637f },
  amber: { light: 0xb3731f, dark: 0xe0a146 },
  mono: { light: 0x3a3a3d, dark: 0xc8c8cc },
};

const WALK_EYE_HEIGHT = 6.2;
const PLAYER_RADIUS = 1.25;
const PITCH_MIN = -1.1;
const PITCH_MAX = 0.98;

function hash2d(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function shortestAngleDelta(from: number, to: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function yawPitchFromLook(pos: THREE.Vector3, target: THREE.Vector3): { yaw: number; pitch: number } {
  const dx = target.x - pos.x;
  const dy = target.y - pos.y;
  const dz = target.z - pos.z;
  const horiz = Math.max(0.0001, Math.hypot(dx, dz));
  const yaw = Math.atan2(-dx, -dz);
  const pitch = Math.max(PITCH_MIN, Math.min(PITCH_MAX, Math.atan2(dy, horiz)));
  return { yaw, pitch };
}

function makeUniqueSuggestion(base: string, taken: Set<string>): string {
  if (!taken.has(base.toLowerCase())) return base;
  for (const suffix of ['II', 'III', 'IV', 'V']) {
    const candidate = `${base} ${suffix}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${base} Shelf`;
}

// =========================================================================
// Procedural High-Res PBR Textures
// =========================================================================

// True seamless herringbone parquet hardwood floor (diffuse + bump)
function makeHerringboneTextures(isDark: boolean): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const size = 512;
  const diff = document.createElement('canvas');
  diff.width = size;
  diff.height = size;
  const dCtx = diff.getContext('2d')!;

  const bump = document.createElement('canvas');
  bump.width = size;
  bump.height = size;
  const bCtx = bump.getContext('2d')!;

  dCtx.fillStyle = isDark ? '#2a1d14' : '#9f764a';
  dCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#505050';
  bCtx.fillRect(0, 0, size, size);

  const unit = size / 8; // 64px base square, plank = 2u x 1u = 128 x 64
  const drawPlank = (x: number, y: number, w: number, h: number, seedX: number, seedY: number, horiz: boolean) => {
    const n = hash2d(seedX, seedY);
    const tone = Math.round((n - 0.5) * (isDark ? 22 : 34));
    const baseR = (isDark ? 64 : 172) + tone;
    const baseG = (isDark ? 42 : 128) + Math.round(tone * 0.78);
    const baseB = (isDark ? 26 : 82) + Math.round(tone * 0.55);

    const drawRect = (ox: number, oy: number) => {
      dCtx.fillStyle = `rgb(${baseR},${baseG},${baseB})`;
      dCtx.fillRect(x + ox + 1.5, y + oy + 1.5, w - 3, h - 3);
      bCtx.fillStyle = `rgb(${138 + Math.round((n - 0.5) * 28)},${138 + Math.round((n - 0.5) * 28)},${138 + Math.round((n - 0.5) * 28)})`;
      bCtx.fillRect(x + ox + 1.5, y + oy + 1.5, w - 3, h - 3);

      // Grain fibers oriented along plank length
      const lines = 12;
      for (let g = 0; g < lines; g++) {
        const gn = hash2d(seedX * 19 + g, seedY * 11 + g);
        const alpha = 0.045 + gn * 0.095;
        dCtx.fillStyle = g % 2 === 0 ? `rgba(24,13,5,${alpha})` : `rgba(255,224,175,${alpha * 0.45})`;
        bCtx.fillStyle = g % 2 === 0 ? 'rgba(65,65,65,0.34)' : 'rgba(205,205,205,0.22)';
        if (horiz) {
          const gy = y + oy + 3 + (g / lines) * (h - 6);
          dCtx.fillRect(x + ox + 2, gy, w - 4, 1.4);
          bCtx.fillRect(x + ox + 2, gy, w - 4, 1.2);
        } else {
          const gx = x + ox + 3 + (g / lines) * (w - 6);
          dCtx.fillRect(gx, y + oy + 2, 1.4, h - 4);
          bCtx.fillRect(gx, y + oy + 2, 1.2, h - 4);
        }
      }

      // Subtle bevel edge + seam
      dCtx.strokeStyle = isDark ? 'rgba(10,6,3,0.72)' : 'rgba(68,43,20,0.42)';
      dCtx.lineWidth = 2;
      dCtx.strokeRect(x + ox + 0.8, y + oy + 0.8, w - 1.6, h - 1.6);

      bCtx.strokeStyle = '#141414';
      bCtx.lineWidth = 2.6;
      bCtx.strokeRect(x + ox + 0.8, y + oy + 0.8, w - 1.6, h - 1.6);
    };

    // Wrap across canvas edges so tiling is 100% seamless
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        if (x + ox + w < 0 || x + ox > size || y + oy + h < 0 || y + oy > size) continue;
        drawRect(ox, oy);
      }
    }
  };

  // Classic interlocking herringbone step-tile (period = 4 x 4 grid of `unit`)
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      if ((row + col) % 2 === 0) {
        // Horizontal plank starting at (col, row) spanning 2 x 1
        drawPlank(col * unit, row * unit, unit * 2, unit, col + 1, row + 1, true);
      } else {
        // Vertical plank starting at (col, row) spanning 1 x 2
        drawPlank(col * unit, row * unit, unit, unit * 2, col + 31, row + 17, false);
      }
    }
  }

  const map = new THREE.CanvasTexture(diff);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(7, 7);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  const bumpMap = new THREE.CanvasTexture(bump);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(7, 7);
  bumpMap.anisotropy = 4;
  return { map, bumpMap };
}

// Woven ornate runner rug (diffuse + subtle fiber weave bump)
function makeRugTextures(isDark: boolean, accentColor: number, runnerMode: boolean): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const w = runnerMode ? 512 : 768;
  const h = runnerMode ? 1024 : 1024;
  const diff = document.createElement('canvas');
  diff.width = w;
  diff.height = h;
  const ctx = diff.getContext('2d')!;

  const bump = document.createElement('canvas');
  bump.width = 256;
  bump.height = 256;
  const bCtx = bump.getContext('2d')!;
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 3) {
    for (let x = 0; x < 256; x += 3) {
      const alt = ((x + y) / 3) % 2 === 0;
      bCtx.fillStyle = alt ? '#a2a2a2' : '#646464';
      bCtx.fillRect(x, y, 2, 2);
    }
  }

  const hex = `#${accentColor.toString(16).padStart(6, '0')}`;
  ctx.fillStyle = isDark ? '#3d1c19' : '#7d3427';
  ctx.fillRect(0, 0, w, h);

  // Subtle woven variation
  for (let y = 0; y < h; y += 4) {
    ctx.fillStyle = y % 8 === 0 ? 'rgba(0,0,0,0.09)' : 'rgba(255,240,210,0.035)';
    ctx.fillRect(0, y, w, 2);
  }
  for (let x = 0; x < w; x += 5) {
    ctx.fillStyle = 'rgba(0,0,0,0.04)';
    ctx.fillRect(x, 0, 2, h);
  }

  // Ornate multi-band heritage border
  const gold = isDark ? '#c9a363' : '#ebd09a';
  const navy = isDark ? '#19222b' : '#253543';
  ctx.strokeStyle = gold;
  ctx.lineWidth = 10;
  ctx.strokeRect(18, 18, w - 36, h - 36);
  ctx.strokeStyle = navy;
  ctx.lineWidth = 22;
  ctx.strokeRect(38, 38, w - 76, h - 76);
  ctx.strokeStyle = hex;
  ctx.lineWidth = 5;
  ctx.strokeRect(58, 58, w - 116, h - 116);
  ctx.strokeStyle = gold;
  ctx.lineWidth = 3;
  ctx.strokeRect(72, 72, w - 144, h - 144);

  // Corner floral rosettes
  const corners = [
    [98, 98],
    [w - 98, 98],
    [98, h - 98],
    [w - 98, h - 98],
  ];
  for (const [cx, cy] of corners) {
    ctx.fillStyle = gold;
    ctx.beginPath();
    ctx.arc(cx, cy, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = navy;
    ctx.beginPath();
    ctx.arc(cx, cy, 9, 0, Math.PI * 2);
    ctx.fill();
  }

  // Repeating medallion motifs down center
  const count = runnerMode ? 4 : 3;
  for (let i = 0; i < count; i++) {
    const cx = w / 2;
    const cy = 190 + i * ((h - 380) / Math.max(1, count - 1));
    const rx = runnerMode ? 112 : 175;
    const ry = runnerMode ? 88 : 112;
    ctx.fillStyle = navy;
    ctx.beginPath();
    ctx.moveTo(cx, cy - ry);
    ctx.lineTo(cx + rx, cy);
    ctx.lineTo(cx, cy + ry);
    ctx.lineTo(cx - rx, cy);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = gold;
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.fillStyle = isDark ? '#542620' : '#964536';
    ctx.beginPath();
    ctx.moveTo(cx, cy - ry * 0.62);
    ctx.lineTo(cx + rx * 0.62, cy);
    ctx.lineTo(cx, cy + ry * 0.62);
    ctx.lineTo(cx - rx * 0.62, cy);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = gold;
    ctx.beginPath();
    ctx.moveTo(cx, cy - 22);
    ctx.lineTo(cx + 22, cy);
    ctx.lineTo(cx, cy + 22);
    ctx.lineTo(cx - 22, cy);
    ctx.closePath();
    ctx.fill();
  }

  const map = new THREE.CanvasTexture(diff);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  const bumpMap = new THREE.CanvasTexture(bump);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(runnerMode ? 3 : 5, 6);
  return { map, bumpMap };
}

// Rich oak/walnut wood grain + bump
function makeWoodTextures(isDark: boolean, lighter = false): { map: THREE.CanvasTexture; bumpMap: THREE.CanvasTexture } {
  const size = 256;
  const diff = document.createElement('canvas');
  diff.width = size;
  diff.height = size;
  const dCtx = diff.getContext('2d')!;
  const bump = document.createElement('canvas');
  bump.width = size;
  bump.height = size;
  const bCtx = bump.getContext('2d')!;

  dCtx.fillStyle = isDark
    ? lighter ? '#4e3523' : '#312015'
    : lighter ? '#b68957' : '#714a2b';
  dCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);

  for (let i = 0; i < 72; i++) {
    const y = (i / 72) * size;
    const wave = Math.sin(i * 0.39) * 3.5;
    const darkLine = i % 3 === 0;
    dCtx.strokeStyle = darkLine
      ? isDark ? 'rgba(10,5,2,0.24)' : 'rgba(54,30,12,0.18)'
      : 'rgba(255,226,184,0.075)';
    dCtx.lineWidth = 1.4 + (i % 2);
    dCtx.beginPath();
    dCtx.moveTo(0, y);
    dCtx.bezierCurveTo(85, y + wave, 170, y - wave, size, y);
    dCtx.stroke();

    bCtx.strokeStyle = darkLine ? 'rgba(38,38,38,0.46)' : 'rgba(198,198,198,0.26)';
    bCtx.lineWidth = 1.2;
    bCtx.beginPath();
    bCtx.moveTo(0, y);
    bCtx.bezierCurveTo(85, y + wave, 170, y - wave, size, y);
    bCtx.stroke();
  }

  const map = new THREE.CanvasTexture(diff);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const bumpMap = new THREE.CanvasTexture(bump);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  return { map, bumpMap };
}

// Seamless lime-plaster wall texture (tile-wrap mottling + MirroredRepeatWrapping)
function makePlasterTexture(isDark: boolean): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = isDark ? '#2c2520' : '#ece4d6';
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 360; i++) {
    const x = hash2d(i, 1) * size;
    const y = hash2d(i, 2) * size;
    const r = 14 + hash2d(i, 3) * 32;
    const light = i % 2 === 0;
    ctx.fillStyle = light
      ? isDark ? 'rgba(255,235,205,0.015)' : 'rgba(255,252,244,0.048)'
      : isDark ? 'rgba(12,9,6,0.022)' : 'rgba(92,74,50,0.018)';
    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        ctx.beginPath();
        ctx.arc(x + ox, y + oy, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.MirroredRepeatWrapping;
  tex.wrapT = THREE.MirroredRepeatWrapping;
  tex.repeat.set(3, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Arched mullioned window sky + clouds + trees (Light Mode) / starry twilight + moon (Dark Mode)
function makeWindowSkyTexture(
  isDark: boolean,
  atmosphere: Exclude<StudyAtmosphere, 'auto'> = 'clear'
): THREE.CanvasTexture {
  const w = 512;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 0, h);
  if (isDark) {
    grad.addColorStop(0, '#091224');
    grad.addColorStop(0.45, '#132441');
    grad.addColorStop(0.8, '#233b5e');
    grad.addColorStop(1, '#394c6b');
  } else {
    grad.addColorStop(0, '#6ba4da');
    grad.addColorStop(0.38, '#a7cde9');
    grad.addColorStop(0.75, '#e2eef6');
    grad.addColorStop(1, '#f9f1de');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  if (isDark) {
    // Twinkling stars
    for (let i = 0; i < 85; i++) {
      const sx = hash2d(i, 9) * w;
      const sy = hash2d(i, 12) * h * 0.68;
      const sr = 1.0 + hash2d(i, 5) * 2.2;
      ctx.fillStyle = i % 5 === 0 ? 'rgba(255,244,210,0.95)' : 'rgba(220,235,255,0.75)';
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();
    }
    // Glowing moon with soft halo
    const mx = 278;
    const my = 270;
    const glow = ctx.createRadialGradient(mx, my, 20, mx, my, 120);
    glow.addColorStop(0, 'rgba(255,245,212,0.45)');
    glow.addColorStop(1, 'rgba(255,245,212,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(mx, my, 120, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff5db';
    ctx.beginPath();
    ctx.arc(mx, my, 42, 0, Math.PI * 2);
    ctx.fill();

    // Distant twilight campus tree silhouettes
    ctx.fillStyle = '#0e1925';
    ctx.beginPath();
    ctx.arc(90, 960, 145, 0, Math.PI * 2);
    ctx.arc(285, 995, 165, 0, Math.PI * 2);
    ctx.arc(460, 955, 130, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Painterly daylight clouds
    const drawCloud = (cx: number, cy: number, rx: number, ry: number, alpha: number) => {
      ctx.fillStyle = `rgba(255,255,255,${alpha})`;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.ellipse(cx - rx * 0.45, cy + 12, rx * 0.6, ry * 0.72, 0, 0, Math.PI * 2);
      ctx.ellipse(cx + rx * 0.45, cy + 10, rx * 0.55, ry * 0.75, 0, 0, Math.PI * 2);
      ctx.fill();
    };
    drawCloud(150, 290, 110, 34, 0.72);
    drawCloud(360, 420, 95, 28, 0.62);
    drawCloud(210, 560, 125, 32, 0.5);

    // Sunlit green university courtyard trees outside window
    ctx.fillStyle = '#5c7c52';
    ctx.beginPath();
    ctx.arc(85, 960, 150, 0, Math.PI * 2);
    ctx.arc(290, 1005, 170, 0, Math.PI * 2);
    ctx.arc(455, 945, 135, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#739864';
    ctx.beginPath();
    ctx.arc(105, 915, 92, 0, Math.PI * 2);
    ctx.arc(445, 900, 88, 0, Math.PI * 2);
    ctx.fill();
  }

  // Paint overcast mist & diagonal rain streaks strictly outside the window glass!
  if (atmosphere === 'rain') {
    ctx.fillStyle = isDark ? 'rgba(18, 28, 42, 0.42)' : 'rgba(92, 110, 130, 0.36)';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = isDark ? 'rgba(195, 220, 248, 0.28)' : 'rgba(228, 240, 252, 0.52)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let i = 0; i < 160; i++) {
      const rx = hash2d(i, 31) * (w + 120) - 60;
      const ry = hash2d(i, 47) * h;
      const len = 34 + hash2d(i, 61) * 44;
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx - len * 0.24, ry + len);
    }
    ctx.stroke();
  } else if (atmosphere === 'golden') {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(235, 130, 58, 0.22)');
    g.addColorStop(1, 'rgba(255, 200, 120, 0.32)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Fine stacked page-edge texture for tops of books
function makePageEdgeTexture(isDark: boolean): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = isDark ? '#cbbca0' : '#f2ead6';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < size; i += 3) {
    ctx.fillStyle = i % 6 === 0 ? 'rgba(90,70,45,0.16)' : 'rgba(255,255,255,0.18)';
    ctx.fillRect(0, i, size, 1);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeClothBumpTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, size, size);
  for (let y = 0; y < size; y += 2) {
    for (let x = 0; x < size; x += 2) {
      const v = 104 + Math.round(hash2d(x, y) * 48);
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(x, y, 2, 2);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function getEventDotColor(category: EventCategory, isDark: boolean, accentHexStr: string): string {
  switch (category) {
    case 'exam':
      return accentHexStr;
    case 'class':
      return isDark ? '#78addb' : '#2d4e6b';
    case 'study':
      return isDark ? '#68b58b' : '#2f6b4f';
    case 'personal':
      return isDark ? '#cda370' : '#7b5b3a';
    case 'extracurricular':
      return isDark ? '#b58cc7' : '#6c4d7a';
    default:
      return isDark ? '#9e9586' : '#7f776a';
  }
}

function drawWallCalendarCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  events: CalendarEvent[],
  resolvedTheme: 'light' | 'dark',
  themePack: ThemePackId
): void {
  const isDark = resolvedTheme === 'dark';
  const accentNum = (ACCENT_HEX[themePack] ?? ACCENT_HEX.almanac)[isDark ? 'dark' : 'light'];
  const accent = `#${accentNum.toString(16).padStart(6, '0')}`;

  // Warm archival paper palette adapting subtly to theme & pack
  const bgOuter = isDark ? '#241e17' : '#f7f1e2';
  const bgInner = isDark ? '#2c251d' : '#fcf8ee';
  const ink = isDark ? '#f2e8d6' : '#1e1a16';
  const inkMuted = isDark ? '#bfb19a' : '#5e5548';
  const inkFaint = isDark ? '#887a66' : '#9c9282';
  const gridRule = isDark ? 'rgba(222,202,168,0.16)' : 'rgba(62,48,32,0.14)';
  const strongRule = isDark ? 'rgba(222,202,168,0.42)' : 'rgba(62,48,32,0.34)';
  const todayText = isDark ? '#1a1510' : '#fffaf2';

  const bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.42, 60, w * 0.5, h * 0.5, w * 0.68);
  bgGrad.addColorStop(0, bgInner);
  bgGrad.addColorStop(1, bgOuter);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, w, h);

  // Subtle archival fiber horizontal lines
  ctx.fillStyle = isDark ? 'rgba(255,240,210,0.016)' : 'rgba(110,85,55,0.025)';
  for (let y = 0; y < h; y += 6) ctx.fillRect(0, y, w, 1);

  // Double hairline border
  ctx.strokeStyle = strongRule;
  ctx.lineWidth = 2.5;
  ctx.strokeRect(18, 18, w - 36, h - 36);
  ctx.strokeStyle = gridRule;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(26, 26, w - 52, h - 52);

  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const tKey = toDateKey(now);
  const monthLabel = now.toLocaleDateString('en-US', { month: 'long' });

  // Group events by date string
  const byDate = new Map<string, CalendarEvent[]>();
  for (const ev of events) {
    if (!ev?.date) continue;
    const list = byDate.get(ev.date);
    if (list) list.push(ev);
    else byDate.set(ev.date, [ev]);
  }
  byDate.forEach((list) => list.sort((a, b) => a.startMin - b.startMin));

  const todayCount = byDate.get(tKey)?.length ?? 0;

  // Header band
  ctx.fillStyle = accent;
  ctx.font = '600 16px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(`ALMANAC · ${year}`, 48, 62);

  ctx.fillStyle = ink;
  ctx.font = '700 48px Georgia, serif';
  ctx.fillText(monthLabel, 48, 114);

  // Right status pill
  const pillText = todayCount === 0 ? 'CLEAR TODAY' : `${todayCount} ${todayCount === 1 ? 'EVENT' : 'EVENTS'} TODAY`;
  ctx.font = '600 16px ui-monospace, SFMono-Regular, Menlo, monospace';
  const pillW = Math.max(160, ctx.measureText(pillText).width + 38);
  const pillX = w - 48 - pillW;
  const pillY = 66;
  ctx.fillStyle = todayCount > 0 ? accent : (isDark ? 'rgba(242,232,214,0.12)' : 'rgba(30,26,22,0.08)');
  ctx.beginPath();
  ctx.roundRect(pillX, pillY, pillW, 38, 19);
  ctx.fill();
  ctx.fillStyle = todayCount > 0 ? todayText : inkMuted;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(pillText, pillX + pillW / 2, pillY + 19.5);

  // Sun-Sat column header strip
  const gridLeft = 46;
  const gridRight = w - 46;
  const gridW = gridRight - gridLeft;
  const colW = gridW / 7;
  const headerRuleY = 132;

  ctx.strokeStyle = strongRule;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(gridLeft, headerRuleY);
  ctx.lineTo(gridRight, headerRuleY);
  ctx.stroke();

  const days = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  ctx.fillStyle = inkMuted;
  ctx.font = '600 16px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  days.forEach((dLabel, idx) => {
    ctx.fillText(dLabel, gridLeft + colW * (idx + 0.5), headerRuleY + 22);
  });

  const gridTop = headerRuleY + 42;
  const gridBottom = 584;
  const firstDow = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const rowCount = Math.ceil((firstDow + daysInMonth) / 7);
  const rowH = (gridBottom - gridTop) / rowCount;

  // Grid lines
  ctx.strokeStyle = gridRule;
  ctx.lineWidth = 1.5;
  for (let r = 0; r <= rowCount; r++) {
    const gy = gridTop + r * rowH;
    ctx.beginPath();
    ctx.moveTo(gridLeft, gy);
    ctx.lineTo(gridRight, gy);
    ctx.stroke();
  }
  for (let c = 0; c <= 7; c++) {
    const gx = gridLeft + c * colW;
    ctx.beginPath();
    ctx.moveTo(gx, gridTop);
    ctx.lineTo(gx, gridBottom);
    ctx.stroke();
  }

  // Day numbers + terracotta Today circle + event category dots
  for (let d = 1; d <= daysInMonth; d++) {
    const idx = firstDow + (d - 1);
    const col = idx % 7;
    const row = Math.floor(idx / 7);
    const cx = gridLeft + colW * (col + 0.5);
    const cyTop = gridTop + row * rowH;
    const key = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const isToday = key === tKey;
    const dayEvents = byDate.get(key) ?? [];
    const hasExam = dayEvents.some((ev) => ev.category === 'exam');

    if (isToday) {
      ctx.fillStyle = isDark ? 'rgba(224,99,56,0.12)' : 'rgba(201,74,34,0.08)';
      ctx.fillRect(gridLeft + col * colW + 2, cyTop + 2, colW - 4, rowH - 4);
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(cx, cyTop + rowH * 0.42, Math.min(22, rowH * 0.30), 0, Math.PI * 2);
      ctx.fill();
    } else if (hasExam) {
      ctx.fillStyle = isDark ? 'rgba(224,99,56,0.09)' : 'rgba(201,74,34,0.06)';
      ctx.fillRect(gridLeft + col * colW + 2, cyTop + 2, colW - 4, rowH - 4);
    }

    ctx.fillStyle = isToday ? todayText : (key < tKey ? inkFaint : ink);
    ctx.font = `${isToday || dayEvents.length > 0 ? '700' : '500'} ${rowCount >= 6 ? 24 : 27}px Georgia, serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(d), cx, cyTop + rowH * 0.42);

    if (dayEvents.length > 0) {
      const dots = dayEvents.slice(0, 5);
      const spacing = 14;
      const startX = cx - ((dots.length - 1) * spacing) / 2;
      const dotY = cyTop + rowH * 0.78;
      dots.forEach((ev, di) => {
        ctx.fillStyle = getEventDotColor(ev.category, isDark, accent);
        ctx.beginPath();
        ctx.arc(startX + di * spacing, dotY, ev.category === 'exam' ? 5.2 : 4.2, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  }

  // "UP NEXT" Footer Strip
  const footerTop = 598;
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(gridLeft, footerTop);
  ctx.lineTo(gridRight, footerTop);
  ctx.stroke();

  ctx.fillStyle = accent;
  ctx.font = '700 15px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('UP NEXT', gridLeft, footerTop + 14);

  const upcoming = events
    .filter((ev) => ev?.date && ev.date >= tKey)
    .sort((a, b) => (a.date === b.date ? a.startMin - b.startMin : a.date.localeCompare(b.date)))
    .slice(0, 3);

  if (upcoming.length === 0) {
    ctx.fillStyle = inkFaint;
    ctx.font = 'italic 20px Georgia, serif';
    ctx.textBaseline = 'middle';
    ctx.fillText('No upcoming events scheduled — click to open calendar.', gridLeft, footerTop + 76);
  } else {
    upcoming.forEach((ev, idx) => {
      const ry = footerTop + 52 + idx * 34;
      const dotColor = getEventDotColor(ev.category, isDark, accent);
      ctx.fillStyle = dotColor;
      ctx.beginPath();
      ctx.arc(gridLeft + 8, ry, 5.5, 0, Math.PI * 2);
      ctx.fill();

      const dayText = ev.date === tKey ? 'Today' : formatRelativeDay(ev.date);
      const timeLabel = `${dayText} · ${formatMin(ev.startMin, true)}`;
      ctx.fillStyle = inkMuted;
      ctx.font = '600 18px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const rightW = ctx.measureText(timeLabel).width + 24;
      ctx.fillText(timeLabel, gridRight, ry);

      ctx.fillStyle = ink;
      ctx.font = `${ev.category === 'exam' ? '700' : '500'} 21px Georgia, serif`;
      ctx.textAlign = 'left';
      const maxTitleW = gridW - 28 - rightW;
      let title = ev.title || 'Untitled event';
      while (title.length > 3 && ctx.measureText(title).width > maxTitleW) {
        title = title.slice(0, -2) + '…';
      }
      ctx.fillText(title, gridLeft + 26, ry);
    });
  }
}

// Shared crisp brass/cream card-catalog row label plate texture
function makeCatalogLabelTexture(label: string, isDark: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 84;
  const ctx = canvas.getContext('2d')!;
  // Brass outer frame
  ctx.fillStyle = isDark ? '#b8914f' : '#c6994d';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // Warm cream archival label strip inside
  ctx.fillStyle = isDark ? '#efe4cc' : '#faf3e3';
  ctx.fillRect(10, 10, canvas.width - 20, canvas.height - 20);
  ctx.strokeStyle = 'rgba(72, 52, 28, 0.35)';
  ctx.lineWidth = 2;
  ctx.strokeRect(16, 16, canvas.width - 32, canvas.height - 32);
  ctx.fillStyle = '#241b12';
  ctx.font = '700 30px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, canvas.width / 2, canvas.height / 2 + 1);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// Shared translucent vellum plate diagram texture for image-occlusion tray
function makeVellumPlateTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 192;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f6eedc';
  ctx.fillRect(0, 0, 256, 192);
  ctx.strokeStyle = 'rgba(84,64,42,0.45)';
  ctx.lineWidth = 2;
  ctx.strokeRect(12, 12, 232, 168);
  // Stylized study diagram + occlusion patch hints
  ctx.beginPath();
  ctx.ellipse(98, 96, 52, 42, -0.2, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(150, 74);
  ctx.lineTo(188, 62);
  ctx.moveTo(148, 114);
  ctx.lineTo(188, 122);
  ctx.stroke();
  ctx.fillStyle = 'rgba(201,74,34,0.68)';
  ctx.fillRect(178, 50, 50, 22);
  ctx.fillRect(178, 110, 50, 22);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

interface CatalogPartRecord {
  tab: StudyTabId;
  group: THREE.Group;
  restLocalZ: number;
  targetPull: number;
  currentPull: number;
  labelMats: THREE.MeshStandardMaterial[];
}

function makePlaqueTexture(text: string, isDark: boolean, reserve = false): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
  if (reserve) {
    grad.addColorStop(0, isDark ? '#3c3024' : '#7b6340');
    grad.addColorStop(0.5, isDark ? '#271f17' : '#5f4c30');
    grad.addColorStop(1, isDark ? '#3c3024' : '#6f5838');
  } else {
    grad.addColorStop(0, isDark ? '#543c22' : '#a87f43');
    grad.addColorStop(0.5, isDark ? '#342415' : '#7c5a2a');
    grad.addColorStop(1, isDark ? '#543c22' : '#946e38');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = isDark ? '#dfb977' : '#f4dfa9';
  ctx.lineWidth = reserve ? 4 : 6;
  ctx.strokeRect(8, 8, canvas.width - 16, canvas.height - 16);

  ctx.fillStyle = reserve ? (isDark ? '#e6cfa3' : '#f7ead0') : isDark ? '#fff0cd' : '#fffaf0';
  ctx.font = reserve ? '600 28px Georgia, serif' : '600 32px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const label = text.length > 22 ? text.slice(0, 21) + '…' : text;
  ctx.fillText(label.toUpperCase(), canvas.width / 2, canvas.height / 2 + 1);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function getFileExtBadge(label: string): string {
  const m = label.trim().match(/\.([a-z0-9]{2,5})$/i);
  if (!m) return 'FILE';
  return m[1].toUpperCase();
}

function makeSpineTexture(title: string, colorHex: string, isKanban: boolean, isFile: boolean, accentHexStr = '#c94a22'): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = 768;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = colorHex;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  if (isFile) {
    // Archival linen slipcase / binder box texture — unmistakably distinct from leather note books!
    const grad = ctx.createLinearGradient(0, 0, canvas.width, 0);
    grad.addColorStop(0, 'rgba(0,0,0,0.2)');
    grad.addColorStop(0.09, 'rgba(255,255,255,0.16)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0.06)');
    grad.addColorStop(0.91, 'rgba(0,0,0,0.08)');
    grad.addColorStop(1, 'rgba(0,0,0,0.24)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle woven buckram crosshatch
    ctx.fillStyle = 'rgba(0,0,0,0.045)';
    for (let y = 0; y < canvas.height; y += 8) ctx.fillRect(0, y, canvas.width, 1);
    for (let x = 0; x < canvas.width; x += 8) ctx.fillRect(x, 0, 1, canvas.height);

    // Top archival accent strip + extension badge (PDF, PNG, DOCX, CSV...)
    ctx.fillStyle = accentHexStr;
    ctx.fillRect(0, 26, canvas.width, 84);
    ctx.fillStyle = '#faf6ee';
    ctx.font = '700 38px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(getFileExtBadge(title), canvas.width / 2, 68);

    // Glued cream library index label card with dark border
    ctx.fillStyle = '#faf6ed';
    ctx.fillRect(22, 146, canvas.width - 44, 444);
    ctx.strokeStyle = '#3a342c';
    ctx.lineWidth = 3;
    ctx.strokeRect(22, 146, canvas.width - 44, 444);
    ctx.strokeStyle = 'rgba(58,52,44,0.28)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(30, 154, canvas.width - 60, 428);

    // Dark mono/sans file label text inside the card
    ctx.save();
    ctx.translate(canvas.width / 2, 368);
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = '#241f1a';
    ctx.font = '600 34px ui-sans-serif, system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const noExt = title.replace(/\.[a-z0-9]{2,5}$/i, '');
    const trimmed = noExt.length > 18 ? noExt.slice(0, 17) + '…' : noExt;
    ctx.fillText(trimmed, 0, 0);
    ctx.restore();

    // Small dark recess behind the 3D brass finger-pull ring
    ctx.fillStyle = '#2b241e';
    ctx.beginPath();
    ctx.arc(canvas.width / 2, 676, 32, 0, Math.PI * 2);
    ctx.fill();
  } else {
    const grad = ctx.createLinearGradient(0, 0, canvas.width, 0);
    grad.addColorStop(0, 'rgba(0,0,0,0.34)');
    grad.addColorStop(0.14, 'rgba(255,255,255,0.08)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0.04)');
    grad.addColorStop(0.86, 'rgba(0,0,0,0.12)');
    grad.addColorStop(1, 'rgba(0,0,0,0.38)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    for (let y = 0; y < canvas.height; y += 6) {
      ctx.fillStyle = 'rgba(0,0,0,0.035)';
      ctx.fillRect(0, y, canvas.width, 1);
    }

    const bandColor = isKanban ? '#f4c76b' : 'rgba(232, 206, 148, 0.85)';
    [54, 118, canvas.height - 122, canvas.height - 58].forEach((by, idx) => {
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fillRect(8, by + 6, canvas.width - 16, 4);
      ctx.fillStyle = bandColor;
      ctx.fillRect(10, by, canvas.width - 20, idx === 0 || idx === 3 ? (isKanban ? 9 : 7) : 4);
    });

    ctx.save();
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.fillStyle = '#f9f2e1';
    ctx.shadowColor = 'rgba(0,0,0,0.42)';
    ctx.shadowBlur = 4;
    ctx.font = '600 40px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const clean = title.replace(/\.(md|markdown)$/i, '');
    const trimmed = clean.length > 21 ? clean.slice(0, 20) + '…' : clean;
    ctx.fillText(trimmed, 0, 0);
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

// Crisp Almanac UI texture for student desktop computer monitors
function makeMonitorTexture(variant: 'almanac' | 'notes', accentHex: number): THREE.CanvasTexture {
  const w = 512;
  const h = 320;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const accent = `#${accentHex.toString(16).padStart(6, '0')}`;

  // Background paper UI
  ctx.fillStyle = '#f6f2ea';
  ctx.fillRect(0, 0, w, h);

  // Left sidebar
  ctx.fillStyle = '#1d1c1a';
  ctx.fillRect(0, 0, 96, h);
  ctx.fillStyle = accent;
  ctx.fillRect(14, 18, 22, 22);
  ctx.fillStyle = '#f2ede3';
  ctx.font = '700 11px Georgia, serif';
  ctx.fillText('ALMANAC', 42, 33);
  for (let i = 0; i < 6; i++) {
    ctx.fillStyle = i === (variant === 'almanac' ? 1 : 3) ? accent : 'rgba(242,237,227,0.22)';
    ctx.fillRect(14, 62 + i * 28, 66, 8);
  }

  // Top bar
  ctx.fillStyle = '#ede7da';
  ctx.fillRect(96, 0, w - 96, 36);
  ctx.fillStyle = '#332f2a';
  ctx.font = '600 14px Georgia, serif';
  ctx.fillText(variant === 'almanac' ? 'Weekly Desk · Fall Term' : 'Notes · Quantum Mechanics', 114, 23);

  if (variant === 'almanac') {
    // Task cards & calendar strip
    for (let c = 0; c < 4; c++) {
      const cx = 112 + c * 96;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(cx, 54, 86, 118);
      ctx.strokeStyle = '#dfd6c5';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(cx, 54, 86, 118);
      ctx.fillStyle = c === 0 ? accent : '#3a352f';
      ctx.fillRect(cx + 10, 66, 40, 6);
      ctx.fillStyle = '#8b8378';
      ctx.fillRect(cx + 10, 82, 62, 5);
      ctx.fillRect(cx + 10, 96, 52, 5);
      ctx.fillStyle = c === 1 ? '#2f6b4f' : '#d8cfc0';
      ctx.fillRect(cx + 10, 128, 56, 20);
    }
    // Schedule timeline chart bottom
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(112, 188, 378, 110);
    ctx.strokeStyle = '#dfd6c5';
    ctx.strokeRect(112, 188, 378, 110);
    for (let r = 0; r < 4; r++) {
      ctx.fillStyle = r % 2 === 0 ? accent : '#3b5873';
      ctx.fillRect(128 + r * 42, 208 + r * 20, 120 + (r % 2) * 55, 11);
    }
  } else {
    // Open note lines + small mathematical graph
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(112, 52, 240, 246);
    ctx.strokeStyle = '#dfd6c5';
    ctx.strokeRect(112, 52, 240, 246);
    ctx.fillStyle = '#25221f';
    ctx.fillRect(128, 70, 145, 10);
    for (let l = 0; l < 11; l++) {
      ctx.fillStyle = l === 4 ? accent : '#8e857a';
      ctx.fillRect(128, 96 + l * 16, 110 + ((l * 37) % 85), 5);
    }
    // Right graph widget
    ctx.fillStyle = '#1b2024';
    ctx.fillRect(366, 52, 124, 150);
    ctx.strokeStyle = '#6db69a';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (let px = 0; px <= 100; px += 4) {
      const gx = 378 + px;
      const gy = 128 - Math.sin(px * 0.09) * 34 * Math.exp(-Math.abs(px - 50) * 0.015);
      if (px === 0) ctx.moveTo(gx, gy);
      else ctx.lineTo(gx, gy);
    }
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(366, 214, 124, 84);
    ctx.strokeStyle = '#dfd6c5';
    ctx.strokeRect(366, 214, 124, 84);
    ctx.fillStyle = accent;
    ctx.fillRect(380, 232, 80, 6);
    ctx.fillStyle = '#8e857a';
    ctx.fillRect(380, 250, 92, 5);
    ctx.fillRect(380, 266, 70, 5);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

// Vintage parchment world globe texture
function makeGlobeTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#d8c59e';
  ctx.fillRect(0, 0, w, h);

  // Subtle parchment ocean vignette & graticule
  ctx.strokeStyle = 'rgba(72,54,32,0.28)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= w; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 0; y <= h; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
  // Stylized antique continents
  const landmasses = [
    [[78, 62], [136, 48], [160, 86], [122, 126], [142, 168], [116, 212], [96, 178], [104, 134], [68, 102]],
    [[230, 58], [285, 44], [372, 56], [428, 86], [404, 134], [356, 124], [312, 152], [292, 118], [268, 126], [286, 186], [250, 206], [228, 158], [242, 118], [218, 92]],
    [[416, 164], [462, 162], [472, 198], [428, 204]],
  ];
  ctx.fillStyle = '#8b734e';
  ctx.strokeStyle = '#533e22';
  ctx.lineWidth = 2;
  for (const poly of landmasses) {
    ctx.beginPath();
    poly.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py)));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  // Equator accent line
  ctx.strokeStyle = '#8d321b';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(0, h / 2);
  ctx.lineTo(w, h / 2);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Printed open book page texture
function makeOpenPageTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f5eedc';
  ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = 'rgba(42,35,28,0.52)';
  for (let y = 26; y < size - 24; y += 11) {
    const w = y % 55 === 0 ? 148 : 196 - ((y * 7) % 28);
    ctx.fillRect(28, y, w, 3);
  }
  ctx.strokeStyle = 'rgba(130,90,48,0.22)';
  ctx.lineWidth = 2;
  ctx.strokeRect(18, 16, size - 36, size - 32);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Framed botanical / astronomical print artwork
function makeWallPrintTexture(kind: 'botanical' | 'astronomy' | 'architecture', isDark: boolean): THREE.CanvasTexture {
  const w = 320;
  const h = 420;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Cream mat board
  ctx.fillStyle = isDark ? '#d8cfbe' : '#f2eadb';
  ctx.fillRect(0, 0, w, h);

  // Inner plate
  ctx.fillStyle = kind === 'astronomy' ? '#1c2635' : '#e8dec6';
  ctx.fillRect(34, 34, w - 68, h - 88);
  ctx.strokeStyle = kind === 'astronomy' ? '#c9a363' : '#7b684d';
  ctx.lineWidth = 2;
  ctx.strokeRect(34, 34, w - 68, h - 88);

  const cx = w / 2;
  const cy = 192;
  if (kind === 'botanical') {
    // Botanical fern frond plate
    ctx.strokeStyle = '#33583a';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(cx, 304);
    ctx.quadraticCurveTo(cx - 10, 185, cx + 6, 72);
    ctx.stroke();
    ctx.fillStyle = '#47744c';
    for (let i = 0; i < 11; i++) {
      const py = 278 - i * 19;
      const len = 62 - Math.abs(i - 4) * 6;
      [-1, 1].forEach((s) => {
        ctx.save();
        ctx.translate(cx - (i < 5 ? 4 : -2), py);
        ctx.rotate(s * (0.58 + i * 0.03));
        ctx.beginPath();
        ctx.ellipse(s * len * 0.5, 0, len * 0.5, 9, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      });
    }
  } else if (kind === 'astronomy') {
    // Celestial armillary rings & moon phases
    ctx.strokeStyle = '#dec080';
    ctx.lineWidth = 2;
    [92, 68, 42].forEach((r) => {
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();
    });
    ctx.beginPath();
    ctx.ellipse(cx, cy, 92, 32, 0.35, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(cx, cy, 92, 32, -0.35, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#f8e6b8';
    ctx.beginPath();
    ctx.arc(cx, cy, 18, 0, Math.PI * 2);
    ctx.fill();
    for (let s = 0; s < 24; s++) {
      ctx.fillStyle = 'rgba(255,244,210,0.85)';
      ctx.beginPath();
      ctx.arc(46 + hash2d(s, 3) * (w - 92), 46 + hash2d(s, 8) * (h - 116), 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // Classical arch & rotunda elevation drawing
    ctx.strokeStyle = '#5f4931';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(72, 160, w - 144, 140);
    ctx.beginPath();
    ctx.arc(cx, 160, 62, Math.PI, 0);
    ctx.stroke();
    for (let c = 0; c < 4; c++) {
      const x = 90 + c * 46;
      ctx.strokeRect(x, 180, 12, 120);
    }
    ctx.beginPath();
    ctx.moveTo(64, 160);
    ctx.lineTo(w - 64, 160);
    ctx.stroke();
  }

  // Caption line beneath plate
  ctx.fillStyle = '#4a3d2d';
  ctx.font = 'italic 16px Georgia, serif';
  ctx.textAlign = 'center';
  const caption =
    kind === 'botanical'
      ? 'Tab. IV — Dryopteris'
      : kind === 'astronomy'
        ? 'Planisphærium Cælestis'
        : 'Elevatio Bibliotheca';
  ctx.fillText(caption, cx, h - 24);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// Botanical veined leaf texture
function makeLeafTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, '#3a6b3e');
  grad.addColorStop(0.55, '#2b5531');
  grad.addColorStop(1, '#1e3e23');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = 'rgba(130,185,115,0.45)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(size / 2, size);
  ctx.lineTo(size / 2, 0);
  ctx.stroke();
  ctx.lineWidth = 1.6;
  for (let i = 1; i < 6; i++) {
    const y = (i / 6) * size;
    ctx.beginPath();
    ctx.moveTo(size / 2, y + 10);
    ctx.lineTo(14, y - 10);
    ctx.moveTo(size / 2, y + 10);
    ctx.lineTo(size - 14, y - 10);
    ctx.stroke();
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

interface BoxCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface WalkAnim {
  startPos: THREE.Vector3;
  endPos: THREE.Vector3;
  startYaw: number;
  deltaYaw: number;
  startPitch: number;
  endPitch: number;
  startTime: number;
  duration: number;
  withBob: boolean;
  settleEyeY: boolean;
  onComplete?: () => void;
}

export const LibraryScene: React.FC<LibrarySceneProps> = ({
  notes,
  files,
  courses,
  vaultFolders,
  events = [],
  dueCardsCount = 0,
  nextExamLabel,
  resolvedTheme,
  themePack,
  folderFilter,
  includeFiles,
  includeWikilinks,
  selectedId,
  searchTargetId,
  onSelectItem,
  onFocusBayChange,
  onSelectReserveBay,
  onSelectCalendar,
  onOpenStudySuite,
  onSelectDesk,
  onSelectComputer,
  onHoverPropChange,
  onItemsBuilt,
  overlayOpen = false,
  standUpSignal = 0,
  resetSignal,
  atmosphere = 'clear',
  dueCourseIds = [],
  examSoonCourseIds = [],
  roomPeers = [],
}) => {
  const stageRef = useRef<HTMLDivElement>(null);
  const [webglFailed, setWebglFailed] = useState(false);
  const [wallCalendarBuiltTick, setWallCalendarBuiltTick] = useState(0);

  const selectedIdRef = useRef<string | null>(selectedId);
  const hoveredIdRef = useRef<string | null>(null);
  const hoveredBayRef = useRef<string | null>(null);
  const hoveredCatalogRef = useRef<StudyTabId | null>(null);
  const activeCatalogRef = useRef<StudyTabId | null>(null);
  const lastHoverPropRef = useRef<string | null>(null);
  const overlayOpenRef = useRef(overlayOpen);
  const seatedRef = useRef(false);
  const seatedStandPosRef = useRef<THREE.Vector3 | null>(null);
  const eventsRef = useRef<CalendarEvent[]>(events);
  const dueCardsCountRef = useRef<number>(dueCardsCount);
  const nextExamLabelRef = useRef<string | undefined>(nextExamLabel);
  const wallCalendarCanvasRef = useRef<{
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    tex: THREE.CanvasTexture;
  } | null>(null);
  const forceRenderRef = useRef(false);
  const wakeLoopRef = useRef<(() => void) | null>(null);
  const focusDirtyRef = useRef(true);
  const onSelectItemRef = useRef(onSelectItem);
  const onFocusBayChangeRef = useRef(onFocusBayChange);
  const onSelectReserveBayRef = useRef(onSelectReserveBay);
  const onSelectCalendarRef = useRef(onSelectCalendar);
  const onOpenStudySuiteRef = useRef(onOpenStudySuite);
  const onSelectDeskRef = useRef(onSelectDesk);
  const onSelectComputerRef = useRef(onSelectComputer);
  const onHoverPropChangeRef = useRef(onHoverPropChange);
  const onItemsBuiltRef = useRef(onItemsBuilt);

  const defaultCamRef = useRef<{ pos: THREE.Vector3; yaw: number; pitch: number }>({
    pos: new THREE.Vector3(0, 7.6, 30.8),
    yaw: 0,
    pitch: -0.02,
  });
  const walkAnimRef = useRef<WalkAnim | null>(null);
  const fpStateRef = useRef({
    yaw: 0,
    pitch: -0.02,
    targetYaw: 0,
    targetPitch: -0.02,
    velX: 0,
    velZ: 0,
    bobPhase: 0,
    bobAmp: 0,
    targetEyeY: WALK_EYE_HEIGHT,
    keepElevated: true,
  });
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const itemMapRef = useRef<Map<string, LibraryItemRef>>(new Map());
  const bayCamMapRef = useRef<Map<string, { pos: THREE.Vector3; target: THREE.Vector3 }>>(new Map());

  selectedIdRef.current = selectedId;
  overlayOpenRef.current = overlayOpen;
  eventsRef.current = events;
  dueCardsCountRef.current = dueCardsCount;
  nextExamLabelRef.current = nextExamLabel;
  onSelectItemRef.current = onSelectItem;
  onFocusBayChangeRef.current = onFocusBayChange;
  onSelectReserveBayRef.current = onSelectReserveBay;
  onSelectCalendarRef.current = onSelectCalendar;
  onOpenStudySuiteRef.current = onOpenStudySuite;
  onSelectDeskRef.current = onSelectDesk;
  onSelectComputerRef.current = onSelectComputer;
  onHoverPropChangeRef.current = onHoverPropChange;
  onItemsBuiltRef.current = onItemsBuilt;

  // Lightweight live Wall Calendar texture redraw (ZERO WebGL room rebuild on event/task changes!)
  useEffect(() => {
    const cal = wallCalendarCanvasRef.current;
    if (!cal) return;
    drawWallCalendarCanvas(cal.ctx, cal.canvas.width, cal.canvas.height, events, resolvedTheme, themePack);
    cal.tex.needsUpdate = true;
    forceRenderRef.current = true;
    wakeLoopRef.current?.();
  }, [events, resolvedTheme, themePack, wallCalendarBuiltTick]);

  // Wake demand render loop when overlay state, selection, or performance mode changes (no WebGL rebuild!)
  useEffect(() => {
    overlayOpenRef.current = overlayOpen;
    wakeLoopRef.current?.();
  }, [overlayOpen]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
    focusDirtyRef.current = true;
    wakeLoopRef.current?.();
  }, [selectedId]);

  const triggerWalk = (
    endPos: THREE.Vector3,
    endTarget: THREE.Vector3,
    duration = 1050,
    withBob = true,
    keepElevated = false,
    onComplete?: () => void
  ) => {
    const cam = cameraRef.current;
    if (!cam) return;
    const fp = fpStateRef.current;
    fp.velX = 0;
    fp.velZ = 0;
    fp.keepElevated = keepElevated;
    fp.targetEyeY = keepElevated ? endPos.y : WALK_EYE_HEIGHT;
    const dest = yawPitchFromLook(endPos, endTarget);
    walkAnimRef.current = {
      startPos: cam.position.clone(),
      endPos: endPos.clone(),
      startYaw: fp.yaw,
      deltaYaw: shortestAngleDelta(fp.yaw, dest.yaw),
      startPitch: fp.pitch,
      endPitch: dest.pitch,
      startTime: performance.now(),
      duration,
      withBob,
      settleEyeY: !keepElevated,
      onComplete,
    };
    wakeLoopRef.current?.();
  };

  const vaultFoldersKey = useMemo(
    () => vaultFolders.map((f) => f.trim().toLowerCase()).sort().join('|'),
    [vaultFolders]
  );

  // Group notes + files into bays (top-level folder or course) and shelves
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
      const shelfName =
        parts.length > 1
          ? parts.slice(1).join(' / ')
          : course?.code && parts[0] !== course.code
            ? course.code
            : 'Volumes';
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

    if (bayMap.size === 0) {
      bayMap.set('Almanac Library', new Map([['Volumes', []]]));
    }

    return {
      bays: Array.from(bayMap.entries()).sort(([a], [b]) => a.localeCompare(b)),
      links,
      connected,
    };
  }, [notes, files, courses, folderFilter, includeFiles, includeWikilinks]);

  // Walk smoothly to searched volume
  useEffect(() => {
    if (!searchTargetId) return;
    const item = itemMapRef.current.get(searchTargetId);
    if (!item) return;
    const camPos = item.worldPos
      .clone()
      .addScaledVector(item.pullDir, 9.2)
      .add(new THREE.Vector3(0, 0.4, 0));
    triggerWalk(camPos, item.worldPos.clone(), 980, true, true);
    onFocusBayChangeRef.current?.(item.bayName);
  }, [searchTargetId]);

  // Stand back up cleanly from seated study desk view
  useEffect(() => {
    if (standUpSignal === 0) return;
    if (!seatedRef.current) return;
    seatedRef.current = false;
    const cam = cameraRef.current;
    const standPos = seatedStandPosRef.current;
    seatedStandPosRef.current = null;
    playChairStand();
    if (cam && standPos) {
      const lookDir = new THREE.Vector3(-Math.sin(fpStateRef.current.yaw), -0.06, -Math.cos(fpStateRef.current.yaw));
      const lookTarget = standPos.clone().addScaledVector(lookDir, 14);
      triggerWalk(standPos, lookTarget, 780, false, false);
    }
  }, [standUpSignal]);

  // Walk back to grand entrance vista when resetSignal increments
  useEffect(() => {
    if (resetSignal === 0) return;
    activeCatalogRef.current = null;
    if (seatedRef.current) {
      seatedRef.current = false;
      seatedStandPosRef.current = null;
      playChairStand();
    }
    const def = defaultCamRef.current;
    const lookTarget = new THREE.Vector3(
      def.pos.x - Math.sin(def.yaw) * 40,
      def.pos.y + Math.tan(def.pitch) * 40,
      def.pos.z - Math.cos(def.yaw) * 40
    );
    triggerWalk(def.pos, lookTarget, 960, true, true);
    onFocusBayChangeRef.current?.(null);
    wakeLoopRef.current?.();
  }, [resetSignal]);

  useEffect(() => {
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
    const bgHex =
      atmosphere === 'night'
        ? 0x0d121d
        : atmosphere === 'rain'
          ? isDark ? 0x161c24 : 0xb9c5d1
          : atmosphere === 'golden'
            ? isDark ? 0x1d1614 : 0xe9cfad
            : isDark ? 0x10141c : 0xdbe6f0;
    const clothPalette = BOOK_CLOTH_PALETTE[themePack] ?? BOOK_CLOTH_PALETTE.almanac;
    const accentHex = (ACCENT_HEX[themePack] ?? ACCENT_HEX.almanac)[isDark ? 'dark' : 'light'];

    const width = container.clientWidth || 1024;
    const height = container.clientHeight || 640;
    const getDprCap = () => 1.0;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, getDprCap()));
    renderer.setSize(width, height);
    renderer.setClearColor(bgHex, 1);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    // Bake static room/furniture shadows once instead of re-rendering 2048×2048 every frame!
    renderer.shadowMap.autoUpdate = false;
    renderer.shadowMap.needsUpdate = true;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = isDark ? 1.18 : 1.05;
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    // Explicitly ZERO fog so every architectural detail, window & spine is razor sharp!
    scene.fog = null;

    const camera = new THREE.PerspectiveCamera(56, width / height, 0.35, 240);
    camera.rotation.order = 'YXZ';
    cameraRef.current = camera;

    const disposables: Array<{ dispose: () => void }> = [];
    const track = <T extends { dispose: () => void }>(d: T): T => {
      disposables.push(d);
      return d;
    };

    // Room geometry scales dynamically if user has many folders so nothing ever clips walls!
    const bayCount = bayData.bays.length;
    const bayWidth = 8.4;
    const bayDepth = 2.8;
    const shelfGap = 4.15;
    const baseHeight = 1.6;
    const extraW = Math.max(0, bayCount - 5) * 4.5;
    const roomHalfW = 32 + extraW;
    const roomW = roomHalfW * 2;
    const backZ = -26;
    const frontZ = 37;
    const roomD = frontZ - backZ;
    const centerZ = (frontZ + backZ) / 2;
    const chamferStart = 21 + extraW; // 45-degree corner chamfer from (±chamferStart, backZ) to (±roomHalfW, backZ + 11)
    const chamferZEnd = backZ + 11; // -15
    const roomH = 29;

    // --- Architectural Reading Room Lighting ---
    scene.add(
      new THREE.HemisphereLight(
        isDark ? 0xa5bede : 0xfff8ec,
        isDark ? 0x3b2a1d : 0x876a4a,
        isDark ? 0.68 : 0.94
      )
    );

    const sunColor =
      atmosphere === 'golden'
        ? 0xffbe76
        : atmosphere === 'rain'
          ? isDark ? 0x7c92a8 : 0xc3d0dc
          : atmosphere === 'night'
            ? 0x8eaee0
            : isDark ? 0xb4ccf0 : 0xfff0d4;
    const sunIntensity =
      atmosphere === 'golden'
        ? isDark ? 0.72 : 1.75
        : atmosphere === 'rain'
          ? isDark ? 0.36 : 0.92
          : atmosphere === 'night'
            ? 0.44
            : isDark ? 0.58 : 1.55;
    const sunKey = new THREE.DirectionalLight(sunColor, sunIntensity);
    sunKey.position.set(28, 34, 18);
    sunKey.castShadow = true;
    sunKey.shadow.mapSize.set(2048, 2048);
    sunKey.shadow.camera.near = 6;
    sunKey.shadow.camera.far = 115;
    sunKey.shadow.camera.left = -roomHalfW - 8;
    sunKey.shadow.camera.right = roomHalfW + 8;
    sunKey.shadow.camera.top = 40;
    sunKey.shadow.camera.bottom = -32;
    sunKey.shadow.bias = -0.0005;
    sunKey.shadow.normalBias = 0.035;
    scene.add(sunKey);

    const windowFill = new THREE.DirectionalLight(isDark ? 0x6c90c2 : 0xddeeff, isDark ? 0.35 : 0.42);
    windowFill.position.set(-30, 18, 6);
    scene.add(windowFill);

    // --- Shared PBR Textures ---
    const parquet = makeHerringboneTextures(isDark);
    track(parquet.map);
    track(parquet.bumpMap);
    const darkWood = makeWoodTextures(isDark, false);
    track(darkWood.map);
    track(darkWood.bumpMap);
    const shelfWood = makeWoodTextures(isDark, true);
    track(shelfWood.map);
    track(shelfWood.bumpMap);
    const plasterTex = track(makePlasterTexture(isDark));
    const windowSkyTex = track(makeWindowSkyTexture(isDark, atmosphere));
    const runnerRug = makeRugTextures(isDark, accentHex, true);
    track(runnerRug.map);
    track(runnerRug.bumpMap);
    const areaRug = makeRugTextures(isDark, accentHex, false);
    track(areaRug.map);
    track(areaRug.bumpMap);
    const pageTex = track(makePageEdgeTexture(isDark));
    const clothBump = track(makeClothBumpTexture());
    const openPageTex = track(makeOpenPageTexture());
    const globeTex = track(makeGlobeTexture());
    const leafTex = track(makeLeafTexture());
    const monAlmanacTex = track(makeMonitorTexture('almanac', accentHex));
    const monNotesTex = track(makeMonitorTexture('notes', accentHex));
    const printBotTex = track(makeWallPrintTexture('botanical', isDark));
    const printAstroTex = track(makeWallPrintTexture('astronomy', isDark));
    const printArchTex = track(makeWallPrintTexture('architecture', isDark));

    const floorMat = track(
      new THREE.MeshStandardMaterial({
        map: parquet.map,
        bumpMap: parquet.bumpMap,
        bumpScale: 0.08,
        roughness: isDark ? 0.46 : 0.52,
        metalness: 0.06,
      })
    );
    const wallMat = track(
      new THREE.MeshStandardMaterial({
        map: plasterTex,
        roughness: 0.92,
        metalness: 0.0,
      })
    );
    const darkWoodMat = track(
      new THREE.MeshStandardMaterial({
        map: darkWood.map,
        bumpMap: darkWood.bumpMap,
        bumpScale: 0.055,
        roughness: 0.54,
        metalness: 0.05,
      })
    );
    const shelfMat = track(
      new THREE.MeshStandardMaterial({
        map: shelfWood.map,
        bumpMap: shelfWood.bumpMap,
        bumpScale: 0.045,
        roughness: 0.5,
        metalness: 0.05,
      })
    );
    const brassMat = track(
      new THREE.MeshStandardMaterial({
        color: isDark ? 0xd8b164 : 0xc6984a,
        roughness: 0.24,
        metalness: 0.86,
      })
    );
    const bronzeMat = track(
      new THREE.MeshStandardMaterial({
        color: isDark ? 0x8f6b47 : 0x765636,
        roughness: 0.36,
        metalness: 0.72,
      })
    );
    const pageMat = track(new THREE.MeshStandardMaterial({ map: pageTex, roughness: 0.9 }));
    const ceilingPanelMat = track(
      new THREE.MeshStandardMaterial({
        color: isDark ? 0x261d17 : 0xdccdb6,
        roughness: 0.9,
      })
    );
    const lampGlassMat = track(
      new THREE.MeshStandardMaterial({
        color: 0xfff4d4,
        emissive: 0xffce82,
        emissiveIntensity: isDark ? 2.8 : 1.3,
        roughness: 0.18,
      })
    );
    const emeraldGlassMat = track(
      new THREE.MeshStandardMaterial({
        color: 0x167a44,
        emissive: 0x1d9352,
        emissiveIntensity: isDark ? 1.65 : 0.72,
        roughness: 0.18,
        metalness: 0.12,
        side: THREE.DoubleSide,
      })
    );
    const winSkyMat = track(
      new THREE.MeshBasicMaterial({
        map: windowSkyTex,
        color:
          atmosphere === 'golden'
            ? 0xffd29d
            : atmosphere === 'rain'
              ? 0x9aa8b8
              : atmosphere === 'night'
                ? 0x6b82b0
                : 0xffffff,
      })
    );
    const runnerRugMat = track(
      new THREE.MeshStandardMaterial({
        map: runnerRug.map,
        bumpMap: runnerRug.bumpMap,
        bumpScale: 0.04,
        roughness: 0.96,
      })
    );
    const areaRugMat = track(
      new THREE.MeshStandardMaterial({
        map: areaRug.map,
        bumpMap: areaRug.bumpMap,
        bumpScale: 0.04,
        roughness: 0.96,
      })
    );
    const openPageMat = track(new THREE.MeshStandardMaterial({ map: openPageTex, roughness: 0.92 }));
    const matteDarkMat = track(new THREE.MeshStandardMaterial({ color: 0x202226, roughness: 0.42, metalness: 0.32 }));
    const leatherChairMat = track(
      new THREE.MeshStandardMaterial({
        color: isDark ? 0x3b261b : 0x523424,
        roughness: 0.58,
        metalness: 0.08,
      })
    );
    const terracottaMat = track(
      new THREE.MeshStandardMaterial({
        color: isDark ? 0x7b4531 : 0xb36446,
        roughness: 0.85,
      })
    );
    const soilMat = track(new THREE.MeshStandardMaterial({ color: 0x2c2017, roughness: 0.98 }));
    const leafMat = track(
      new THREE.MeshStandardMaterial({
        map: leafTex,
        roughness: 0.62,
        side: THREE.DoubleSide,
      })
    );

    const colliders: BoxCollider[] = [];
    const walkableFloors: THREE.Object3D[] = [];
    const addColliderBox = (cx: number, cz: number, sx: number, sz: number, pad = 0.0) => {
      colliders.push({
        minX: cx - sx / 2 - pad,
        maxX: cx + sx / 2 + pad,
        minZ: cz - sz / 2 - pad,
        maxZ: cz + sz / 2 + pad,
      });
    };

    // Helper: Fluted classical pilaster mounted against walls
    const addPilaster = (parent: THREE.Object3D, x: number, z: number, rotY: number, height = roomH - 2.2) => {
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      g.rotation.y = rotY;
      // Plinth
      const plinth = new THREE.Mesh(track(new THREE.BoxGeometry(1.75, 1.3, 0.95)), darkWoodMat);
      plinth.position.y = 0.65;
      plinth.receiveShadow = true;
      g.add(plinth);
      // Lower oak dado shaft
      const dado = new THREE.Mesh(track(new THREE.BoxGeometry(1.45, 4.9, 0.72)), darkWoodMat);
      dado.position.y = 3.75;
      dado.castShadow = true;
      dado.receiveShadow = true;
      g.add(dado);
      // Main fluted shaft
      const shaftH = height - 7.5;
      const shaft = new THREE.Mesh(track(new THREE.BoxGeometry(1.3, shaftH, 0.56)), darkWoodMat);
      shaft.position.y = 6.2 + shaftH / 2;
      shaft.castShadow = true;
      shaft.receiveShadow = true;
      g.add(shaft);
      // Fluting ribs
      const ribGeo = track(new THREE.BoxGeometry(0.11, shaftH - 0.8, 0.14));
      for (const rx of [-0.42, -0.14, 0.14, 0.42]) {
        const rib = new THREE.Mesh(ribGeo, shelfMat);
        rib.position.set(rx, 6.2 + shaftH / 2, 0.31);
        g.add(rib);
      }
      // Classical layered capital
      const cap1 = new THREE.Mesh(track(new THREE.BoxGeometry(1.62, 0.55, 0.8)), darkWoodMat);
      cap1.position.y = 6.2 + shaftH + 0.28;
      g.add(cap1);
      const cap2 = new THREE.Mesh(track(new THREE.BoxGeometry(1.9, 0.55, 0.98)), darkWoodMat);
      cap2.position.y = 6.2 + shaftH + 0.82;
      g.add(cap2);
      parent.add(g);
    };

    // Helper: Oak wainscoting panel strip along any straight wall segment
    const addWainscoting = (x: number, z: number, len: number, rotY: number) => {
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      g.rotation.y = rotY;
      const base = new THREE.Mesh(track(new THREE.BoxGeometry(len, 5.7, 0.32)), darkWoodMat);
      base.position.set(0, 2.85, 0.16);
      base.receiveShadow = true;
      g.add(base);
      const baseboard = new THREE.Mesh(track(new THREE.BoxGeometry(len, 0.72, 0.5)), darkWoodMat);
      baseboard.position.set(0, 0.36, 0.25);
      g.add(baseboard);
      const rail = new THREE.Mesh(track(new THREE.BoxGeometry(len, 0.42, 0.56)), darkWoodMat);
      rail.position.set(0, 5.82, 0.28);
      rail.receiveShadow = true;
      g.add(rail);
      // Recessed raised panel rectangles
      const panelCount = Math.max(1, Math.floor(len / 4.2));
      const step = len / panelCount;
      const pGeo = track(new THREE.BoxGeometry(step - 0.85, 3.35, 0.12));
      for (let i = 0; i < panelCount; i++) {
        const p = new THREE.Mesh(pGeo, shelfMat);
        p.position.set(-len / 2 + step * (i + 0.5), 3.15, 0.36);
        g.add(p);
      }
      scene.add(g);
    };

    // Helper: Tall arched mullioned window recessed inside oak arch casing
    const addArchedWindow = (x: number, z: number, rotY: number, winW = 7.6, straightH = 12.2, sillY = 6.0) => {
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      g.rotation.y = rotY;
      const r = winW / 2;

      // Arched sky pane
      const shape = new THREE.Shape();
      shape.moveTo(-r, 0);
      shape.lineTo(r, 0);
      shape.lineTo(r, straightH);
      shape.absarc(0, straightH, r, 0, Math.PI, false);
      shape.lineTo(-r, 0);
      const skyGeo = track(new THREE.ShapeGeometry(shape, 28));
      // Normalize UVs so the sky canvas spans [0..1] cleanly across the arch!
      const posAttr = skyGeo.attributes.position;
      const uvArr = new Float32Array(posAttr.count * 2);
      const totalH = straightH + r;
      for (let i = 0; i < posAttr.count; i++) {
        uvArr[i * 2] = (posAttr.getX(i) + r) / winW;
        uvArr[i * 2 + 1] = posAttr.getY(i) / totalH;
      }
      skyGeo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
      const pane = new THREE.Mesh(skyGeo, winSkyMat);
      pane.position.set(0, sillY, 0.24);
      g.add(pane);

      // Outer molded casing pillars + arch rim
      const jambGeo = track(new THREE.BoxGeometry(0.62, straightH + 0.4, 0.72));
      [-r - 0.28, r + 0.28].forEach((jx) => {
        const jamb = new THREE.Mesh(jambGeo, darkWoodMat);
        jamb.position.set(jx, sillY + straightH / 2, 0.36);
        jamb.castShadow = true;
        g.add(jamb);
      });
      const archRing = new THREE.Mesh(
        track(new THREE.TorusGeometry(r + 0.28, 0.34, 10, 28, Math.PI)),
        darkWoodMat
      );
      archRing.position.set(0, sillY + straightH, 0.36);
      g.add(archRing);

      // Deep oak sill
      const sill = new THREE.Mesh(track(new THREE.BoxGeometry(winW + 1.5, 0.52, 1.05)), darkWoodMat);
      sill.position.set(0, sillY - 0.12, 0.48);
      sill.castShadow = true;
      sill.receiveShadow = true;
      g.add(sill);

      // Vertical & horizontal mullions + radial fanlight spokes
      const vMul = new THREE.Mesh(track(new THREE.BoxGeometry(0.24, straightH + r, 0.28)), darkWoodMat);
      vMul.position.set(0, sillY + (straightH + r) / 2, 0.35);
      g.add(vMul);
      [-r * 0.48, r * 0.48].forEach((mx) => {
        const vm = new THREE.Mesh(track(new THREE.BoxGeometry(0.14, straightH, 0.22)), darkWoodMat);
        vm.position.set(mx, sillY + straightH / 2, 0.33);
        g.add(vm);
      });
      [straightH * 0.33, straightH * 0.67, straightH].forEach((my, idx) => {
        const hm = new THREE.Mesh(track(new THREE.BoxGeometry(winW, idx === 2 ? 0.3 : 0.16, 0.26)), darkWoodMat);
        hm.position.set(0, sillY + my, 0.34);
        g.add(hm);
      });
      // Fanlight radial mullions
      for (const ang of [Math.PI * 0.22, Math.PI * 0.78]) {
        const spoke = new THREE.Mesh(track(new THREE.BoxGeometry(0.15, r, 0.22)), darkWoodMat);
        spoke.position.set(Math.cos(ang) * (r * 0.5), sillY + straightH + Math.sin(ang) * (r * 0.5), 0.34);
        spoke.rotation.z = ang - Math.PI / 2;
        g.add(spoke);
      }

      scene.add(g);
    };

    // Helper: Framed botanical/astronomical wall print
    const addWallPrint = (x: number, y: number, z: number, rotY: number, tex: THREE.CanvasTexture, pw = 4.2, ph = 5.4) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      g.rotation.y = rotY;
      const frame = new THREE.Mesh(track(new THREE.BoxGeometry(pw + 0.48, ph + 0.48, 0.26)), darkWoodMat);
      frame.castShadow = true;
      g.add(frame);
      const art = new THREE.Mesh(
        track(new THREE.PlaneGeometry(pw, ph)),
        track(new THREE.MeshStandardMaterial({ map: tex, roughness: 0.78 }))
      );
      art.position.z = 0.14;
      g.add(art);
      // Tiny brass gallery picture plaque
      const tag = new THREE.Mesh(track(new THREE.BoxGeometry(1.15, 0.22, 0.08)), brassMat);
      tag.position.set(0, -ph / 2 - 0.12, 0.18);
      g.add(tag);
      scene.add(g);
    };

    // --- Full Enclosed Architectural Reading Room ---
    const floorMesh = new THREE.Mesh(track(new THREE.PlaneGeometry(roomW + 4, roomD + 4)), floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.set(0, 0, centerZ);
    floorMesh.receiveShadow = true;
    scene.add(floorMesh);
    walkableFloors.push(floorMesh);

    // Ornate woven runner rug leading straight down the central nave
    const mainRunner = new THREE.Mesh(track(new THREE.BoxGeometry(9.6, 0.09, 34)), runnerRugMat);
    mainRunner.position.set(0, 0.045, 9.5);
    mainRunner.receiveShadow = true;
    scene.add(mainRunner);
    walkableFloors.push(mainRunner);

    // Two ornate woven area rugs grounding the flanking reading table zones
    [-13.8, 13.8].forEach((rx) => {
      const rug = new THREE.Mesh(track(new THREE.BoxGeometry(10.8, 0.09, 16.5)), areaRugMat);
      rug.position.set(rx, 0.045, 10.5);
      rug.receiveShadow = true;
      scene.add(rug);
      walkableFloors.push(rug);
    });

    // Back north wall behind curved alcove
    const backWallW = chamferStart * 2 + 1.5;
    const backWall = new THREE.Mesh(track(new THREE.PlaneGeometry(backWallW, roomH)), wallMat);
    backWall.position.set(0, roomH / 2, backZ);
    backWall.receiveShadow = true;
    scene.add(backWall);
    addWainscoting(0, backZ, backWallW, 0);

    // Angled 45° chamfer corner walls (VISIBLE IN ENTRANCE FRAME with grand arched windows!)
    const chamferLen = Math.hypot(roomHalfW - chamferStart, chamferZEnd - backZ) + 0.4;
    [-1, 1].forEach((side) => {
      const cx = side * ((chamferStart + roomHalfW) / 2);
      const cz = (backZ + chamferZEnd) / 2;
      const rotY = side === -1 ? Math.PI / 4 : -Math.PI / 4;
      const wall = new THREE.Mesh(track(new THREE.PlaneGeometry(chamferLen, roomH)), wallMat);
      wall.position.set(cx, roomH / 2, cz);
      wall.rotation.y = rotY;
      wall.receiveShadow = true;
      scene.add(wall);

      addWainscoting(cx, cz, chamferLen, rotY);
      addArchedWindow(cx, cz, rotY, 8.2, 12.6, 6.0);
      addPilaster(scene, side * (chamferStart - 0.1), backZ + 0.2, rotY * 0.5);
      addPilaster(scene, side * (roomHalfW - 0.2), chamferZEnd + 0.1, side === -1 ? Math.PI / 2 : -Math.PI / 2);
    });

    // Left & Right side walls (from chamferZEnd to frontZ)
    const sideLen = frontZ - chamferZEnd;
    const sideCenterZ = (frontZ + chamferZEnd) / 2;
    [-1, 1].forEach((side) => {
      const x = side * roomHalfW;
      const rotY = side === -1 ? Math.PI / 2 : -Math.PI / 2;
      const sw = new THREE.Mesh(track(new THREE.PlaneGeometry(sideLen, roomH)), wallMat);
      sw.position.set(x, roomH / 2, sideCenterZ);
      sw.rotation.y = rotY;
      sw.receiveShadow = true;
      scene.add(sw);

      addWainscoting(x, sideCenterZ, sideLen, rotY);
      // Tall arched mullioned windows symmetrically along wings
      addArchedWindow(x, 4.0, rotY, 7.6, 12.0, 6.0);
      addArchedWindow(x, 23.0, rotY, 7.6, 12.0, 6.0);

      // Fluted pilasters framing reserve shelves and windows
      for (const pz of [-11.2, -0.8, 8.8, 18.2, 28.4]) {
        addPilaster(scene, x - side * 0.15, pz, rotY);
      }

      // Framed prints on side walls near entrance
      addWallPrint(x - side * 0.22, 13.8, 32.5, rotY, side === -1 ? printBotTex : printAstroTex);
    });

    // South entrance wall behind viewer (so turning 180° in VR shows grand oak double doors!)
    const southWall = new THREE.Mesh(track(new THREE.PlaneGeometry(roomW, roomH)), wallMat);
    southWall.position.set(0, roomH / 2, frontZ);
    southWall.rotation.y = Math.PI;
    southWall.receiveShadow = true;
    scene.add(southWall);
    addWainscoting(0, frontZ, roomW, Math.PI);

    // Double paneled mahogany entrance doors + transom fanlight
    const doorFrame = new THREE.Mesh(track(new THREE.BoxGeometry(11.4, 15.6, 0.8)), darkWoodMat);
    doorFrame.position.set(0, 7.8, frontZ - 0.35);
    scene.add(doorFrame);
    [-2.55, 2.55].forEach((dx) => {
      const leaf = new THREE.Mesh(track(new THREE.BoxGeometry(4.8, 11.4, 0.45)), shelfMat);
      leaf.position.set(dx, 5.7, frontZ - 0.6);
      scene.add(leaf);
      const handle = new THREE.Mesh(track(new THREE.CylinderGeometry(0.11, 0.11, 1.8, 10)), brassMat);
      handle.position.set(dx > 0 ? dx - 1.8 : dx + 1.8, 5.0, frontZ - 0.92);
      scene.add(handle);
    });
    const transom = new THREE.Mesh(
      track(new THREE.CircleGeometry(4.8, 24, 0, Math.PI)),
      winSkyMat
    );
    transom.rotation.y = Math.PI;
    transom.position.set(0, 11.6, frontZ - 0.78);
    scene.add(transom);
    addPilaster(scene, -6.5, frontZ - 0.25, Math.PI);
    addPilaster(scene, 6.5, frontZ - 0.25, Math.PI);
    addWallPrint(-14.5, 13.8, frontZ - 0.22, Math.PI, printArchTex, 4.8, 6.2);
    addWallPrint(14.5, 13.8, frontZ - 0.22, Math.PI, printBotTex, 4.8, 6.2);

    // Heavy stepped crown cornice running right below ceiling
    const corniceGeoH = track(new THREE.BoxGeometry(roomW + 1, 1.55, 1.5));
    const backCorn = new THREE.Mesh(corniceGeoH, darkWoodMat);
    backCorn.position.set(0, roomH - 0.78, backZ + 0.5);
    scene.add(backCorn);
    const southCorn = new THREE.Mesh(corniceGeoH, darkWoodMat);
    southCorn.position.set(0, roomH - 0.78, frontZ - 0.5);
    scene.add(southCorn);
    const corniceGeoS = track(new THREE.BoxGeometry(1.5, 1.55, roomD + 1));
    [-1, 1].forEach((side) => {
      const sc = new THREE.Mesh(corniceGeoS, darkWoodMat);
      sc.position.set(side * (roomHalfW - 0.5), roomH - 0.78, centerZ);
      scene.add(sc);
      const cc = new THREE.Mesh(track(new THREE.BoxGeometry(chamferLen + 0.8, 1.55, 1.5)), darkWoodMat);
      cc.position.set(
        side * ((chamferStart + roomHalfW) / 2 - 0.35),
        roomH - 0.78,
        (backZ + chamferZEnd) / 2 + 0.35
      );
      cc.rotation.y = side === -1 ? Math.PI / 4 : -Math.PI / 4;
      scene.add(cc);
    });

    // Coffered timber ceiling (plaster recessed panels + intersecting heavy oak beams!)
    const ceiling = new THREE.Mesh(track(new THREE.PlaneGeometry(roomW + 4, roomD + 4)), ceilingPanelMat);
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, roomH, centerZ);
    scene.add(ceiling);

    const beamCrossGeo = track(new THREE.BoxGeometry(roomW + 1, 1.75, 1.45));
    const beamCrossTrimGeo = track(new THREE.BoxGeometry(roomW + 1, 0.32, 2.0));
    [-18, -7, 4, 15, 26].forEach((bz) => {
      const beam = new THREE.Mesh(beamCrossGeo, darkWoodMat);
      beam.position.set(0, roomH - 0.88, bz);
      beam.castShadow = true;
      scene.add(beam);
      const trim = new THREE.Mesh(beamCrossTrimGeo, shelfMat);
      trim.position.set(0, roomH - 0.16, bz);
      scene.add(trim);
    });
    const beamLongGeo = track(new THREE.BoxGeometry(1.45, 1.75, roomD + 1));
    [-18, -6, 6, 18].forEach((bx) => {
      if (Math.abs(bx) >= roomHalfW - 4) return;
      const beam = new THREE.Mesh(beamLongGeo, darkWoodMat);
      beam.position.set(bx, roomH - 0.88, centerZ);
      beam.castShadow = true;
      scene.add(beam);
    });

    // Grand Central Brass Chandelier (clearly visible hanging in the upper entrance frame!)
    const buildChandelier = (cx: number, cz: number, dropY: number, radius: number, arms: number, lightPower: number) => {
      const g = new THREE.Group();
      const rodH = roomH - dropY;
      const canopy = new THREE.Mesh(track(new THREE.CylinderGeometry(0.95, 1.35, 0.45, 16)), brassMat);
      canopy.position.set(cx, roomH - 0.22, cz);
      g.add(canopy);
      const rod = new THREE.Mesh(track(new THREE.CylinderGeometry(0.14, 0.14, rodH, 10)), brassMat);
      rod.position.set(cx, roomH - rodH / 2, cz);
      g.add(rod);
      const hub = new THREE.Mesh(track(new THREE.SphereGeometry(0.75, 18, 16)), brassMat);
      hub.position.set(cx, dropY, cz);
      g.add(hub);
      const ring = new THREE.Mesh(track(new THREE.TorusGeometry(radius, 0.14, 10, 32)), brassMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(cx, dropY, cz);
      g.add(ring);

      for (let i = 0; i < arms; i++) {
        const ang = (i / arms) * Math.PI * 2;
        const ax = cx + Math.cos(ang) * radius;
        const az = cz + Math.sin(ang) * radius;
        const strut = new THREE.Mesh(track(new THREE.CylinderGeometry(0.06, 0.06, radius, 8)), brassMat);
        strut.position.set(cx + Math.cos(ang) * (radius * 0.5), dropY, cz + Math.sin(ang) * (radius * 0.5));
        strut.rotation.z = Math.PI / 2;
        strut.rotation.y = -ang;
        g.add(strut);
        const cup = new THREE.Mesh(track(new THREE.CylinderGeometry(0.32, 0.16, 0.24, 10)), brassMat);
        cup.position.set(ax, dropY + 0.14, az);
        g.add(cup);
        const globe = new THREE.Mesh(track(new THREE.SphereGeometry(0.46, 14, 12)), lampGlassMat);
        globe.position.set(ax, dropY + 0.58, az);
        g.add(globe);
      }
      const finial = new THREE.Mesh(track(new THREE.ConeGeometry(0.28, 0.9, 10)), brassMat);
      finial.rotation.x = Math.PI;
      finial.position.set(cx, dropY - 0.92, cz);
      g.add(finial);
      scene.add(g);

      const pLight = new THREE.PointLight(0xffd088, lightPower, 68, 1.35);
      pLight.position.set(cx, dropY - 0.7, cz);
      scene.add(pLight);
    };

    buildChandelier(0, 4.0, 19.6, 3.6, 8, isDark ? 92 : 42);
    // Two flanking warm globe pendant lamps over the reading tables (emissive fallback, zero extra PointLights)
    [-13.8, 13.8].forEach((px) => {
      const dropY = 18.8;
      const rod = new THREE.Mesh(track(new THREE.CylinderGeometry(0.08, 0.08, roomH - dropY, 8)), brassMat);
      rod.position.set(px, roomH - (roomH - dropY) / 2, 10.5);
      scene.add(rod);
      const canopy = new THREE.Mesh(track(new THREE.CylinderGeometry(0.55, 0.85, 0.36, 14)), brassMat);
      canopy.position.set(px, dropY + 0.92, 10.5);
      scene.add(canopy);
      const globe = new THREE.Mesh(track(new THREE.SphereGeometry(1.02, 18, 16)), lampGlassMat);
      globe.position.set(px, dropY, 10.5);
      scene.add(globe);
    });

    // =========================================================================
    // Rich Lived-In Furniture & Props Builders
    // =========================================================================

    const addBankersLamp = (parent: THREE.Object3D, x: number, y: number, z: number, rotY = 0) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      g.rotation.y = rotY;
      const base = new THREE.Mesh(track(new THREE.CylinderGeometry(0.4, 0.5, 0.14, 16)), brassMat);
      base.position.y = 0.07;
      g.add(base);
      const stem = new THREE.Mesh(track(new THREE.CylinderGeometry(0.06, 0.07, 1.28, 10)), brassMat);
      stem.position.set(0, 0.72, -0.06);
      stem.rotation.x = 0.14;
      g.add(stem);
      // Curved half-cylinder emerald glass banker shade oriented lengthwise along X, open downward!
      const shade = new THREE.Mesh(
        track(new THREE.CylinderGeometry(0.28, 0.28, 1.18, 14, 1, false, 0, Math.PI)),
        emeraldGlassMat
      );
      shade.rotation.z = Math.PI / 2;
      shade.position.set(0, 1.24, 0.08);
      shade.castShadow = true;
      g.add(shade);
      [-0.6, 0.6].forEach((ex) => {
        const cap = new THREE.Mesh(track(new THREE.CylinderGeometry(0.29, 0.29, 0.05, 14, 1, false, 0, Math.PI)), brassMat);
        cap.rotation.z = Math.PI / 2;
        cap.position.set(ex, 1.24, 0.08);
        g.add(cap);
      });
      const bulb = new THREE.Mesh(track(new THREE.SphereGeometry(0.16, 10, 8)), lampGlassMat);
      bulb.position.set(0, 1.15, 0.08);
      g.add(bulb);
      parent.add(g);
    };

    const addOpenBook = (parent: THREE.Object3D, x: number, y: number, z: number, rotY: number, coverHex: string) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      g.rotation.y = rotY;
      const cMat = track(new THREE.MeshStandardMaterial({ color: coverHex, roughness: 0.65 }));
      const leftCov = new THREE.Mesh(track(new THREE.BoxGeometry(0.95, 0.06, 1.25)), cMat);
      leftCov.position.set(-0.48, 0.04, 0);
      leftCov.rotation.z = -0.06;
      leftCov.castShadow = true;
      g.add(leftCov);
      const rightCov = new THREE.Mesh(track(new THREE.BoxGeometry(0.95, 0.06, 1.25)), cMat);
      rightCov.position.set(0.48, 0.04, 0);
      rightCov.rotation.z = 0.06;
      rightCov.castShadow = true;
      g.add(rightCov);
      const lp = new THREE.Mesh(track(new THREE.BoxGeometry(0.88, 0.14, 1.16)), openPageMat);
      lp.position.set(-0.45, 0.12, 0);
      lp.rotation.z = -0.09;
      g.add(lp);
      const rp = new THREE.Mesh(track(new THREE.BoxGeometry(0.88, 0.14, 1.16)), openPageMat);
      rp.position.set(0.45, 0.12, 0);
      rp.rotation.z = 0.09;
      g.add(rp);
      const rib = new THREE.Mesh(track(new THREE.BoxGeometry(0.08, 0.02, 0.55)), track(new THREE.MeshBasicMaterial({ color: accentHex })));
      rib.position.set(0, 0.16, 0.65);
      g.add(rib);
      parent.add(g);
    };

    const addNotebookAndPen = (parent: THREE.Object3D, x: number, y: number, z: number, rotY: number) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      g.rotation.y = rotY;
      const nb = new THREE.Mesh(track(new THREE.BoxGeometry(0.76, 0.1, 1.02)), openPageMat);
      nb.position.y = 0.05;
      nb.castShadow = true;
      g.add(nb);
      const pen = new THREE.Mesh(track(new THREE.CylinderGeometry(0.025, 0.02, 0.68, 8)), brassMat);
      pen.rotation.x = Math.PI / 2;
      pen.rotation.z = 0.35;
      pen.position.set(0.22, 0.12, 0.05);
      g.add(pen);
      parent.add(g);
    };

    const addWoodenChair = (parent: THREE.Object3D, x: number, z: number, rotY: number) => {
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      g.rotation.y = rotY;
      const seat = new THREE.Mesh(track(new THREE.BoxGeometry(1.75, 0.2, 1.65)), darkWoodMat);
      seat.position.y = 1.65;
      seat.castShadow = true;
      seat.receiveShadow = true;
      g.add(seat);
      const legGeo = track(new THREE.BoxGeometry(0.18, 1.65, 0.18));
      [[-0.72, -0.68], [0.72, -0.68], [-0.72, 0.68], [0.72, 0.68]].forEach(([lx, lz]) => {
        const leg = new THREE.Mesh(legGeo, darkWoodMat);
        leg.position.set(lx, 0.825, lz);
        leg.castShadow = true;
        g.add(leg);
      });
      // Back posts + curved crest rail + spindles
      [-0.72, 0.72].forEach((bx) => {
        const post = new THREE.Mesh(track(new THREE.BoxGeometry(0.18, 2.05, 0.18)), darkWoodMat);
        post.position.set(bx, 2.68, -0.7);
        post.rotation.x = -0.06;
        post.castShadow = true;
        g.add(post);
      });
      const crest = new THREE.Mesh(track(new THREE.BoxGeometry(1.7, 0.38, 0.18)), shelfMat);
      crest.position.set(0, 3.55, -0.77);
      crest.castShadow = true;
      g.add(crest);
      for (const sx of [-0.36, 0, 0.36]) {
        const sp = new THREE.Mesh(track(new THREE.CylinderGeometry(0.05, 0.05, 1.72, 8)), shelfMat);
        sp.position.set(sx, 2.58, -0.73);
        sp.rotation.x = -0.06;
        g.add(sp);
      }
      parent.add(g);
    };

    // Interactive furniture hit registries (study desks -> sit & Pomodoro, computers -> Desk tab)
    const deskMeshesList: THREE.Object3D[] = [];
    const deskSitMap = new Map<THREE.Object3D, { sitPos: THREE.Vector3; lookTarget: THREE.Vector3; standPos: THREE.Vector3 }>();
    const computerMeshesList: THREE.Object3D[] = [];

    // 1. Two Grand Long Oak Reading Tables flanking the central runner rug
    const buildReadingTable = (cx: number, cz: number, seed: number) => {
      const g = new THREE.Group();
      g.position.set(cx, 0, cz);
      const tW = 4.2;
      const tL = 11.4;
      const top = new THREE.Mesh(track(new THREE.BoxGeometry(tW, 0.34, tL)), shelfMat);
      top.position.y = 2.75;
      top.castShadow = true;
      top.receiveShadow = true;
      g.add(top);

      // Apron rails
      const apronX = new THREE.Mesh(track(new THREE.BoxGeometry(tW - 0.5, 0.42, 0.22)), darkWoodMat);
      apronX.position.set(0, 2.38, -tL / 2 + 0.55);
      g.add(apronX);
      const apronX2 = apronX.clone();
      apronX2.position.z = tL / 2 - 0.55;
      g.add(apronX2);
      const apronZ = new THREE.Mesh(track(new THREE.BoxGeometry(0.22, 0.42, tL - 1.1)), darkWoodMat);
      apronZ.position.set(-tW / 2 + 0.5, 2.38, 0);
      g.add(apronZ);
      const apronZ2 = apronZ.clone();
      apronZ2.position.x = tW / 2 - 0.5;
      g.add(apronZ2);

      // 4 sturdy tapered legs + cross stretcher
      const legGeo = track(new THREE.BoxGeometry(0.42, 2.6, 0.42));
      [[-1.6, -5.0], [1.6, -5.0], [-1.6, 5.0], [1.6, 5.0]].forEach(([lx, lz]) => {
        const leg = new THREE.Mesh(legGeo, darkWoodMat);
        leg.position.set(lx, 1.3, lz);
        leg.castShadow = true;
        leg.receiveShadow = true;
        g.add(leg);
      });
      const stretcher = new THREE.Mesh(track(new THREE.BoxGeometry(0.28, 0.28, 10.0)), darkWoodMat);
      stretcher.position.y = 0.85;
      g.add(stretcher);

      // 4 carved wooden chairs tucked cleanly around the table (slight lived-in variation!)
      addWoodenChair(g, -2.55, -2.7, Math.PI / 2 + (seed % 2 === 0 ? 0.08 : -0.04));
      addWoodenChair(g, -2.55, 2.6, Math.PI / 2 - 0.05);
      addWoodenChair(g, 2.55, -2.5, -Math.PI / 2 - 0.07);
      addWoodenChair(g, 2.55, 2.8, -Math.PI / 2 + 0.09);

      // Two glowing emerald glass banker's lamps down table spine (emissive glow, zero extra PointLights)
      addBankersLamp(g, 0, 2.92, -3.2, seed === 0 ? 0.2 : -0.2);
      addBankersLamp(g, 0, 2.92, 3.2, Math.PI - 0.15);

      // Open hardcover books, notebooks, pens & small closed reference stack
      addOpenBook(g, seed === 0 ? 1.05 : -1.05, 2.92, -1.3, seed === 0 ? -0.18 : 0.22, clothPalette[(seed + 1) % clothPalette.length]);
      addNotebookAndPen(g, seed === 0 ? 1.15 : -1.1, 2.92, 1.2, 0.18);
      addOpenBook(g, seed === 0 ? -1.05 : 1.05, 2.92, 2.2, 0.12, clothPalette[(seed + 3) % clothPalette.length]);

      for (let i = 0; i < 3; i++) {
        const b = new THREE.Mesh(
          track(new THREE.BoxGeometry(1.4 - i * 0.14, 0.24, 1.02 - i * 0.08)),
          track(new THREE.MeshStandardMaterial({ color: clothPalette[(seed * 2 + i) % clothPalette.length], bumpMap: clothBump, bumpScale: 0.025, roughness: 0.62 }))
        );
        b.position.set(seed === 0 ? -0.95 : 0.95, 3.04 + i * 0.24, -4.4);
        b.rotation.y = (i - 1) * 0.16;
        b.castShadow = true;
        g.add(b);
      }

      const sideDir = cx < 0 ? 1 : -1;
      const sitInfo = {
        sitPos: new THREE.Vector3(cx + sideDir * 3.15, 4.32, cz + 2.05),
        lookTarget: new THREE.Vector3(cx - sideDir * 0.35, 3.0, cz - 1.5),
        standPos: new THREE.Vector3(cx + sideDir * 5.65, WALK_EYE_HEIGHT, cz + 2.2),
      };

      g.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          deskMeshesList.push(obj);
          deskSitMap.set(obj, sitInfo);
        }
      });

      scene.add(g);
      // Generous collider encompassing table + tucked chairs so camera slides smoothly around
      addColliderBox(cx, cz, tW + 2.1, tL + 0.6);
    };

    buildReadingTable(-13.8, 10.5, 0);
    buildReadingTable(13.8, 10.5, 1);

    // 2. Student Computer Workstation Desk (Dual Monitors showing crisp Almanac UI!) + Swivel Chair
    const buildComputerWorkstation = (cx: number, cz: number, rotY: number, dual: boolean) => {
      const g = new THREE.Group();
      g.position.set(cx, 0, cz);
      g.rotation.y = rotY;
      const dW = dual ? 6.6 : 4.8;
      const dD = 2.9;

      const top = new THREE.Mesh(track(new THREE.BoxGeometry(dW, 0.26, dD)), shelfMat);
      top.position.y = 2.68;
      top.castShadow = true;
      top.receiveShadow = true;
      g.add(top);

      // Side pedestals & oak privacy panel
      const pedGeo = track(new THREE.BoxGeometry(1.2, 2.54, dD - 0.35));
      [-dW / 2 + 0.72, dW / 2 - 0.72].forEach((px) => {
        const ped = new THREE.Mesh(pedGeo, darkWoodMat);
        ped.position.set(px, 1.27, 0);
        ped.castShadow = true;
        ped.receiveShadow = true;
        g.add(ped);
      });
      const modesty = new THREE.Mesh(track(new THREE.BoxGeometry(dW - 2.4, 1.75, 0.22)), darkWoodMat);
      modesty.position.set(0, 1.65, -dD / 2 + 0.32);
      g.add(modesty);

      // Drawer brass pulls
      [0.9, 1.65, 2.2].forEach((hy) => {
        const pull = new THREE.Mesh(track(new THREE.BoxGeometry(0.45, 0.08, 0.1)), brassMat);
        pull.position.set(-dW / 2 + 0.72, hy, dD / 2 - 0.15);
        g.add(pull);
      });

      // Desk mat
      const matMesh = new THREE.Mesh(
        track(new THREE.BoxGeometry(dual ? 3.8 : 2.8, 0.03, 1.35)),
        track(new THREE.MeshStandardMaterial({ color: isDark ? 0x22262b : 0x3b4046, roughness: 0.9 }))
      );
      matMesh.position.set(0, 2.825, 0.45);
      g.add(matMesh);

      // Helper for crisp widescreen desktop monitor
      const addMonitor = (mx: number, mz: number, mRotY: number, screenTex: THREE.CanvasTexture) => {
        const mg = new THREE.Group();
        mg.position.set(mx, 2.81, mz);
        mg.rotation.y = mRotY;
        const base = new THREE.Mesh(track(new THREE.BoxGeometry(0.88, 0.06, 0.62)), matteDarkMat);
        base.position.y = 0.03;
        mg.add(base);
        const neck = new THREE.Mesh(track(new THREE.BoxGeometry(0.18, 0.85, 0.12)), matteDarkMat);
        neck.position.set(0, 0.46, -0.14);
        mg.add(neck);
        const frame = new THREE.Mesh(track(new THREE.BoxGeometry(2.28, 1.4, 0.12)), matteDarkMat);
        frame.position.set(0, 1.18, 0);
        frame.castShadow = true;
        mg.add(frame);
        const screen = new THREE.Mesh(
          track(new THREE.PlaneGeometry(2.14, 1.26)),
          track(
            new THREE.MeshStandardMaterial({
              map: screenTex,
              emissiveMap: screenTex,
              emissive: 0xffffff,
              emissiveIntensity: isDark ? 0.58 : 0.28,
              roughness: 0.22,
            })
          )
        );
        screen.position.set(0, 1.18, 0.068);
        mg.add(screen);
        g.add(mg);
      };

      if (dual) {
        addMonitor(-1.2, -0.45, 0.16, monAlmanacTex);
        addMonitor(1.2, -0.45, -0.16, monNotesTex);
      } else {
        addMonitor(0, -0.45, 0, monAlmanacTex);
      }

      // Keyboard + mouse
      const kb = new THREE.Mesh(track(new THREE.BoxGeometry(1.52, 0.07, 0.54)), matteDarkMat);
      kb.position.set(-0.2, 2.875, 0.52);
      kb.castShadow = true;
      g.add(kb);
      const mouse = new THREE.Mesh(track(new THREE.BoxGeometry(0.24, 0.07, 0.36)), matteDarkMat);
      mouse.position.set(0.95, 2.875, 0.55);
      g.add(mouse);

      // Ceramic coffee mug + handle + dark coffee inside
      const mugX = dual ? -2.35 : -1.65;
      const mugMat = track(new THREE.MeshStandardMaterial({ color: 0xeee7da, roughness: 0.28 }));
      const mug = new THREE.Mesh(track(new THREE.CylinderGeometry(0.18, 0.16, 0.36, 14)), mugMat);
      mug.position.set(mugX, 2.99, 0.45);
      mug.castShadow = true;
      g.add(mug);
      const coffee = new THREE.Mesh(track(new THREE.CircleGeometry(0.15, 14)), track(new THREE.MeshStandardMaterial({ color: 0x2a180e, roughness: 0.2 })));
      coffee.rotation.x = -Math.PI / 2;
      coffee.position.set(mugX, 3.172, 0.45);
      g.add(coffee);
      const mugHandle = new THREE.Mesh(track(new THREE.TorusGeometry(0.11, 0.03, 8, 12, Math.PI)), mugMat);
      mugHandle.rotation.z = -Math.PI / 2;
      mugHandle.position.set(mugX + 0.18, 3.0, 0.45);
      g.add(mugHandle);

      // Small notebook beside keyboard
      addNotebookAndPen(g, dual ? 2.25 : 1.58, 2.81, 0.48, -0.22);

      // Wheeled swivel rolling study chair (tucked slightly askew off-center so glowing monitors shine unobstructed!)
      const ch = new THREE.Group();
      ch.position.set(dual ? -1.55 : 0.2, 0, 2.35);
      ch.rotation.y = dual ? 0.68 : 0.26;
      // 5-star caster base
      for (let i = 0; i < 5; i++) {
        const ang = (i / 5) * Math.PI * 2;
        const spoke = new THREE.Mesh(track(new THREE.BoxGeometry(0.12, 0.1, 1.0)), matteDarkMat);
        spoke.position.set(Math.sin(ang) * 0.45, 0.24, Math.cos(ang) * 0.45);
        spoke.rotation.y = ang;
        ch.add(spoke);
        const wheel = new THREE.Mesh(track(new THREE.CylinderGeometry(0.1, 0.1, 0.1, 8)), matteDarkMat);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(Math.sin(ang) * 0.9, 0.1, Math.cos(ang) * 0.9);
        ch.add(wheel);
      }
      const cyl = new THREE.Mesh(track(new THREE.CylinderGeometry(0.12, 0.14, 1.35, 10)), matteDarkMat);
      cyl.position.y = 0.9;
      ch.add(cyl);
      const seat = new THREE.Mesh(track(new THREE.BoxGeometry(1.82, 0.24, 1.72)), leatherChairMat);
      seat.position.y = 1.68;
      seat.castShadow = true;
      ch.add(seat);
      const back = new THREE.Mesh(track(new THREE.BoxGeometry(1.68, 1.95, 0.24)), leatherChairMat);
      back.position.set(0, 2.68, 0.8);
      back.rotation.x = 0.09;
      back.castShadow = true;
      ch.add(back);
      [-0.95, 0.95].forEach((ax) => {
        const post = new THREE.Mesh(track(new THREE.BoxGeometry(0.12, 0.72, 0.12)), matteDarkMat);
        post.position.set(ax, 2.02, 0.08);
        ch.add(post);
        const pad = new THREE.Mesh(track(new THREE.BoxGeometry(0.24, 0.1, 0.98)), matteDarkMat);
        pad.position.set(ax, 2.38, 0.05);
        ch.add(pad);
      });
      g.add(ch);

      g.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          computerMeshesList.push(obj);
        }
      });

      scene.add(g);

      // Compute tight world-space bounding box of rotated desk + chair
      const rad = Math.abs(Math.cos(rotY)) * (dW * 0.5 + 0.5) + Math.abs(Math.sin(rotY)) * (dD * 0.5 + 1.4);
      const radZ = Math.abs(Math.sin(rotY)) * (dW * 0.5 + 0.5) + Math.abs(Math.cos(rotY)) * (dD * 0.5 + 1.4);
      colliders.push({ minX: cx - rad, maxX: cx + rad, minZ: cz - radZ, maxZ: cz + radZ });
    };

    // Dual-monitor student workstation heroically visible right-center-back (clear of right reading table!)
    buildComputerWorkstation(11.4, -2.0, -0.34, true);
    // Secondary single-monitor workstation tucked calmly along right side wing window
    buildComputerWorkstation(26.2, 4.0, -Math.PI / 2, false);

    // 3. Interactive Antique Oak Card Catalog / Filing Cabinet (4 clickable drawer rows + top Vellum Plates tray!)
    const catalogParts: CatalogPartRecord[] = [];
    const catalogHitMap = new Map<THREE.Object3D, CatalogPartRecord>();
    const catalogMeshesList: THREE.Object3D[] = [];

    const registerCatalogMesh = (obj: THREE.Object3D, part: CatalogPartRecord) => {
      catalogHitMap.set(obj, part);
      catalogMeshesList.push(obj);
    };

    const buildCardCatalog = (cx: number, cz: number, rotY: number) => {
      const g = new THREE.Group();
      g.position.set(cx, 0, cz);
      g.rotation.y = rotY;
      const w = 5.4;
      const h = 4.65;
      const d = 1.95;

      const body = new THREE.Mesh(track(new THREE.BoxGeometry(w, h - 0.8, d)), darkWoodMat);
      body.position.y = 0.8 + (h - 0.8) / 2;
      body.castShadow = true;
      body.receiveShadow = true;
      g.add(body);
      const top = new THREE.Mesh(track(new THREE.BoxGeometry(w + 0.36, 0.28, d + 0.28)), shelfMat);
      top.position.y = h + 0.14;
      top.castShadow = true;
      g.add(top);
      [[-2.2, -0.68], [2.2, -0.68], [-2.2, 0.68], [2.2, 0.68]].forEach(([lx, lz]) => {
        const leg = new THREE.Mesh(track(new THREE.BoxGeometry(0.32, 0.82, 0.32)), darkWoodMat);
        leg.position.set(lx, 0.41, lz);
        leg.castShadow = true;
        g.add(leg);
      });

      // 4 animated drawer rows ordered top-to-bottom: 0=Card Stacks, 1=Cram Folio, 2=Recall Sheet, 3=Desk Ledger
      const rowDefs: Array<{ tab: StudyTabId; label: string; y: number }> = [
        { tab: 'cards', label: 'CARD STACKS', y: 1.38 + 3 * 0.86 },
        { tab: 'cram', label: 'CRAM FOLIO', y: 1.38 + 2 * 0.86 },
        { tab: 'blurt', label: 'RECALL SHEET', y: 1.38 + 1 * 0.86 },
        { tab: 'ledger', label: 'DESK LEDGER', y: 1.38 + 0 * 0.86 },
      ];

      const dGeo = track(new THREE.BoxGeometry(0.76, 0.72, 0.08));
      const dBoxGeo = track(new THREE.BoxGeometry(0.68, 0.56, 0.86));
      const dCardGeo = track(new THREE.BoxGeometry(0.6, 0.44, 0.04));
      const pGeo = track(new THREE.BoxGeometry(0.28, 0.12, 0.07));
      const lGeo = track(new THREE.BoxGeometry(0.42, 0.2, 0.05));
      const rowPlateGeo = track(new THREE.BoxGeometry(2.44, 0.4, 0.06));
      const hitRowGeo = track(new THREE.BoxGeometry(w - 0.1, 0.84, 0.24));
      const invisibleHitMat = track(
        new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
      );
      const labelCardMat = track(new THREE.MeshStandardMaterial({ color: 0xf4ecd9, roughness: 0.85 }));
      const indexStackMat = track(new THREE.MeshStandardMaterial({ color: 0xf8f1e1, roughness: 0.88 }));

      rowDefs.forEach((def) => {
        const rowGroup = new THREE.Group();
        rowGroup.position.set(0, 0, 0);
        const plateTex = track(makeCatalogLabelTexture(def.label, isDark));
        const plateMat = track(
          new THREE.MeshStandardMaterial({
            map: plateTex,
            roughness: 0.42,
            metalness: 0.14,
            emissive: new THREE.Color(0xe6be72),
            emissiveIntensity: 0,
          })
        );
        const part: CatalogPartRecord = {
          tab: def.tab,
          group: rowGroup,
          restLocalZ: 0,
          targetPull: 0,
          currentPull: 0,
          labelMats: [plateMat],
        };
        catalogParts.push(part);

        for (let col = 0; col < 6; col++) {
          const dx = -2.1 + col * 0.84;
          const dr = new THREE.Mesh(dGeo, shelfMat);
          dr.position.set(dx, def.y, d / 2 + 0.03);
          rowGroup.add(dr);
          registerCatalogMesh(dr, part);

          // Recessed wooden drawer side box & cream index card dividers visible when pulled open!
          const drawerBox = new THREE.Mesh(dBoxGeo, darkWoodMat);
          drawerBox.position.set(dx, def.y - 0.04, d / 2 - 0.44);
          rowGroup.add(drawerBox);
          for (let ci = 0; ci < 2; ci++) {
            const card = new THREE.Mesh(dCardGeo, indexStackMat);
            card.position.set(dx, def.y + 0.02, d / 2 - 0.18 - ci * 0.22);
            rowGroup.add(card);
          }

          const lbl = new THREE.Mesh(lGeo, labelCardMat);
          lbl.position.set(dx, def.y + 0.14, d / 2 + 0.08);
          rowGroup.add(lbl);
          registerCatalogMesh(lbl, part);

          const pull = new THREE.Mesh(pGeo, brassMat);
          pull.position.set(dx, def.y - 0.16, d / 2 + 0.09);
          rowGroup.add(pull);
          registerCatalogMesh(pull, part);
        }

        // Centered brass-rimmed cream category strip identifying each drawer row up close
        const rowPlate = new THREE.Mesh(rowPlateGeo, plateMat);
        rowPlate.position.set(0, def.y + 0.12, d / 2 + 0.115);
        rowGroup.add(rowPlate);
        registerCatalogMesh(rowPlate, part);

        // Generous row hit slab so gaps between drawer handles never miss-click
        const hitSlab = new THREE.Mesh(hitRowGeo, invisibleHitMat);
        hitSlab.position.set(0, def.y, d / 2 + 0.06);
        rowGroup.add(hitSlab);
        registerCatalogMesh(hitSlab, part);

        g.add(rowGroup);
      });

      // Small decorative stacked folio on left of cabinet top
      const folio = new THREE.Mesh(
        track(new THREE.BoxGeometry(1.55, 0.28, 1.18)),
        track(new THREE.MeshStandardMaterial({ color: clothPalette[0], roughness: 0.65 }))
      );
      folio.position.set(-1.72, h + 0.42, -0.08);
      folio.rotation.y = 0.12;
      folio.castShadow = true;
      g.add(folio);

      // Sleek flat wooden Vellum Plates Tray resting on top of the oak cabinet (top surface y = 4.93, base 4.65+0.28)
      const trayGroup = new THREE.Group();
      const trayY = h + 0.28; // sits flush atop the 0.28-thick top slab (no clipping/z-fighting)
      trayGroup.position.set(0.75, trayY, 0.02);

      const trayPlateTex = track(makeCatalogLabelTexture('TRACE PLATES', isDark));
      const trayPlateMat = track(
        new THREE.MeshStandardMaterial({
          map: trayPlateTex,
          roughness: 0.42,
          metalness: 0.14,
          emissive: new THREE.Color(0xe6be72),
          emissiveIntensity: 0,
        })
      );
      const vellumTex = track(makeVellumPlateTexture());
      const vellumMat = track(
        new THREE.MeshStandardMaterial({
          map: vellumTex,
          color: 0xfbf4e4,
          transparent: true,
          opacity: 0.78,
          roughness: 0.36,
          metalness: 0.02,
          side: THREE.DoubleSide,
          emissive: new THREE.Color(0xfff0cc),
          emissiveIntensity: isDark ? 0.16 : 0.04,
        })
      );

      const trayPart: CatalogPartRecord = {
        tab: 'plates',
        group: trayGroup,
        restLocalZ: 0.02,
        targetPull: 0,
        currentPull: 0,
        labelMats: [trayPlateMat],
      };
      catalogParts.push(trayPart);

      const tW = 2.68;
      const tD = 1.56;
      const trayBase = new THREE.Mesh(track(new THREE.BoxGeometry(tW, 0.16, tD)), darkWoodMat);
      trayBase.position.y = 0.08;
      trayBase.castShadow = true;
      trayBase.receiveShadow = true;
      trayGroup.add(trayBase);
      registerCatalogMesh(trayBase, trayPart);

      const wallThick = 0.12;
      const wallH = 0.32;
      const sideWallGeo = track(new THREE.BoxGeometry(wallThick, wallH, tD));
      [-tW / 2 + wallThick / 2, tW / 2 - wallThick / 2].forEach((wx) => {
        const sw = new THREE.Mesh(sideWallGeo, shelfMat);
        sw.position.set(wx, 0.16 + wallH / 2, 0);
        sw.castShadow = true;
        trayGroup.add(sw);
        registerCatalogMesh(sw, trayPart);
      });
      const backTrayWall = new THREE.Mesh(track(new THREE.BoxGeometry(tW - wallThick * 2, wallH + 0.1, wallThick)), shelfMat);
      backTrayWall.position.set(0, 0.16 + (wallH + 0.1) / 2, -tD / 2 + wallThick / 2);
      trayGroup.add(backTrayWall);
      registerCatalogMesh(backTrayWall, trayPart);
      const frontTrayWall = new THREE.Mesh(track(new THREE.BoxGeometry(tW - wallThick * 2, wallH * 0.85, wallThick)), shelfMat);
      frontTrayWall.position.set(0, 0.16 + (wallH * 0.85) / 2, tD / 2 - wallThick / 2);
      trayGroup.add(frontTrayWall);
      registerCatalogMesh(frontTrayWall, trayPart);

      const trayBadge = new THREE.Mesh(track(new THREE.BoxGeometry(1.56, 0.24, 0.05)), trayPlateMat);
      trayBadge.position.set(0, 0.28, tD / 2 + 0.025);
      trayGroup.add(trayBadge);
      registerCatalogMesh(trayBadge, trayPart);

      // Fanned translucent cream vellum occlusion plates standing inside the tray
      const plateSheetGeo = track(new THREE.PlaneGeometry(1.88, 1.32));
      for (let pi = 0; pi < 4; pi++) {
        const sheet = new THREE.Mesh(plateSheetGeo, vellumMat);
        sheet.position.set(-0.18 + pi * 0.13, 0.72 + pi * 0.02, -0.34 + pi * 0.2);
        sheet.rotation.x = -0.34 + pi * 0.07;
        sheet.rotation.y = -0.14 + pi * 0.09;
        trayGroup.add(sheet);
        registerCatalogMesh(sheet, trayPart);
      }

      const trayHit = new THREE.Mesh(track(new THREE.BoxGeometry(tW + 0.2, 1.5, tD + 0.2)), invisibleHitMat);
      trayHit.position.set(0, 0.78, 0);
      trayGroup.add(trayHit);
      registerCatalogMesh(trayHit, trayPart);

      g.add(trayGroup);

      scene.add(g);
      addColliderBox(cx, cz, 4.6, 4.2);
    };
    buildCardCatalog(-14.2, -4.2, 0.56);

    // 3b. Framed 3D Wall Calendar on West Wall (replacing relocated ARCHIVE I bay!)
    const calendarMeshesList: THREE.Object3D[] = [];
    {
      const calCanvas = document.createElement('canvas');
      calCanvas.width = 1024;
      calCanvas.height = 768;
      const calCtx = calCanvas.getContext('2d')!;
      drawWallCalendarCanvas(calCtx, calCanvas.width, calCanvas.height, eventsRef.current, resolvedTheme, themePack);

      const calTex = track(new THREE.CanvasTexture(calCanvas));
      calTex.colorSpace = THREE.SRGBColorSpace;
      calTex.anisotropy = 8;
      wallCalendarCanvasRef.current = { canvas: calCanvas, ctx: calCtx, tex: calTex };

      const calW = 7.2;
      const calH = 5.4; // exact 4:3 matching 1024x768 canvas
      const calFramePad = 0.34;
      const calGroup = new THREE.Group();
      calGroup.position.set(-roomHalfW + 0.35, 10.2, -6.0);
      calGroup.rotation.y = Math.PI / 2;

      // Recessed walnut backing panel + 4 perimeter frame rails
      const backing = new THREE.Mesh(track(new THREE.BoxGeometry(calW + calFramePad * 2, calH + calFramePad * 2, 0.24)), darkWoodMat);
      backing.castShadow = true;
      backing.receiveShadow = true;
      calGroup.add(backing);
      calendarMeshesList.push(backing);

      const hRailGeo = track(new THREE.BoxGeometry(calW + calFramePad * 2 + 0.14, calFramePad, 0.34));
      const vRailGeo = track(new THREE.BoxGeometry(calFramePad, calH + calFramePad * 0.2, 0.34));
      [-1, 1].forEach((dir) => {
        const hr = new THREE.Mesh(hRailGeo, darkWoodMat);
        hr.position.set(0, dir * (calH / 2 + calFramePad / 2), 0.14);
        hr.castShadow = true;
        calGroup.add(hr);
        calendarMeshesList.push(hr);

        const vr = new THREE.Mesh(vRailGeo, darkWoodMat);
        vr.position.set(dir * (calW / 2 + calFramePad / 2), 0, 0.14);
        vr.castShadow = true;
        calGroup.add(vr);
        calendarMeshesList.push(vr);
      });

      // Live canvas calendar face (subtle emissive fill in dark mode so picture rail light glows softly with zero extra PointLights!)
      const calFaceMat = track(
        new THREE.MeshStandardMaterial({
          map: calTex,
          emissiveMap: calTex,
          emissive: new THREE.Color(isDark ? 0xffe4bc : 0x000000),
          emissiveIntensity: isDark ? 0.36 : 0,
          roughness: 0.78,
          metalness: 0,
        })
      );
      const calFace = new THREE.Mesh(track(new THREE.PlaneGeometry(calW, calH)), calFaceMat);
      calFace.position.z = 0.14;
      calGroup.add(calFace);
      calendarMeshesList.push(calFace);

      // Brass corner pins (non-shadow-casting)
      const pinGeo = track(new THREE.CylinderGeometry(0.085, 0.085, 0.08, 12));
      pinGeo.rotateX(Math.PI / 2);
      [
        [-calW / 2 - calFramePad / 2, calH / 2 + calFramePad / 2],
        [calW / 2 + calFramePad / 2, calH / 2 + calFramePad / 2],
        [-calW / 2 - calFramePad / 2, -calH / 2 - calFramePad / 2],
        [calW / 2 + calFramePad / 2, -calH / 2 - calFramePad / 2],
      ].forEach(([px, py]) => {
        const pin = new THREE.Mesh(pinGeo, brassMat);
        pin.position.set(px, py, 0.32);
        pin.castShadow = false;
        calGroup.add(pin);
        calendarMeshesList.push(pin);
      });

      // Non-shadow-casting brass picture rail light bar above frame (ZERO extra PointLights!)
      const barY = calH / 2 + calFramePad + 0.44;
      const bracketGeo = track(new THREE.BoxGeometry(0.14, 0.14, 0.92));
      [-1.5, 1.5].forEach((bx) => {
        const br = new THREE.Mesh(bracketGeo, brassMat);
        br.position.set(bx, barY, 0.46);
        br.castShadow = false;
        calGroup.add(br);
        const mount = new THREE.Mesh(track(new THREE.BoxGeometry(0.32, 0.32, 0.12)), brassMat);
        mount.position.set(bx, barY, 0.08);
        mount.castShadow = false;
        calGroup.add(mount);
      });
      const lightTube = new THREE.Mesh(track(new THREE.CylinderGeometry(0.13, 0.13, 4.4, 14)), brassMat);
      lightTube.rotation.z = Math.PI / 2;
      lightTube.position.set(0, barY, 0.92);
      lightTube.castShadow = false;
      calGroup.add(lightTube);
      const diffuser = new THREE.Mesh(track(new THREE.BoxGeometry(3.9, 0.08, 0.12)), lampGlassMat);
      diffuser.position.set(0, barY - 0.11, 0.92);
      diffuser.castShadow = false;
      calGroup.add(diffuser);

      // Subtle brass plaque tag below frame
      const calTag = new THREE.Mesh(track(new THREE.BoxGeometry(1.5, 0.24, 0.08)), brassMat);
      calTag.position.set(0, -calH / 2 - calFramePad - 0.04, 0.22);
      calTag.castShadow = false;
      calGroup.add(calTag);
      calendarMeshesList.push(calTag);

      scene.add(calGroup);
    }
    setWallCalendarBuiltTick((t) => t + 1);

    // 4. Spinning Tilted Antique Globe on Brass Stand
    let spinningGlobe: THREE.Mesh | null = null;
    {
      const gx = -9.0;
      const gz = -0.6;
      const gg = new THREE.Group();
      gg.position.set(gx, 0, gz);

      // Turned mahogany tripod base
      const plinth = new THREE.Mesh(track(new THREE.CylinderGeometry(0.45, 0.65, 0.35, 16)), darkWoodMat);
      plinth.position.y = 1.55;
      gg.add(plinth);
      const col = new THREE.Mesh(track(new THREE.CylinderGeometry(0.18, 0.28, 2.2, 14)), darkWoodMat);
      col.position.y = 2.4;
      col.castShadow = true;
      gg.add(col);
      for (let i = 0; i < 3; i++) {
        const ang = (i / 3) * Math.PI * 2;
        const foot = new THREE.Mesh(track(new THREE.BoxGeometry(0.24, 0.28, 1.35)), darkWoodMat);
        foot.position.set(Math.sin(ang) * 0.58, 0.72, Math.cos(ang) * 0.58);
        foot.rotation.y = ang;
        foot.rotation.x = 0.58;
        foot.castShadow = true;
        gg.add(foot);
      }

      // Horizon ring + tilted meridian arc
      const horizon = new THREE.Mesh(track(new THREE.TorusGeometry(1.52, 0.11, 8, 32)), brassMat);
      horizon.rotation.x = Math.PI / 2;
      horizon.position.y = 4.6;
      gg.add(horizon);
      const meridian = new THREE.Mesh(track(new THREE.TorusGeometry(1.42, 0.08, 8, 32)), brassMat);
      meridian.position.y = 4.6;
      meridian.rotation.z = 0.41; // 23.5 deg axial tilt
      gg.add(meridian);

      const sphere = new THREE.Mesh(
        track(new THREE.SphereGeometry(1.26, 28, 22)),
        track(new THREE.MeshStandardMaterial({ map: globeTex, roughness: 0.45, metalness: 0.08 }))
      );
      sphere.position.y = 4.6;
      sphere.rotation.z = 0.41;
      sphere.castShadow = true;
      gg.add(sphere);
      spinningGlobe = sphere;

      scene.add(gg);
      addColliderBox(gx, gz, 2.6, 2.6);
    }

    // 5. Tall Potted Library Plants (Terracotta/Ceramic Planters + Layered Organic Leaves)
    const leafShape = new THREE.Shape();
    leafShape.moveTo(0, 0);
    leafShape.quadraticCurveTo(0.46, 0.38, 0.36, 1.05);
    leafShape.quadraticCurveTo(0.14, 1.35, 0, 1.52);
    leafShape.quadraticCurveTo(-0.14, 1.35, -0.36, 1.05);
    leafShape.quadraticCurveTo(-0.46, 0.38, 0, 0);
    const leafGeo = track(new THREE.ShapeGeometry(leafShape, 10));

    const addPottedPlant = (px: number, pz: number, scale = 1.0, seed = 1) => {
      const g = new THREE.Group();
      g.position.set(px, 0, pz);
      g.scale.setScalar(scale);

      const pot = new THREE.Mesh(track(new THREE.CylinderGeometry(1.05, 0.72, 2.1, 16)), seed % 2 === 0 ? terracottaMat : darkWoodMat);
      pot.position.y = 1.05;
      pot.castShadow = true;
      pot.receiveShadow = true;
      g.add(pot);
      const rim = new THREE.Mesh(track(new THREE.CylinderGeometry(1.16, 1.12, 0.28, 16)), seed % 2 === 0 ? terracottaMat : brassMat);
      rim.position.y = 2.08;
      g.add(rim);
      const soil = new THREE.Mesh(track(new THREE.CircleGeometry(0.98, 14)), soilMat);
      soil.rotation.x = -Math.PI / 2;
      soil.position.y = 2.18;
      g.add(soil);

      const stemMat = track(new THREE.MeshStandardMaterial({ color: 0x3b3523, roughness: 0.9 }));
      for (let i = 0; i < 3; i++) {
        const trunk = new THREE.Mesh(track(new THREE.CylinderGeometry(0.06, 0.1, 2.6 + i * 0.6, 8)), stemMat);
        trunk.position.set((i - 1) * 0.16, 3.2 + i * 0.25, (i % 2 === 0 ? 1 : -1) * 0.12);
        trunk.rotation.z = (i - 1) * 0.14;
        g.add(trunk);
      }

      for (let i = 0; i < 20; i++) {
        const tier = Math.floor(i / 7);
        const ang = (i / 7) * Math.PI * 2 + tier * 0.8 + seed;
        const leaf = new THREE.Mesh(leafGeo, leafMat);
        leaf.position.set(
          Math.cos(ang) * (0.2 + tier * 0.08),
          3.1 + tier * 1.15 + hash2d(i, seed) * 0.45,
          Math.sin(ang) * (0.2 + tier * 0.08)
        );
        leaf.rotation.order = 'YXZ';
        leaf.rotation.y = -ang + Math.PI / 2;
        leaf.rotation.x = 0.48 + (2 - tier) * 0.34;
        leaf.scale.setScalar(0.88 + hash2d(seed, i) * 0.42);
        leaf.castShadow = true;
        g.add(leaf);
      }

      scene.add(g);
      addColliderBox(px, pz, 2.1 * scale, 2.1 * scale);
    };

    // Flanking the curved alcove in front of the glowing arched chamfer windows!
    addPottedPlant(-(chamferStart + 1.8), chamferZEnd + 1.2, 1.15, 1);
    addPottedPlant(chamferStart + 1.8, chamferZEnd + 1.2, 1.15, 2);
    // Framing the side wings & entrance doors
    addPottedPlant(-roomHalfW + 5.2, 23.0, 1.05, 3);
    addPottedPlant(roomHalfW - 5.2, 23.0, 1.05, 4);

    // =========================================================================
    // Reserve Oak Bookshelves along Left & Right Wings (for future folders!)
    // =========================================================================
    const reserveHitMeshes = new Map<THREE.Object3D, { bayName: string; suggested: string }>();
    const reservePlaqueMats = new Map<string, THREE.MeshStandardMaterial>();
    const bayMapInfo = new Map<string, { pos: THREE.Vector3; target: THREE.Vector3 }>();

    const takenNames = new Set<string>([
      ...vaultFolders.map((f) => f.trim().toLowerCase()),
      ...bayData.bays.map(([b]) => b.trim().toLowerCase()),
    ]);
    const reserveSpecs: Array<{
      id: string;
      plaque: string;
      baseSuggest: string;
      side?: -1 | 1;
      customX?: number;
      z: number;
      rotY?: number;
      width?: number;
      depth?: number;
    }> = [
      // ARCHIVE I relocated cleanly to South wall West flank so West wall hosts the Framed Wall Calendar!
      { id: 'reserve-0', plaque: 'ARCHIVE I', baseSuggest: 'Archive', customX: -23.8, z: 35.4, rotY: Math.PI, width: 8.0, depth: 2.8 },
      { id: 'reserve-1', plaque: 'REFERENCE', baseSuggest: 'Reference', side: 1, z: -6.0, width: 8.0, depth: 2.6 },
      { id: 'reserve-2', plaque: 'WING II', baseSuggest: 'Reading Room', side: -1, z: 13.5, width: 8.0, depth: 2.6 },
      { id: 'reserve-3', plaque: 'FUTURE SHELF', baseSuggest: 'Research', side: 1, z: 13.5, width: 8.0, depth: 2.6 },
    ];

    reserveSpecs.forEach((spec, idx) => {
      const suggested = makeUniqueSuggestion(spec.baseSuggest, takenNames);
      takenNames.add(suggested.toLowerCase());

      const rW = spec.width ?? 8.0;
      const rH = 15.6;
      const rD = spec.depth ?? 2.6;
      const rotY = spec.rotY ?? (spec.side === -1 ? Math.PI / 2 : -Math.PI / 2);
      const rx = spec.customX !== undefined ? spec.customX : (spec.side ?? 1) * (roomHalfW - rD / 2 - 0.15);
      const rz = spec.z;

      const rg = new THREE.Group();
      rg.position.set(rx, 0, rz);
      rg.rotation.y = rotY;
      scene.add(rg);

      const pullDir = new THREE.Vector3(Math.sin(rotY), 0, Math.cos(rotY)).normalize();
      const center = new THREE.Vector3(rx, 7.6, rz);
      const stand = center.clone().addScaledVector(pullDir, 12.2);
      stand.y = WALK_EYE_HEIGHT + 0.6;
      bayMapInfo.set(spec.plaque, { pos: stand, target: center });

      const registerReserve = (m: THREE.Object3D) => {
        reserveHitMeshes.set(m, { bayName: spec.plaque, suggested });
      };

      const sideGeo = track(new THREE.BoxGeometry(0.45, rH, rD));
      [-rW / 2, rW / 2].forEach((sx) => {
        const s = new THREE.Mesh(sideGeo, darkWoodMat);
        s.position.set(sx, rH / 2, 0);
        s.castShadow = true;
        s.receiveShadow = true;
        rg.add(s);
        registerReserve(s);
      });
      const back = new THREE.Mesh(track(new THREE.BoxGeometry(rW, rH, 0.25)), darkWoodMat);
      back.position.set(0, rH / 2, -rD / 2 + 0.13);
      back.receiveShadow = true;
      rg.add(back);
      registerReserve(back);

      const crown = new THREE.Mesh(track(new THREE.BoxGeometry(rW + 0.9, 0.68, rD + 0.7)), darkWoodMat);
      crown.position.set(0, rH + 0.16, 0.24);
      crown.castShadow = true;
      rg.add(crown);
      registerReserve(crown);

      const plinth = new THREE.Mesh(track(new THREE.BoxGeometry(rW + 0.5, 1.5, rD + 0.2)), darkWoodMat);
      plinth.position.set(0, 0.75, 0.08);
      plinth.castShadow = true;
      rg.add(plinth);
      registerReserve(plinth);

      // Brass plaque labeling reserve bay
      const pTex = track(makePlaqueTexture(spec.plaque, isDark, true));
      const plaqueMat = track(
        new THREE.MeshStandardMaterial({
          map: pTex,
          roughness: 0.34,
          metalness: 0.48,
          emissive: new THREE.Color(0xd9b574),
          emissiveIntensity: 0,
        })
      );
      reservePlaqueMats.set(spec.plaque, plaqueMat);
      const plaque = new THREE.Mesh(track(new THREE.BoxGeometry(5.8, 0.98, 0.16)), plaqueMat);
      plaque.position.set(0, rH + 0.85, rD / 2 - 0.1);
      rg.add(plaque);
      registerReserve(plaque);

      // Brass ladder rail
      const rBar = new THREE.Mesh(track(new THREE.CylinderGeometry(0.05, 0.05, rW + 0.8, 8)), brassMat);
      rBar.rotation.z = Math.PI / 2;
      rBar.position.set(0, rH - 0.5, rD / 2 + 0.36);
      rg.add(rBar);

      // 4 interior shelves with tasteful decorative placeholders (stacked books, bookends, bronze bust, mini globe)
      for (let r = 0; r < 4; r++) {
        const sy = 1.5 + r * 3.5;
        const plank = new THREE.Mesh(track(new THREE.BoxGeometry(rW - 0.3, 0.3, rD - 0.14)), shelfMat);
        plank.position.set(0, sy, 0.04);
        plank.castShadow = true;
        plank.receiveShadow = true;
        rg.add(plank);
        registerReserve(plank);

        const trim = new THREE.Mesh(track(new THREE.BoxGeometry(rW - 0.3, 0.08, 0.08)), brassMat);
        trim.position.set(0, sy, rD / 2 - 0.01);
        rg.add(trim);

        if (r === 1 && idx % 2 === 0) {
          // Bronze bust placeholder on small plinth
          const bustPed = new THREE.Mesh(track(new THREE.BoxGeometry(1.1, 0.35, 1.0)), darkWoodMat);
          bustPed.position.set(0, sy + 0.32, 0.1);
          rg.add(bustPed);
          const shoulders = new THREE.Mesh(track(new THREE.CylinderGeometry(0.45, 0.65, 0.72, 12)), bronzeMat);
          shoulders.position.set(0, sy + 0.82, 0.1);
          shoulders.castShadow = true;
          rg.add(shoulders);
          const head = new THREE.Mesh(track(new THREE.SphereGeometry(0.4, 14, 12)), bronzeMat);
          head.position.set(0, sy + 1.5, 0.1);
          head.castShadow = true;
          rg.add(head);
        } else if (r === 1 && idx % 2 === 1) {
          // Mini antique globe
          const mgBase = new THREE.Mesh(track(new THREE.CylinderGeometry(0.32, 0.44, 0.32, 12)), brassMat);
          mgBase.position.set(0, sy + 0.32, 0.1);
          rg.add(mgBase);
          const mgOrb = new THREE.Mesh(
            track(new THREE.SphereGeometry(0.68, 16, 14)),
            track(new THREE.MeshStandardMaterial({ map: globeTex, roughness: 0.45 }))
          );
          mgOrb.position.set(0, sy + 1.18, 0.1);
          rg.add(mgOrb);
        }

        // Small tasteful horizontal stack of placeholder cloth volumes + brass bookend
        if (r === 0 || r === 2) {
          const sx = r === 0 ? -1.9 : 1.7;
          for (let b = 0; b < 3; b++) {
            const bk = new THREE.Mesh(
              track(new THREE.BoxGeometry(1.65 - b * 0.16, 0.28, 1.25 - b * 0.08)),
              track(new THREE.MeshStandardMaterial({ color: clothPalette[(idx + r + b) % clothPalette.length], roughness: 0.65, bumpMap: clothBump, bumpScale: 0.025 }))
            );
            bk.position.set(sx, sy + 0.29 + b * 0.28, 0.14);
            bk.rotation.y = (b - 1) * 0.12;
            bk.castShadow = true;
            rg.add(bk);
          }
        }
        // Pair of standing placeholder books & brass L-bookend on top shelf
        if (r === 3) {
          for (let b = 0; b < 4; b++) {
            const bk = new THREE.Mesh(
              track(new THREE.BoxGeometry(0.54, 2.0 + (b % 2) * 0.35, 1.45)),
              track(new THREE.MeshStandardMaterial({ color: clothPalette[(idx + b * 2) % clothPalette.length], roughness: 0.65, bumpMap: clothBump, bumpScale: 0.025 }))
            );
            bk.position.set(-2.5 + b * 0.62, sy + 0.15 + (2.0 + (b % 2) * 0.35) / 2, 0.18);
            bk.castShadow = true;
            rg.add(bk);
          }
          const endStop = new THREE.Mesh(track(new THREE.BoxGeometry(0.14, 1.25, 1.2)), brassMat);
          endStop.position.set(-0.2, sy + 0.78, 0.18);
          rg.add(endStop);
        }
      }

      const isEastWest = Math.abs(Math.cos(rotY)) > 0.5;
      addColliderBox(rx, rz, (isEastWest ? rW : rD) + 0.4, (isEastWest ? rD : rW) + 0.4);
    });

    // =========================================================================
    // Curved Vault Bookcase Alcove (Dynamic Pagination + Rolling Ladder)
    // =========================================================================
    const maxChord = chamferStart * 2 - 4.0;
    const desiredSpacing = bayWidth + 1.15;
    const arcSpanLen = Math.max(desiredSpacing, (bayCount - 1) * desiredSpacing);
    const arcRadius = Math.max(30, arcSpanLen * 1.15);
    const angleSpan = bayCount <= 1 ? 0 : Math.min(Math.PI * 0.44, arcSpanLen / arcRadius);
    const chord = bayCount <= 1 ? 0 : 2 * arcRadius * Math.sin(angleSpan / 2);
    const chordScale = chord > maxChord && chord > 0 ? maxChord / chord : 1;

    const defaultPos = new THREE.Vector3(0, 7.6, Math.min(frontZ - 3.6, 30.8 + extraW * 0.25));
    const defaultTarget = new THREE.Vector3(0, 7.0, -8.0);
    const defAngles = yawPitchFromLook(defaultPos, defaultTarget);
    defaultCamRef.current = { pos: defaultPos, yaw: defAngles.yaw, pitch: defAngles.pitch };

    camera.position.copy(defaultPos);
    camera.rotation.set(defAngles.pitch, defAngles.yaw, 0, 'YXZ');
    fpStateRef.current = {
      yaw: defAngles.yaw,
      pitch: defAngles.pitch,
      targetYaw: defAngles.yaw,
      targetPitch: defAngles.pitch,
      velX: 0,
      velZ: 0,
      bobPhase: 0,
      bobAmp: 0,
      targetEyeY: defaultPos.y,
      keepElevated: true,
    };

    const records: BookMeshRecord[] = [];
    const recordById = new Map<string, BookMeshRecord>();
    const meshToId = new Map<THREE.Object3D, string>();
    const bayHitMeshes = new Map<THREE.Object3D, string>();
    const builtItems: LibraryItemRef[] = [];

    // Shared cover materials & attachment/ribbon geometries (keeps VRAM & draw state low as vault grows)
    const sharedCoverMats = new Map<string, THREE.MeshStandardMaterial>();
    const getCoverMat = (hex: string, isFile: boolean) => {
      const key = `${isFile ? 'f' : 'n'}:${hex}`;
      let mat = sharedCoverMats.get(key);
      if (!mat) {
        mat = track(
          new THREE.MeshStandardMaterial({
            color: new THREE.Color(hex),
            bumpMap: clothBump,
            bumpScale: 0.024,
            roughness: isFile ? 0.78 : 0.6,
            metalness: isFile ? 0.04 : 0.06,
            transparent: true,
            opacity: 1,
          })
        );
        sharedCoverMats.set(key, mat);
      }
      return mat;
    };
    const fileRingGeo = track(new THREE.TorusGeometry(0.16, 0.032, 8, 16));
    const fileRimGeo = track(new THREE.BoxGeometry(1.15, 0.06, 2.11));
    const kanbanRibGeo = track(new THREE.BoxGeometry(0.14, 0.56, 0.04));
    const kanbanRibMat = track(new THREE.MeshBasicMaterial({ color: accentHex }));
    const accentStrShared = `#${accentHex.toString(16).padStart(6, '0')}`;

    bayData.bays.forEach(([bayName, shelvesMap], bayIdx) => {
      const shelves = Array.from(shelvesMap.entries());
      const interiorWidth = bayWidth - 1.15;
      const visualShelves: Array<{ label: string; entries: BayShelfEntry[] }> = [];

      // Dynamically paginate shelves by cumulative book width so books NEVER overflow bay walls!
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
          const estW = (isFile ? 1.12 : 0.74 + entry.lengthScore * 0.44) + (isFile ? 0.24 : 0.13);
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
      const bayHeight = baseHeight + numRows * shelfGap + 1.3;

      const bayGroup = new THREE.Group();
      const t = bayCount === 1 ? 0 : bayIdx / (bayCount - 1) - 0.5;
      const angle = t * angleSpan;
      const cx = Math.sin(angle) * arcRadius * chordScale;
      const cz = -Math.cos(angle) * arcRadius * 0.52 + arcRadius * 0.52 + (backZ + 6.2);
      bayGroup.position.set(cx, 0, cz);
      bayGroup.rotation.y = -angle * 0.72;
      scene.add(bayGroup);

      const bayYaw = -angle * 0.72;
      const pullDir = new THREE.Vector3(Math.sin(bayYaw), 0, Math.cos(bayYaw)).normalize();

      // VR eye-level walk-up viewpoint directly facing this bookcase bay
      const bayCenter = new THREE.Vector3(cx, Math.min(10.0, bayHeight * 0.54), cz);
      const standPoint = bayCenter.clone().addScaledVector(pullDir, Math.max(11.4, bayHeight * 0.85));
      standPoint.y = Math.min(8.6, Math.max(WALK_EYE_HEIGHT, bayHeight * 0.48));
      bayMapInfo.set(bayName, { pos: standPoint, target: bayCenter });

      // Add tight collider for this bookcase bay
      addColliderBox(cx, cz, bayWidth * 0.92, bayDepth + 1.0);

      const registerBayMesh = (m: THREE.Object3D) => {
        bayHitMeshes.set(m, bayName);
      };

      const sideGeo = track(new THREE.BoxGeometry(0.46, bayHeight, bayDepth));
      const leftSide = new THREE.Mesh(sideGeo, darkWoodMat);
      leftSide.position.set(-bayWidth / 2, bayHeight / 2, 0);
      leftSide.castShadow = true;
      leftSide.receiveShadow = true;
      bayGroup.add(leftSide);
      registerBayMesh(leftSide);

      const rightSide = new THREE.Mesh(sideGeo, darkWoodMat);
      rightSide.position.set(bayWidth / 2, bayHeight / 2, 0);
      rightSide.castShadow = true;
      rightSide.receiveShadow = true;
      bayGroup.add(rightSide);
      registerBayMesh(rightSide);

      const backMesh = new THREE.Mesh(track(new THREE.BoxGeometry(bayWidth, bayHeight, 0.28)), darkWoodMat);
      backMesh.position.set(0, bayHeight / 2, -bayDepth / 2 + 0.14);
      backMesh.receiveShadow = true;
      bayGroup.add(backMesh);
      registerBayMesh(backMesh);

      const crown = new THREE.Mesh(track(new THREE.BoxGeometry(bayWidth + 1.0, 0.72, bayDepth + 0.72)), darkWoodMat);
      crown.position.set(0, bayHeight + 0.2, 0.26);
      crown.castShadow = true;
      crown.receiveShadow = true;
      bayGroup.add(crown);
      registerBayMesh(crown);

      const base = new THREE.Mesh(track(new THREE.BoxGeometry(bayWidth + 0.62, baseHeight, bayDepth + 0.24)), darkWoodMat);
      base.position.set(0, baseHeight / 2, 0.1);
      base.castShadow = true;
      base.receiveShadow = true;
      bayGroup.add(base);
      registerBayMesh(base);

      // Mounted Brass Library Ladder Rail along top front edge
      const railBar = new THREE.Mesh(track(new THREE.CylinderGeometry(0.06, 0.06, bayWidth + 0.9, 8)), brassMat);
      railBar.rotation.z = Math.PI / 2;
      railBar.position.set(0, bayHeight - 0.62, bayDepth / 2 + 0.42);
      bayGroup.add(railBar);

      // Wooden Rolling Library Ladder resting cleanly near right rail so left-aligned books stay visible
      if (bayIdx === 0 && bayCount >= 2) {
        const ladH = bayHeight - 0.3;
        const ladLeft = bayWidth / 2 - 1.85;
        const ladRight = bayWidth / 2 - 0.6;
        const ladCenter = (ladLeft + ladRight) / 2;
        const lGeo = track(new THREE.BoxGeometry(0.18, ladH, 0.26));
        [ladLeft, ladRight].forEach((lx) => {
          const rail = new THREE.Mesh(lGeo, shelfMat);
          rail.position.set(lx, ladH / 2, bayDepth / 2 + 1.18);
          rail.rotation.x = -0.14;
          rail.castShadow = true;
          bayGroup.add(rail);
        });
        const rungGeo = track(new THREE.BoxGeometry(ladRight - ladLeft, 0.11, 0.2));
        for (let ry = 1.5; ry < ladH - 1.1; ry += 1.55) {
          const rung = new THREE.Mesh(rungGeo, shelfMat);
          const frac = ry / ladH;
          rung.position.set(ladCenter, ry, bayDepth / 2 + 1.18 - (frac - 0.5) * 0.14 * ladH);
          rung.castShadow = true;
          bayGroup.add(rung);
        }
        // Top brass hooks
        [ladLeft, ladRight].forEach((lx) => {
          const hook = new THREE.Mesh(track(new THREE.TorusGeometry(0.16, 0.04, 8, 12)), brassMat);
          hook.rotation.y = Math.PI / 2;
          hook.position.set(lx, bayHeight - 0.62, bayDepth / 2 + 0.42);
          bayGroup.add(hook);
        });
      }

      // Mounted Brass Section Plaque
      const plaqueTex = track(makePlaqueTexture(bayName, isDark, false));
      const plaque = new THREE.Mesh(
        track(new THREE.BoxGeometry(6.3, 1.06, 0.16)),
        track(new THREE.MeshStandardMaterial({ map: plaqueTex, roughness: 0.3, metalness: 0.5 }))
      );
      plaque.position.set(0, bayHeight + 0.92, bayDepth / 2 - 0.08);
      plaque.castShadow = true;
      bayGroup.add(plaque);
      registerBayMesh(plaque);

      // Horizontal shelves + tactile leather/cloth books
      const plankGeo = track(new THREE.BoxGeometry(bayWidth - 0.3, 0.32, bayDepth - 0.12));
      const trimGeo = track(new THREE.BoxGeometry(bayWidth - 0.3, 0.08, 0.08));

      for (let r = 0; r < numRows; r++) {
        const shelfY = baseHeight + r * shelfGap;
        const plank = new THREE.Mesh(plankGeo, shelfMat);
        plank.position.set(0, shelfY, 0.05);
        plank.castShadow = true;
        plank.receiveShadow = true;
        bayGroup.add(plank);
        registerBayMesh(plank);

        const trim = new THREE.Mesh(trimGeo, brassMat);
        trim.position.set(0, shelfY, bayDepth / 2 - 0.01);
        bayGroup.add(trim);

        const rowFromTop = numRows - 1 - r;
        const shelfData = visualShelves[rowFromTop];
        if (!shelfData || shelfData.entries.length === 0) continue;

        let cursorX = -bayWidth / 2 + 0.78;
        shelfData.entries.forEach((entry, entryIdx) => {
          const isFile = entry.kind === 'file';
          const colorHex = isFile
            ? isDark ? '#c2b9a7' : '#ddd4c3'
            : clothPalette[(bayIdx * 3 + entryIdx) % clothPalette.length];

          const bookW = isFile ? 1.12 : 0.74 + entry.lengthScore * 0.44;
          const bookH = isFile ? 2.42 : entry.isKanban ? 3.38 : 2.82 + (entryIdx % 3) * 0.22;
          const bookD = isFile ? 2.08 : 2.25;

          const bookGroup = new THREE.Group();
          const xPos = cursorX + bookW / 2;
          const yPos = shelfY + 0.16 + bookH / 2;
          const zRest = 0.26;
          bookGroup.position.set(xPos, yPos, zRest);

          if (entryIdx === shelfData.entries.length - 1 && shelfData.entries.length < 6 && !isFile) {
            bookGroup.rotation.z = -0.09;
            bookGroup.position.x += 0.14;
          }

          const noteCourseId = entry.noteId ? notes.find((n) => n.id === entry.noteId)?.courseId : undefined;
          const hasDueCards = Boolean(noteCourseId && dueCourseIds.includes(noteCourseId));
          const hasExamSoon = Boolean(noteCourseId && examSoonCourseIds.includes(noteCourseId));

          const spineTex = track(makeSpineTexture(entry.label, colorHex, entry.isKanban, isFile, accentStrShared));
          const spineMat = track(
            new THREE.MeshStandardMaterial({
              map: spineTex,
              bumpMap: clothBump,
              bumpScale: isFile ? 0.022 : 0.036,
              roughness: isFile ? 0.72 : 0.48,
              metalness: isFile ? 0.04 : 0.1,
              emissive: new THREE.Color(hasExamSoon ? '#d98a2b' : isFile ? '#8a7e68' : colorHex),
              emissiveIntensity: hasExamSoon
                ? isDark ? 0.28 : 0.12
                : isDark ? (isFile ? 0.04 : 0.08) : 0.015,
              transparent: true,
              opacity: 1,
            })
          );
          const coverMat = getCoverMat(colorHex, isFile);

          const boxGeo = track(new THREE.BoxGeometry(bookW, bookH, bookD));
          const topFaceMat = isFile ? coverMat : pageMat;
          const bookMesh = new THREE.Mesh(boxGeo, [coverMat, coverMat, topFaceMat, coverMat, spineMat, coverMat]);
          bookMesh.castShadow = true;
          bookMesh.receiveShadow = true;
          bookGroup.add(bookMesh);

          if (isFile) {
            // Protruding brass finger-pull ring so archival attachment boxes stand out at a glance!
            const ring = new THREE.Mesh(fileRingGeo, brassMat);
            ring.position.set(0, -bookH * 0.38, bookD / 2 + 0.02);
            bookGroup.add(ring);
            const rimTop = new THREE.Mesh(fileRimGeo, brassMat);
            rimTop.position.set(0, bookH / 2 - 0.02, 0);
            bookGroup.add(rimTop);
          }

          if (entry.isKanban) {
            const rib = new THREE.Mesh(kanbanRibGeo, kanbanRibMat);
            rib.position.set(0, -bookH / 2 + 0.05, bookD / 2 + 0.03);
            bookGroup.add(rib);
          }

          if (hasDueCards && !isFile) {
            const bmGeo = track(new THREE.BoxGeometry(0.055, bookH * 0.34, 0.03));
            const bmMat = track(
              new THREE.MeshStandardMaterial({
                color: 0xd9a441,
                emissive: 0xb88424,
                emissiveIntensity: isDark ? 0.45 : 0.18,
                roughness: 0.4,
                metalness: 0.35,
              })
            );
            const bm = new THREE.Mesh(bmGeo, bmMat);
            bm.position.set(0, bookH * 0.32, bookD / 2 + 0.035);
            bookGroup.add(bm);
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

          cursorX += bookW + (isFile ? 0.24 : 0.13);
        });
      }
    });

    bayCamMapRef.current = bayMapInfo;
    const itemMap = new Map<string, LibraryItemRef>();
    builtItems.forEach((it) => itemMap.set(it.id, it));
    itemMapRef.current = itemMap;
    onItemsBuiltRef.current(
      builtItems,
      bayData.bays.map(([name]) => name)
    );

    // Graceful 3D silk-thread wikilink arcs offset along averaged bay normal so threads NEVER clip outer bays!
    const linkLines: Array<{ source: string; target: string; line: THREE.Line; mat: THREE.LineBasicMaterial }> = [];
    for (const l of bayData.links) {
      const a = recordById.get(l.source);
      const b = recordById.get(l.target);
      if (!a || !b) continue;
      const start = a.item.worldPos.clone().addScaledVector(a.item.pullDir, 1.45);
      const end = b.item.worldPos.clone().addScaledVector(b.item.pullDir, 1.45);
      const avgDir = a.item.pullDir.clone().add(b.item.pullDir);
      if (avgDir.lengthSq() < 0.001) avgDir.set(0, 0, 1);
      avgDir.normalize();
      const mid = start.clone().lerp(end, 0.5);
      const dist = start.distanceTo(end);
      mid.addScaledVector(avgDir, Math.min(7.8, 2.2 + dist * 0.2));
      mid.y += Math.min(3.8, 1.0 + dist * 0.08);
      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const pts = curve.getPoints(28);
      const geo = track(new THREE.BufferGeometry().setFromPoints(pts));
      const mat = track(
        new THREE.LineBasicMaterial({
          color: accentHex,
          transparent: true,
          opacity: isDark ? 0.48 : 0.52,
        })
      );
      const line = new THREE.Line(geo, mat);
      scene.add(line);
      linkLines.push({ source: l.source, target: l.target, line, mat });
    }

    // Subtle concentric brass/terracotta target ring shown when clicking to walk on the floor
    const ringMat = track(
      new THREE.MeshBasicMaterial({
        color: accentHex,
        transparent: true,
        opacity: 0,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    const targetRing = new THREE.Mesh(track(new THREE.RingGeometry(0.45, 0.72, 32)), ringMat);
    targetRing.rotation.x = -Math.PI / 2;
    targetRing.position.set(0, 0.14, 0);
    scene.add(targetRing);
    let ringStartTime = -1;

    // Collision clamp pushing player smoothly outside room walls, chamfers & solid furniture
    const clampWalkPosition = (x: number, z: number): { x: number; z: number } => {
      let nx = Math.max(-roomHalfW + PLAYER_RADIUS + 0.6, Math.min(roomHalfW - PLAYER_RADIUS - 0.6, x));
      let nz = Math.max(backZ + PLAYER_RADIUS + 2.5, Math.min(frontZ - PLAYER_RADIUS - 1.4, z));

      // Keep clear of 45-degree chamfer corner walls
      const cornerSumLimit = chamferStart + Math.abs(backZ) - 1.8;
      if (Math.abs(nx) + Math.max(0, -nz) > cornerSumLimit) {
        const excess = (Math.abs(nx) + Math.max(0, -nz) - cornerSumLimit) * 0.5;
        if (nx > 0) nx -= excess;
        else nx += excess;
        if (nz < 0) nz += excess;
      }

      // Slide cleanly outside solid furniture & bookcase colliders
      for (const c of colliders) {
        const minX = c.minX - PLAYER_RADIUS;
        const maxX = c.maxX + PLAYER_RADIUS;
        const minZ = c.minZ - PLAYER_RADIUS;
        const maxZ = c.maxZ + PLAYER_RADIUS;
        if (nx > minX && nx < maxX && nz > minZ && nz < maxZ) {
          const dLeft = nx - minX;
          const dRight = maxX - nx;
          const dTop = nz - minZ;
          const dBottom = maxZ - nz;
          const m = Math.min(dLeft, dRight, dTop, dBottom);
          if (m === dLeft) nx = minX;
          else if (m === dRight) nx = maxX;
          else if (m === dTop) nz = minZ;
          else nz = maxZ;
        }
      }
      return { x: nx, z: nz };
    };

    // =========================================================================
    // First-Person Controls: WASD + Arrows + Drag-to-Look + Wheel + Click-to-Walk
    // =========================================================================
    const keysDown = new Set<string>();
    const isTypingInInput = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (isTypingInInput(ev.target)) return;
      const k = ev.key.toLowerCase();
      if (k === 'arrowup' || k === 'arrowdown' || k === 'arrowleft' || k === 'arrowright') {
        ev.preventDefault();
      }
      if (k === 'w' || k === 'a' || k === 's' || k === 'd' || k.startsWith('arrow')) {
        if (overlayOpenRef.current) return;
        keysDown.add(k);
        // Taking manual control stands up if seated & cancels any automated glide smoothly
        if (seatedRef.current) {
          seatedRef.current = false;
          seatedStandPosRef.current = null;
          playChairStand();
        }
        walkAnimRef.current = null;
        fpStateRef.current.keepElevated = false;
        fpStateRef.current.targetEyeY = WALK_EYE_HEIGHT;
        wakeLoop();
      }
    };
    const onKeyUp = (ev: KeyboardEvent) => {
      keysDown.delete(ev.key.toLowerCase());
    };
    const onWindowBlur = () => {
      keysDown.clear();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onWindowBlur);

    // Raycasting + Drag-to-look pointers
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2(-99, -99);
    const bookMeshes = Array.from(meshToId.keys());
    const bayMeshesList = Array.from(bayHitMeshes.keys());
    const reserveMeshesList = Array.from(reserveHitMeshes.keys());

    let isDragging = false;
    let pointerDownX = 0;
    let pointerDownY = 0;
    let lastDragX = 0;
    let lastDragY = 0;
    let activePointerId: number | null = null;

    const updatePointer = (ev: PointerEvent | MouseEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const onPointerDown = (ev: PointerEvent) => {
      if (overlayOpenRef.current) return;
      if (ev.button !== 0 && ev.pointerType === 'mouse') return;
      activePointerId = ev.pointerId;
      isDragging = true;
      pointerDownX = ev.clientX;
      pointerDownY = ev.clientY;
      lastDragX = ev.clientX;
      lastDragY = ev.clientY;
      walkAnimRef.current = null;
      renderer.domElement.style.cursor = 'grabbing';
      wakeLoop();
    };

    const emitHoverProp = (label: string | null) => {
      if (lastHoverPropRef.current !== label) {
        lastHoverPropRef.current = label;
        onHoverPropChangeRef.current?.(label);
      }
    };

    let lastHoverRaycastAt = 0;
    let forceRender = true;
    renderer.shadowMap.needsUpdate = true;

    const onPointerMove = (ev: PointerEvent) => {
      if (isDragging && ev.pointerId === activePointerId) {
        const dx = ev.clientX - lastDragX;
        const dy = ev.clientY - lastDragY;
        lastDragX = ev.clientX;
        lastDragY = ev.clientY;
        const sens = ev.pointerType === 'touch' ? 0.0046 : 0.0034;
        // Intuitive VR drag-to-look: pull world with cursor!
        fpStateRef.current.targetYaw += dx * sens;
        fpStateRef.current.targetPitch = Math.max(
          PITCH_MIN,
          Math.min(PITCH_MAX, fpStateRef.current.targetPitch + dy * sens)
        );
        wakeLoop();
        return;
      }

      if (overlayOpenRef.current) return;

      if (!isDragging && ev.target !== renderer.domElement) {
        if (
          hoveredIdRef.current !== null ||
          hoveredBayRef.current !== null ||
          hoveredCatalogRef.current !== null
        ) {
          hoveredIdRef.current = null;
          hoveredBayRef.current = null;
          hoveredCatalogRef.current = null;
          emitHoverProp(null);
          wakeLoop();
        }
        return;
      }

      const nowMs = performance.now();
      if (nowMs - lastHoverRaycastAt < 33) return;
      lastHoverRaycastAt = nowMs;

      const prevHovId = hoveredIdRef.current;
      const prevHovBay = hoveredBayRef.current;
      const prevHovCat = hoveredCatalogRef.current;
      const wakeIfHoverChanged = () => {
        if (
          hoveredIdRef.current !== prevHovId ||
          hoveredBayRef.current !== prevHovBay ||
          hoveredCatalogRef.current !== prevHovCat
        ) {
          wakeLoop();
        }
      };

      const getCalendarHoverLabel = (): string => {
        const tk = todayKey();
        const cnt = eventsRef.current.filter((e) => e?.date === tk).length;
        if (cnt === 0) return 'Wall Calendar · Open schedule';
        return cnt === 1 ? 'Wall Calendar · 1 event today' : `Wall Calendar · ${cnt} events today`;
      };

      const getCatalogHoverLabel = (tab: StudyTabId): string => {
        switch (tab) {
          case 'cards': {
            const due = dueCardsCountRef.current;
            return due > 0 ? `Card Stacks · Flashcards (${due} due)` : 'Card Stacks · Flashcards';
          }
          case 'cram': {
            const exam = nextExamLabelRef.current;
            return exam ? `Cram Folio · Exam Sprint · ${exam}` : 'Cram Folio · Exam Sprint';
          }
          case 'blurt':
            return 'Recall Sheet · Check Gaps';
          case 'ledger':
            return 'Desk Ledger · Heatmap & Log';
          case 'plates':
            return 'Trace Plates · Diagram Quiz';
        }
      };

      updatePointer(ev);
      raycaster.setFromCamera(pointer, camera);
      const bookHits = raycaster.intersectObjects(bookMeshes, false);
      if (bookHits.length > 0) {
        const id = meshToId.get(bookHits[0].object) ?? null;
        const rec = id ? recordById.get(id) : undefined;
        hoveredIdRef.current = id;
        hoveredBayRef.current = rec?.item.bayName ?? null;
        hoveredCatalogRef.current = null;
        if (rec) {
          const kindLabel = rec.item.kind === 'file'
            ? `Attachment (${getFileExtBadge(rec.item.label)})`
            : rec.item.isKanban
              ? 'Board'
              : 'Note';
          emitHoverProp(`${kindLabel} · ${rec.item.label}`);
        } else {
          emitHoverProp(null);
        }
        renderer.domElement.style.cursor = 'pointer';
        wakeIfHoverChanged();
        return;
      }
      hoveredIdRef.current = null;
      const bayHits = raycaster.intersectObjects(bayMeshesList, false);
      if (bayHits.length > 0) {
        hoveredBayRef.current = bayHitMeshes.get(bayHits[0].object) ?? null;
        hoveredCatalogRef.current = null;
        emitHoverProp(null);
        renderer.domElement.style.cursor = 'zoom-in';
        wakeIfHoverChanged();
        return;
      }
      const resHits = raycaster.intersectObjects(reserveMeshesList, false);
      if (resHits.length > 0) {
        const info = reserveHitMeshes.get(resHits[0].object);
        hoveredBayRef.current = info?.bayName ?? null;
        hoveredCatalogRef.current = null;
        emitHoverProp(info ? `${info.bayName} · Create folder` : null);
        renderer.domElement.style.cursor = 'pointer';
        wakeIfHoverChanged();
        return;
      }
      hoveredBayRef.current = null;
      if (raycaster.intersectObjects(calendarMeshesList, false).length > 0) {
        hoveredCatalogRef.current = null;
        emitHoverProp(getCalendarHoverLabel());
        renderer.domElement.style.cursor = 'pointer';
        wakeIfHoverChanged();
        return;
      }
      const catHits = raycaster.intersectObjects(catalogMeshesList, false);
      if (catHits.length > 0) {
        const part = catalogHitMap.get(catHits[0].object);
        hoveredCatalogRef.current = part?.tab ?? null;
        emitHoverProp(part ? getCatalogHoverLabel(part.tab) : null);
        renderer.domElement.style.cursor = 'pointer';
        wakeIfHoverChanged();
        return;
      }
      hoveredCatalogRef.current = null;
      if (raycaster.intersectObjects(computerMeshesList, false).length > 0) {
        emitHoverProp('Computer · Open Desk');
        renderer.domElement.style.cursor = 'pointer';
        wakeIfHoverChanged();
        return;
      }
      if (raycaster.intersectObjects(deskMeshesList, false).length > 0) {
        emitHoverProp('Study desk · Sit & study');
        renderer.domElement.style.cursor = 'pointer';
        wakeIfHoverChanged();
        return;
      }
      emitHoverProp(null);
      renderer.domElement.style.cursor = 'grab';
      wakeIfHoverChanged();
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (ev.pointerId !== activePointerId) return;
      isDragging = false;
      activePointerId = null;
      renderer.domElement.style.cursor = 'grab';

      if (ev.target !== renderer.domElement) return;
      if (Math.hypot(ev.clientX - pointerDownX, ev.clientY - pointerDownY) > 6) {
        wakeLoop();
        return;
      }

      wakeLoop();
      updatePointer(ev);
      raycaster.setFromCamera(pointer, camera);

      // 1) Volume spine click -> walk closer facing spine, pull it out, open inspector
      const bookHits = raycaster.intersectObjects(bookMeshes, false);
      if (bookHits.length > 0) {
        const id = meshToId.get(bookHits[0].object);
        const rec = id ? recordById.get(id) : undefined;
        if (rec) {
          seatedRef.current = false;
          activeCatalogRef.current = null;
          playBookPull();
          onSelectItemRef.current(rec.item);
          onFocusBayChangeRef.current?.(rec.item.bayName);
          const camPos = rec.item.worldPos
            .clone()
            .addScaledVector(rec.item.pullDir, 9.2)
            .add(new THREE.Vector3(0, 0.4, 0));
          triggerWalk(camPos, rec.item.worldPos.clone(), 920, true, true);
          return;
        }
      }

      // 2) Vault bookshelf bay / plaque click -> VR walk up directly facing entire bay
      const bayHits = raycaster.intersectObjects(bayMeshesList, false);
      if (bayHits.length > 0) {
        const bayName = bayHitMeshes.get(bayHits[0].object);
        const viewGoal = bayName ? bayCamMapRef.current.get(bayName) : undefined;
        if (bayName && viewGoal) {
          seatedRef.current = false;
          activeCatalogRef.current = null;
          playShelfTap();
          onSelectItemRef.current(null);
          onFocusBayChangeRef.current?.(bayName);
          triggerWalk(viewGoal.pos, viewGoal.target, 1080, true, true);
          return;
        }
      }

      // 3) Reserve bookshelf click -> walk up & prompt user to turn it into a real folder!
      const resHits = raycaster.intersectObjects(reserveMeshesList, false);
      if (resHits.length > 0) {
        const info = reserveHitMeshes.get(resHits[0].object);
        if (info) {
          seatedRef.current = false;
          activeCatalogRef.current = null;
          playShelfTap();
          const viewGoal = bayCamMapRef.current.get(info.bayName);
          onSelectItemRef.current(null);
          onFocusBayChangeRef.current?.(info.bayName);
          if (viewGoal) triggerWalk(viewGoal.pos, viewGoal.target, 1080, true, true);
          onSelectReserveBayRef.current?.(info.suggested);
          return;
        }
      }

      // 4) Framed Wall Calendar click -> flip page, glide to face West wall, open quick-view overlay!
      if (raycaster.intersectObjects(calendarMeshesList, false).length > 0) {
        seatedRef.current = false;
        activeCatalogRef.current = null;
        playPageFlip();
        emitHoverProp(null);
        onSelectItemRef.current(null);
        onFocusBayChangeRef.current?.(null);
        triggerWalk(
          new THREE.Vector3(-roomHalfW + 10.5, 8.8, -6.0),
          new THREE.Vector3(-roomHalfW + 0.35, 10.2, -6.0),
          940,
          true,
          true,
          () => {
            onSelectCalendarRef.current?.();
          }
        );
        return;
      }

      // 5) Card Catalog drawer / Vellum Plates tray click -> pull drawer open, glide clear of globe, open Study Suite!
      const catHits = raycaster.intersectObjects(catalogMeshesList, false);
      if (catHits.length > 0) {
        const part = catalogHitMap.get(catHits[0].object);
        if (part) {
          seatedRef.current = false;
          activeCatalogRef.current = part.tab;
          playDrawerOpen();
          emitHoverProp(null);
          onSelectItemRef.current(null);
          onFocusBayChangeRef.current?.(null);
          triggerWalk(
            new THREE.Vector3(-10.6, 4.3, 1.8),
            new THREE.Vector3(-14.2, 3.0, -4.2),
            940,
            true,
            true,
            () => {
              onOpenStudySuiteRef.current?.(part.tab);
            }
          );
          return;
        }
      }

      // 6) Computer workstation click -> return straight to main Desk & mail tab
      if (raycaster.intersectObjects(computerMeshesList, false).length > 0) {
        activeCatalogRef.current = null;
        playComputerClick();
        emitHoverProp(null);
        onSelectItemRef.current(null);
        onSelectComputerRef.current?.();
        return;
      }

      // 7) Reading desk / table click -> slow cozy sit-down, THEN open big Study Timer right on arrival!
      const deskHits = raycaster.intersectObjects(deskMeshesList, false);
      if (deskHits.length > 0) {
        const sitInfo = deskSitMap.get(deskHits[0].object);
        seatedRef.current = true;
        activeCatalogRef.current = null;
        playChairSit();
        emitHoverProp(null);
        onSelectItemRef.current(null);
        if (sitInfo) {
          seatedStandPosRef.current = sitInfo.standPos.clone();
          triggerWalk(sitInfo.sitPos, sitInfo.lookTarget, 2100, false, true, () => {
            if (seatedRef.current) onSelectDeskRef.current?.();
          });
        } else {
          onSelectDeskRef.current?.();
        }
        return;
      }

      // 8) Floor / rug click -> smooth animated walk straight to that spot with subtle target ring!
      const floorHits = raycaster.intersectObjects(walkableFloors, false);
      if (floorHits.length > 0) {
        seatedRef.current = false;
        activeCatalogRef.current = null;
        const pt = floorHits[0].point;
        const safe = clampWalkPosition(pt.x, pt.z);
        const endPos = new THREE.Vector3(safe.x, WALK_EYE_HEIGHT, safe.z);
        const dir = new THREE.Vector3(safe.x - camera.position.x, 0, safe.z - camera.position.z);
        if (dir.lengthSq() > 0.8) {
          dir.normalize();
          const lookTarget = endPos.clone().addScaledVector(dir, 14);
          lookTarget.y = WALK_EYE_HEIGHT - 0.1;
          playFloorTap();
          triggerWalk(endPos, lookTarget, Math.min(1350, Math.max(520, camera.position.distanceTo(endPos) * 42)), true, false);
          targetRing.position.set(safe.x, 0.14, safe.z);
          ringStartTime = performance.now();
        }
        onSelectItemRef.current(null);
        return;
      }

      activeCatalogRef.current = null;
      onSelectItemRef.current(null);
    };

    const onPointerCancel = () => {
      isDragging = false;
      activePointerId = null;
    };

    // Scroll wheel gently walks forward/backward along camera horizontal view direction
    const onWheel = (ev: WheelEvent) => {
      if (overlayOpenRef.current) return;
      ev.preventDefault();
      if (Math.abs(ev.deltaY) < 0.01) return;
      walkAnimRef.current = null;
      const fp = fpStateRef.current;
      fp.keepElevated = false;
      fp.targetEyeY = WALK_EYE_HEIGHT;
      const step = Math.max(-1.6, Math.min(1.6, -ev.deltaY * 0.012));
      const fx = -Math.sin(fp.yaw);
      const fz = -Math.cos(fp.yaw);
      fp.velX += fx * step * 7.5;
      fp.velZ += fz * step * 7.5;
      wakeLoop();
    };

    // Double-click empty floor returns to grand entrance vista
    const onDblClick = (ev: MouseEvent) => {
      updatePointer(ev);
      raycaster.setFromCamera(pointer, camera);
      if (
        raycaster.intersectObjects(bookMeshes, false).length === 0 &&
        raycaster.intersectObjects(bayMeshesList, false).length === 0 &&
        raycaster.intersectObjects(reserveMeshesList, false).length === 0 &&
        raycaster.intersectObjects(calendarMeshesList, false).length === 0 &&
        raycaster.intersectObjects(catalogMeshesList, false).length === 0 &&
        raycaster.intersectObjects(computerMeshesList, false).length === 0 &&
        raycaster.intersectObjects(deskMeshesList, false).length === 0
      ) {
        activeCatalogRef.current = null;
        onSelectItemRef.current(null);
        onFocusBayChangeRef.current?.(null);
        const def = defaultCamRef.current;
        const lookTarget = new THREE.Vector3(
          def.pos.x - Math.sin(def.yaw) * 40,
          def.pos.y + Math.tan(def.pitch) * 40,
          def.pos.z - Math.cos(def.yaw) * 40
        );
        triggerWalk(def.pos, lookTarget, 960, true, true);
        wakeLoop();
      }
    };

    renderer.domElement.style.cursor = 'grab';
    renderer.domElement.style.touchAction = 'none';
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });
    renderer.domElement.addEventListener('dblclick', onDblClick);

    const handleSize = () => {
      const w = container.clientWidth || 1024;
      const h = container.clientHeight || 640;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, getDprCap()));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      forceRender = true;
      wakeLoop();
    };
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleSize) : null;
    ro?.observe(container);
    window.addEventListener('resize', handleSize);

    let animId = 0;
    let disposed = false;
    let lastTime = performance.now();
    let lastRenderAt = 0;
    let lastOverlayOpen = overlayOpenRef.current;
    let lastStepHalfCycle = 0;
    let lastGlideStepAt = 0;
    let cachedFocusId: string | null | undefined = undefined;
    let cachedSelectedId: string | null | undefined = undefined;
    let cachedHoveredId: string | null | undefined = undefined;
    let cachedConnectedSet = new Set<string>();
    const isOnRug = (x: number, z: number): boolean => {
      if (Math.abs(x) <= 4.8 && z >= -7.5 && z <= 26.5) return true;
      if (Math.abs(Math.abs(x) - 13.8) <= 5.4 && z >= 2.25 && z <= 18.75) return true;
      return false;
    };

    function cancelScheduled() {
      if (animId) {
        cancelAnimationFrame(animId);
        animId = 0;
      }
    }

    function wakeLoop() {
      if (disposed || document.hidden) return;
      if (!animId) {
        lastTime = performance.now();
        animId = requestAnimationFrame(animate);
      }
    }

    wakeLoopRef.current = wakeLoop;

    const onVisibilityChange = () => {
      if (document.hidden) {
        cancelScheduled();
      } else {
        wakeLoop();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    function animate(now: number) {
      animId = 0;
      if (disposed || document.hidden) {
        lastTime = now;
        return;
      }

      // Sync wall calendar redraw request & overlay open/close transitions before throttle check
      if (forceRenderRef.current) {
        forceRenderRef.current = false;
        forceRender = true;
      }
      if (lastOverlayOpen !== overlayOpenRef.current) {
        if (!lastOverlayOpen && overlayOpenRef.current) {
          keysDown.clear();
          isDragging = false;
          activePointerId = null;
        } else if (lastOverlayOpen && !overlayOpenRef.current) {
          // Gently close any drawer left open behind the Study Suite overlay
          activeCatalogRef.current = null;
          forceRender = true;
        }
        lastOverlayOpen = overlayOpenRef.current;
      }

      // Permanent Eco demand-rendering frame cap: 30 FPS (33ms) moving, 0 FPS idle / behind overlays
      const minFrameMs = 33;
      if (!forceRender && lastRenderAt > 0 && now - lastRenderAt < minFrameMs) {
        animId = requestAnimationFrame(animate);
        return;
      }

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      const fp = fpStateRef.current;

      let needsRender = forceRender;
      let activeMotion = false;
      let cameraActive = false;

      // Floor click target ring fade-out animation
      if (ringStartTime > 0) {
        const rt = (now - ringStartTime) / 850;
        if (rt >= 1) {
          ringMat.opacity = 0;
          ringStartTime = -1;
          needsRender = true;
        } else {
          activeMotion = true;
          const s = 0.75 + rt * 1.15;
          targetRing.scale.set(s, s, 1);
          ringMat.opacity = (1 - rt) * 0.72;
        }
      }

      const walk = walkAnimRef.current;
      if (walk) {
        activeMotion = true;
        cameraActive = true;
        const rawT = Math.min(1, (now - walk.startTime) / walk.duration);
        const eased = easeInOutCubic(rawT);
        camera.position.lerpVectors(walk.startPos, walk.endPos, eased);
        fp.yaw = walk.startYaw + walk.deltaYaw * eased;
        fp.pitch = walk.startPitch + (walk.endPitch - walk.startPitch) * eased;
        fp.targetYaw = fp.yaw;
        fp.targetPitch = fp.pitch;

        if (walk.withBob) {
          const env = Math.sin(rawT * Math.PI);
          camera.position.y += Math.sin(rawT * Math.PI * 4) * 0.16 * env;
          if (rawT > 0.08 && rawT < 0.92 && now - lastGlideStepAt > 310) {
            lastGlideStepAt = now;
            playFootstep(isOnRug(camera.position.x, camera.position.z));
          }
        }
        if (rawT >= 1) {
          camera.position.copy(walk.endPos);
          fp.yaw = walk.startYaw + walk.deltaYaw;
          fp.pitch = walk.endPitch;
          fp.targetYaw = fp.yaw;
          fp.targetPitch = fp.pitch;
          const done = walk.onComplete;
          walkAnimRef.current = null;
          done?.();
        }
      } else {
        // Smooth look damping (VR head turn!)
        const yawDiff = fp.targetYaw - fp.yaw;
        const pitchDiff = fp.targetPitch - fp.pitch;
        const lookAlpha = 1 - Math.exp(-dt * 14);
        if (Math.abs(yawDiff) > 0.0005) {
          cameraActive = true;
          activeMotion = true;
          fp.yaw += yawDiff * lookAlpha;
        } else {
          fp.yaw = fp.targetYaw;
        }
        if (Math.abs(pitchDiff) > 0.0005) {
          cameraActive = true;
          activeMotion = true;
          fp.pitch += pitchDiff * lookAlpha;
        } else {
          fp.pitch = fp.targetPitch;
        }

        // First-person WASD + Arrow keys movement relative to current camera yaw
        let inFwd = 0;
        let inStrafe = 0;
        if (keysDown.has('w') || keysDown.has('arrowup')) inFwd += 1;
        if (keysDown.has('s') || keysDown.has('arrowdown')) inFwd -= 1;
        if (keysDown.has('d') || keysDown.has('arrowright')) inStrafe += 1;
        if (keysDown.has('a') || keysDown.has('arrowleft')) inStrafe -= 1;

        if (inFwd !== 0 || inStrafe !== 0) {
          cameraActive = true;
          activeMotion = true;
          const mag = Math.hypot(inFwd, inStrafe);
          inFwd /= mag;
          inStrafe /= mag;
        }

        const fx = -Math.sin(fp.yaw);
        const fz = -Math.cos(fp.yaw);
        const rx = Math.cos(fp.yaw);
        const rz = -Math.sin(fp.yaw);

        const moveSpeed = 14.5;
        const wishVX = (fx * inFwd + rx * inStrafe) * moveSpeed;
        const wishVZ = (fz * inFwd + rz * inStrafe) * moveSpeed;

        const accel = inFwd !== 0 || inStrafe !== 0 ? 10.0 : 8.5;
        const blend = 1 - Math.exp(-dt * accel);
        fp.velX += (wishVX - fp.velX) * blend;
        fp.velZ += (wishVZ - fp.velZ) * blend;

        const speed = Math.hypot(fp.velX, fp.velZ);
        if (speed > 0.04) {
          cameraActive = true;
          activeMotion = true;
          const clamped = clampWalkPosition(camera.position.x + fp.velX * dt, camera.position.z + fp.velZ * dt);
          camera.position.x = clamped.x;
          camera.position.z = clamped.z;
          fp.bobPhase += dt * Math.min(11, 5.5 + speed * 0.42);
          fp.bobAmp += (Math.min(0.14, speed * 0.011) - fp.bobAmp) * (1 - Math.exp(-dt * 10));
          const stepIdx = Math.floor(fp.bobPhase / Math.PI);
          if (speed > 1.3 && stepIdx !== lastStepHalfCycle) {
            lastStepHalfCycle = stepIdx;
            playFootstep(isOnRug(camera.position.x, camera.position.z));
          }
        } else {
          if (inFwd === 0 && inStrafe === 0) {
            fp.velX = 0;
            fp.velZ = 0;
          }
          if (fp.bobAmp > 0.003) {
            fp.bobAmp += (0 - fp.bobAmp) * (1 - Math.exp(-dt * 8));
          } else {
            fp.bobAmp = 0;
          }
        }

        const baseEyeY = fp.keepElevated ? fp.targetEyeY : WALK_EYE_HEIGHT;
        const yDiff = baseEyeY - camera.position.y;
        if (Math.abs(yDiff) > 0.004 || fp.bobAmp > 0.003) {
          cameraActive = true;
          activeMotion = true;
          camera.position.y += yDiff * (1 - Math.exp(-dt * 5.0));
          if (!fp.keepElevated && fp.bobAmp > 0.002) {
            camera.position.y += Math.sin(fp.bobPhase) * fp.bobAmp * 0.16;
          }
        } else {
          camera.position.y = baseEyeY;
        }
      }

      camera.rotation.set(fp.pitch, fp.yaw, 0, 'YXZ');

      // Stop completely (0 FPS, no rAF scheduled) behind open overlays once camera settles!
      if (overlayOpenRef.current && !cameraActive && !needsRender) {
        return;
      }

      // Only mutate book/link material properties & targets when focus/selection/hover actually changes!
      const focusId = hoveredIdRef.current ?? selectedIdRef.current;
      let focusChanged = false;
      if (
        focusDirtyRef.current ||
        focusId !== cachedFocusId ||
        hoveredIdRef.current !== cachedHoveredId ||
        selectedIdRef.current !== cachedSelectedId
      ) {
        focusDirtyRef.current = false;
        cachedFocusId = focusId;
        cachedHoveredId = hoveredIdRef.current;
        cachedSelectedId = selectedIdRef.current;
        focusChanged = true;
        const focusedRec = focusId ? recordById.get(focusId) : undefined;
        cachedConnectedSet = new Set(focusedRec?.item.connectedIds ?? []);

        for (const rec of records) {
          const isSel = rec.item.id === selectedIdRef.current;
          const isHov = rec.item.id === hoveredIdRef.current;
          const isConn = cachedConnectedSet.has(rec.item.id);
          rec.targetPull = isSel ? 1.55 : isHov ? 0.95 : isConn ? 0.55 : 0;
          const dim = !!focusId && !isSel && !isHov && !isConn;
          rec.spineMat.emissiveIntensity =
            isSel || isHov
              ? 0.34
              : isConn
                ? 0.22
                : isDark
                  ? rec.item.kind === 'file'
                    ? 0.04
                    : 0.08
                  : 0.015;
          rec.spineMat.opacity = dim ? 0.56 : 1;
        }

        for (const ll of linkLines) {
          const active = !!focusId && (ll.source === focusId || ll.target === focusId);
          ll.mat.opacity = focusId ? (active ? 0.96 : 0.08) : isDark ? 0.44 : 0.48;
        }
      }

      const pullAlpha = 1 - Math.exp(-dt * 10.0);
      let booksMoving = false;
      for (const rec of records) {
        const pullDiff = rec.targetPull - rec.currentPull;
        if (Math.abs(pullDiff) > 0.002) {
          booksMoving = true;
          rec.currentPull += pullDiff * pullAlpha;
          rec.group.position.z = rec.restLocalZ + rec.currentPull;
        } else if (rec.currentPull !== rec.targetPull) {
          rec.currentPull = rec.targetPull;
          rec.group.position.z = rec.restLocalZ + rec.currentPull;
        }
      }
      if (booksMoving) activeMotion = true;

      const catAlpha = 1 - Math.exp(-dt * 10.5);
      const glowAlpha = 1 - Math.exp(-dt * 12.0);
      let catalogMoving = false;
      for (const part of catalogParts) {
        const isActive = activeCatalogRef.current === part.tab;
        const isHov = hoveredCatalogRef.current === part.tab;
        part.targetPull = isActive ? 0.62 : isHov ? 0.28 : 0;
        const pullDiff = part.targetPull - part.currentPull;
        if (Math.abs(pullDiff) > 0.002) {
          catalogMoving = true;
          part.currentPull += pullDiff * catAlpha;
          part.group.position.z = part.restLocalZ + part.currentPull;
        } else if (part.currentPull !== part.targetPull) {
          part.currentPull = part.targetPull;
          part.group.position.z = part.restLocalZ + part.currentPull;
        }
        const targetGlow = isActive ? 0.34 : isHov ? 0.22 : 0;
        for (const lm of part.labelMats) {
          const gDiff = targetGlow - lm.emissiveIntensity;
          if (Math.abs(gDiff) > 0.003) {
            catalogMoving = true;
            lm.emissiveIntensity += gDiff * glowAlpha;
          } else if (lm.emissiveIntensity !== targetGlow) {
            lm.emissiveIntensity = targetGlow;
          }
        }
      }
      if (catalogMoving) activeMotion = true;

      let plaquesMoving = false;
      reservePlaqueMats.forEach((mat, pName) => {
        const target = hoveredBayRef.current === pName ? 0.32 : 0;
        const diff = target - mat.emissiveIntensity;
        if (Math.abs(diff) > 0.003) {
          plaquesMoving = true;
          mat.emissiveIntensity += diff * glowAlpha;
        } else if (mat.emissiveIntensity !== target) {
          mat.emissiveIntensity = target;
        }
      });
      if (plaquesMoving) activeMotion = true;

      // Gentle antique globe spin only during active frames (0 FPS when idle)
      if (spinningGlobe && !overlayOpenRef.current && activeMotion) {
        spinningGlobe.rotation.y += (lastRenderAt ? Math.min(0.25, (now - lastRenderAt) / 1000) : dt) * 0.14;
      }

      if (needsRender || focusChanged || activeMotion) {
        forceRender = false;
        lastRenderAt = now;
        renderer.render(scene, camera);
      }

      // Schedule next frame ONLY when actively moving or holding controls; otherwise STOP rAF completely!
      const keepLoopAlive =
        !overlayOpenRef.current && (activeMotion || keysDown.size > 0 || isDragging || !!walkAnimRef.current);
      if (keepLoopAlive || (overlayOpenRef.current && cameraActive)) {
        animId = requestAnimationFrame(animate);
      }
    }

    // #9 Quiet Room — subtle warm reading silhouettes + lamps at sibling desks when peers are present
    const peerSeatCoords: Array<[number, number]> = [
      [-10.2, -10.8],
      [10.2, -10.8],
      [14.2, -2.5],
    ];
    if (roomPeers.length > 0) {
      const silGeo = track(new THREE.CylinderGeometry(0.32, 0.56, 1.9, 10));
      const headGeo = track(new THREE.SphereGeometry(0.32, 10, 10));
      const lampGeo = track(new THREE.SphereGeometry(0.18, 8, 8));
      const silMat = track(new THREE.MeshStandardMaterial({ color: isDark ? 0x262930 : 0x45413b, roughness: 0.9 }));
      const lampMat = track(
        new THREE.MeshStandardMaterial({
          color: 0xffd28a,
          emissive: 0xf4a644,
          emissiveIntensity: isDark ? 1.4 : 0.85,
          roughness: 0.2,
        })
      );
      roomPeers.slice(0, peerSeatCoords.length).forEach((_, pIdx) => {
        const [px, pz] = peerSeatCoords[pIdx];
        const peerGroup = new THREE.Group();
        peerGroup.position.set(px, 0, pz);
        const body = new THREE.Mesh(silGeo, silMat);
        body.position.set(0, 3.05, 0);
        const head = new THREE.Mesh(headGeo, silMat);
        head.position.set(0, 4.25, 0);
        const glow = new THREE.Mesh(lampGeo, lampMat);
        glow.position.set(0.7, 2.95, 0.65);
        peerGroup.add(body, head, glow);
        scene.add(peerGroup);
      });
    }

    wakeLoop();

    return () => {
      disposed = true;
      cancelScheduled();
      wakeLoopRef.current = null;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      ro?.disconnect();
      window.removeEventListener('resize', handleSize);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onWindowBlur);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      renderer.domElement.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('dblclick', onDblClick);
      emitHoverProp(null);
      wallCalendarCanvasRef.current = null;
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      cameraRef.current = null;
    };
  }, [bayData, resolvedTheme, themePack, vaultFoldersKey, atmosphere, dueCourseIds.join(','), examSoonCourseIds.join(','), roomPeers.length]);

  if (webglFailed) {
    return (
      <div
        className="mindmap-canvas"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 32,
          textAlign: 'center',
          color: 'var(--ink-muted)',
        }}
      >
        <div>
          <div className="font-display" style={{ fontSize: 22, color: 'var(--ink)', marginBottom: 6 }}>
            3D Library unavailable on this device
          </div>
          <p style={{ fontSize: 13.5 }}>WebGL could not initialize. Open your Vault to browse and edit notes normally.</p>
        </div>
      </div>
    );
  }

  return <div ref={stageRef} className="mindmap-canvas" style={{ width: '100%', height: '100%' }} />;
};
