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
  RotateCcw,
} from 'lucide-react';
import type { ComponentSpec, Viewer3DState } from '../types/axiom';

interface Speaker3DViewerProps {
  components: ComponentSpec[];
  viewerState: Viewer3DState;
  onSelectComponent: (componentId: string | null) => void;
  onChangeExploded: (val: number) => void;
  onToggleTransparency: () => void;
  onToggleConnections: () => void;
  onReset: () => void;
  onClearIsolation: () => void;
  dockClassName?: string;
}

// Reusable module-scope math helpers (zero GC inside animation loop)
const _vecA = new THREE.Vector3();
const _vecB = new THREE.Vector3();
const _targetCamPos = new THREE.Vector3();
const _targetControlsLook = new THREE.Vector3();

const CONNECTION_PAIRS: Array<[string, string, number]> = [
  ['charging_port', 'control_board', 0x22d3ee],
  ['battery', 'control_board', 0x38bdf8],
  ['control_board', 'speaker_driver', 0x22d3ee],
  ['internal_frame', 'speaker_driver', 0x6b7280],
  ['internal_frame', 'battery', 0x6b7280],
  ['internal_frame', 'control_board', 0x6b7280],
  ['outer_grille', 'external_enclosure', 0x64748b],
];

const DEFAULT_CAM_POS = new THREE.Vector3(3.4, 1.9, 4.4);
const DEFAULT_CAM_TARGET = new THREE.Vector3(0, 0.05, 0);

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

function createGrilleTexture(maxAniso: number): { map: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const size = 512;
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

      ctx.beginPath();
      ctx.arc(cx - 0.6, y - 0.6, 4.6, Math.PI * 0.9, Math.PI * 1.6);
      ctx.strokeStyle = 'rgba(200, 215, 230, 0.25)';
      ctx.lineWidth = 0.8;
      ctx.stroke();

      bCtx.beginPath();
      bCtx.arc(cx, y, 4.5, 0, Math.PI * 2);
      bCtx.fillStyle = '#101010';
      bCtx.fill();
    }
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1.5, 1.5);
  map.anisotropy = maxAniso;

  const bump = new THREE.CanvasTexture(bumpCanvas);
  bump.wrapS = bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(1.5, 1.5);
  bump.anisotropy = maxAniso;

  return { map, bump };
}

function createPcbTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0d3d2f';
  ctx.fillRect(0, 0, 512, 512);

  // Subtle substrate weave
  ctx.strokeStyle = 'rgba(18, 84, 62, 0.55)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 512; i += 8) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 512);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(512, i);
    ctx.stroke();
  }

  // Copper traces
  ctx.strokeStyle = '#3da374';
  ctx.lineWidth = 3;
  const traces = [
    [[40, 80], [180, 80], [210, 110], [210, 260]],
    [[40, 120], [160, 120], [190, 150], [190, 320]],
    [[470, 90], [320, 90], [290, 120], [290, 240]],
    [[460, 410], [330, 410], [300, 360], [250, 360]],
    [[80, 420], [180, 420], [220, 380], [220, 300]],
    [[110, 240], [170, 240], [170, 190], [310, 190]],
  ];
  for (const line of traces) {
    ctx.beginPath();
    ctx.moveTo(line[0][0], line[0][1]);
    for (let i = 1; i < line.length; i++) ctx.lineTo(line[i][0], line[i][1]);
    ctx.stroke();
  }

  // Gold vias & pads
  ctx.fillStyle = '#d4af37';
  const pads = [
    [40, 80], [40, 120], [470, 90], [460, 410], [80, 420], [110, 240],
    [140, 60], [170, 60], [200, 60], [230, 60],
    [350, 450], [380, 450], [410, 450],
  ];
  for (const [x, y] of pads) {
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#071b14';
    ctx.beginPath();
    ctx.arc(x, y, 3, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#d4af37';
  }

  // Silkscreen markings
  ctx.fillStyle = '#e5e7eb';
  ctx.font = 'bold 20px monospace';
  ctx.fillText('AXIOM AX-001', 26, 44);
  ctx.font = '14px monospace';
  ctx.fillStyle = 'rgba(229,231,235,0.75)';
  ctx.fillText('REV 02 · BT-SOC', 26, 482);
  ctx.fillText('U1 AMP', 300, 220);
  ctx.fillText('PMIC', 110, 340);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function createBatteryLabelTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#1b2633';
  ctx.fillRect(0, 0, 512, 256);

  ctx.fillStyle = '#22d3ee';
  ctx.fillRect(0, 18, 512, 6);
  ctx.fillRect(0, 232, 512, 4);

  ctx.fillStyle = '#f5f5f2';
  ctx.font = 'bold 34px sans-serif';
  ctx.fillText('LI-ION PACK', 36, 98);
  ctx.font = '20px monospace';
  ctx.fillStyle = '#9ca3af';
  ctx.fillText('RECHARGEABLE CELL', 36, 136);
  ctx.fillStyle = '#22d3ee';
  ctx.fillText('ILLUSTRATIVE DEMO MODEL', 36, 178);
  ctx.fillStyle = '#6b7280';
  ctx.font = '16px monospace';
  ctx.fillText('REF: AX-001 · VERIFY PHYSICAL RATING', 36, 208);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function createBrushedMetalBump(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y++) {
    const shade = 112 + Math.floor(Math.random() * 32);
    ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
    ctx.fillRect(0, y, 256, 1);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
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
  grad.addColorStop(0.45, 'rgba(0,0,0,0.34)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  return tex;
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

export function Speaker3DViewer({
  components,
  viewerState,
  onSelectComponent,
  onChangeExploded,
  onToggleTransparency,
  onToggleConnections,
  onReset,
  onClearIsolation,
  dockClassName = '',
}: Speaker3DViewerProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [hoveredName, setHoveredName] = useState<string | null>(null);

  // Store latest props/callbacks in refs so the WebGL scene never tears down on UI updates
  const viewerStateRef = useRef<Viewer3DState>(viewerState);
  viewerStateRef.current = viewerState;
  const componentsRef = useRef<ComponentSpec[]>(components);
  componentsRef.current = components;
  const onSelectRef = useRef(onSelectComponent);
  onSelectRef.current = onSelectComponent;
  const requestRenderRef = useRef<(() => void) | null>(null);
  const focusTriggerRef = useRef<{ target: string | null; resetCounter: number }>({
    target: null,
    resetCounter: 0,
  });

  // Wake render loop whenever React state changes
  useEffect(() => {
    if (requestRenderRef.current) {
      requestRenderRef.current();
    }
  }, [viewerState, components]);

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

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError('3D graphics context was paused. Reload or tap reset to restore.');
    };
    const handleContextRestored = () => {
      setWebglError(null);
      requestRender();
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b0d0f);
    scene.fog = new THREE.FogExp2(0x0b0d0f, 0.045);

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 80);
    camera.position.copy(DEFAULT_CAM_POS);

    // Mandatory studio environment map for metallic/glass PBR realism
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmrem.dispose();

    // 3-point warm/cool studio lighting rig
    const hemiLight = new THREE.HemisphereLight(0xc8e4f5, 0x16191e, 0.85);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.35);
    keyLight.position.set(5.2, 6.4, 5.5);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.near = 1;
      keyLight.shadow.camera.far = 20;
      keyLight.shadow.camera.left = -4;
      keyLight.shadow.camera.right = 4;
      keyLight.shadow.camera.top = 4;
      keyLight.shadow.camera.bottom = -4;
      keyLight.shadow.bias = -0.0005;
      keyLight.shadow.normalBias = 0.02;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x22d3ee, 1.35);
    rimLight.position.set(-4.5, 2.8, -4.8);
    scene.add(rimLight);

    const fillLight = new THREE.DirectionalLight(0x94a3b8, 0.65);
    fillLight.position.set(-4.0, -1.0, 3.0);
    scene.add(fillLight);

    // Grounded subtle studio floor & radial contact shadow
    const shadowTex = createContactShadowTexture();
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(5.6, 4.4),
      new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.72 })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -1.02;
    scene.add(shadowPlane);

    const floorRing = new THREE.Mesh(
      new THREE.RingGeometry(1.9, 1.925, 96),
      new THREE.MeshBasicMaterial({
        color: 0x22d3ee,
        transparent: true,
        opacity: 0.16,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    floorRing.rotation.x = -Math.PI / 2;
    floorRing.position.y = -1.01;
    scene.add(floorRing);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.enablePan = true;
    controls.minDistance = 1.6;
    controls.maxDistance = 12;
    controls.target.copy(DEFAULT_CAM_TARGET);

    let cameraTransitionActive = false;
    controls.addEventListener('start', () => {
      cameraTransitionActive = false;
    });

    // Procedural PBR textures
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const grilleTex = createGrilleTexture(maxAniso);
    const pcbTex = createPcbTexture(maxAniso);
    const batteryTex = createBatteryLabelTexture(maxAniso);
    const brushedBump = createBrushedMetalBump(maxAniso);

    // Root model group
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
          mesh.castShadow = !isSoftwareGl;
          mesh.receiveShadow = !isSoftwareGl;
          clickableMeshes.push(mesh);
          const mList = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          mList.forEach((m) => {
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

    // ------------------------------------------------------------------
    // 1. OUTER GRILLE (perforated dark aluminum bezel + cyan status strip)
    // ------------------------------------------------------------------
    const grilleGroup = new THREE.Group();
    const grillePlateShape = createRoundedRectShape(2.58, 1.24, 0.28);
    const grillePlateGeo = new THREE.ExtrudeGeometry(grillePlateShape, {
      depth: 0.08,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.025,
      bevelSegments: 4,
    });
    grillePlateGeo.center();
    const grilleFaceMat = new THREE.MeshStandardMaterial({
      color: 0x3b424c,
      map: grilleTex.map,
      bumpMap: grilleTex.bump,
      bumpScale: 0.015,
      metalness: 0.85,
      roughness: 0.34,
    });
    const grilleFace = new THREE.Mesh(grillePlateGeo, grilleFaceMat);
    grilleFace.position.z = 0.62;
    grilleGroup.add(grilleFace);

    // Brushed aluminum outer frame bezel
    const bezelShape = createRoundedRectShape(2.68, 1.34, 0.32);
    const bezelHole = createRoundedRectShape(2.44, 1.10, 0.24);
    bezelShape.holes.push(bezelHole);
    const bezelGeo = new THREE.ExtrudeGeometry(bezelShape, {
      depth: 0.14,
      bevelEnabled: true,
      bevelThickness: 0.02,
      bevelSize: 0.02,
      bevelSegments: 4,
    });
    bezelGeo.center();
    const bezelMat = new THREE.MeshPhysicalMaterial({
      color: 0x9aa4b2,
      metalness: 0.92,
      roughness: 0.22,
      bumpMap: brushedBump,
      bumpScale: 0.004,
      clearcoat: 0.35,
    });
    const bezelMesh = new THREE.Mesh(bezelGeo, bezelMat);
    bezelMesh.position.z = 0.61;
    grilleGroup.add(bezelMesh);

    // Subtle AXIOM cyan status bar LED inset
    const ledBar = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.035, 0.04),
      new THREE.MeshStandardMaterial({
        color: 0x22d3ee,
        emissive: 0x22d3ee,
        emissiveIntensity: 1.5,
        roughness: 0.2,
        metalness: 0.1,
      })
    );
    ledBar.position.set(0, -0.52, 0.69);
    grilleGroup.add(ledBar);
    registerPart('outer_grille', grilleGroup);

    // ------------------------------------------------------------------
    // 2. EXTERNAL ENCLOSURE (hollow matte graphite housing + tactile buttons)
    // ------------------------------------------------------------------
    const enclosureGroup = new THREE.Group();
    const outerShellShape = createRoundedRectShape(2.74, 1.40, 0.34);
    const innerCutShape = createRoundedRectShape(2.46, 1.14, 0.25);
    outerShellShape.holes.push(innerCutShape);
    const shellGeo = new THREE.ExtrudeGeometry(outerShellShape, {
      depth: 1.06,
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.03,
      bevelSegments: 5,
    });
    shellGeo.center();
    const graphiteMat = new THREE.MeshStandardMaterial({
      color: 0x20242a,
      metalness: 0.28,
      roughness: 0.62,
      bumpMap: brushedBump,
      bumpScale: 0.003,
    });
    const shellMesh = new THREE.Mesh(shellGeo, graphiteMat);
    shellMesh.position.z = 0.02;
    enclosureGroup.add(shellMesh);

    // Rear housing plate
    const rearShape = createRoundedRectShape(2.68, 1.34, 0.32);
    const rearGeo = new THREE.ExtrudeGeometry(rearShape, {
      depth: 0.12,
      bevelEnabled: true,
      bevelThickness: 0.03,
      bevelSize: 0.025,
      bevelSegments: 4,
    });
    rearGeo.center();
    const rearMesh = new THREE.Mesh(rearGeo, graphiteMat.clone());
    rearMesh.position.z = -0.56;
    enclosureGroup.add(rearMesh);

    // Top tactile button row (Power, Vol-, Play, Vol+, Pair)
    const btnPositions = [-0.62, -0.31, 0, 0.31, 0.62];
    const btnMat = new THREE.MeshStandardMaterial({
      color: 0x374151,
      metalness: 0.55,
      roughness: 0.35,
    });
    btnPositions.forEach((bx, idx) => {
      const btn = new THREE.Mesh(
        new THREE.CylinderGeometry(idx === 2 ? 0.075 : 0.055, idx === 2 ? 0.08 : 0.06, 0.06, 20),
        idx === 0
          ? new THREE.MeshStandardMaterial({
              color: 0x22d3ee,
              emissive: 0x0e7490,
              emissiveIntensity: 0.55,
              metalness: 0.4,
              roughness: 0.3,
            })
          : btnMat
      );
      btn.position.set(bx, 0.74, -0.02);
      enclosureGroup.add(btn);
    });

    // Rubber base pads
    const footMat = new THREE.MeshStandardMaterial({ color: 0x111316, roughness: 0.92, metalness: 0.05 });
    [-0.88, 0.88].forEach((fx) => {
      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.08, 0.84), footMat);
      foot.position.set(fx, -0.74, 0.02);
      enclosureGroup.add(foot);
    });
    registerPart('external_enclosure', enclosureGroup);

    // ------------------------------------------------------------------
    // 3. SPEAKER DRIVER (transducer basket, rubber surround, cone, magnet, voice coil)
    // ------------------------------------------------------------------
    const driverGroup = new THREE.Group();
    // Die-cast steel basket flange
    const flange = new THREE.Mesh(
      new THREE.RingGeometry(0.44, 0.55, 48),
      new THREE.MeshStandardMaterial({
        color: 0x7a838f,
        metalness: 0.88,
        roughness: 0.32,
        side: THREE.DoubleSide,
      })
    );
    flange.position.z = 0.38;
    driverGroup.add(flange);

    // Mounting screw heads around flange
    const screwGeo = new THREE.CylinderGeometry(0.024, 0.024, 0.04, 12);
    const screwMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.95, roughness: 0.2 });
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      const screw = new THREE.Mesh(screwGeo, screwMat);
      screw.rotation.x = Math.PI / 2;
      screw.position.set(Math.cos(a) * 0.495, Math.sin(a) * 0.495, 0.39);
      driverGroup.add(screw);
    }

    // Rubber surround torus
    const surround = new THREE.Mesh(
      new THREE.TorusGeometry(0.405, 0.055, 20, 48),
      new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.82, metalness: 0.08 })
    );
    surround.position.z = 0.36;
    driverGroup.add(surround);

    // Curved diaphragm cone (LatheGeometry)
    const conePts = [
      new THREE.Vector2(0.11, -0.02),
      new THREE.Vector2(0.20, 0.04),
      new THREE.Vector2(0.32, 0.14),
      new THREE.Vector2(0.39, 0.22),
    ];
    const coneGeo = new THREE.LatheGeometry(conePts, 48);
    coneGeo.rotateX(Math.PI / 2);
    const cone = new THREE.Mesh(
      coneGeo,
      new THREE.MeshStandardMaterial({
        color: 0x2c323b,
        roughness: 0.65,
        metalness: 0.12,
        side: THREE.DoubleSide,
      })
    );
    cone.position.z = 0.14;
    driverGroup.add(cone);

    // Metallic dust cap dome
    const dustCap = new THREE.Mesh(
      new THREE.SphereGeometry(0.13, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.52),
      new THREE.MeshPhysicalMaterial({
        color: 0x1e293b,
        metalness: 0.8,
        roughness: 0.22,
        clearcoat: 0.6,
      })
    );
    dustCap.rotation.x = Math.PI / 2;
    dustCap.position.z = 0.14;
    driverGroup.add(dustCap);

    // Copper voice coil cylinder
    const coil = new THREE.Mesh(
      new THREE.CylinderGeometry(0.145, 0.145, 0.22, 32, 1, true),
      new THREE.MeshStandardMaterial({
        color: 0xb87333,
        metalness: 0.92,
        roughness: 0.26,
        side: THREE.DoubleSide,
      })
    );
    coil.rotation.x = Math.PI / 2;
    coil.position.z = 0.04;
    driverGroup.add(coil);

    // Ferrite/neodymium magnet motor
    const magnet = new THREE.Mesh(
      new THREE.CylinderGeometry(0.28, 0.28, 0.20, 36),
      new THREE.MeshStandardMaterial({ color: 0x3b3f46, metalness: 0.72, roughness: 0.44 })
    );
    magnet.rotation.x = Math.PI / 2;
    magnet.position.z = -0.06;
    driverGroup.add(magnet);

    // Rear steel backplate
    const backPlate = new THREE.Mesh(
      new THREE.CylinderGeometry(0.295, 0.295, 0.045, 36),
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.95, roughness: 0.2 })
    );
    backPlate.rotation.x = Math.PI / 2;
    backPlate.position.z = -0.17;
    driverGroup.add(backPlate);

    // Offset driver slightly left/center like real acoustic layout
    driverGroup.position.set(0.38, 0.0, 0.04);
    registerPart('speaker_driver', driverGroup);

    // ------------------------------------------------------------------
    // 4. CONTROL BOARD (FR-4 PCB, RF shield can, AMP IC, caps, connector)
    // ------------------------------------------------------------------
    const pcbGroup = new THREE.Group();
    const pcbBoard = new THREE.Mesh(
      new THREE.BoxGeometry(1.52, 0.055, 0.72),
      new THREE.MeshStandardMaterial({
        map: pcbTex,
        roughness: 0.45,
        metalness: 0.25,
      })
    );
    pcbGroup.add(pcbBoard);

    // Bluetooth RF Shield Can
    const rfCan = new THREE.Mesh(
      new THREE.BoxGeometry(0.38, 0.08, 0.34),
      new THREE.MeshStandardMaterial({ color: 0xb8c2cc, metalness: 0.95, roughness: 0.2 })
    );
    rfCan.position.set(-0.42, 0.065, -0.05);
    pcbGroup.add(rfCan);

    // Class-D Audio Amp IC
    const ampIc = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.05, 0.24),
      new THREE.MeshStandardMaterial({ color: 0x181b1f, roughness: 0.42, metalness: 0.2 })
    );
    ampIc.position.set(0.18, 0.05, 0.08);
    pcbGroup.add(ampIc);

    // Electrolytic capacitors
    const capMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.8, roughness: 0.28 });
    [
      [0.48, -0.16],
      [0.62, -0.16],
      [0.52, 0.14],
    ].forEach(([cx, cz]) => {
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.14, 18), capMat);
      cap.position.set(cx, 0.095, cz);
      pcbGroup.add(cap);
    });

    // Gold JST connector header
    const header = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.075, 0.10),
      new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.55, metalness: 0.05 })
    );
    header.position.set(-0.08, 0.06, -0.26);
    pcbGroup.add(header);

    pcbGroup.position.set(-0.18, 0.42, -0.04);
    registerPart('control_board', pcbGroup);

    // ------------------------------------------------------------------
    // 5. BATTERY (cylindrical Li-ion cell pack with printed sleeve)
    // ------------------------------------------------------------------
    const batteryGroup = new THREE.Group();
    const cellGeo = new THREE.CylinderGeometry(0.23, 0.23, 1.38, 36);
    cellGeo.rotateZ(Math.PI / 2);
    const cellMesh = new THREE.Mesh(
      cellGeo,
      new THREE.MeshStandardMaterial({
        map: batteryTex,
        roughness: 0.42,
        metalness: 0.18,
      })
    );
    batteryGroup.add(cellMesh);

    // Metallic cell end caps
    const capEndGeo = new THREE.CylinderGeometry(0.19, 0.19, 0.03, 28);
    capEndGeo.rotateZ(Math.PI / 2);
    const nickelMat = new THREE.MeshStandardMaterial({ color: 0xd1d5db, metalness: 0.94, roughness: 0.2 });
    const posCap = new THREE.Mesh(capEndGeo, nickelMat);
    posCap.position.x = 0.70;
    const negCap = new THREE.Mesh(capEndGeo, nickelMat);
    negCap.position.x = -0.70;
    batteryGroup.add(posCap, negCap);

    // Protection wrap rings
    const ringMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.7, metalness: 0.1 });
    [-0.56, 0.56].forEach((rx) => {
      const r = new THREE.Mesh(new THREE.TorusGeometry(0.232, 0.014, 12, 36), ringMat);
      r.rotation.y = Math.PI / 2;
      r.position.x = rx;
      batteryGroup.add(r);
    });

    batteryGroup.position.set(-0.28, -0.26, -0.06);
    registerPart('battery', batteryGroup);

    // ------------------------------------------------------------------
    // 6. CHARGING PORT (rear USB-C receptacle + gold tongue + daughter flange)
    // ------------------------------------------------------------------
    const portGroup = new THREE.Group();
    const portFlange = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.22, 0.05),
      new THREE.MeshStandardMaterial({ color: 0x115e43, roughness: 0.48, metalness: 0.2 })
    );
    portGroup.add(portFlange);

    const usbShape = createRoundedRectShape(0.24, 0.095, 0.042);
    const usbHole = createRoundedRectShape(0.20, 0.06, 0.026);
    usbShape.holes.push(usbHole);
    const usbGeo = new THREE.ExtrudeGeometry(usbShape, {
      depth: 0.16,
      bevelEnabled: true,
      bevelThickness: 0.008,
      bevelSize: 0.008,
      bevelSegments: 2,
    });
    usbGeo.center();
    const usbShell = new THREE.Mesh(
      usbGeo,
      new THREE.MeshStandardMaterial({ color: 0xcbd5e1, metalness: 0.96, roughness: 0.18 })
    );
    usbShell.position.set(0, 0, -0.09);
    portGroup.add(usbShell);

    const usbTongue = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.016, 0.12),
      new THREE.MeshStandardMaterial({ color: 0xd4af37, metalness: 0.85, roughness: 0.25 })
    );
    usbTongue.position.set(0, 0, -0.09);
    portGroup.add(usbTongue);

    portGroup.position.set(0.66, -0.24, -0.45);
    registerPart('charging_port', portGroup);

    // ------------------------------------------------------------------
    // 7. INTERNAL SUPPORTING STRUCTURE (ribbed mid-frame baffle & cradle)
    // ------------------------------------------------------------------
    const frameGroup = new THREE.Group();
    const chassisPlateShape = createRoundedRectShape(2.36, 1.06, 0.20);
    const driverOpening = new THREE.Path();
    driverOpening.absarc(0.38, 0.0, 0.45, 0, Math.PI * 2, true);
    chassisPlateShape.holes.push(driverOpening);
    const chassisGeo = new THREE.ExtrudeGeometry(chassisPlateShape, {
      depth: 0.08,
      bevelEnabled: true,
      bevelThickness: 0.015,
      bevelSize: 0.015,
      bevelSegments: 2,
    });
    chassisGeo.center();
    const alloyMat = new THREE.MeshStandardMaterial({
      color: 0x3b414a,
      metalness: 0.62,
      roughness: 0.42,
    });
    const chassisPlate = new THREE.Mesh(chassisGeo, alloyMat);
    chassisPlate.position.z = 0.20;
    frameGroup.add(chassisPlate);

    // Structural vertical side ribs
    [-0.96, -0.20, 1.02].forEach((rx) => {
      const rib = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.94, 0.42), alloyMat);
      rib.position.set(rx, 0, -0.02);
      frameGroup.add(rib);
    });

    // Bottom cradle bars supporting battery
    [-0.46, 0.02].forEach((cz) => {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.06, 0.08), alloyMat);
      bar.position.set(-0.46, -0.50, cz);
      frameGroup.add(bar);
    });

    // PCB brass standoffs
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xc89d46, metalness: 0.92, roughness: 0.25 });
    [
      [-0.78, 0.16],
      [-0.78, -0.22],
      [0.14, 0.16],
    ].forEach(([sx, sz]) => {
      const standoff = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.26, 12), brassMat);
      standoff.position.set(sx, 0.29, sz);
      frameGroup.add(standoff);
    });
    registerPart('internal_frame', frameGroup);

    // Cache initial resting positions for exploded-view damping
    const restPositions = new Map<string, THREE.Vector3>();
    partGroups.forEach((grp, id) => {
      restPositions.set(id, grp.position.clone());
    });

    // Connection line objects updated dynamically
    const connectionLines: Array<{
      fromId: string;
      toId: string;
      line: THREE.Line;
      mat: THREE.LineBasicMaterial;
    }> = [];
    CONNECTION_PAIRS.forEach(([fromId, toId, colorHex]) => {
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(),
        new THREE.Vector3(),
      ]);
      const mat = new THREE.LineBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.65,
      });
      const line = new THREE.Line(geo, mat);
      line.visible = false;
      scene.add(line);
      connectionLines.push({ fromId, toId, line, mat });
    });

    // Raycasting for component selection & hover
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };
    let lastHoverCheck = 0;

    const getIntersections = (clientX: number, clientY: number) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      return raycaster.intersectObjects(clickableMeshes, false);
    };

    const handlePointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
    };

    const handlePointerUp = (e: PointerEvent) => {
      const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
      if (dist > 6) return; // Ignore drags
      const hits = getIntersections(e.clientX, e.clientY);
      const hit = hits.find((h) => h.object.visible && h.object.parent?.visible !== false);
      if (hit) {
        const compId = String(hit.object.userData.componentId || '');
        if (compId) {
          onSelectRef.current(compId);
          return;
        }
      }
      onSelectRef.current(null);
    };

    const handlePointerMove = (e: PointerEvent) => {
      const now = performance.now();
      if (now - lastHoverCheck < 55) return;
      lastHoverCheck = now;
      const hits = getIntersections(e.clientX, e.clientY);
      if (hits.length > 0) {
        const compId = String(hits[0].object.userData.componentId || '');
        const found = componentsRef.current.find((c) => c.id === compId);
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

    // Pre-warm shaders on GPU
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Current animated state
    let currentExplode = viewerStateRef.current.exploded;
    let currentTransparency = viewerStateRef.current.transparency;
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTime = performance.now();
    let disposed = false;

    const afterDraw = (cb: () => void) => {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (typeof gl.fenceSync === 'function') {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
        const poll = () => {
          if (disposed) {
            if (sync) gl.deleteSync(sync);
            return;
          }
          const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
          if (status === gl.UNSIGNALED) {
            frameId = window.setTimeout(poll, 8);
          } else {
            if (sync) gl.deleteSync(sync);
            frameId = window.setTimeout(cb, 64);
          }
        };
        frameId = window.setTimeout(poll, 8);
      } else {
        frameId = window.setTimeout(cb, 64);
      }
    };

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

        // Check for new camera focus or reset requests
        if (st.resetCounter !== focusTriggerRef.current.resetCounter) {
          focusTriggerRef.current.resetCounter = st.resetCounter;
          focusTriggerRef.current.target = null;
          _targetCamPos.copy(DEFAULT_CAM_POS);
          _targetControlsLook.copy(DEFAULT_CAM_TARGET);
          cameraTransitionActive = true;
        } else if (st.cameraFocusTarget && st.cameraFocusTarget !== focusTriggerRef.current.target) {
          focusTriggerRef.current.target = st.cameraFocusTarget;
          const comp = componentsRef.current.find((c) => c.id === st.cameraFocusTarget);
          const grp = partGroups.get(st.cameraFocusTarget);
          if (comp && grp) {
            grp.getWorldPosition(_targetControlsLook);
            _targetCamPos.set(
              _targetControlsLook.x + comp.focusCameraOffset[0] * 0.75,
              _targetControlsLook.y + comp.focusCameraOffset[1] * 0.75,
              _targetControlsLook.z + comp.focusCameraOffset[2] * 0.75
            );
            cameraTransitionActive = true;
          }
        } else if (!st.cameraFocusTarget) {
          focusTriggerRef.current.target = null;
        }

        // Smooth damping for exploded view and outer transparency
        const prevExplode = currentExplode;
        const prevTrans = currentTransparency;
        currentExplode = THREE.MathUtils.damp(currentExplode, st.exploded, 7.5, dt);
        currentTransparency = THREE.MathUtils.damp(currentTransparency, st.transparency, 7.5, dt);
        const stillAnimating =
          Math.abs(currentExplode - st.exploded) > 0.002 ||
          Math.abs(currentTransparency - st.transparency) > 0.002 ||
          Math.abs(prevExplode - currentExplode) > 0.0005 ||
          Math.abs(prevTrans - currentTransparency) > 0.0005;

        // Update component positions along explosion axes
        partGroups.forEach((grp, id) => {
          const rest = restPositions.get(id);
          const comp = componentsRef.current.find((c) => c.id === id);
          if (rest && comp) {
            grp.position.set(
              rest.x + comp.explodeOffset[0] * currentExplode,
              rest.y + comp.explodeOffset[1] * currentExplode,
              rest.z + comp.explodeOffset[2] * currentExplode
            );
          }

          // Selection, isolation, and transparency shading
          const isIsolatedTarget = st.isolatedComponentId === id;
          const isDimmedByIsolation = st.isolatedComponentId !== null && !isIsolatedTarget;
          const isSelected = st.selectedComponentId === id;
          const isOuterShell = id === 'outer_grille' || id === 'external_enclosure';

          grp.visible = !isDimmedByIsolation;

          const mats = partMaterials.get(id) || [];
          mats.forEach((mat) => {
            const baseOp = baseOpacities.get(mat) ?? 1;
            let desiredOp = baseOp;
            if (isOuterShell && !isSelected && !isIsolatedTarget) {
              desiredOp = baseOp * (1 - currentTransparency);
            } else if (st.selectedComponentId && !isSelected && !st.isolatedComponentId) {
              desiredOp = Math.min(desiredOp, 0.38);
            }

            const needsTransparent = desiredOp < 0.99;
            if (mat.transparent !== needsTransparent) {
              mat.transparent = needsTransparent;
              mat.depthWrite = !needsTransparent;
              mat.needsUpdate = true;
            }
            mat.opacity = desiredOp;

            // Precise cyan highlight on selected part
            if (isSelected) {
              mat.emissive.setHex(0x22d3ee);
              mat.emissiveIntensity = 0.28;
            } else {
              mat.emissive.setHex(mat.userData.baseEmissive ?? 0x000000);
              mat.emissiveIntensity = mat.userData.baseEmissiveIntensity ?? 0;
            }
          });
        });

        // Update dynamic connection lines
        connectionLines.forEach(({ fromId, toId, line, mat }) => {
          const gA = partGroups.get(fromId);
          const gB = partGroups.get(toId);
          const show =
            st.showConnections &&
            gA &&
            gB &&
            gA.visible &&
            gB.visible;
          line.visible = Boolean(show);
          if (show && gA && gB) {
            gA.getWorldPosition(_vecA);
            gB.getWorldPosition(_vecB);
            const posAttr = line.geometry.getAttribute('position') as THREE.BufferAttribute;
            posAttr.setXYZ(0, _vecA.x, _vecA.y, _vecA.z);
            posAttr.setXYZ(1, _vecB.x, _vecB.y, _vecB.z);
            posAttr.needsUpdate = true;
            const highlightLink =
              st.selectedComponentId === fromId || st.selectedComponentId === toId;
            mat.opacity = highlightLink ? 0.95 : 0.32;
          }
        });

        // Smooth scripted camera zoom/reset
        let camMoving = false;
        if (cameraTransitionActive) {
          camera.position.lerp(_targetCamPos, 1 - Math.exp(-6.5 * dt));
          controls.target.lerp(_targetControlsLook, 1 - Math.exp(-6.5 * dt));
          camMoving =
            camera.position.distanceTo(_targetCamPos) > 0.02 ||
            controls.target.distanceTo(_targetControlsLook) > 0.02;
          if (!camMoving) {
            cameraTransitionActive = false;
          }
        }

        controls.update();
        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (stillAnimating || camMoving || renderDirty) {
            requestRender();
          }
        };

        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    };

    requestRenderRef.current = requestRender;
    controls.addEventListener('change', requestRender);
    requestRender();

    // Responsive resize observer
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.max(100, entry.contentRect.width);
        const h = Math.max(100, entry.contentRect.height);
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
        requestRender();
      }
    });
    resizeObserver.observe(container);

    return () => {
      disposed = true;
      requestRenderRef.current = null;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      renderer.domElement.removeEventListener('pointerup', handlePointerUp);
      renderer.domElement.removeEventListener('pointermove', handlePointerMove);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = obj as THREE.Mesh;
          m.geometry.dispose();
          const list = Array.isArray(m.material) ? m.material : [m.material];
          list.forEach((mat) => mat.dispose());
        }
      });
      grilleTex.map.dispose();
      grilleTex.bump.dispose();
      pcbTex.dispose();
      batteryTex.dispose();
      brushedBump.dispose();
      shadowTex.dispose();
      envTex.dispose();
      renderer.dispose();
    };
  }, []);

  if (webglError) {
    return (
      <div className="flex flex-col items-center justify-center w-full h-full bg-[#0B0D0F] p-6 text-center">
        <p className="text-sm text-[#F5F5F2] mb-2">3D Viewport Unavailable</p>
        <p className="text-xs text-[#9CA3AF] max-w-sm">{webglError}</p>
      </div>
    );
  }

  return (
    <div className="relative w-full h-full bg-[#0B0D0F] overflow-hidden select-none">
      {/* Dedicated isolated WebGL canvas container */}
      <div ref={mountRef} className="w-full h-full touch-none" />

      {/* Minimal hover label */}
      {hoveredName && (
        <div className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 px-3 py-1 rounded-md bg-[#101214]/90 border border-white/10 text-xs text-[#F5F5F2] whitespace-nowrap">
          {hoveredName}
        </div>
      )}

      {/* Active isolation escape banner */}
      {viewerState.isolatedComponentId && (
        <div className="absolute top-4 left-4 z-20 flex items-center gap-3 px-3 py-2 rounded-lg bg-[#101214]/95 border border-[#22D3EE]/40">
          <span className="text-xs text-[#22D3EE] whitespace-nowrap">
            Isolated:{' '}
            {components.find((c) => c.id === viewerState.isolatedComponentId)?.name ||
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

      {/* Subtle collapsible bottom control dock (no backdrop-filter over WebGL) */}
      <div
        className={`absolute left-1/2 -translate-x-1/2 z-20 flex flex-col items-center transition-transform duration-200 ${
          dockCollapsed ? 'translate-y-[calc(100%-34px)]' : 'translate-y-0'
        } ${dockClassName || 'bottom-4'}`}
        style={{ maxWidth: 'min(760px, 94vw)' }}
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

        <div className="flex flex-wrap sm:flex-nowrap items-center justify-center gap-2 sm:gap-3 px-3 sm:px-4 py-2.5 rounded-xl rounded-tl-xl bg-[#101214]/95 border border-white/10 shadow-2xl">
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
            onClick={() => onChangeExploded(viewerState.exploded > 0.3 ? 0 : 1)}
            className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              viewerState.exploded > 0.3
                ? 'bg-[#22D3EE]/15 text-[#22D3EE]'
                : 'text-[#F5F5F2] hover:bg-white/5'
            }`}
          >
            {viewerState.exploded > 0.3 ? 'Assemble' : 'Explode'}
          </button>

          <button
            type="button"
            onClick={onToggleTransparency}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              viewerState.transparency > 0.2
                ? 'bg-[#22D3EE]/15 text-[#22D3EE]'
                : 'text-[#F5F5F2] hover:bg-white/5'
            }`}
          >
            <Eye className="w-3.5 h-3.5" />
            X-Ray
          </button>

          <button
            type="button"
            onClick={onToggleConnections}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
              viewerState.showConnections
                ? 'bg-[#22D3EE]/15 text-[#22D3EE]'
                : 'text-[#F5F5F2] hover:bg-white/5'
            }`}
          >
            <Link2 className="w-3.5 h-3.5" />
            Links
          </button>

          <button
            type="button"
            onClick={onReset}
            title="Reset model and camera"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium text-[#9CA3AF] hover:text-[#F5F5F2] hover:bg-white/5 whitespace-nowrap shrink-0 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
        </div>
      </div>
    </div>
  );
}
