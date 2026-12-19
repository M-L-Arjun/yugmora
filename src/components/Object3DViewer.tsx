import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ChevronDown,
  ChevronUp,
  Eye,
  Layers,
  Link2,
  Maximize2,
  Minimize2,
  RotateCcw,
} from 'lucide-react';
import type { ModelDefinition, Viewer3DState } from '../types/axiom';

interface Object3DViewerProps {
  model: ModelDefinition;
  viewerState: Viewer3DState;
  onSelectComponent: (componentId: string | null) => void;
  onChangeExploded: (val: number) => void;
  onToggleTransparency: () => void;
  onToggleConnections: () => void;
  onReset: () => void;
  onClearIsolation: () => void;
  dockClassName?: string;
}

const _vecA = new THREE.Vector3();
const _vecB = new THREE.Vector3();
const _targetCamPos = new THREE.Vector3();
const _targetControlsLook = new THREE.Vector3();

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createRoundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const s = new THREE.Shape();
  const hw = w / 2;
  const hh = h / 2;
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

function createGrilleTexture(maxAniso: number): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const size = 256;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const ctx = colorCanvas.getContext('2d')!;
  ctx.fillStyle = '#262b31';
  ctx.fillRect(0, 0, size, size);

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;
  bCtx.fillStyle = '#dcdcdc';
  bCtx.fillRect(0, 0, size, size);

  const step = 16;
  for (let y = 0; y < size + step; y += step) {
    const offset = ((y / step) % 2) * (step / 2);
    for (let x = -step; x < size + step; x += step) {
      const cx = x + offset;
      ctx.beginPath();
      ctx.arc(cx, y, 4.4, 0, Math.PI * 2);
      ctx.fillStyle = '#090b0d';
      ctx.fill();
      bCtx.beginPath();
      bCtx.arc(cx, y, 4.5, 0, Math.PI * 2);
      bCtx.fillStyle = '#101010';
      bCtx.fill();
    }
  }
  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);
  map.anisotropy = maxAniso;

  const bump = new THREE.CanvasTexture(bumpCanvas);
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(2, 2);
  bump.anisotropy = maxAniso;
  return { map, bump };
}

function createPcbTexture(maxAniso: number, labelText: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0d3d2f';
  ctx.fillRect(0, 0, 512, 512);

  ctx.strokeStyle = 'rgba(20, 95, 70, 0.55)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 512; i += 12) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
  }

  ctx.strokeStyle = '#3da374';
  ctx.lineWidth = 3;
  const traces = [
    [[40, 80], [180, 80], [210, 110], [210, 260]],
    [[40, 130], [160, 130], [190, 160], [190, 320]],
    [[470, 90], [320, 90], [290, 120], [290, 260]],
    [[460, 410], [330, 410], [300, 360], [220, 360]],
  ];
  traces.forEach((line) => {
    ctx.beginPath();
    ctx.moveTo(line[0][0], line[0][1]);
    for (let i = 1; i < line.length; i++) ctx.lineTo(line[i][0], line[i][1]);
    ctx.stroke();
  });

  ctx.fillStyle = '#d4af37';
  [[40, 80], [470, 90], [460, 410], [140, 60], [180, 60], [220, 60], [350, 450]].forEach(
    ([x, y]) => {
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.fill();
    }
  );

  ctx.fillStyle = '#e5e7eb';
  ctx.font = 'bold 22px monospace';
  ctx.fillText(labelText, 24, 46);
  ctx.font = '14px monospace';
  ctx.fillStyle = 'rgba(229,231,235,0.75)';
  ctx.fillText('ILLUSTRATIVE REF PCB', 24, 480);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 12, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0,0,0,0.68)');
  grad.addColorStop(0.5, 'rgba(0,0,0,0.32)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(c);
}

interface SharedTextures {
  grilleMap: THREE.CanvasTexture;
  grilleBump: THREE.CanvasTexture;
  pcbTex: THREE.CanvasTexture;
}

function buildModelParts(
  modelId: ModelDefinition['id'],
  registerPart: (id: string, group: THREE.Group) => void,
  tex: SharedTextures
) {
  const darkMetal = () =>
    new THREE.MeshStandardMaterial({ color: 0x262b32, metalness: 0.72, roughness: 0.36 });
  const brushedAl = () =>
    new THREE.MeshPhysicalMaterial({
      color: 0x9aa4b2,
      metalness: 0.9,
      roughness: 0.24,
      clearcoat: 0.3,
    });
  const glassMat = (tint = 0x1e293b, op = 0.42) =>
    new THREE.MeshPhysicalMaterial({
      color: tint,
      metalness: 0.08,
      roughness: 0.08,
      transparent: true,
      opacity: op,
      clearcoat: 1.0,
    });
  const pcbMat = () =>
    new THREE.MeshStandardMaterial({ map: tex.pcbTex, roughness: 0.45, metalness: 0.22 });
  const copperMat = () =>
    new THREE.MeshStandardMaterial({ color: 0xb87333, metalness: 0.92, roughness: 0.28 });
  const batteryMat = () =>
    new THREE.MeshStandardMaterial({ color: 0x1c2530, metalness: 0.28, roughness: 0.46 });
  const polymerMat = (hex = 0x1f242b) =>
    new THREE.MeshStandardMaterial({ color: hex, metalness: 0.14, roughness: 0.62 });

  if (modelId === 'water_bottle') {
    const capGroup = new THREE.Group();
    const capBody = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.44, 0.38, 40), polymerMat(0x181c21));
    capBody.position.y = 1.24;
    capGroup.add(capBody);
    const loop = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.045, 14, 32, Math.PI), brushedAl());
    loop.position.y = 1.44;
    capGroup.add(loop);
    registerPart('bottle_cap', capGroup);

    const ringGroup = new THREE.Group();
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.35, 0.045, 16, 40),
      new THREE.MeshStandardMaterial({ color: 0x22d3ee, roughness: 0.55, metalness: 0.08 })
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 1.02;
    ringGroup.add(ring);
    registerPart('sealing_ring', ringGroup);

    const neckGroup = new THREE.Group();
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.37, 0.48, 0.36, 40), brushedAl());
    neck.position.y = 0.86;
    neckGroup.add(neck);
    for (let i = 0; i < 3; i++) {
      const th = new THREE.Mesh(new THREE.TorusGeometry(0.38, 0.018, 10, 40), brushedAl());
      th.rotation.x = Math.PI / 2;
      th.position.y = 0.88 + i * 0.08;
      neckGroup.add(th);
    }
    registerPart('threaded_neck', neckGroup);

    const bodyGroup = new THREE.Group();
    const outerCyl = new THREE.Mesh(
      new THREE.CylinderGeometry(0.58, 0.58, 1.85, 48, 1, true),
      new THREE.MeshStandardMaterial({
        color: 0x2b3644,
        metalness: 0.52,
        roughness: 0.38,
        side: THREE.DoubleSide,
      })
    );
    outerCyl.position.y = -0.22;
    bodyGroup.add(outerCyl);
    const shoulder = new THREE.Mesh(
      new THREE.CylinderGeometry(0.42, 0.58, 0.24, 48),
      new THREE.MeshStandardMaterial({ color: 0x2b3644, metalness: 0.52, roughness: 0.38 })
    );
    shoulder.position.y = 0.78;
    bodyGroup.add(shoulder);
    registerPart('bottle_body', bodyGroup);

    const innerGroup = new THREE.Group();
    const liner = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 1.7, 40), copperMat());
    liner.position.y = -0.2;
    innerGroup.add(liner);
    const innerTop = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.46, 0.16, 40), brushedAl());
    innerTop.position.y = 0.72;
    innerGroup.add(innerTop);
    registerPart('inner_insulation', innerGroup);

    const baseGroup = new THREE.Group();
    const steelBase = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.56, 0.16, 48), brushedAl());
    steelBase.position.y = -1.18;
    baseGroup.add(steelBase);
    const bumper = new THREE.Mesh(new THREE.CylinderGeometry(0.59, 0.58, 0.08, 48), polymerMat(0x0f1216));
    bumper.position.y = -1.26;
    baseGroup.add(bumper);
    registerPart('bottle_base', baseGroup);
    return;
  }

  if (modelId === 'smartphone') {
    const mkSlab = (w: number, h: number, d: number, r: number, mat: THREE.Material) => {
      const geo = new THREE.ExtrudeGeometry(createRoundedRectShape(w, h, r), {
        depth: d,
        bevelEnabled: true,
        bevelThickness: 0.015,
        bevelSize: 0.015,
        bevelSegments: 3,
      });
      geo.center();
      return new THREE.Mesh(geo, mat);
    };

    const glassGroup = new THREE.Group();
    const glass = mkSlab(1.22, 2.52, 0.03, 0.18, glassMat(0x0f172a, 0.34));
    glass.position.z = 0.16;
    glassGroup.add(glass);
    registerPart('display_glass', glassGroup);

    const panelGroup = new THREE.Group();
    const panel = mkSlab(
      1.12,
      2.38,
      0.035,
      0.14,
      new THREE.MeshStandardMaterial({
        color: 0x0e1726,
        emissive: 0x0c4a6e,
        emissiveIntensity: 0.25,
        roughness: 0.2,
        metalness: 0.1,
      })
    );
    panel.position.z = 0.1;
    panelGroup.add(panel);
    registerPart('display_panel', panelGroup);

    const fCamGroup = new THREE.Group();
    const fCam = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.07, 20), darkMetal());
    fCam.rotation.x = Math.PI / 2;
    fCam.position.set(0, 1.05, 0.04);
    fCamGroup.add(fCam);
    registerPart('front_camera', fCamGroup);

    const rCamGroup = new THREE.Group();
    const island = mkSlab(0.46, 0.52, 0.08, 0.1, darkMetal());
    island.position.set(-0.28, 0.86, -0.17);
    rCamGroup.add(island);
    [
      [-0.36, 0.96],
      [-0.36, 0.75],
      [-0.18, 0.85],
    ].forEach(([lx, ly]) => {
      const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.07, 24), brushedAl());
      lens.rotation.x = Math.PI / 2;
      lens.position.set(lx, ly, -0.22);
      rCamGroup.add(lens);
    });
    registerPart('rear_camera', rCamGroup);

    const batGroup = new THREE.Group();
    const pouch = new THREE.Mesh(new THREE.BoxGeometry(0.76, 1.28, 0.08), batteryMat());
    pouch.position.set(0.14, -0.26, 0);
    batGroup.add(pouch);
    const batStripe = new THREE.Mesh(
      new THREE.BoxGeometry(0.55, 0.08, 0.085),
      new THREE.MeshStandardMaterial({ color: 0x22d3ee, emissive: 0x0e7490, emissiveIntensity: 0.35 })
    );
    batStripe.position.set(0.14, -0.1, 0);
    batGroup.add(batStripe);
    registerPart('battery', batGroup);

    const moboGroup = new THREE.Group();
    const board = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.38, 0.04), pcbMat());
    board.position.set(-0.32, 0.25, 0);
    moboGroup.add(board);
    const shield = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.36, 0.06), brushedAl());
    shield.position.set(-0.32, 0.35, 0.03);
    moboGroup.add(shield);
    registerPart('motherboard', moboGroup);

    const chgGroup = new THREE.Group();
    const subPcb = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.24, 0.04), pcbMat());
    subPcb.position.set(0, -1.04, 0);
    chgGroup.add(subPcb);
    const port = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.08, 0.09), brushedAl());
    port.position.set(0, -1.16, 0);
    chgGroup.add(port);
    registerPart('charging_assembly', chgGroup);

    const spkGroup = new THREE.Group();
    const spkBox = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.24, 0.08), polymerMat(0x161a1f));
    spkBox.position.set(0.32, -1.02, -0.04);
    spkGroup.add(spkBox);
    registerPart('speaker', spkGroup);

    const frameGroup = new THREE.Group();
    const frameShape = createRoundedRectShape(1.26, 2.56, 0.2);
    frameShape.holes.push(createRoundedRectShape(1.12, 2.42, 0.14));
    const frameGeo = new THREE.ExtrudeGeometry(frameShape, { depth: 0.16, bevelEnabled: false });
    frameGeo.center();
    const frame = new THREE.Mesh(frameGeo, brushedAl());
    frame.position.z = -0.02;
    frameGroup.add(frame);
    registerPart('midframe', frameGroup);

    const rearGroup = new THREE.Group();
    const rear = mkSlab(1.22, 2.52, 0.04, 0.18, darkMetal());
    rear.position.z = -0.14;
    rearGroup.add(rear);
    registerPart('rear_enclosure', rearGroup);
    return;
  }

  if (modelId === 'tablet') {
    const mkSlab = (w: number, h: number, d: number, r: number, mat: THREE.Material) => {
      const geo = new THREE.ExtrudeGeometry(createRoundedRectShape(w, h, r), {
        depth: d,
        bevelEnabled: true,
        bevelThickness: 0.015,
        bevelSize: 0.015,
        bevelSegments: 3,
      });
      geo.center();
      return new THREE.Mesh(geo, mat);
    };

    const gGrp = new THREE.Group();
    const glass = mkSlab(3.05, 2.15, 0.03, 0.14, glassMat(0x0f172a, 0.34));
    glass.position.z = 0.16;
    gGrp.add(glass);
    registerPart('display_glass', gGrp);

    const digGrp = new THREE.Group();
    const dig = mkSlab(2.86, 1.98, 0.02, 0.1, glassMat(0x22d3ee, 0.16));
    dig.position.z = 0.11;
    digGrp.add(dig);
    registerPart('touch_digitizer', digGrp);

    const pGrp = new THREE.Group();
    const panel = mkSlab(
      2.82,
      1.94,
      0.035,
      0.08,
      new THREE.MeshStandardMaterial({
        color: 0x0c1420,
        emissive: 0x075985,
        emissiveIntensity: 0.28,
        roughness: 0.22,
      })
    );
    panel.position.z = 0.05;
    pGrp.add(panel);
    registerPart('display_panel', pGrp);

    const batGrp = new THREE.Group();
    [-0.78, 0.02].forEach((bx) => {
      const cell = new THREE.Mesh(new THREE.BoxGeometry(0.74, 1.56, 0.065), batteryMat());
      cell.position.set(bx, 0, -0.02);
      batGrp.add(cell);
    });
    registerPart('battery_assembly', batGrp);

    const lbGrp = new THREE.Group();
    const lb = new THREE.Mesh(new THREE.BoxGeometry(0.68, 1.62, 0.04), pcbMat());
    lb.position.set(0.86, 0, -0.02);
    lbGrp.add(lb);
    const soc = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.36, 0.055), brushedAl());
    soc.position.set(0.86, 0.22, 0.01);
    lbGrp.add(soc);
    registerPart('logic_board', lbGrp);

    const camGrp = new THREE.Group();
    const cam = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.08, 24), darkMetal());
    cam.rotation.x = Math.PI / 2;
    cam.position.set(-1.12, 0.72, -0.14);
    camGrp.add(cam);
    registerPart('camera_module', camGrp);

    const spkGrp = new THREE.Group();
    [-1.25, 1.25].forEach((sx) => {
      const s = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.65, 0.06), polymerMat(0x161a1f));
      s.position.set(sx, -0.5, -0.04);
      spkGrp.add(s);
    });
    registerPart('speakers', spkGrp);

    const chgGrp = new THREE.Group();
    const port = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.08, 0.1), brushedAl());
    port.position.set(0, -1.04, -0.02);
    chgGrp.add(port);
    registerPart('charging_assembly', chgGrp);

    const rearGrp = new THREE.Group();
    const rear = mkSlab(3.05, 2.15, 0.06, 0.14, brushedAl());
    rear.position.z = -0.11;
    rearGrp.add(rear);
    registerPart('rear_enclosure', rearGrp);
    return;
  }

  if (modelId === 'laptop') {
    const dispGroup = new THREE.Group();
    const lid = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.1, 0.07), darkMetal());
    lid.position.set(0, 1.15, -1.08);
    lid.rotation.x = -0.16;
    dispGroup.add(lid);
    const screen = new THREE.Mesh(
      new THREE.BoxGeometry(2.96, 1.88, 0.02),
      new THREE.MeshStandardMaterial({
        color: 0x0b1522,
        emissive: 0x0e7490,
        emissiveIntensity: 0.25,
        roughness: 0.22,
      })
    );
    screen.position.set(0, 1.15, -1.04);
    screen.rotation.x = -0.16;
    dispGroup.add(screen);
    registerPart('display_assembly', dispGroup);

    const kbGroup = new THREE.Group();
    const deck = new THREE.Mesh(new THREE.BoxGeometry(3.16, 0.06, 2.02), brushedAl());
    deck.position.set(0, 0.2, 0.02);
    kbGroup.add(deck);
    const keyField = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.035, 0.92), polymerMat(0x14171c));
    keyField.position.set(0, 0.24, -0.2);
    kbGroup.add(keyField);
    registerPart('keyboard', kbGroup);

    const tpGroup = new THREE.Group();
    const tp = new THREE.Mesh(
      new THREE.BoxGeometry(1.05, 0.03, 0.62),
      new THREE.MeshStandardMaterial({ color: 0x3b424d, roughness: 0.26, metalness: 0.4 })
    );
    tp.position.set(0, 0.24, 0.62);
    tpGroup.add(tp);
    registerPart('touchpad', tpGroup);

    const moboGroup = new THREE.Group();
    const mobo = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.045, 0.92), pcbMat());
    mobo.position.set(0, 0.05, -0.35);
    moboGroup.add(mobo);
    const cpu = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.06, 0.42), brushedAl());
    cpu.position.set(0.1, 0.09, -0.35);
    moboGroup.add(cpu);
    registerPart('motherboard', moboGroup);

    const ramGroup = new THREE.Group();
    [-0.18, 0.14].forEach((rz) => {
      const stick = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.04, 0.2), darkMetal());
      stick.position.set(-0.78, 0.12, -0.35 + rz);
      ramGroup.add(stick);
    });
    registerPart('ram_modules', ramGroup);

    const ssdGroup = new THREE.Group();
    const ssd = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.035, 0.22), polymerMat(0x111827));
    ssd.position.set(0.85, 0.12, -0.2);
    ssdGroup.add(ssd);
    registerPart('storage_drive', ssdGroup);

    const hsGroup = new THREE.Group();
    const pipe = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.06, 0.12), copperMat());
    pipe.position.set(0.48, 0.14, -0.58);
    hsGroup.add(pipe);
    const fins = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.14, 0.18), copperMat());
    fins.position.set(0.95, 0.13, -0.82);
    hsGroup.add(fins);
    registerPart('heat_sink', hsGroup);

    const fanGroup = new THREE.Group();
    const fanShroud = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.12, 28), polymerMat(0x16191f));
    fanShroud.position.set(1.02, 0.1, -0.45);
    fanGroup.add(fanShroud);
    const fanHub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.11, 0.14, 16),
      new THREE.MeshStandardMaterial({ color: 0x22d3ee, metalness: 0.5, roughness: 0.3 })
    );
    fanHub.position.set(1.02, 0.1, -0.45);
    fanGroup.add(fanHub);
    registerPart('cooling_fan', fanGroup);

    const batGroup = new THREE.Group();
    const pack = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.11, 0.78), batteryMat());
    pack.position.set(0, 0.04, 0.56);
    batGroup.add(pack);
    registerPart('battery', batGroup);

    const botGroup = new THREE.Group();
    const bottom = new THREE.Mesh(new THREE.BoxGeometry(3.18, 0.12, 2.04), darkMetal());
    bottom.position.set(0, -0.1, 0.02);
    botGroup.add(bottom);
    registerPart('bottom_chassis', botGroup);
    return;
  }

  if (modelId === 'electric_motor') {
    const housingGroup = new THREE.Group();
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.86, 0.86, 1.7, 40), darkMetal());
    core.rotation.z = Math.PI / 2;
    housingGroup.add(core);
    // Radial cooling fins
    for (let i = 0; i < 14; i++) {
      const angle = (i * Math.PI * 2) / 14;
      const fin = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.04, 0.22), darkMetal());
      fin.position.set(0, Math.sin(angle) * 0.9, Math.cos(angle) * 0.9);
      fin.rotation.x = -angle;
      housingGroup.add(fin);
    }
    const baseFoot = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.16, 1.35), darkMetal());
    baseFoot.position.set(0, -0.96, 0);
    housingGroup.add(baseFoot);
    registerPart('stator_housing', housingGroup);

    const windGroup = new THREE.Group();
    const statorIron = new THREE.Mesh(
      new THREE.CylinderGeometry(0.7, 0.7, 1.24, 36, 1, true),
      new THREE.MeshStandardMaterial({ color: 0x4b5563, metalness: 0.8, roughness: 0.4, side: THREE.DoubleSide })
    );
    statorIron.rotation.z = Math.PI / 2;
    windGroup.add(statorIron);
    [-0.64, 0.64].forEach((wx) => {
      const endCoil = new THREE.Mesh(new THREE.TorusGeometry(0.56, 0.13, 18, 36), copperMat());
      endCoil.rotation.y = Math.PI / 2;
      endCoil.position.x = wx;
      windGroup.add(endCoil);
    });
    registerPart('stator_winding', windGroup);

    const rotorGroup = new THREE.Group();
    const rotorDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 1.28, 32), brushedAl());
    rotorDrum.rotation.z = Math.PI / 2;
    rotorGroup.add(rotorDrum);
    registerPart('rotor', rotorGroup);

    const shaftGroup = new THREE.Group();
    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.11, 0.11, 3.1, 24),
      new THREE.MeshStandardMaterial({ color: 0xd1d5db, metalness: 0.96, roughness: 0.18 })
    );
    shaft.rotation.z = Math.PI / 2;
    shaft.position.x = 0.25;
    shaftGroup.add(shaft);
    registerPart('drive_shaft', shaftGroup);

    const fCapGroup = new THREE.Group();
    const fCap = new THREE.Mesh(new THREE.CylinderGeometry(0.84, 0.84, 0.18, 36), darkMetal());
    fCap.rotation.z = Math.PI / 2;
    fCap.position.x = 0.92;
    fCapGroup.add(fCap);
    registerPart('front_bearing_cap', fCapGroup);

    const rCapGroup = new THREE.Group();
    const rCap = new THREE.Mesh(new THREE.CylinderGeometry(0.84, 0.84, 0.18, 36), darkMetal());
    rCap.rotation.z = Math.PI / 2;
    rCap.position.x = -0.92;
    rCapGroup.add(rCap);
    registerPart('rear_bearing_cap', rCapGroup);

    const fanGroup = new THREE.Group();
    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.58, 0.58, 0.18, 28),
      new THREE.MeshStandardMaterial({ color: 0x0e7490, roughness: 0.45, metalness: 0.2 })
    );
    hub.rotation.z = Math.PI / 2;
    hub.position.x = -1.16;
    fanGroup.add(hub);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI * 2) / 8;
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.06, 0.56), polymerMat(0x22d3ee));
      blade.position.set(-1.16, Math.sin(a) * 0.34, Math.cos(a) * 0.34);
      blade.rotation.x = -a;
      fanGroup.add(blade);
    }
    registerPart('cooling_fan', fanGroup);

    const boxGroup = new THREE.Group();
    const termBox = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.36, 0.62), darkMetal());
    termBox.position.set(0.12, 1.08, 0.18);
    boxGroup.add(termBox);
    registerPart('terminal_box', boxGroup);
    return;
  }

  // bluetooth_speaker (high-fidelity procedural Orbit S1 reference model)
  const grilleGroup = new THREE.Group();
  const grilleGeo = new THREE.ExtrudeGeometry(createRoundedRectShape(2.58, 1.24, 0.28), {
    depth: 0.08,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.025,
    bevelSegments: 4,
  });
  grilleGeo.center();
  const grilleFace = new THREE.Mesh(
    grilleGeo,
    new THREE.MeshStandardMaterial({
      color: 0x3b424c,
      map: tex.grilleMap,
      bumpMap: tex.grilleBump,
      bumpScale: 0.015,
      metalness: 0.85,
      roughness: 0.34,
    })
  );
  grilleFace.position.z = 0.62;
  grilleGroup.add(grilleFace);
  const ledBar = new THREE.Mesh(
    new THREE.BoxGeometry(0.42, 0.035, 0.04),
    new THREE.MeshStandardMaterial({
      color: 0x22d3ee,
      emissive: 0x22d3ee,
      emissiveIntensity: 1.5,
    })
  );
  ledBar.position.set(0, -0.52, 0.68);
  grilleGroup.add(ledBar);
  registerPart('outer_grille', grilleGroup);

  const encGroup = new THREE.Group();
  const shellShape = createRoundedRectShape(2.74, 1.4, 0.34);
  shellShape.holes.push(createRoundedRectShape(2.46, 1.14, 0.25));
  const shellGeo = new THREE.ExtrudeGeometry(shellShape, { depth: 1.06, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.03, bevelSegments: 4 });
  shellGeo.center();
  encGroup.add(new THREE.Mesh(shellGeo, polymerMat(0x20242a)));
  const rearGeo = new THREE.ExtrudeGeometry(createRoundedRectShape(2.68, 1.34, 0.32), { depth: 0.12, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.025, bevelSegments: 3 });
  rearGeo.center();
  const rearMesh = new THREE.Mesh(rearGeo, polymerMat(0x20242a));
  rearMesh.position.z = -0.56;
  encGroup.add(rearMesh);
  registerPart('external_enclosure', encGroup);

  const drvGroup = new THREE.Group();
  const surround = new THREE.Mesh(new THREE.TorusGeometry(0.405, 0.055, 18, 44), polymerMat(0x14161a));
  surround.position.z = 0.36;
  drvGroup.add(surround);
  const conePts = [new THREE.Vector2(0.11, -0.02), new THREE.Vector2(0.24, 0.08), new THREE.Vector2(0.39, 0.22)];
  const coneGeo = new THREE.LatheGeometry(conePts, 44);
  coneGeo.rotateX(Math.PI / 2);
  const cone = new THREE.Mesh(coneGeo, new THREE.MeshStandardMaterial({ color: 0x2c323b, roughness: 0.65, side: THREE.DoubleSide }));
  cone.position.z = 0.14;
  drvGroup.add(cone);
  const coil = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.145, 0.22, 28, 1, true), copperMat());
  coil.rotation.x = Math.PI / 2;
  coil.position.z = 0.04;
  drvGroup.add(coil);
  const magnet = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.22, 32), darkMetal());
  magnet.rotation.x = Math.PI / 2;
  magnet.position.z = -0.06;
  drvGroup.add(magnet);
  drvGroup.position.set(0.38, 0, 0.04);
  registerPart('speaker_driver', drvGroup);

  const pcbGroup = new THREE.Group();
  pcbGroup.add(new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.055, 0.72), pcbMat()));
  const rfCan = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.08, 0.34), brushedAl());
  rfCan.position.set(-0.42, 0.065, -0.05);
  pcbGroup.add(rfCan);
  pcbGroup.position.set(-0.18, 0.42, -0.04);
  registerPart('control_board', pcbGroup);

  const batGroup = new THREE.Group();
  const cellGeo = new THREE.CylinderGeometry(0.23, 0.23, 1.38, 32);
  cellGeo.rotateZ(Math.PI / 2);
  batGroup.add(new THREE.Mesh(cellGeo, batteryMat()));
  batGroup.position.set(-0.28, -0.26, -0.06);
  registerPart('battery', batGroup);

  const portGroup = new THREE.Group();
  portGroup.add(new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.22, 0.05), pcbMat()));
  const usb = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.1, 0.16), brushedAl());
  usb.position.z = -0.09;
  portGroup.add(usb);
  portGroup.position.set(0.66, -0.24, -0.45);
  registerPart('charging_port', portGroup);

  const frameGroup = new THREE.Group();
  const chassisShape = createRoundedRectShape(2.36, 1.06, 0.2);
  const opening = new THREE.Path();
  opening.absarc(0.38, 0, 0.45, 0, Math.PI * 2, true);
  chassisShape.holes.push(opening);
  const chassisGeo = new THREE.ExtrudeGeometry(chassisShape, { depth: 0.08, bevelEnabled: false });
  chassisGeo.center();
  const plate = new THREE.Mesh(chassisGeo, darkMetal());
  plate.position.z = 0.2;
  frameGroup.add(plate);
  registerPart('internal_frame', frameGroup);
}

export function Object3DViewer({
  model,
  viewerState,
  onSelectComponent,
  onChangeExploded,
  onToggleTransparency,
  onToggleConnections,
  onReset,
  onClearIsolation,
  dockClassName = '',
}: Object3DViewerProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [hoveredName, setHoveredName] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const viewerStateRef = useRef<Viewer3DState>(viewerState);
  viewerStateRef.current = viewerState;
  const modelRef = useRef<ModelDefinition>(model);
  modelRef.current = model;
  const onSelectRef = useRef(onSelectComponent);
  onSelectRef.current = onSelectComponent;
  const requestRenderRef = useRef<(() => void) | null>(null);
  const focusTriggerRef = useRef<{ target: string | null; resetCounter: number }>({
    target: null,
    resetCounter: 0,
  });

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    const el = wrapperRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await el.requestFullscreen();
    } catch {
      // ignore unsupported fullscreen
    }
  };

  useEffect(() => {
    if (requestRenderRef.current) requestRenderRef.current();
  }, [viewerState, model]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = detectSoftwareWebGL();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
        alpha: false,
      });
    } catch {
      setWebglError('WebGL is unavailable on this browser. Component inspection remains available in the list.');
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x0b0d0f, 1);

    const width = container.clientWidth || 640;
    const height = container.clientHeight || 480;
    renderer.setSize(width, height);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0d0f);
    scene.fog = new THREE.FogExp2(0x0b0d0f, 0.045);

    const defaultCamPos = new THREE.Vector3(...model.defaultCameraPos);
    const defaultCamTarget = new THREE.Vector3(...model.defaultCameraTarget);

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 80);
    camera.position.copy(defaultCamPos);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    scene.add(new THREE.HemisphereLight(0xc8e4f5, 0x16191e, 0.85));
    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.35);
    keyLight.position.set(5.2, 6.4, 5.5);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x22d3ee, 1.35);
    rimLight.position.set(-4.5, 2.8, -4.8);
    scene.add(rimLight);
    const fillLight = new THREE.DirectionalLight(0x94a3b8, 0.65);
    fillLight.position.set(-4.0, -1.0, 3.0);
    scene.add(fillLight);

    const shadowTex = createContactShadowTexture();
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(5.6, 4.4),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.72 })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -1.35;
    scene.add(shadowPlane);

    const floorRing = new THREE.Mesh(
      new THREE.RingGeometry(2.0, 2.025, 96),
      new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    floorRing.rotation.x = -Math.PI / 2;
    floorRing.position.y = -1.34;
    scene.add(floorRing);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.enablePan = true;
    controls.minDistance = 1.6;
    controls.maxDistance = 12;
    controls.target.copy(defaultCamTarget);

    let cameraTransitionActive = false;
    controls.addEventListener('start', () => {
      cameraTransitionActive = false;
    });

    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const grille = createGrilleTexture(maxAniso);
    const pcbTex = createPcbTexture(maxAniso, model.id.toUpperCase().replace(/_/g, ' '));

    const rootGroup = new THREE.Group();
    scene.add(rootGroup);

    const partGroups = new Map<string, THREE.Group>();
    const partMaterials = new Map<string, THREE.MeshStandardMaterial[]>();
    const baseOpacities = new Map<THREE.Material, number>();
    const clickableMeshes: THREE.Object3D[] = [];

    const registerPart = (id: string, group: THREE.Group) => {
      group.userData.componentId = id;
      const mats: THREE.MeshStandardMaterial[] = [];
      group.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mesh = child as THREE.Mesh;
          mesh.userData.componentId = id;
          clickableMeshes.push(mesh);
          const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          list.forEach((m) => {
            if (m instanceof THREE.MeshStandardMaterial) {
              mats.push(m);
              if (!baseOpacities.has(m)) baseOpacities.set(m, m.opacity);
              m.userData.baseEmissive = m.emissive.getHex();
              m.userData.baseEmissiveIntensity = m.emissiveIntensity;
            }
          });
        }
      });
      partGroups.set(id, group);
      partMaterials.set(id, mats);
      rootGroup.add(group);
    };

    buildModelParts(model.id, registerPart, {
      grilleMap: grille.map,
      grilleBump: grille.bump,
      pcbTex,
    });

    const restPositions = new Map<string, THREE.Vector3>();
    partGroups.forEach((grp, id) => restPositions.set(id, grp.position.clone()));

    const connectionLines: Array<{
      fromId: string;
      toId: string;
      line: THREE.Line;
      mat: THREE.LineBasicMaterial;
    }> = [];
    model.connectionPairs.forEach(([fromId, toId, colorHex]) => {
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(),
        new THREE.Vector3(),
      ]);
      const mat = new THREE.LineBasicMaterial({ color: colorHex, transparent: true, opacity: 0.65 });
      const line = new THREE.Line(geo, mat);
      line.visible = false;
      scene.add(line);
      connectionLines.push({ fromId, toId, line, mat });
    });

    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };
    let lastHoverCheck = 0;

    const getHits = (cx: number, cy: number) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((cx - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((cy - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      return raycaster.intersectObjects(clickableMeshes, false);
    };

    const handlePointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };
    const handlePointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 6) return;
      const hit = getHits(e.clientX, e.clientY).find(
        (h) => h.object.visible && h.object.parent?.visible !== false
      );
      if (hit && hit.object.userData.componentId) {
        onSelectRef.current(String(hit.object.userData.componentId));
      } else {
        onSelectRef.current(null);
      }
    };
    const handlePointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastHoverCheck < 55) return;
      lastHoverCheck = now;
      const hit = getHits(e.clientX, e.clientY)[0];
      if (hit && hit.object.userData.componentId) {
        const compId = String(hit.object.userData.componentId);
        const found = modelRef.current.components.find((c) => c.id === compId);
        renderer.domElement.style.cursor = 'pointer';
        setHoveredName(found ? found.name : null);
      } else {
        renderer.domElement.style.cursor = 'grab';
        setHoveredName(null);
      }
    };

    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    renderer.domElement.addEventListener('pointerup', handlePointerUp);
    renderer.domElement.addEventListener('pointermove', handlePointerMove);

    let currentExplode = viewerStateRef.current.exploded;
    let currentTransparency = viewerStateRef.current.transparency;
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTime = performance.now();
    let disposed = false;

    const requestRender = () => {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        const now = performance.now();
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
        lastTime = now;

        const st = viewerStateRef.current;
        const def = modelRef.current;

        if (st.resetCounter !== focusTriggerRef.current.resetCounter) {
          focusTriggerRef.current.resetCounter = st.resetCounter;
          focusTriggerRef.current.target = null;
          _targetCamPos.copy(defaultCamPos);
          _targetControlsLook.copy(defaultCamTarget);
          cameraTransitionActive = true;
        } else if (st.cameraFocusTarget && st.cameraFocusTarget !== focusTriggerRef.current.target) {
          focusTriggerRef.current.target = st.cameraFocusTarget;
          const comp = def.components.find((c) => c.id === st.cameraFocusTarget);
          const grp = partGroups.get(st.cameraFocusTarget);
          if (comp && grp) {
            grp.getWorldPosition(_targetControlsLook);
            _targetCamPos.set(
              _targetControlsLook.x + comp.focusCameraOffset[0] * 0.78,
              _targetControlsLook.y + comp.focusCameraOffset[1] * 0.78,
              _targetControlsLook.z + comp.focusCameraOffset[2] * 0.78
            );
            cameraTransitionActive = true;
          }
        } else if (!st.cameraFocusTarget) {
          focusTriggerRef.current.target = null;
        }

        const prevEx = currentExplode;
        const prevTr = currentTransparency;
        currentExplode = THREE.MathUtils.damp(currentExplode, st.exploded, 7.5, dt);
        currentTransparency = THREE.MathUtils.damp(currentTransparency, st.transparency, 7.5, dt);
        const stillAnimating =
          Math.abs(currentExplode - st.exploded) > 0.002 ||
          Math.abs(currentTransparency - st.transparency) > 0.002 ||
          Math.abs(prevEx - currentExplode) > 0.0005 ||
          Math.abs(prevTr - currentTransparency) > 0.0005;

        partGroups.forEach((grp, id) => {
          const rest = restPositions.get(id);
          const comp = def.components.find((c) => c.id === id);
          if (rest && comp) {
            grp.position.set(
              rest.x + comp.explodeOffset[0] * currentExplode,
              rest.y + comp.explodeOffset[1] * currentExplode,
              rest.z + comp.explodeOffset[2] * currentExplode
            );
          }

          const isIsolatedTarget = st.isolatedComponentId === id;
          const isDimmed = st.isolatedComponentId !== null && !isIsolatedTarget;
          const isSelected = st.selectedComponentId === id;
          const isOuter = def.outerShellIds.includes(id);
          grp.visible = !isDimmed;

          const mats = partMaterials.get(id) || [];
          mats.forEach((mat) => {
            const baseOp = baseOpacities.get(mat) ?? 1;
            let desiredOp = baseOp;
            if (isOuter && !isSelected && !isIsolatedTarget) {
              desiredOp = baseOp * (1 - currentTransparency);
            } else if (st.selectedComponentId && !isSelected && !st.isolatedComponentId) {
              desiredOp = Math.min(desiredOp, 0.36);
            }
            const needsTrans = desiredOp < 0.99;
            if (mat.transparent !== needsTrans) {
              mat.transparent = needsTrans;
              mat.depthWrite = !needsTrans;
              mat.needsUpdate = true;
            }
            mat.opacity = desiredOp;

            if (isSelected) {
              mat.emissive.setHex(0x22d3ee);
              mat.emissiveIntensity = 0.28;
            } else {
              mat.emissive.setHex(mat.userData.baseEmissive ?? 0x000000);
              mat.emissiveIntensity = mat.userData.baseEmissiveIntensity ?? 0;
            }
          });
        });

        connectionLines.forEach(({ fromId, toId, line, mat }) => {
          const gA = partGroups.get(fromId);
          const gB = partGroups.get(toId);
          const show = st.showConnections && gA && gB && gA.visible && gB.visible;
          line.visible = Boolean(show);
          if (show && gA && gB) {
            gA.getWorldPosition(_vecA);
            gB.getWorldPosition(_vecB);
            const attr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
            attr.setXYZ(0, _vecA.x, _vecA.y, _vecA.z);
            attr.setXYZ(1, _vecB.x, _vecB.y, _vecB.z);
            attr.needsUpdate = true;
            mat.opacity =
              st.selectedComponentId === fromId || st.selectedComponentId === toId ? 0.95 : 0.32;
          }
        });

        let camMoving = false;
        if (cameraTransitionActive) {
          camera.position.lerp(_targetCamPos, 1 - Math.exp(-6.5 * dt));
          controls.target.lerp(_targetControlsLook, 1 - Math.exp(-6.5 * dt));
          camMoving =
            camera.position.distanceTo(_targetCamPos) > 0.02 ||
            controls.target.distanceTo(_targetControlsLook) > 0.02;
          if (!camMoving) cameraTransitionActive = false;
        }

        controls.update();
        renderer.render(scene, camera);

        renderBusy = false;
        if (stillAnimating || camMoving || renderDirty) {
          if (isSoftwareGl) {
            frameId = window.setTimeout(requestRender, 48);
          } else {
            requestRender();
          }
        }
      });
    };

    requestRenderRef.current = requestRender;
    controls.addEventListener('change', requestRender);
    requestRender();

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(100, entry.contentRect.width);
        const h = Math.max(100, entry.contentRect.height);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        requestRender();
      }
    });
    ro.observe(container);

    return () => {
      disposed = true;
      requestRenderRef.current = null;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      renderer.domElement.removeEventListener('pointerup', handlePointerUp);
      renderer.domElement.removeEventListener('pointermove', handlePointerMove);
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry.dispose();
          const list = Array.isArray(m.material) ? m.material : [m.material];
          list.forEach((mat) => mat.dispose());
        }
      });
      grille.map.dispose();
      grille.bump.dispose();
      pcbTex.dispose();
      shadowTex.dispose();
      envTex.dispose();
      renderer.dispose();
    };
  }, [model.id]);

  if (webglError) {
    return (
      <div className="flex flex-col items-center justify-center w-full h-full bg-[#0B0D0F] p-6 text-center">
        <p className="text-sm text-[#F5F5F2] mb-2">3D Viewport Unavailable</p>
        <p className="text-xs text-[#9CA3AF] max-w-sm">{webglError}</p>
      </div>
    );
  }

  return (
    <div ref={wrapperRef} className="relative w-full h-full bg-[#0B0D0F] overflow-hidden select-none">
      <div ref={mountRef} className="w-full h-full touch-none" />

      {hoveredName && (
        <div className="pointer-events-none absolute top-14 left-1/2 -translate-x-1/2 px-3 py-1 rounded-md bg-[#101214]/92 border border-white/10 text-xs text-[#F5F5F2] whitespace-nowrap">
          {hoveredName}
        </div>
      )}

      {viewerState.isolatedComponentId && (
        <div className="absolute top-14 left-4 z-20 flex items-center gap-3 px-3 py-2 rounded-lg bg-[#101214]/95 border border-[#22D3EE]/40">
          <span className="text-xs text-[#22D3EE] whitespace-nowrap">
            Isolated:{' '}
            {model.components.find((c) => c.id === viewerState.isolatedComponentId)?.name ||
              viewerState.isolatedComponentId}
          </span>
          <button
            type="button"
            onClick={onClearIsolation}
            className="text-xs text-[#F5F5F2] underline underline-offset-4 hover:text-[#22D3EE] whitespace-nowrap"
          >
            Show all
          </button>
        </div>
      )}

      {/* Collapsible Bottom Control Dock (no backdrop-filter over WebGL) */}
      <div
        className={`absolute left-1/2 -translate-x-1/2 z-20 flex flex-col items-center transition-transform duration-200 max-w-[94vw] ${
          dockCollapsed ? 'translate-y-[calc(100%-34px)]' : 'translate-y-0'
        } ${dockClassName || 'bottom-4'}`}
      >
        <button
          type="button"
          onClick={() => setDockCollapsed((c) => !c)}
          aria-label={dockCollapsed ? 'Show 3D controls' : 'Hide 3D controls'}
          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-t-lg bg-[#101214]/95 border border-b-0 border-white/10 text-[11px] text-[#9CA3AF] hover:text-[#F5F5F2] whitespace-nowrap"
        >
          {dockCollapsed ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          {dockCollapsed ? 'Controls' : 'Hide controls'}
        </button>

        <div className="flex flex-wrap sm:flex-nowrap items-center justify-center gap-2 sm:gap-3 px-3 sm:px-4 py-2.5 rounded-xl bg-[#101214]/95 border border-white/10 shadow-2xl">
          <div className="flex items-center gap-2 min-w-[140px]">
            <Layers className="w-3.5 h-3.5 text-[#22D3EE] shrink-0" />
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(viewerState.exploded * 100)}
              onChange={(e) => onChangeExploded(Number(e.target.value) / 100)}
              aria-label="Exploded view separation"
              className="axiom-slider w-24 sm:w-28"
            />
            <span className="text-[11px] font-mono tabular-nums text-[#9CA3AF] w-8 text-right">
              {Math.round(viewerState.exploded * 100)}%
            </span>
          </div>

          <div className="h-5 w-px bg-white/10 hidden sm:block" />

          <button
            type="button"
            onClick={() => onChangeExploded(viewerState.exploded > 0.35 ? 0 : 1)}
            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium whitespace-nowrap border transition-colors ${
              viewerState.exploded > 0.35
                ? 'bg-[#22D3EE]/15 border-[#22D3EE]/40 text-[#22D3EE]'
                : 'border-white/10 text-[#F5F5F2] hover:bg-white/5'
            }`}
          >
            {viewerState.exploded > 0.35 ? 'Assemble' : 'Explode'}
          </button>

          <button
            type="button"
            onClick={onToggleTransparency}
            title="Toggle X-Ray shell transparency"
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium whitespace-nowrap border transition-colors ${
              viewerState.transparency > 0.2
                ? 'bg-[#22D3EE]/15 border-[#22D3EE]/40 text-[#22D3EE]'
                : 'border-white/10 text-[#F5F5F2] hover:bg-white/5'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            X-Ray
          </button>

          <button
            type="button"
            onClick={onToggleConnections}
            title="Show internal connection links"
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium whitespace-nowrap border transition-colors ${
              viewerState.showConnections
                ? 'bg-[#22D3EE]/15 border-[#22D3EE]/40 text-[#22D3EE]'
                : 'border-white/10 text-[#F5F5F2] hover:bg-white/5'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
            Links
          </button>

          <button
            type="button"
            onClick={onReset}
            aria-label="Reset 3D view"
            title="Reset view"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border border-white/10 text-[#9CA3AF] hover:text-[#F5F5F2] hover:bg-white/5 whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen 3D view'}
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
            className="inline-flex items-center justify-center p-1.5 rounded-lg border border-white/10 text-[#9CA3AF] hover:text-[#F5F5F2] hover:bg-white/5"
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
    </div>
  );
}
