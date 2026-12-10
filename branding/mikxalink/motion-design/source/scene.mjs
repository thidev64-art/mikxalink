import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/**
 * THE CENTRAL SYSTEM — Cinematic 3D Motion Design Engine (v2 Studio PBR)
 * 1920×1080 | 16:9 | 15.0s Seamless Loop | Physically-Based Smoked & Frosted Glass
 */

const DURATION = 15.0;

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smoothstep = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const quinticInOut = (t) => {
  const x = clamp01(t);
  return x < 0.5 ? 16 * x * x * x * x * x : 1 - Math.pow(-2 * x + 2, 5) / 2;
};
const cubicOut = (t) => 1 - Math.pow(1 - clamp01(t), 3);
const cubicInOut = (t) => {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};
const lerp = (a, b, t) => a + (b - a) * t;

/**
 * 1. Photographic Infinite Dark Graphite Studio HDRI Environment
 */
function createStudioEnvironment(renderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color('#07080c');

  const addSoftbox = (color, intensity, size, pos, lookAt = [0, 0, 0]) => {
    const geo = new THREE.PlaneGeometry(size[0], size[1]);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(color).multiplyScalar(intensity),
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.lookAt(lookAt[0], lookAt[1], lookAt[2]);
    envScene.add(mesh);
  };

  // Wide overhead diffused softbox (sculpts smooth satin gradients across smoked glass)
  addSoftbox('#eef2ff', 3.4, [20, 5.5], [0, 9.8, 3.2], [0, 0, 0]);
  // Crisp thin architectural specular rim bar above
  addSoftbox('#ffffff', 5.2, [13, 0.7], [-0.8, 8.6, 4.6], [0, 0, 0]);
  // Left soft vertical key light (warm silver-ivory)
  addSoftbox('#fff6ed', 2.6, [5.5, 11], [-11.0, 2.0, 5.8], [0, 0, 0]);
  // Right counter-rim light (subtle cool lavender-graphite touch)
  addSoftbox('#c3cdf2', 2.4, [5.5, 11], [11.0, 2.2, 4.6], [0, 0, 0]);
  // Back crown rim (separates smoked-glass silhouette cleanly from dark void)
  addSoftbox('#d8e1ff', 3.0, [16, 3.5], [0, 5.5, -10.5], [0, 0, 0]);
  // Subtle warm amber accent card low-left (luxury warm edge reflection)
  addSoftbox('#e86a1c', 1.15, [6.5, 2.4], [-5.2, -5.0, 5.5], [0, 0, 0]);
  // Soft front-upper studio fill card (gives a luxury satin glass sheen across the front smoked-glass face)
  addSoftbox('#a8b4d4', 1.35, [11, 4.2], [-2.4, 4.2, 13.5], [0, 0, 0]);
  // Soft graphite under-fill so lower glass bevels read cleanly
  addSoftbox('#636d85', 0.85, [16, 6], [0, -8.5, 3.0], [0, 0, 0]);

  const envRT = pmrem.fromScene(envScene, 0.038);
  pmrem.dispose();
  return envRT.texture;
}

/**
 * 2. Shapes: Rounded Card, Classic Folder Back with Top Tab, Hinged Front Glass Flap
 */
function createRoundedRectShape(w, h, r) {
  const s = new THREE.Shape();
  const hw = w / 2;
  const hh = h / 2;
  const rad = Math.min(r, hw, hh);
  s.moveTo(-hw + rad, -hh);
  s.lineTo(hw - rad, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + rad);
  s.lineTo(hw, hh - rad);
  s.quadraticCurveTo(hw, hh, hw - rad, hh);
  s.lineTo(-hw + rad, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - rad);
  s.lineTo(-hw, -hh + rad);
  s.quadraticCurveTo(-hw, -hh, -hw + rad, -hh);
  return s;
}

function createFolderBackShape(w = 3.28, h = 2.38, tabH = 0.34, r = 0.22) {
  const s = new THREE.Shape();
  const hw = w / 2;
  const hh = h / 2;
  const tabRight = -0.22;
  const slopeEnd = 0.28;
  const mainTop = hh - tabH;

  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, mainTop - r);
  s.quadraticCurveTo(hw, mainTop, hw - r, mainTop);
  s.lineTo(slopeEnd, mainTop);
  s.bezierCurveTo(slopeEnd - 0.16, mainTop, tabRight + 0.14, hh, tabRight - 0.04, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

function createFolderFrontShape(w = 3.30, h = 1.94, r = 0.21) {
  const s = new THREE.Shape();
  const hw = w / 2;
  const leftTop = h;
  const rightTop = h - 0.19;

  s.moveTo(-hw + r, 0);
  s.lineTo(hw - r, 0);
  s.quadraticCurveTo(hw, 0, hw, r);
  s.lineTo(hw, rightTop - r);
  s.quadraticCurveTo(hw, rightTop, hw - r, rightTop);
  s.lineTo(0.28, rightTop);
  s.bezierCurveTo(0.04, rightTop, -0.06, leftTop, -0.32, leftTop);
  s.lineTo(-hw + r, leftTop);
  s.quadraticCurveTo(-hw, leftTop, -hw, leftTop - r);
  s.lineTo(-hw, r);
  s.quadraticCurveTo(-hw, 0, -hw + r, 0);
  return s;
}

function createShapeRimTube(shape, zOffset, radius, material) {
  const pts2d = shape.getSpacedPoints(128);
  const pts3d = pts2d.map((p) => new THREE.Vector3(p.x, p.y, zOffset));
  const curve = new THREE.CatmullRomCurve3(pts3d, true, 'catmullrom', 0.2);
  const geo = new THREE.TubeGeometry(curve, 160, radius, 8, true);
  return new THREE.Mesh(geo, material);
}

/**
 * 3. Five Frosted-White Glass Documents (Opaque PBR Base so Three.js Transmission Refracts Them!)
 */
const DOC_SPECS = [
  {
    id: 'routers',
    index: '01',
    title: 'ROUTERS',
    subtitle: 'MIKROTIK ROUTEROS',
    accent: '#E86A1C',
    accentSoft: 'rgba(232, 106, 28, 0.16)',
    orbitPos: new THREE.Vector3(-3.38, 0.42, 0.62),
    orbitRot: new THREE.Euler(-0.03, 0.26, 0.02),
    nestedOffset: new THREE.Vector3(-0.42, 0.08, -0.13),
    nestedRotZ: 0.105,
    stagger: 0.0,
  },
  {
    id: 'network',
    index: '02',
    title: 'NETWORK',
    subtitle: 'HOTSPOT & ZONES',
    accent: '#4F6288',
    accentSoft: 'rgba(79, 98, 136, 0.16)',
    orbitPos: new THREE.Vector3(-1.84, 1.62, -0.82),
    orbitRot: new THREE.Euler(0.07, 0.15, 0.012),
    nestedOffset: new THREE.Vector3(-0.21, 0.12, -0.065),
    nestedRotZ: 0.052,
    stagger: 0.22,
  },
  {
    id: 'vpn',
    index: '03',
    title: 'VPN',
    subtitle: 'TUNNEL mTLS',
    accent: '#6F6AB3',
    accentSoft: 'rgba(111, 106, 179, 0.16)',
    orbitPos: new THREE.Vector3(0.0, 2.08, -1.24),
    orbitRot: new THREE.Euler(0.10, 0.0, 0.0),
    nestedOffset: new THREE.Vector3(0.0, 0.15, 0.0),
    nestedRotZ: 0.0,
    stagger: 0.44,
  },
  {
    id: 'payments',
    index: '04',
    title: 'PAYMENTS',
    subtitle: 'MOBILE MONEY',
    accent: '#D97706',
    accentSoft: 'rgba(217, 119, 6, 0.16)',
    orbitPos: new THREE.Vector3(1.84, 1.62, -0.82),
    orbitRot: new THREE.Euler(0.07, -0.15, -0.012),
    nestedOffset: new THREE.Vector3(0.21, 0.12, 0.065),
    nestedRotZ: -0.052,
    stagger: 0.66,
  },
  {
    id: 'tickets',
    index: '05',
    title: 'TICKETS',
    subtitle: 'VOUCHERS WI-FI',
    accent: '#E86A1C',
    accentSoft: 'rgba(232, 106, 28, 0.16)',
    orbitPos: new THREE.Vector3(3.38, 0.42, 0.62),
    orbitRot: new THREE.Euler(-0.03, -0.26, -0.02),
    nestedOffset: new THREE.Vector3(0.42, 0.08, 0.13),
    nestedRotZ: -0.105,
    stagger: 0.88,
  },
];

function drawRoundRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function createDocumentFaceTexture(spec) {
  const W = 1024;
  const H = 1340;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  // Opaque frosted satin porcelain-white gradient (refracts gorgeously behind smoked glass!)
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, '#eef2f9');
  bgGrad.addColorStop(0.5, '#e2e7f2');
  bgGrad.addColorStop(1, '#d3dae8');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  // Subtle architectural frost sheen band diagonally across card
  const sheen = ctx.createLinearGradient(0, 0, W * 0.85, H * 0.65);
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.55)');
  sheen.addColorStop(0.45, 'rgba(255, 255, 255, 0.12)');
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, W, H);

  // Inner fine border
  drawRoundRect(ctx, 28, 28, W - 56, H - 56, 56);
  ctx.strokeStyle = 'rgba(15, 19, 28, 0.11)';
  ctx.lineWidth = 3;
  ctx.stroke();

  // Header metadata row
  ctx.font = '700 32px "JetBrains Mono", Consolas, monospace';
  ctx.fillStyle = 'rgba(18, 22, 34, 0.48)';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(spec.index, 88, 114);

  // Signal pill
  drawRoundRect(ctx, W - 208, 92, 120, 44, 22);
  ctx.fillStyle = spec.accentSoft;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(W - 180, 114, 8, 0, Math.PI * 2);
  ctx.fillStyle = spec.accent;
  ctx.fill();
  ctx.font = '700 22px "JetBrains Mono", Consolas, monospace';
  ctx.fillStyle = '#141822';
  ctx.textAlign = 'left';
  ctx.fillText('SYNC', W - 160, 115);

  ctx.fillStyle = 'rgba(18, 22, 34, 0.09)';
  ctx.fillRect(88, 170, W - 176, 2);

  // Central iconic vector schematic box
  drawRoundRect(ctx, 88, 224, W - 176, 516, 42);
  ctx.fillStyle = 'rgba(15, 19, 28, 0.055)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(15, 19, 28, 0.085)';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  const cx = W / 2;
  const cy = 482;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (spec.id === 'routers') {
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy - 64, 54 + i * 42, Math.PI * 1.22, Math.PI * 1.78);
      ctx.strokeStyle = i === 0 ? spec.accent : 'rgba(16, 20, 28, 0.36)';
      ctx.lineWidth = 10;
      ctx.stroke();
    }
    drawRoundRect(ctx, cx - 230, cy - 10, 460, 152, 28);
    ctx.fillStyle = '#101219';
    ctx.fill();
    for (let p = 0; p < 5; p++) {
      const px = cx - 178 + p * 68;
      drawRoundRect(ctx, px, cy + 44, 44, 42, 8);
      ctx.fillStyle = p < 3 ? 'rgba(255,255,255,0.20)' : 'rgba(255,255,255,0.09)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(px + 22, cy + 24, 6, 0, Math.PI * 2);
      ctx.fillStyle = p === 0 ? '#E86A1C' : p < 3 ? '#22C55E' : 'rgba(255,255,255,0.28)';
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(cx + 184, cy + 65, 14, 0, Math.PI * 2);
    ctx.fillStyle = spec.accent;
    ctx.fill();
  } else if (spec.id === 'network') {
    const nodes = [
      { x: cx, y: cy, r: 42, primary: true },
      { x: cx - 185, y: cy - 110, r: 24 },
      { x: cx + 185, y: cy - 110, r: 24 },
      { x: cx - 175, y: cy + 115, r: 24 },
      { x: cx + 175, y: cy + 115, r: 24 },
      { x: cx, y: cy - 165, r: 20 },
    ];
    ctx.strokeStyle = 'rgba(16, 20, 28, 0.28)';
    ctx.lineWidth = 5;
    for (let i = 1; i < nodes.length; i++) {
      ctx.beginPath();
      ctx.moveTo(nodes[0].x, nodes[0].y);
      ctx.lineTo(nodes[i].x, nodes[i].y);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(cx, cy, 138, 0, Math.PI * 2);
    ctx.setLineDash([12, 14]);
    ctx.strokeStyle = 'rgba(16, 20, 28, 0.18)';
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.setLineDash([]);
    nodes.forEach((n, idx) => {
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
      ctx.fillStyle = n.primary ? '#101219' : '#F4F7FC';
      ctx.fill();
      ctx.lineWidth = n.primary ? 6 : 5;
      ctx.strokeStyle = n.primary ? '#E86A1C' : idx % 2 === 0 ? '#101219' : '#4F6288';
      ctx.stroke();
      if (n.primary) {
        ctx.beginPath();
        ctx.arc(n.x, n.y, 13, 0, Math.PI * 2);
        ctx.fillStyle = '#FFFFFF';
        ctx.fill();
      }
    });
  } else if (spec.id === 'vpn') {
    ctx.beginPath();
    ctx.moveTo(cx, cy - 155);
    ctx.lineTo(cx + 132, cy - 102);
    ctx.lineTo(cx + 132, cy + 12);
    ctx.bezierCurveTo(cx + 132, cy + 108, cx + 52, cy + 156, cx, cy + 178);
    ctx.bezierCurveTo(cx - 52, cy + 156, cx - 132, cy + 108, cx - 132, cy + 12);
    ctx.lineTo(cx - 132, cy - 102);
    ctx.closePath();
    ctx.fillStyle = '#101219';
    ctx.fill();
    ctx.strokeStyle = spec.accent;
    ctx.lineWidth = 7;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy - 28, 34, Math.PI, 0);
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 10;
    ctx.stroke();
    drawRoundRect(ctx, cx - 50, cy - 24, 100, 82, 18);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy + 14, 11, 0, Math.PI * 2);
    ctx.fillStyle = '#101219';
    ctx.fill();

    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(cx + dir * 158, cy + 6);
      ctx.lineTo(cx + dir * 244, cy + 6);
      ctx.strokeStyle = 'rgba(16, 20, 28, 0.36)';
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx + dir * 244, cy + 6, 12, 0, Math.PI * 2);
      ctx.fillStyle = spec.accent;
      ctx.fill();
    }
  } else if (spec.id === 'payments') {
    drawRoundRect(ctx, cx - 220, cy - 122, 440, 244, 34);
    ctx.fillStyle = '#101219';
    ctx.fill();
    drawRoundRect(ctx, cx - 172, cy - 74, 72, 54, 12);
    ctx.fillStyle = '#F5B841';
    ctx.fill();
    drawRoundRect(ctx, cx - 172, cy + 28, 224, 20, 10);
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fill();
    drawRoundRect(ctx, cx - 172, cy + 64, 140, 16, 8);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx + 150, cy + 56, 56, 0, Math.PI * 2);
    ctx.fillStyle = '#E86A1C';
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.moveTo(cx + 126, cy + 56);
    ctx.lineTo(cx + 144, cy + 74);
    ctx.lineTo(cx + 178, cy + 38);
    ctx.stroke();
  } else if (spec.id === 'tickets') {
    const tx = cx - 224;
    const ty = cy - 118;
    const tw = 448;
    const th = 236;
    drawRoundRect(ctx, tx, ty, tw, th, 32);
    ctx.fillStyle = '#101219';
    ctx.fill();
    ctx.beginPath();
    ctx.setLineDash([12, 12]);
    ctx.moveTo(tx + 36, cy + 16);
    ctx.lineTo(tx + tw - 36, cy + 16);
    ctx.strokeStyle = 'rgba(255,255,255,0.26)';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.setLineDash([]);
    for (const nx of [tx, tx + tw]) {
      ctx.beginPath();
      ctx.arc(nx, cy + 16, 26, 0, Math.PI * 2);
      ctx.fillStyle = '#DCE2EE';
      ctx.fill();
    }
    ctx.font = '800 56px "JetBrains Mono", Consolas, monospace';
    ctx.fillStyle = '#F5B841';
    ctx.textAlign = 'center';
    ctx.fillText('MX • 84K9', cx, cy - 34);
    drawRoundRect(ctx, cx - 132, cy + 54, 152, 18, 9);
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.fill();
    drawRoundRect(ctx, cx + 40, cy + 54, 92, 18, 9);
    ctx.fillStyle = '#E86A1C';
    ctx.fill();
  }
  ctx.restore();

  // Monumental legible typography
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.font = '800 80px "Outfit", "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = '#0B0E16';
  ctx.fillText(spec.title, 88, 912);

  ctx.font = '600 28px "JetBrains Mono", Consolas, monospace';
  ctx.fillStyle = 'rgba(16, 20, 30, 0.56)';
  ctx.fillText(spec.subtitle, 90, 964);

  const bars = [
    { y: 1052, w: 680, color: 'rgba(16, 20, 30, 0.16)' },
    { y: 1102, w: 510, color: 'rgba(16, 20, 30, 0.10)' },
    { y: 1152, w: 360, color: 'rgba(16, 20, 30, 0.10)' },
  ];
  for (const b of bars) {
    drawRoundRect(ctx, 88, b.y, b.w, 18, 9);
    ctx.fillStyle = b.color;
    ctx.fill();
  }

  drawRoundRect(ctx, 88, 1236, 160, 10, 5);
  ctx.fillStyle = spec.accent;
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 16;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 4. HDR Optical Fiber Custom GLSL Shader Material
 * True HDR values (> 1.2) trigger selective cinematic bloom ONLY on fibers & pulses!
 */
function createOpticalFiberMaterial(phaseOffset) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uDraw: { value: 0 },
      uFade: { value: 0 },
      uPhase: { value: phaseOffset },
      uColorBase: { value: new THREE.Color('#b6c4f2') },
      uColorPulse: { value: new THREE.Color('#ff832e') },
      uColorCore: { value: new THREE.Color('#fff9ef') },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uDraw;
      uniform float uFade;
      uniform float uPhase;
      uniform vec3 uColorBase;
      uniform vec3 uColorPulse;
      uniform vec3 uColorCore;
      varying vec2 vUv;

      void main() {
        float u = vUv.x;
        float revealMask = smoothstep(uDraw + 0.02, uDraw - 0.05, u);
        float endFeather = smoothstep(0.0, 0.04, u) * smoothstep(1.0, 0.94, u);

        // Clean fine optical-fiber filament
        float baseGlow = 0.48 * endFeather;

        // Three rhythmic pulses gliding smoothly from document (0) -> central folder (1)
        float p1 = fract(uTime * 0.65 + uPhase);
        float p2 = fract(uTime * 0.65 + uPhase + 0.34);
        float p3 = fract(uTime * 0.65 + uPhase + 0.68);

        float d1 = exp(-pow((u - p1) * 14.0, 2.0)) * smoothstep(0.0, 0.06, p1) * smoothstep(1.0, 0.92, p1);
        float d2 = exp(-pow((u - p2) * 16.0, 2.0)) * smoothstep(0.0, 0.06, p2) * smoothstep(1.0, 0.92, p2);
        float d3 = exp(-pow((u - p3) * 18.0, 2.0)) * smoothstep(0.0, 0.06, p3) * smoothstep(1.0, 0.92, p3);
        float tail1 = smoothstep(p1 - 0.17, p1, u) * step(u, p1) * 0.55 * smoothstep(1.0, 0.90, p1);

        float pulseEnergy = clamp(d1 * 1.45 + d2 * 1.15 + d3 * 0.90 + tail1, 0.0, 2.0);
        float coreEnergy = clamp(pow(d1, 2.0) + pow(d2, 2.0) * 0.85, 0.0, 1.8);

        // HDR intensity so selective bloom makes only optical impulses softly glow
        vec3 col = uColorBase * baseGlow * 1.15
                 + uColorPulse * pulseEnergy * 2.15
                 + uColorCore * coreEnergy * 2.45;

        float alpha = clamp((baseGlow + pulseEnergy * 0.95) * revealMask * uFade, 0.0, 1.0);
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(col * uFade, alpha);
      }
    `,
  });
}

/**
 * 5. Main Scene Bootstrapper
 */
export async function initCentralSystem({ canvas, logoUrl, width = 1920, height = 1080 }) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  });
  renderer.setSize(width, height, false);
  renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = false;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#07080B');

  const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 60);
  camera.position.set(0, 0.52, 8.45);
  camera.lookAt(0, -0.08, 0);

  const envTex = createStudioEnvironment(renderer);
  scene.environment = envTex;

  // Selective HDR Bloom: threshold = 1.18 keeps white cards & etched logo 100% razor-sharp!
  const composer = new EffectComposer(renderer);
  composer.setSize(width, height);
  composer.addPass(new RenderPass(scene, camera));
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.30, 0.45, 1.18);
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());

  // ---------------------------------------------------------------------------
  // Balanced Studio Lighting Rig (Even exposure across all 5 cards, crisp rims)
  // ---------------------------------------------------------------------------
  const hemiLight = new THREE.HemisphereLight('#d6dffa', '#0e1017', 0.42);
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight('#fff8f0', 1.45);
  keyLight.position.set(-4.2, 6.8, 7.2);
  scene.add(keyLight);

  const fillLight = new THREE.DirectionalLight('#c4cef2', 0.85);
  fillLight.position.set(5.2, 4.0, 5.5);
  scene.add(fillLight);

  const rimLight = new THREE.DirectionalLight('#cbd5f7', 1.9);
  rimLight.position.set(3.5, 5.2, -6.5);
  scene.add(rimLight);

  // Subtle grazing sweep light (kept refined so it never overexposes white cards)
  const sweepLight = new THREE.PointLight('#eef3ff', 1.1, 14, 1.6);
  sweepLight.position.set(-2.8, 2.5, 4.2);
  scene.add(sweepLight);

  // Subtle warm amber low accent (very restrained)
  const amberFill = new THREE.PointLight('#e86a1c', 0.85, 12, 1.8);
  amberFill.position.set(-4.6, -2.0, 3.8);
  scene.add(amberFill);

  // ---------------------------------------------------------------------------
  // Infinite Seamless Graphite Studio Cyclorama Backdrop (ZERO hard horizon line!)
  // ---------------------------------------------------------------------------
  const backdropDome = new THREE.Mesh(
    new THREE.SphereGeometry(32, 40, 28),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: {
        uCenter: { value: new THREE.Color('#131620') },
        uMid: { value: new THREE.Color('#090b10') },
        uEdge: { value: new THREE.Color('#050609') },
      },
      vertexShader: `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uCenter;
        uniform vec3 uMid;
        uniform vec3 uEdge;
        varying vec3 vDir;
        void main() {
          // Soft architectural graphite studio halo centered behind the hero folder
          float backSpot = clamp(dot(vDir, normalize(vec3(0.0, 0.04, -1.0))), 0.0, 1.0);
          float radial = pow(backSpot, 3.2);
          // Subtle warm-graphite floor bounce below without any sharp edge
          float floorMist = smoothstep(0.05, -0.42, vDir.y) * smoothstep(-0.92, -0.35, vDir.y) * 0.28;
          vec3 col = mix(uEdge, uMid, smoothstep(0.15, 0.85, backSpot));
          col = mix(col, uCenter, radial * 0.85 + floorMist);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    })
  );
  scene.add(backdropDome);

  // Ultra-soft ambient floating grounding shadow on invisible surface
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = 512;
  shadowCanvas.height = 512;
  const sCtx = shadowCanvas.getContext('2d');
  const sGrad = sCtx.createRadialGradient(256, 256, 8, 256, 256, 240);
  sGrad.addColorStop(0, 'rgba(0, 0, 0, 0.68)');
  sGrad.addColorStop(0.45, 'rgba(0, 0, 0, 0.25)');
  sGrad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  sCtx.fillStyle = sGrad;
  sCtx.fillRect(0, 0, 512, 512);
  const shadowTex = new THREE.CanvasTexture(shadowCanvas);

  const floorShadow = new THREE.Mesh(
    new THREE.PlaneGeometry(6.2, 3.2),
    new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.78,
    })
  );
  floorShadow.rotation.x = -Math.PI / 2;
  floorShadow.position.set(0, -1.96, 0.05);
  scene.add(floorShadow);

  // Subtle floor reflection light kiss under folder (fades smoothly to 0 — zero edge!)
  const glowCanvas = document.createElement('canvas');
  glowCanvas.width = 512;
  glowCanvas.height = 512;
  const gCtx = glowCanvas.getContext('2d');
  const gGrad = gCtx.createRadialGradient(256, 256, 6, 256, 256, 240);
  gGrad.addColorStop(0, 'rgba(232, 128, 56, 0.28)');
  gGrad.addColorStop(0.42, 'rgba(180, 195, 235, 0.08)');
  gGrad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  gCtx.fillStyle = gGrad;
  gCtx.fillRect(0, 0, 512, 512);
  const floorBounceTex = new THREE.CanvasTexture(glowCanvas);

  const floorBounce = new THREE.Mesh(
    new THREE.PlaneGeometry(7.5, 4.4),
    new THREE.MeshBasicMaterial({
      map: floorBounceTex,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      opacity: 0.24,
    })
  );
  floorBounce.rotation.x = -Math.PI / 2;
  floorBounce.position.set(0, -1.97, 0.15);
  scene.add(floorBounce);

  // ---------------------------------------------------------------------------
  // HERO OBJECT: Smoked Black Translucent Architectural Glass Folder
  // ---------------------------------------------------------------------------
  const folderRoot = new THREE.Group();
  folderRoot.position.set(0, -0.24, 0.14);
  scene.add(folderRoot);

  // Back glass panel (deep smoked graphite glass with crisp beveled reflections)
  const backGlassMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#191d28'),
    metalness: 0.06,
    roughness: 0.18,
    transmission: 0.45,
    ior: 1.52,
    thickness: 0.9,
    attenuationColor: new THREE.Color('#10131b'),
    attenuationDistance: 1.0,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    specularIntensity: 1.0,
    specularColor: new THREE.Color('#e8eeff'),
    envMapIntensity: 2.0,
  });

  // Front flap: TRUE frosted smoked dark glass!
  // Balanced Beer-Lambert attenuation reveals the softly refracted frosted-white documents behind the smoked glass!
  const frontGlassMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#6a738a'),
    metalness: 0.02,
    roughness: 0.25,
    transmission: 0.84,
    ior: 1.48,
    thickness: 0.42,
    attenuationColor: new THREE.Color('#343b4c'),
    attenuationDistance: 1.85,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    specularIntensity: 1.0,
    specularColor: new THREE.Color('#f0f4ff'),
    envMapIntensity: 2.35,
  });

  // Delicate cool-white optical rim trace on beveled glass edges
  const rimEdgeMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#c8d4f4'),
    transparent: true,
    opacity: 0.24,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const backShape = createFolderBackShape(3.28, 2.38, 0.34, 0.22);
  const backGeo = new THREE.ExtrudeGeometry(backShape, {
    depth: 0.11,
    bevelEnabled: true,
    bevelThickness: 0.036,
    bevelSize: 0.032,
    bevelSegments: 6,
    curveSegments: 36,
  });
  backGeo.translate(0, 0, -0.35);
  const backMesh = new THREE.Mesh(backGeo, backGlassMat);
  folderRoot.add(backMesh);

  const backRim = createShapeRimTube(backShape, -0.22, 0.0065, rimEdgeMat);
  folderRoot.add(backRim);

  // Inner dark titanium spine & subtle side rails for mechanical credibility
  const spineMat = new THREE.MeshPhysicalMaterial({
    color: '#11141c',
    metalness: 0.65,
    roughness: 0.26,
    clearcoat: 0.75,
    envMapIntensity: 1.5,
  });
  const spineMesh = new THREE.Mesh(new THREE.BoxGeometry(2.96, 0.07, 0.58), spineMat);
  spineMesh.position.set(0, -1.16, -0.02);
  folderRoot.add(spineMesh);

  // Hinged smoked-glass front flap
  const frontPivot = new THREE.Group();
  frontPivot.position.set(0, -1.18, 0.26);
  folderRoot.add(frontPivot);

  const frontShape = createFolderFrontShape(3.30, 1.94, 0.21);
  const frontGeo = new THREE.ExtrudeGeometry(frontShape, {
    depth: 0.085,
    bevelEnabled: true,
    bevelThickness: 0.032,
    bevelSize: 0.026,
    bevelSegments: 6,
    curveSegments: 36,
  });
  const frontMesh = new THREE.Mesh(frontGeo, frontGlassMat);
  frontPivot.add(frontMesh);

  const frontRim = createShapeRimTube(frontShape, 0.11, 0.0075, rimEdgeMat);
  frontPivot.add(frontRim);

  // Laser-etched real MIKXALINK logo on the smoked-glass front (PBR lit, zero bloom blowout!)
  const logoTex = await new Promise((resolve) => {
    const loader = new THREE.TextureLoader();
    loader.load(
      logoUrl,
      (t) => {
        t.colorSpace = THREE.SRGBColorSpace;
        t.anisotropy = 16;
        resolve(t);
      },
      undefined,
      () => resolve(null)
    );
  });

  if (logoTex) {
    const logoAspect = logoTex.image ? logoTex.image.width / logoTex.image.height : 3.71;
    const logoH = 0.42;
    const logoW = logoH * logoAspect;
    const logoPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(logoW, logoH),
      new THREE.MeshStandardMaterial({
        map: logoTex,
        transparent: true,
        color: new THREE.Color('#dfe5f2'),
        roughness: 0.28,
        metalness: 0.25,
        emissive: new THREE.Color('#ffffff'),
        emissiveMap: logoTex,
        emissiveIntensity: 0.34,
        opacity: 0.92,
        depthWrite: false,
      })
    );
    logoPlane.position.set(-0.02, 0.78, 0.128);
    frontPivot.add(logoPlane);
  }

  // Interior luminous core & dynamic warm point light (illuminates cavity & smoked glass on pulse arrival!)
  const innerLight = new THREE.PointLight('#ff9848', 0.0, 8.0, 1.7);
  innerLight.position.set(0, 0.05, 0.04);
  folderRoot.add(innerLight);

  // Soft interior volumetric glow halo inside the open mouth of the folder
  const coreGlowCanvas = document.createElement('canvas');
  coreGlowCanvas.width = 256;
  coreGlowCanvas.height = 256;
  const cgCtx = coreGlowCanvas.getContext('2d');
  const cg = cgCtx.createRadialGradient(128, 128, 4, 128, 128, 124);
  cg.addColorStop(0, 'rgba(255, 240, 215, 1.0)');
  cg.addColorStop(0.28, 'rgba(255, 148, 66, 0.65)');
  cg.addColorStop(0.65, 'rgba(232, 106, 28, 0.18)');
  cg.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
  cgCtx.fillStyle = cg;
  cgCtx.fillRect(0, 0, 256, 256);
  const coreGlowTex = new THREE.CanvasTexture(coreGlowCanvas);

  const innerCoreMat = new THREE.MeshBasicMaterial({
    map: coreGlowTex,
    color: new THREE.Color('#ffc085').multiplyScalar(1.6), // HDR glow for gentle bloom
    transparent: true,
    opacity: 0.0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const innerCore = new THREE.Mesh(new THREE.PlaneGeometry(3.1, 1.4), innerCoreMat);
  innerCore.position.set(0, 0.24, -0.02);
  folderRoot.add(innerCore);

  // ---------------------------------------------------------------------------
  // FIVE FROSTED-WHITE 3D GLASS DOCUMENTS
  // Crucial: Opaque PBR meshes so Three.js renders them INSIDE the smoked-glass transmission pass!
  // ---------------------------------------------------------------------------
  const docWidth = 1.24;
  const docHeight = 1.62;
  const docShape = createRoundedRectShape(docWidth, docHeight, 0.11);
  const docExtrudeGeo = new THREE.ExtrudeGeometry(docShape, {
    depth: 0.044,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.013,
    bevelSegments: 4,
    curveSegments: 24,
  });
  docExtrudeGeo.translate(0, 0, -0.022);

  // Rounded plane for crisp UV-mapped front face (opaque -> visible through smoked glass!)
  const faceShape = createRoundedRectShape(docWidth - 0.024, docHeight - 0.024, 0.095);
  const faceGeo = new THREE.ShapeGeometry(faceShape, 24);
  // Normalize ShapeGeometry UVs from [-w/2, w/2] to [0, 1]
  const posAttrFace = faceGeo.attributes.position;
  const uvArr = new Float32Array(posAttrFace.count * 2);
  const fw = docWidth - 0.024;
  const fh = docHeight - 0.024;
  for (let i = 0; i < posAttrFace.count; i++) {
    uvArr[i * 2] = (posAttrFace.getX(i) + fw / 2) / fw;
    uvArr[i * 2 + 1] = (posAttrFace.getY(i) + fh / 2) / fh;
  }
  faceGeo.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));

  const docGlassBodyMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#dfe5f2'),
    metalness: 0.02,
    roughness: 0.26,
    clearcoat: 0.85,
    clearcoatRoughness: 0.14,
    sheen: 0.55,
    sheenRoughness: 0.35,
    sheenColor: new THREE.Color('#ffffff'),
    specularIntensity: 0.85,
    envMapIntensity: 1.25,
  });

  const docBackMat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#d2dae9'),
    roughness: 0.34,
    metalness: 0.02,
    clearcoat: 0.65,
    envMapIntensity: 1.1,
  });

  const docRimMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color('#ffffff'),
    transparent: true,
    opacity: 0.26,
    depthWrite: false,
  });

  const docNodes = DOC_SPECS.map((spec) => {
    const group = new THREE.Group();

    const slab = new THREE.Mesh(docExtrudeGeo, docGlassBodyMat);
    group.add(slab);

    const faceTex = createDocumentFaceTexture(spec);
    const faceMat = new THREE.MeshPhysicalMaterial({
      map: faceTex,
      roughness: 0.32,
      metalness: 0.02,
      clearcoat: 0.72,
      clearcoatRoughness: 0.18,
      envMapIntensity: 0.78,
    });
    const facePlane = new THREE.Mesh(faceGeo, faceMat);
    facePlane.position.z = 0.038;
    group.add(facePlane);

    const backPlane = new THREE.Mesh(faceGeo, docBackMat);
    backPlane.rotation.y = Math.PI;
    backPlane.position.z = -0.038;
    group.add(backPlane);

    const rim = createShapeRimTube(docShape, 0.034, 0.004, docRimMat);
    group.add(rim);

    // Subtle HDR optical port emitter at bottom-center edge
    const portDot = new THREE.Mesh(
      new THREE.SphereGeometry(0.036, 16, 16),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#ffaa55').multiplyScalar(2.0),
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
      })
    );
    portDot.position.set(0, -docHeight / 2 + 0.015, 0.0);
    group.add(portDot);

    scene.add(group);

    return {
      spec,
      group,
      portDot,
      fiberMat: createOpticalFiberMaterial(spec.stagger * 0.42),
      fiberMesh: null,
    };
  });

  const fiberGroup = new THREE.Group();
  scene.add(fiberGroup);

  /**
   * Graceful 3D optical fiber arching cleanly FROM each document's bottom port
   * DIRECTLY INTO the open glowing cavity of the smoked-glass folder!
   */
  function rebuildFiberForNode(node, startWorld, endWorld) {
    if (node.fiberMesh) {
      node.fiberMesh.geometry.dispose();
      fiberGroup.remove(node.fiberMesh);
    }

    const sideSign = Math.sign(startWorld.x);
    const isOuter = Math.abs(startWorld.x) > 2.5;

    let ctrl1;
    let ctrl2;
    if (isOuter) {
      // Far-left / far-right cards sweep gracefully inward and dive cleanly INTO the open pocket behind the front lip
      ctrl1 = new THREE.Vector3(startWorld.x * 0.84, startWorld.y - 0.56, startWorld.z * 0.55);
      ctrl2 = new THREE.Vector3(sideSign * 1.18, endWorld.y + 0.52, endWorld.z - 0.04);
    } else {
      // Upper-arc cards flow gracefully down-and-forward right into the open pocket!
      ctrl1 = new THREE.Vector3(startWorld.x * 0.88, startWorld.y - 0.42, startWorld.z + 0.22);
      ctrl2 = new THREE.Vector3(startWorld.x * 0.34, endWorld.y + 0.44, endWorld.z + 0.04);
    }

    const curve = new THREE.CatmullRomCurve3([startWorld, ctrl1, ctrl2, endWorld]);
    const geo = new THREE.TubeGeometry(curve, 72, 0.0125, 8, false);
    const mesh = new THREE.Mesh(geo, node.fiberMat);
    fiberGroup.add(mesh);
    node.fiberMesh = mesh;
  }

  // Ultra-subtle periodic ambient dust particles for studio depth
  const dustCount = 40;
  const dustGeo = new THREE.BufferGeometry();
  const dustBase = new Float32Array(dustCount * 3);
  const dustPos = new Float32Array(dustCount * 3);
  for (let i = 0; i < dustCount; i++) {
    const a = (i * 137.508 * Math.PI) / 180;
    const r = 3.2 + ((i * 73) % 100) / 15;
    dustBase[i * 3] = Math.cos(a) * r;
    dustBase[i * 3 + 1] = (((i * 41) % 100) / 100 - 0.35) * 4.8;
    dustBase[i * 3 + 2] = Math.sin(a) * r * 0.65 - 1.8;
  }
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dustMat = new THREE.PointsMaterial({
    color: '#9aa8cc',
    size: 0.022,
    transparent: true,
    opacity: 0.18,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const dustPoints = new THREE.Points(dustGeo, dustMat);
  scene.add(dustPoints);

  // ---------------------------------------------------------------------------
  // 6. DETERMINISTIC TIMELINE EVALUATOR (0.0s → 15.0s, Seamless Loop)
  // ---------------------------------------------------------------------------
  function evaluateScene(tRaw) {
    const t = ((tRaw % DURATION) + DURATION) % DURATION;
    const loopAngle = (t / DURATION) * Math.PI * 2;

    const floatY = Math.sin(loopAngle * 2) * 0.05;
    const folderBaseY = -0.24;

    // Scene 02 (2.0 -> 3.85): opens smoothly; Scene 05 (13.35 -> 14.8): closes back to 0.000
    const openUp = quinticInOut((t - 2.0) / 1.85);
    const closeDown = 1.0 - quinticInOut((t - 13.35) / 1.45);
    const openAmount = openUp * closeDown;

    frontPivot.rotation.x = openAmount * 0.44;

    const expandCamWeight =
      quinticInOut((t - 3.6) / 2.6) * (1.0 - quinticInOut((t - 12.1) / 2.65));

    folderRoot.position.set(0, folderBaseY - expandCamWeight * 0.28 + floatY, 0.14);
    folderRoot.rotation.y = Math.sin(loopAngle) * 0.08;
    folderRoot.rotation.x = -0.04 + expandCamWeight * 0.04;

    floorShadow.scale.setScalar(1.0 + floatY * 0.35 + expandCamWeight * 0.08);
    floorShadow.material.opacity = 0.78 - floatY * 0.35;

    sweepLight.position.set(
      Math.cos(loopAngle - 0.85) * 4.2,
      2.7 + Math.sin(loopAngle * 2) * 0.4,
      4.2 + Math.sin(loopAngle) * 0.9
    );

    // Cinematic camera choreography (exact match at t=0 and t=15)
    const revealDolly = smoothstep(0.0, 2.2, t) * (1.0 - smoothstep(13.2, 15.0, t));
    const orbitArc =
      quinticInOut((t - 3.8) / 3.2) * (1.0 - quinticInOut((t - 11.9) / 2.9));

    const camX = Math.sin(loopAngle) * 0.44 * orbitArc;
    const camY = 0.50 - revealDolly * 0.05 + orbitArc * 0.48;
    const camZ = 8.45 - revealDolly * 0.56 + orbitArc * 1.58;
    camera.position.set(camX, camY, camZ);
    camera.lookAt(0, -0.08 + orbitArc * 0.30, 0);

    // Optical fiber envelope (Scene 04: 8.0 -> 12.6)
    const fiberDraw = cubicOut((t - 7.95) / 1.05);
    const fiberFadeIn = smoothstep(7.9, 8.35, t);
    const fiberFadeOut = 1.0 - smoothstep(11.75, 12.55, t);
    const fiberFade = fiberFadeIn * fiberFadeOut;

    // Pulse arrival impact inside smoked-glass cavity
    let arrivalPulseSum = 0;
    if (fiberFade > 0.01) {
      for (const node of docNodes) {
        const ph = node.spec.stagger * 0.42;
        for (const shift of [0.0, 0.34, 0.68]) {
          const p = (t * 0.65 + ph + shift) % 1.0;
          arrivalPulseSum += Math.exp(-Math.pow((p - 0.94) * 14.0, 2.0));
        }
      }
    }
    const pulseBoost = Math.min(arrivalPulseSum, 2.5) * fiberFade;

    // Warm subtle luminescence inside smoked glass on opening & pulse arrivals
    innerLight.intensity = openAmount * 1.35 + pulseBoost * 2.15;
    innerCoreMat.opacity = clamp01(openAmount * 0.28 + pulseBoost * 0.48);
    innerCore.scale.set(
      1.0 + pulseBoost * 0.14,
      1.0 + pulseBoost * 0.16,
      1.0
    );
    floorBounce.material.opacity = 0.18 + openAmount * 0.16 + pulseBoost * 0.24;

    // Update matrix before mapping local nested positions
    folderRoot.updateMatrixWorld(true);

    // Target anchor point cleanly inside the open luminous folder mouth
    const folderMouthWorld = new THREE.Vector3(
      folderRoot.position.x,
      folderRoot.position.y + 0.32,
      folderRoot.position.z + 0.04
    );

    docNodes.forEach((node, idx) => {
      const { spec, group, portDot, fiberMat } = node;

      // Exact nested fanned position INSIDE the smoked glass folder
      const nestedLocal = new THREE.Vector3(
        spec.nestedOffset.x,
        -0.02 + spec.nestedOffset.y,
        spec.nestedOffset.z - 0.02
      );
      const nestedWorld = nestedLocal.clone().applyMatrix4(folderRoot.matrixWorld);

      const riseStart = 2.25 + spec.stagger * 0.48;
      const riseProg = cubicInOut((t - riseStart) / 1.55);

      const expStart = 3.85 + spec.stagger * 0.72;
      const expProg = quinticInOut((t - expStart) / 3.05);

      const retStart = 11.95 + (0.88 - spec.stagger) * 0.52;
      const retProg = quinticInOut((t - retStart) / 1.72);

      const outFactor = expProg * (1.0 - retProg);
      const liftFactor = clamp01(riseProg * (1.0 - retProg));

      const orbitDriftX = Math.sin(loopAngle * 2 + idx * 1.25) * 0.10 * outFactor;
      const orbitDriftY = Math.cos(loopAngle * 2 + idx * 1.4) * 0.11 * outFactor;
      const orbitDriftZ = Math.sin(loopAngle * 2 + idx * 0.9) * 0.13 * outFactor;

      const liftedPos = new THREE.Vector3(
        folderRoot.position.x + spec.nestedOffset.x * 1.35,
        folderRoot.position.y + 0.94 + spec.nestedOffset.y * 1.5,
        folderRoot.position.z + spec.nestedOffset.z * 0.85
      );

      const targetOrbit = new THREE.Vector3(
        spec.orbitPos.x + orbitDriftX,
        spec.orbitPos.y + orbitDriftY,
        spec.orbitPos.z + orbitDriftZ
      );

      const posStage1 = nestedWorld.clone().lerp(liftedPos, liftFactor);
      const finalPos = posStage1.clone().lerp(targetOrbit, outFactor);
      finalPos.y += Math.sin(outFactor * Math.PI) * 0.24;

      group.position.copy(finalPos);
      group.scale.setScalar(lerp(0.84, 1.0, outFactor));

      const rotX = lerp(
        folderRoot.rotation.x,
        spec.orbitRot.x + Math.cos(loopAngle * 2 + idx) * 0.022,
        outFactor
      );
      const rotY = lerp(
        folderRoot.rotation.y,
        spec.orbitRot.y + Math.sin(loopAngle * 2 + idx) * 0.036,
        outFactor
      );
      const rotZ = lerp(spec.nestedRotZ, spec.orbitRot.z, outFactor);
      group.rotation.set(rotX, rotY, rotZ);

      fiberMat.uniforms.uTime.value = t;
      fiberMat.uniforms.uDraw.value = fiberDraw;
      fiberMat.uniforms.uFade.value = fiberFade;
      portDot.material.opacity = fiberFade * 0.92;

      if (fiberFade > 0.005) {
        group.updateMatrixWorld(true);
        const anchorWorld = new THREE.Vector3(0, -docHeight / 2 + 0.02, 0.0).applyMatrix4(
          group.matrixWorld
        );
        // Slightly spread landing points along the interior width of the folder mouth
        const mouthTarget = folderMouthWorld.clone();
        mouthTarget.x += (idx - 2) * 0.24;
        rebuildFiberForNode(node, anchorWorld, mouthTarget);
        node.fiberMesh.visible = true;
      } else if (node.fiberMesh) {
        node.fiberMesh.visible = false;
      }
    });

    const posAttr = dustGeo.attributes.position;
    for (let i = 0; i < dustCount; i++) {
      posAttr.setXYZ(
        i,
        dustBase[i * 3] + Math.sin(loopAngle + i) * 0.14,
        dustBase[i * 3 + 1] + Math.cos(loopAngle + i * 0.7) * 0.12,
        dustBase[i * 3 + 2]
      );
    }
    posAttr.needsUpdate = true;
  }

  function renderDocumentsReferenceLineup() {
    folderRoot.visible = false;
    floorShadow.visible = false;
    floorBounce.visible = false;
    fiberGroup.visible = false;
    camera.position.set(0, 0.04, 8.95);
    camera.lookAt(0, 0.0, 0);
    sweepLight.position.set(-2.2, 3.0, 5.6);

    const xs = [-3.36, -1.68, 0, 1.68, 3.36];
    docNodes.forEach((node, idx) => {
      node.group.visible = true;
      node.group.position.set(xs[idx], idx % 2 === 0 ? 0.08 : -0.08, idx === 2 ? 0.22 : 0);
      node.group.rotation.set(0.02, (2 - idx) * 0.08, 0);
      node.group.scale.setScalar(1.02);
      node.portDot.material.opacity = 0;
    });
    composer.render();

    folderRoot.visible = true;
    floorShadow.visible = true;
    floorBounce.visible = true;
    fiberGroup.visible = true;
  }

  function renderFolderHeroStill() {
    evaluateScene(0.0);
    camera.position.set(-0.62, 0.36, 6.25);
    camera.lookAt(0, -0.18, 0.12);
    folderRoot.rotation.y = 0.15;
    folderRoot.rotation.x = -0.04;
    folderRoot.updateMatrixWorld(true);
    // Keep documents tightly nested inside tilted hero folder
    docNodes.forEach((node) => {
      const { spec, group } = node;
      const nestedLocal = new THREE.Vector3(
        spec.nestedOffset.x,
        -0.02 + spec.nestedOffset.y,
        spec.nestedOffset.z - 0.02
      );
      group.position.copy(nestedLocal.applyMatrix4(folderRoot.matrixWorld));
      group.rotation.set(folderRoot.rotation.x, folderRoot.rotation.y, spec.nestedRotZ);
      group.scale.setScalar(0.84);
    });
    innerLight.intensity = 0.75;
    innerCoreMat.opacity = 0.12;
    sweepLight.position.set(-2.2, 2.8, 4.4);
    composer.render();
  }

  function renderAt(seconds) {
    evaluateScene(seconds);
    composer.render();
  }

  renderAt(0);

  return {
    duration: DURATION,
    renderAt,
    renderFolderHeroStill,
    renderDocumentsReferenceLineup,
  };
}
