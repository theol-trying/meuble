import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Eye, EyeOff, Fullscreen, Home, Layers, Maximize2, Minimize2, Play, RotateCcw, Smartphone, Square, Sun } from 'lucide-react';
import { getEffectiveModuleDims } from '../core/engine';
import type { FloorStyle, FurnitureConfig, MaterialId, ModuleConfig, RoomContextConfig } from '../core/types';
import { generateGlbBlob, generateUsdzBlob } from './exporters';
import {
  buildBirchPlyEdgeMaterial,
  buildFurnitureMaterial,
  createContactShadowTexture,
  createRoomFloorTexture,
  type ProceduralMaterialSet,
} from './proceduralTextures';

export type CameraPreset = 'isometric' | 'perspective' | 'front' | 'top';
export type LightingPreset = 'daylight' | 'warm_evening' | 'gallery';

export interface SceneExportHandlers {
  exportGlb: () => Promise<Blob>;
  exportUsdz: () => Promise<Blob>;
  launchWebXr: () => Promise<string>;
}

interface FurnitureSceneProps {
  config: FurnitureConfig;
  selectedModuleId: string;
  onSelectModule: (moduleId: string) => void;
  showDimensions: boolean;
  onToggleDimensions: () => void;
  roomContext: RoomContextConfig;
  onToggleRoom: () => void;
  arPanelOpen: boolean;
  onToggleArPanel: () => void;
  darkMode?: boolean;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onRegisterExportHandlers?: (handlers: SceneExportHandlers | null) => void;
}

interface AnimatedPivot {
  moduleId: string;
  kind: 'hinge_left' | 'hinge_right' | 'lid_up' | 'flap_down' | 'drawer';
  object: THREE.Object3D;
  basePos: THREE.Vector3;
  travelMeters: number;
}

interface DynamicStrut {
  moduleId: string;
  kind: 'gas_strut' | 'flap_stay';
  chassisAnchor: THREE.Vector3;
  movingTarget: THREE.Object3D;
  cylinder: THREE.Mesh;
  rod: THREE.Mesh;
}

interface ExplodablePart {
  object: THREE.Object3D;
  basePos: THREE.Vector3;
  offsetDir: THREE.Vector3;
}

const MM = 0.001; // 1 mm -> 0.001 Three.js meter units
const TEXTURE_TILE_METERS = 1.15; // 1 texture tile represents 1150 mm of real wood board

function applyMetricBoxUVs(
  geo: THREE.BoxGeometry,
  w: number,
  h: number,
  d: number,
  verticalGrain = false,
) {
  const uv = geo.attributes.uv as THREE.BufferAttribute | undefined;
  if (!uv) return;

  for (let face = 0; face < 6; face++) {
    for (let i = 0; i < 4; i++) {
      const idx = face * 4 + i;
      const u = uv.getX(idx);
      const v = uv.getY(idx);

      if (face === 0 || face === 1) {
        // +X / -X (d x h)
        if (verticalGrain) {
          uv.setXY(idx, (v * h) / TEXTURE_TILE_METERS, (u * d) / TEXTURE_TILE_METERS);
        } else {
          uv.setXY(idx, (u * d) / TEXTURE_TILE_METERS, (v * h) / TEXTURE_TILE_METERS);
        }
      } else if (face === 2 || face === 3) {
        // +Y / -Y (w x d)
        uv.setXY(idx, (u * w) / TEXTURE_TILE_METERS, (v * d) / TEXTURE_TILE_METERS);
      } else {
        // +Z / -Z (w x h)
        if (verticalGrain) {
          uv.setXY(idx, (v * h) / TEXTURE_TILE_METERS, (u * w) / TEXTURE_TILE_METERS);
        } else {
          uv.setXY(idx, (u * w) / TEXTURE_TILE_METERS, (v * h) / TEXTURE_TILE_METERS);
        }
      }
    }
  }
  uv.needsUpdate = true;
}

function isMovableFront(frontType: ModuleConfig['exterior']['frontType']): boolean {
  return frontType !== 'niche';
}

export function FurnitureScene({
  config,
  selectedModuleId,
  onSelectModule,
  showDimensions,
  onToggleDimensions,
  roomContext,
  onToggleRoom,
  arPanelOpen,
  onToggleArPanel,
  darkMode = false,
  isFullscreen = false,
  onToggleFullscreen,
  onRegisterExportHandlers,
}: FurnitureSceneProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [cameraMode, setCameraMode] = useState<CameraPreset>('isometric');
  const [lightingMode, setLightingMode] = useState<LightingPreset>('daylight');
  const [openModules, setOpenModules] = useState<Record<string, boolean>>({});
  const [demoCycle, setDemoCycle] = useState<boolean>(false);
  const [explodedRatio, setExplodedRatio] = useState<number>(0);
  const [dockCollapsed, setDockCollapsed] = useState<boolean>(false);
  const [webglLost, setWebglLost] = useState<boolean>(false);
  const [hoverHint, setHoverHint] = useState<string | null>(null);

  const movableModules = config.modules.filter((m) => isMovableFront(m.exterior.frontType));
  const anyModuleOpen = movableModules.some((m) => Boolean(openModules[m.id]));

  const stateRef = useRef({
    config,
    selectedModuleId,
    showDimensions,
    roomContext,
    cameraMode,
    lightingMode,
    openModules,
    demoCycle,
    explodedRatio,
    darkMode,
  });
  stateRef.current = {
    config,
    selectedModuleId,
    showDimensions,
    roomContext,
    cameraMode,
    lightingMode,
    openModules,
    demoCycle,
    explodedRatio,
    darkMode,
  };

  const onSelectModuleRef = useRef(onSelectModule);
  onSelectModuleRef.current = onSelectModule;

  const sceneApiRef = useRef<{
    rebuildFurniture: () => void;
    applyCameraPreset: (preset: CameraPreset) => void;
    applyLightingPreset: (preset: LightingPreset) => void;
    triggerRender: () => void;
    resetView: () => void;
    exportGlb: () => Promise<Blob>;
    exportUsdz: () => Promise<Blob>;
    launchWebXr: () => Promise<string>;
  } | null>(null);

  const toggleSingleModuleOpen = (moduleId: string) => {
    setDemoCycle(false);
    setOpenModules((prev) => ({
      ...prev,
      [moduleId]: !prev[moduleId],
    }));
  };

  const toggleAllModulesOpen = () => {
    setDemoCycle(false);
    const nextOpen = !anyModuleOpen;
    const nextMap: Record<string, boolean> = {};
    for (const m of config.modules) {
      if (isMovableFront(m.exterior.frontType)) {
        nextMap[m.id] = nextOpen;
      }
    }
    setOpenModules(nextMap);
  };

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.94;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const width = Math.max(300, container.clientWidth);
    const height = Math.max(260, container.clientHeight);
    renderer.setSize(width, height);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglLost(true);
    };
    const handleContextRestored = () => {
      setWebglLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#e3e0d7');
    scene.fog = new THREE.Fog('#e3e0d7', 9, 22);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    pmremGenerator.dispose();

    // Cameras (Orthographic isometric + Perspective)
    const aspect = width / height;
    const orthoHalfH = 1.25;
    const orthoCamera = new THREE.OrthographicCamera(
      -orthoHalfH * aspect,
      orthoHalfH * aspect,
      orthoHalfH,
      -orthoHalfH,
      0.1,
      40,
    );
    orthoCamera.position.set(3.2, 2.45, 3.6);

    const perspCamera = new THREE.PerspectiveCamera(36, aspect, 0.1, 40);
    perspCamera.position.set(2.8, 1.85, 3.4);

    let activeCamera: THREE.OrthographicCamera | THREE.PerspectiveCamera = orthoCamera;

    const controls = new OrbitControls(activeCamera as THREE.Camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.minPolarAngle = 0.12;
    controls.minZoom = 0.45;
    controls.maxZoom = 3.2;
    controls.minDistance = 1.2;
    controls.maxDistance = 9.0;
    controls.target.set(0, 0.14, 0);
    controls.update();

    // 3-point Studio Lighting Rig
    const hemiLight = new THREE.HemisphereLight(0xdce7f5, 0xa89a88, 0.52);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 1.48);
    keyLight.position.set(3.8, 5.4, 3.2);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 14;
    keyLight.shadow.camera.left = -2.8;
    keyLight.shadow.camera.right = 2.8;
    keyLight.shadow.camera.top = 2.2;
    keyLight.shadow.camera.bottom = -2.2;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xeef5ff, 0.48);
    rimLight.position.set(-3.5, 3.0, -3.5);
    scene.add(rimLight);

    // Studio / Room floor with dynamic floor style texture
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    let currentFloorKey: FloorStyle | 'studio' | 'studio_dark' = stateRef.current.darkMode
      ? 'studio_dark'
      : 'studio';
    let floorTex = createRoomFloorTexture(maxAniso, currentFloorKey);
    const floorGeo = new THREE.PlaneGeometry(24, 24);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: floorTex,
      roughness: 0.86,
      metalness: 0.02,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = 0;
    floorMesh.receiveShadow = true;
    scene.add(floorMesh);

    const birchPlyEdge = buildBirchPlyEdgeMaterial(maxAniso);
    const edgeSeamMat = new THREE.LineBasicMaterial({
      color: 0x18181b,
      transparent: true,
      opacity: 0.14,
    });
    const innerAoMat = new THREE.MeshBasicMaterial({
      color: 0x18181b,
      transparent: true,
      opacity: 0.1,
      depthWrite: false,
    });
    const swingArcFillMat = new THREE.MeshBasicMaterial({
      color: 0xd97706,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const swingArcLineMat = new THREE.LineBasicMaterial({
      color: 0xb45309,
      transparent: true,
      opacity: 0.72,
    });
    const radiatorMat = new THREE.MeshStandardMaterial({
      color: 0xf4f4f2,
      roughness: 0.38,
      metalness: 0.25,
    });

    const contactTex = createContactShadowTexture();
    const contactGeo = new THREE.PlaneGeometry(1, 1);
    const contactMat = new THREE.MeshBasicMaterial({
      map: contactTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.75,
    });
    const contactShadow = new THREE.Mesh(contactGeo, contactMat);
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.y = 0.002;
    scene.add(contactShadow);

    // Dynamic furniture & architectural room containers
    const roomGroup = new THREE.Group();
    scene.add(roomGroup);

    const furnitureGroup = new THREE.Group();
    scene.add(furnitureGroup);

    const dimensionsGroup = new THREE.Group();
    scene.add(dimensionsGroup);

    const wallMat = new THREE.MeshStandardMaterial({
      color: 0xf0ede6,
      roughness: 0.92,
      metalness: 0.01,
    });
    const baseboardMat = new THREE.MeshStandardMaterial({
      color: 0xfafaf8,
      roughness: 0.65,
      metalness: 0.02,
    });
    const windowSkyMat = new THREE.MeshBasicMaterial({
      color: 0xdbeafe,
    });

    const materialCache = new Map<MaterialId, ProceduralMaterialSet>();

    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xd4af37,
      roughness: 0.25,
      metalness: 0.9,
    });
    const blackSteelMat = new THREE.MeshStandardMaterial({
      color: 0x1d1f23,
      roughness: 0.36,
      metalness: 0.82,
    });
    const brushedNickelMat = new THREE.MeshStandardMaterial({
      color: 0xb8bec6,
      roughness: 0.28,
      metalness: 0.88,
    });
    const leatherMat = new THREE.MeshStandardMaterial({
      color: 0x8b4c26,
      roughness: 0.72,
      metalness: 0.04,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xc9d6d8,
      roughness: 0.08,
      metalness: 0.05,
      transmission: isSoftwareGl ? 0 : 0.82,
      transparent: true,
      opacity: isSoftwareGl ? 0.38 : 1.0,
      ior: 1.5,
      thickness: 0.02,
    });
    const ledMat = new THREE.MeshStandardMaterial({
      color: 0xfff0cc,
      emissive: 0xffd27d,
      emissiveIntensity: 1.8,
      roughness: 0.2,
    });
    const highlightMat = new THREE.LineBasicMaterial({ color: 0x1d4ed8 });
    const dimLineMat = new THREE.LineBasicMaterial({ color: 0x334155 });

    const createdGeometries: THREE.BufferGeometry[] = [];
    const createdTextures: THREE.Texture[] = [];
    let animatedPivots: AnimatedPivot[] = [];
    let dynamicStruts: DynamicStrut[] = [];
    let explodableParts: ExplodablePart[] = [];
    let clickableProxies: THREE.Mesh[] = [];

    const openTByModule: Record<string, number> = {};
    let animExplodeCurrent = 0;
    let demoElapsedSec = 0;
    let lastTime = performance.now();

    // Scratch vectors for dynamic strut orientation (zero loop allocation)
    const scratchWorldTarget = new THREE.Vector3();
    const scratchLocalTarget = new THREE.Vector3();
    const scratchDir = new THREE.Vector3();
    const scratchMid = new THREE.Vector3();
    const upAxis = new THREE.Vector3(0, 1, 0);

    function makeBox(
      w: number,
      h: number,
      d: number,
      mat: THREE.Material | THREE.Material[],
      castShadow = true,
      verticalGrain = false,
      addBevelEdge = false,
    ): THREE.Mesh {
      const geo = new THREE.BoxGeometry(w, h, d);
      applyMetricBoxUVs(geo, w, h, d, verticalGrain);
      createdGeometries.push(geo);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      if (addBevelEdge) {
        const edgesGeo = new THREE.EdgesGeometry(geo);
        createdGeometries.push(edgesGeo);
        const rim = new THREE.LineSegments(edgesGeo, edgeSeamMat);
        rim.userData.isHelperOverlay = true;
        mesh.add(rim);
      }
      return mesh;
    }

    function makePanelBox(
      w: number,
      h: number,
      d: number,
      matId: MaterialId,
      baseMat: THREE.Material,
      verticalGrain = false,
    ): THREE.Mesh {
      if (matId === 'contreplaque_bouleau') {
        const mats = [
          birchPlyEdge.material,
          birchPlyEdge.material,
          birchPlyEdge.material,
          birchPlyEdge.material,
          baseMat,
          baseMat,
        ];
        return makeBox(w, h, d, mats, true, verticalGrain, true);
      }
      return makeBox(w, h, d, baseMat, true, verticalGrain, true);
    }

    function addDimensionLabelSprite(text: string, pos: THREE.Vector3) {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 64;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = 'rgba(24, 24, 27, 0.88)';
      ctx.beginPath();
      ctx.roundRect(12, 10, 232, 44, 8);
      ctx.fill();
      ctx.font = '700 24px "JetBrains Mono", monospace';
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 128, 33);

      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      createdTextures.push(tex);
      const spMat = new THREE.SpriteMaterial({ map: tex, depthTest: false });
      const sprite = new THREE.Sprite(spMat);
      sprite.position.copy(pos);
      sprite.scale.set(0.31, 0.078, 1);
      sprite.renderOrder = 10;
      dimensionsGroup.add(sprite);
    }

    function addDimLine(a: THREE.Vector3, b: THREE.Vector3) {
      const pts = [a, b];
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      createdGeometries.push(geo);
      const line = new THREE.Line(geo, dimLineMat);
      dimensionsGroup.add(line);
    }

    function clearDynamicGroup(grp: THREE.Group) {
      grp.clear();
    }

    function buildDoorFrontGroup(
      mod: ModuleConfig,
      w: number,
      h: number,
      t: number,
      frontMat: THREE.Material,
      verticalGrain = true,
    ): THREE.Group {
      const grp = new THREE.Group();
      const style = mod.exterior.doorStyle;

      if (style === 'shaker') {
        const rail = Math.min(0.055, Math.min(w, h) * 0.16);
        const topRail = makeBox(w, rail, t, frontMat, true, false);
        topRail.position.set(0, h / 2 - rail / 2, 0);
        const botRail = makeBox(w, rail, t, frontMat, true, false);
        botRail.position.set(0, -h / 2 + rail / 2, 0);
        const leftStile = makeBox(rail, h - 2 * rail, t, frontMat, true, true);
        leftStile.position.set(-w / 2 + rail / 2, 0, 0);
        const rightStile = makeBox(rail, h - 2 * rail, t, frontMat, true, true);
        rightStile.position.set(w / 2 - rail / 2, 0, 0);
        const centerPanel = makeBox(w - 2 * rail + 0.002, h - 2 * rail + 0.002, t * 0.45, frontMat, true, verticalGrain);
        centerPanel.position.set(0, 0, -t * 0.2);
        grp.add(topRail, botRail, leftStile, rightStile, centerPanel);
      } else if (style === 'tasseaux') {
        const backPlate = makeBox(w, h, t * 0.55, frontMat, true, verticalGrain);
        backPlate.position.set(0, 0, -t * 0.22);
        grp.add(backPlate);
        const slatCount = Math.max(4, Math.floor(w / 0.036));
        const slatW = (w * 0.62) / slatCount;
        const pitch = w / slatCount;
        for (let i = 0; i < slatCount; i++) {
          const slat = makeBox(slatW, h, t * 0.5, frontMat, true, true);
          slat.position.set(-w / 2 + pitch * (i + 0.5), 0, t * 0.24);
          grp.add(slat);
        }
      } else if (style === 'verriere') {
        const frameW = 0.032;
        const topF = makeBox(w, frameW, t, blackSteelMat);
        topF.position.set(0, h / 2 - frameW / 2, 0);
        const botF = makeBox(w, frameW, t, blackSteelMat);
        botF.position.set(0, -h / 2 + frameW / 2, 0);
        const leftF = makeBox(frameW, h - 2 * frameW, t, blackSteelMat);
        leftF.position.set(-w / 2 + frameW / 2, 0, 0);
        const rightF = makeBox(frameW, h - 2 * frameW, t, blackSteelMat);
        rightF.position.set(w / 2 - frameW / 2, 0, 0);
        const muntin = makeBox(0.014, h - 2 * frameW, t * 0.7, blackSteelMat);
        const pane = makeBox(w - 2 * frameW, h - 2 * frameW, 0.006, glassMat, false);
        grp.add(topF, botF, leftF, rightF, muntin, pane);
      } else if (style === 'gorge') {
        const mainSlab = makeBox(w, h - 0.018, t, frontMat, true, verticalGrain);
        mainSlab.position.set(0, -0.009, 0);
        const insetTop = makeBox(w, 0.018, t * 0.55, frontMat, true, verticalGrain);
        insetTop.position.set(0, h / 2 - 0.009, -t * 0.22);
        grp.add(mainSlab, insetTop);
      } else {
        grp.add(makeBox(w, h, t, frontMat, true, verticalGrain));
      }

      // Handle accent
      if (mod.exterior.handleStyle === 'bouton_laiton') {
        const knobGeo = new THREE.CylinderGeometry(0.014, 0.012, 0.022, 16);
        createdGeometries.push(knobGeo);
        const knob = new THREE.Mesh(knobGeo, brassMat);
        knob.rotation.x = Math.PI / 2;
        knob.position.set(w * 0.34, 0, t / 2 + 0.011);
        knob.castShadow = true;
        grp.add(knob);
      } else if (mod.exterior.handleStyle === 'barre_noir') {
        const barLen = Math.min(0.16, h * 0.36);
        const bar = makeBox(0.012, barLen, 0.018, blackSteelMat);
        bar.position.set(w * 0.38, 0, t / 2 + 0.012);
        grp.add(bar);
      } else if (mod.exterior.handleStyle === 'cuir_cognac') {
        const strap = makeBox(0.024, 0.055, 0.006, leatherMat);
        strap.position.set(w * 0.36, 0, t / 2 + 0.006);
        const rivetGeo = new THREE.CylinderGeometry(0.005, 0.005, 0.01, 12);
        createdGeometries.push(rivetGeo);
        const rivet = new THREE.Mesh(rivetGeo, brassMat);
        rivet.rotation.x = Math.PI / 2;
        rivet.position.set(w * 0.36, 0.014, t / 2 + 0.008);
        grp.add(strap, rivet);
      }

      return grp;
    }

    function addEuroHinges(
      doorGrp: THREE.Group,
      carcassGrp: THREE.Group,
      hingeSide: 'left' | 'right',
      doorW: number,
      doorH: number,
      tFront: number,
      innerWallX: number,
      frontZ: number,
    ) {
      const hingeYList = doorH > 1.0 ? [-doorH * 0.36, 0, doorH * 0.36] : [-doorH * 0.32, doorH * 0.32];
      const sign = hingeSide === 'left' ? -1 : 1;

      for (const hy of hingeYList) {
        // Ø35 mm cup embedded inside door leaf
        const cupGeo = new THREE.CylinderGeometry(0.0175, 0.0175, 0.007, 16);
        createdGeometries.push(cupGeo);
        const cup = new THREE.Mesh(cupGeo, brushedNickelMat);
        cup.rotation.x = Math.PI / 2;
        cup.position.set(sign * (doorW / 2 - 0.024), hy, -tFront / 2 - 0.001);
        doorGrp.add(cup);

        // Articulated hinge arm
        const arm = makeBox(0.036, 0.016, 0.012, brushedNickelMat, false);
        arm.position.set(sign * (doorW / 2 - 0.016), hy, -tFront / 2 - 0.01);
        doorGrp.add(arm);

        // Cruciform mounting plate screwed on inner side cheek
        const plate = makeBox(0.006, 0.038, 0.032, brushedNickelMat, false);
        plate.position.set(innerWallX - sign * 0.003, hy, frontZ - tFront / 2 - 0.032);
        carcassGrp.add(plate);
      }
    }

    function createDynamicStrut(
      moduleId: string,
      kind: 'gas_strut' | 'flap_stay',
      parentGroup: THREE.Group,
      chassisAnchor: THREE.Vector3,
      movingTarget: THREE.Object3D,
    ) {
      const cylGeo = new THREE.CylinderGeometry(0.0085, 0.0085, 1, 12);
      createdGeometries.push(cylGeo);
      const cylinder = new THREE.Mesh(cylGeo, blackSteelMat);

      const rodGeo = new THREE.CylinderGeometry(0.0045, 0.0045, 1, 10);
      createdGeometries.push(rodGeo);
      const rod = new THREE.Mesh(rodGeo, brushedNickelMat);

      const pinGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.016, 10);
      createdGeometries.push(pinGeo);
      const pinMesh = new THREE.Mesh(pinGeo, brushedNickelMat);
      pinMesh.rotation.z = Math.PI / 2;
      pinMesh.position.copy(chassisAnchor);

      parentGroup.add(cylinder, rod, pinMesh);

      dynamicStruts.push({
        moduleId,
        kind,
        chassisAnchor: chassisAnchor.clone(),
        movingTarget,
        cylinder,
        rod,
      });
    }

    function rebuildFurniture() {
      clearDynamicGroup(roomGroup);
      clearDynamicGroup(furnitureGroup);
      clearDynamicGroup(dimensionsGroup);
      createdGeometries.forEach((g) => g.dispose());
      createdGeometries.length = 0;
      createdTextures.forEach((t) => t.dispose());
      createdTextures.length = 0;
      animatedPivots = [];
      dynamicStruts = [];
      explodableParts = [];
      clickableProxies = [];

      const cfg = stateRef.current.config;
      const room = stateRef.current.roomContext;
      const visMat = buildFurnitureMaterial(cfg.visibleMaterialId, maxAniso, materialCache);
      const frontMat = buildFurnitureMaterial(cfg.frontMaterialId, maxAniso, materialCache);
      const hidMat = buildFurnitureMaterial(cfg.hiddenMaterialId, maxAniso, materialCache);

      const tVis = cfg.visibleThicknessMm * MM;
      const tFront = cfg.frontThicknessMm * MM;
      const tHid = cfg.hiddenThicknessMm * MM;
      const gap = cfg.gapMm * MM;

      const effectiveMods = cfg.modules.map((m) => ({
        mod: m,
        dims: getEffectiveModuleDims(m, cfg),
      }));

      // Dynamically update floor texture (studio / studio_dark vs parquet/concrete/tile)
      syncFloorTexture();

      const shape = cfg.layoutShape ?? 'linear';
      const mainMods =
        shape === 'linear'
          ? effectiveMods
          : effectiveMods.filter((item) => (item.mod.wing ?? 'main') === 'main');
      const rightMods =
        shape === 'linear' ? [] : effectiveMods.filter((item) => item.mod.wing === 'right');
      const leftMods =
        shape === 'u_shape' ? effectiveMods.filter((item) => item.mod.wing === 'left') : [];

      const activeMain = mainMods.length > 0 ? mainMods : effectiveMods;
      const totalW = activeMain.reduce((acc, item) => acc + item.dims.widthMm * MM, 0);
      const maxH = Math.max(...effectiveMods.map((item) => item.dims.heightMm * MM));
      const maxD = Math.max(...activeMain.map((item) => item.dims.depthMm * MM));
      const fillerM = (cfg.cornerFillerMm ?? 50) * MM;

      const baseH = cfg.baseStyle === 'suspendu' ? 0.22 : cfg.baseHeightMm * MM;

      const furnOffsetX = room.enabled ? room.furnitureOffsetXMm * MM : 0;
      const furnOffsetZ = room.enabled && cfg.baseStyle !== 'suspendu' ? room.baseboardDepthMm * MM : 0;
      furnitureGroup.position.set(furnOffsetX, 0, furnOffsetZ);
      dimensionsGroup.position.set(furnOffsetX, 0, furnOffsetZ);

      // Build architectural room context (wall, baseboard, window, outlets, radiators, switches)
      if (room.enabled) {
        const wallW = room.wallWidthMm * MM;
        const wallH = room.wallHeightMm * MM;
        const wallZ = -maxD / 2 - 0.04;
        wallMat.color.set(room.wallColorHex || '#f0ede6');

        const backWall = makeBox(wallW, wallH, 0.08, wallMat, false);
        backWall.position.set(0, wallH / 2, wallZ);
        roomGroup.add(backWall);

        // Side corner stub to anchor perspective
        const returnLen = Math.max(maxD + 0.9, rightMods.length > 0 || leftMods.length > 0 ? 1.8 : 0.9);
        const leftReturn = makeBox(0.08, wallH, returnLen, wallMat, false);
        leftReturn.position.set(-wallW / 2 - 0.04, wallH / 2, returnLen / 2 + wallZ - 0.04);
        roomGroup.add(leftReturn);

        // Wall baseboard
        if (room.baseboardHeightMm > 0 && room.baseboardDepthMm > 0) {
          const bbH = room.baseboardHeightMm * MM;
          const bbD = room.baseboardDepthMm * MM;
          const baseboard = makeBox(wallW, bbH, bbD, baseboardMat, true);
          baseboard.position.set(0, bbH / 2, -maxD / 2 + bbD / 2);
          roomGroup.add(baseboard);
        }

        // Architectural window with frame & sill
        if (room.windowEnabled) {
          const winW = room.windowWidthMm * MM;
          const winH = room.windowHeightMm * MM;
          const winX = room.windowXMm * MM;
          const winCenterY = room.windowSillHeightMm * MM + winH / 2;
          const winZ = -maxD / 2 + 0.004;

          const frameT = 0.055;
          const topBar = makeBox(winW, frameT, 0.04, baseboardMat);
          topBar.position.set(winX, winCenterY + winH / 2 - frameT / 2, winZ);
          const sill = makeBox(winW + 0.08, 0.032, 0.09, baseboardMat);
          sill.position.set(winX, room.windowSillHeightMm * MM, winZ + 0.02);
          const leftBar = makeBox(frameT, winH, 0.04, baseboardMat);
          leftBar.position.set(winX - winW / 2 + frameT / 2, winCenterY, winZ);
          const rightBar = makeBox(frameT, winH, 0.04, baseboardMat);
          rightBar.position.set(winX + winW / 2 - frameT / 2, winCenterY, winZ);
          const mullion = makeBox(0.035, winH - frameT, 0.03, baseboardMat);
          mullion.position.set(winX, winCenterY, winZ);
          const skyBacking = makeBox(winW - frameT * 1.4, winH - frameT * 1.4, 0.008, windowSkyMat, false);
          skyBacking.position.set(winX, winCenterY, winZ - 0.008);
          roomGroup.add(topBar, sill, leftBar, rightBar, mullion, skyBacking);
        }

        // Wall electrical outlets (82x82 mm standard French flush boxes)
        for (const outlet of room.outlets) {
          const ox = outlet.xMm * MM;
          const oy = outlet.yMm * MM;
          const oz = -maxD / 2 + 0.008;
          const plate = makeBox(0.085, 0.085, 0.012, baseboardMat, false);
          plate.position.set(ox, oy, oz);
          const innerRing = makeBox(0.046, 0.046, 0.014, blackSteelMat, false);
          innerRing.position.set(ox, oy, oz + 0.002);
          roomGroup.add(plate, innerRing);
        }

        // Wall light switches
        for (const sw of room.switches ?? []) {
          const sx = sw.xMm * MM;
          const sy = sw.yMm * MM;
          const sz = -maxD / 2 + 0.009;
          const plate = makeBox(0.085, 0.085, 0.012, baseboardMat, false);
          plate.position.set(sx, sy, sz);
          const rocker = makeBox(0.045, 0.045, 0.016, brushedNickelMat, false);
          rocker.position.set(sx, sy, sz + 0.004);
          roomGroup.add(plate, rocker);
        }

        // Wall ribbed radiators
        for (const rad of room.radiators ?? []) {
          const rx = rad.xMm * MM;
          const rw = rad.widthMm * MM;
          const rh = rad.heightMm * MM;
          const rd = rad.depthMm * MM;
          const rz = -maxD / 2 + rd / 2 + 0.02;
          const ry = 0.14 + rh / 2;
          const body = makeBox(rw, rh, rd * 0.72, radiatorMat, true);
          body.position.set(rx, ry, rz);
          roomGroup.add(body);
          const fins = Math.max(4, Math.floor(rw / 0.055));
          for (let f = 0; f < fins; f++) {
            const fx = rx - rw / 2 + 0.025 + (f / Math.max(1, fins - 1)) * (rw - 0.05);
            const fin = makeBox(0.018, rh - 0.02, rd, radiatorMat, false);
            fin.position.set(fx, ry, rz + 0.01);
            roomGroup.add(fin);
          }
        }
      }

      // Ground contact shadow sizing
      contactShadow.position.set(furnOffsetX, 0.002, furnOffsetZ);
      contactShadow.scale.set(totalW + 0.65, maxD + 0.65, 1);

      const renderWing = (
        wingMods: typeof effectiveMods,
        targetParent: THREE.Group,
        wingMaxD: number,
        isPrimaryWing: boolean,
      ) => {
        const wingTotalW = wingMods.reduce((acc, item) => acc + item.dims.widthMm * MM, 0);
        if (wingTotalW <= 0) return;

        // Base / Plinth / Legs per wing
        if (cfg.baseStyle === 'plinthe' && baseH > 0.01) {
          const plFront = makeBox(wingTotalW - 0.02, baseH, tVis, visMat);
          plFront.position.set(0, baseH / 2, wingMaxD / 2 - 0.045);
          const plBack = makeBox(wingTotalW - 0.02, baseH, tVis, hidMat);
          plBack.position.set(0, baseH / 2, -wingMaxD / 2 + 0.03);
          targetParent.add(plFront, plBack);
        } else if ((cfg.baseStyle === 'pieds_bois' || cfg.baseStyle === 'pieds_epingle') && baseH > 0.02) {
          const legCountPairs = wingMods.length + 1;
          for (let i = 0; i < legCountPairs; i++) {
            const lx = -wingTotalW / 2 + (wingTotalW * i) / Math.max(1, legCountPairs - 1);
            const insetX = i === 0 ? 0.045 : i === legCountPairs - 1 ? -0.045 : 0;
            [-wingMaxD / 2 + 0.045, wingMaxD / 2 - 0.045].forEach((lz) => {
              if (cfg.baseStyle === 'pieds_bois') {
                const legGeo = new THREE.CylinderGeometry(0.022, 0.013, baseH, 16);
                createdGeometries.push(legGeo);
                const leg = new THREE.Mesh(legGeo, visMat);
                leg.position.set(lx + insetX, baseH / 2, lz);
                leg.castShadow = true;
                const ferruleGeo = new THREE.CylinderGeometry(0.0135, 0.012, 0.025, 16);
                createdGeometries.push(ferruleGeo);
                const ferrule = new THREE.Mesh(ferruleGeo, brassMat);
                ferrule.position.set(lx + insetX, 0.0125, lz);
                targetParent.add(leg, ferrule);
              } else {
                const rodGeo = new THREE.CylinderGeometry(0.006, 0.006, baseH, 10);
                createdGeometries.push(rodGeo);
                const rodA = new THREE.Mesh(rodGeo, blackSteelMat);
                rodA.position.set(lx + insetX - 0.014, baseH / 2, lz);
                rodA.rotation.z = 0.09;
                const rodB = new THREE.Mesh(rodGeo, blackSteelMat);
                rodB.position.set(lx + insetX + 0.014, baseH / 2, lz);
                rodB.rotation.z = -0.09;
                rodA.castShadow = true;
                rodB.castShadow = true;
                targetParent.add(rodA, rodB);
              }
            });
          }
        }

        let localCursorX = -wingTotalW / 2;

        wingMods.forEach(({ mod, dims }) => {
          const w = dims.widthMm * MM;
          const h = dims.heightMm * MM;
          const d = dims.depthMm * MM;
          const modCenterX = localCursorX + w / 2;
          const modCenterY = baseH + h / 2;
          const modCenterZ = (d - wingMaxD) / 2;

          const modGroup = new THREE.Group();
          modGroup.position.set(modCenterX, modCenterY, modCenterZ);
          targetParent.add(modGroup);

          const isCoff = mod.exterior.frontType === 'coffre';
          const isOpen = mod.exterior.frontType === 'niche';
          const carcassD = isCoff || isOpen ? d : Math.max(0.18, d - tFront - gap);
          const carcassZOffset = isCoff || isOpen ? 0 : -(tFront + gap) / 2;
          const innerW = Math.max(0.08, w - 2 * tVis);
          const innerH = Math.max(0.08, h - (isCoff ? tFront + tHid : tVis + tHid));

          const registerExplode = (obj: THREE.Object3D, dir: THREE.Vector3) => {
            explodableParts.push({ object: obj, basePos: obj.position.clone(), offsetDir: dir });
          };

          // Left & right sides (vertical grain + birch ply multi-layer edge when bouleau)
          const leftJoue = makePanelBox(tVis, isCoff ? h - tFront : h, carcassD, cfg.visibleMaterialId, visMat, true);
          leftJoue.position.set(-w / 2 + tVis / 2, isCoff ? -tFront / 2 : 0, carcassZOffset);
          modGroup.add(leftJoue);
          registerExplode(leftJoue, new THREE.Vector3(-0.14, 0, 0));

          const rightJoue = makePanelBox(tVis, isCoff ? h - tFront : h, carcassD, cfg.visibleMaterialId, visMat, true);
          rightJoue.position.set(w / 2 - tVis / 2, isCoff ? -tFront / 2 : 0, carcassZOffset);
          modGroup.add(rightJoue);
          registerExplode(rightJoue, new THREE.Vector3(0.14, 0, 0));

          // Bottom hidden panel
          const bottom = makePanelBox(innerW, tHid, carcassD, cfg.hiddenMaterialId, hidMat, false);
          bottom.position.set(0, -h / 2 + tHid / 2, carcassZOffset);
          modGroup.add(bottom);
          registerExplode(bottom, new THREE.Vector3(0, -0.1, 0));

          // Soft interior corner AO shadow strips inside carcass corners
          const aoStripL = makeBox(0.018, innerH, 0.018, innerAoMat, false);
          aoStripL.position.set(-innerW / 2 + 0.009, 0, carcassZOffset - carcassD / 2 + 0.014);
          aoStripL.userData.isHelperOverlay = true;
          const aoStripR = makeBox(0.018, innerH, 0.018, innerAoMat, false);
          aoStripR.position.set(innerW / 2 - 0.009, 0, carcassZOffset - carcassD / 2 + 0.014);
          aoStripR.userData.isHelperOverlay = true;
          modGroup.add(aoStripL, aoStripR);

          // Rear cleat
          const cleat = makeBox(innerW, 0.068, tHid, hidMat, true, false);
          cleat.position.set(0, h / 2 - tVis - 0.036, carcassZOffset - carcassD / 2 + tHid / 2 + 0.004);
          modGroup.add(cleat);

          // Optional back panel
          if (cfg.backPanelType !== 'none') {
            const backT = cfg.backPanelType === 'hdf_3mm' ? 0.004 : tHid;
            const backPanel = makeBox(innerW + 0.006, h - 0.01, backT, hidMat, true, false);
            backPanel.position.set(0, 0, carcassZOffset - carcassD / 2 + backT / 2);
            modGroup.add(backPanel);
            registerExplode(backPanel, new THREE.Vector3(0, 0, -0.18));

            if (mod.constraints.cableAccess) {
              const grommetGeo = new THREE.TorusGeometry(0.028, 0.005, 10, 24);
              createdGeometries.push(grommetGeo);
              const grommet = new THREE.Mesh(grommetGeo, blackSteelMat);
              grommet.position.set(0, -h * 0.25, carcassZOffset - carcassD / 2 + backT + 0.002);
              modGroup.add(grommet);
            }
          }

          // Top panel
          if (!isCoff) {
            const topPanel = makePanelBox(innerW, tVis, carcassD, cfg.visibleMaterialId, visMat, false);
            topPanel.position.set(0, h / 2 - tVis / 2, carcassZOffset);
            modGroup.add(topPanel);
            registerExplode(topPanel, new THREE.Vector3(0, 0.14, 0));
          }

          // Interior vertical dividers
          const divs = mod.interior.verticalDividers;
          for (let dv = 0; dv < divs; dv++) {
            const frac = (dv + 1) / (divs + 1) - 0.5;
            const divMesh = makePanelBox(tHid, innerH, carcassD - 0.02, cfg.hiddenMaterialId, hidMat, true);
            divMesh.position.set(frac * innerW, (tHid - tVis) / 2, carcassZOffset);
            modGroup.add(divMesh);
          }

          // Interior shelves
          const shelves = mod.interior.shelvesCount;
          const shelfMat = isOpen ? visMat : hidMat;
          const shelfMatId = isOpen ? cfg.visibleMaterialId : cfg.hiddenMaterialId;
          const shelfT = isOpen ? tVis : tHid;
          const bayCount = divs + 1;
          const bayW = (innerW - divs * tHid) / bayCount - 0.004;
          for (let sh = 0; sh < shelves; sh++) {
            const sy = -h / 2 + tHid + ((sh + 1) / (shelves + 1)) * innerH;
            for (let b = 0; b < bayCount; b++) {
              const bx = -innerW / 2 + ((b + 0.5) / bayCount) * innerW;
              const shelf = makePanelBox(bayW, shelfT, carcassD - 0.025, shelfMatId, shelfMat, false);
              shelf.position.set(bx, sy, carcassZOffset - 0.006);
              modGroup.add(shelf);
            }
          }

          // Inner drawer tray
          if (mod.interior.innerDrawerTray) {
            const tray = makeBox(innerW - 0.028, 0.075, carcassD - 0.05, hidMat, true, false);
            tray.position.set(0, -h / 2 + tHid + 0.05, carcassZOffset);
            modGroup.add(tray);

            const trayRunnerL = makeBox(0.011, 0.016, carcassD - 0.04, brushedNickelMat, false);
            trayRunnerL.position.set(-innerW / 2 + 0.006, -h / 2 + tHid + 0.04, carcassZOffset);
            const trayRunnerR = makeBox(0.011, 0.016, carcassD - 0.04, brushedNickelMat, false);
            trayRunnerR.position.set(innerW / 2 - 0.006, -h / 2 + tHid + 0.04, carcassZOffset);
            modGroup.add(trayRunnerL, trayRunnerR);
          }

          // Warm LED strip
          if (mod.interior.ledStrip) {
            const ledBar = makeBox(innerW - 0.03, 0.008, 0.012, ledMat, false);
            ledBar.position.set(0, h / 2 - tVis - 0.006, carcassZOffset + carcassD / 2 - 0.03);
            modGroup.add(ledBar);
          }

          // Front elements
          const frontZ = d / 2 - tFront / 2;
          if (isCoff) {
            const chestFrontH = Math.max(0.1, h - tFront - gap);
            const chestFront = buildDoorFrontGroup(mod, innerW, chestFrontH, tFront, frontMat, false);
            chestFront.position.set(0, -tFront / 2, d / 2 - tFront / 2);
            modGroup.add(chestFront);
            registerExplode(chestFront, new THREE.Vector3(0, 0, 0.22));

            const lidPivot = new THREE.Group();
            lidPivot.position.set(0, h / 2 - tFront / 2, -d / 2);
            const flatLid = makePanelBox(w, tFront, d, cfg.frontMaterialId, frontMat, false);
            flatLid.position.set(0, 0, d / 2);
            lidPivot.add(flatLid);

            if (mod.exterior.handleStyle !== 'push_open') {
              const tab = makeBox(0.05, 0.006, 0.016, leatherMat);
              tab.position.set(0, tFront / 2 + 0.003, d - 0.015);
              lidPivot.add(tab);
            }

            const strutZ = d * 0.44;
            const leftTarget = new THREE.Object3D();
            leftTarget.position.set(-innerW / 2 + 0.016, -tFront / 2 - 0.008, strutZ);
            lidPivot.add(leftTarget);

            const rightTarget = new THREE.Object3D();
            rightTarget.position.set(innerW / 2 - 0.016, -tFront / 2 - 0.008, strutZ);
            lidPivot.add(rightTarget);

            modGroup.add(lidPivot);
            createDynamicStrut(
              mod.id,
              'gas_strut',
              modGroup,
              new THREE.Vector3(-innerW / 2 + 0.016, h / 2 - tFront - 0.17, -d / 2 + d * 0.22),
              leftTarget,
            );
            createDynamicStrut(
              mod.id,
              'gas_strut',
              modGroup,
              new THREE.Vector3(innerW / 2 - 0.016, h / 2 - tFront - 0.17, -d / 2 + d * 0.22),
              rightTarget,
            );

            animatedPivots.push({
              moduleId: mod.id,
              kind: 'lid_up',
              object: lidPivot,
              basePos: lidPivot.position.clone(),
              travelMeters: 0,
            });
            registerExplode(lidPivot, new THREE.Vector3(0, 0.22, 0));
          } else if (mod.exterior.frontType === 'porte_gauche' || mod.exterior.frontType === 'porte_droite') {
            const isLeft = mod.exterior.frontType === 'porte_gauche';
            const doorW = w - 2 * gap;
            const doorH = h - 2 * gap;
            const pivot = new THREE.Group();
            const hingeX = isLeft ? -doorW / 2 : doorW / 2;
            pivot.position.set(hingeX, 0, frontZ);
            const door = buildDoorFrontGroup(mod, doorW, doorH, tFront, frontMat, true);
            door.position.set(-hingeX, 0, 0);
            if (!isLeft) {
              door.children.forEach((ch) => {
                if (ch.position.x > doorW * 0.2) ch.position.x = -ch.position.x;
              });
            }
            addEuroHinges(
              door,
              modGroup,
              isLeft ? 'left' : 'right',
              doorW,
              doorH,
              tFront,
              isLeft ? -innerW / 2 : innerW / 2,
              frontZ,
            );
            pivot.add(door);
            modGroup.add(pivot);
            animatedPivots.push({
              moduleId: mod.id,
              kind: isLeft ? 'hinge_left' : 'hinge_right',
              object: pivot,
              basePos: pivot.position.clone(),
              travelMeters: 0,
            });
            registerExplode(pivot, new THREE.Vector3(0, 0, 0.24));
          } else if (mod.exterior.frontType === 'double_porte') {
            const leafW = (w - 3 * gap) / 2;
            const doorH = h - 2 * gap;

            const leftPivot = new THREE.Group();
            leftPivot.position.set(-w / 2 + gap, 0, frontZ);
            const leftDoor = buildDoorFrontGroup(mod, leafW, doorH, tFront, frontMat, true);
            leftDoor.position.set(leafW / 2, 0, 0);
            addEuroHinges(leftDoor, modGroup, 'left', leafW, doorH, tFront, -innerW / 2, frontZ);
            leftPivot.add(leftDoor);
            modGroup.add(leftPivot);

            const rightPivot = new THREE.Group();
            rightPivot.position.set(w / 2 - gap, 0, frontZ);
            const rightDoor = buildDoorFrontGroup(mod, leafW, doorH, tFront, frontMat, true);
            rightDoor.position.set(-leafW / 2, 0, 0);
            rightDoor.children.forEach((ch) => {
              if (ch.position.x > leafW * 0.2) ch.position.x = -ch.position.x;
            });
            addEuroHinges(rightDoor, modGroup, 'right', leafW, doorH, tFront, innerW / 2, frontZ);
            rightPivot.add(rightDoor);
            modGroup.add(rightPivot);

            animatedPivots.push(
              { moduleId: mod.id, kind: 'hinge_left', object: leftPivot, basePos: leftPivot.position.clone(), travelMeters: 0 },
              { moduleId: mod.id, kind: 'hinge_right', object: rightPivot, basePos: rightPivot.position.clone(), travelMeters: 0 },
            );
            registerExplode(leftPivot, new THREE.Vector3(-0.08, 0, 0.24));
            registerExplode(rightPivot, new THREE.Vector3(0.08, 0, 0.24));
          } else if (mod.exterior.frontType === 'tiroirs_2' || mod.exterior.frontType === 'tiroirs_3') {
            const count = mod.exterior.frontType === 'tiroirs_3' ? 3 : 2;
            const dw = w - 2 * gap;
            const dh = (h - (count + 1) * gap) / count;
            for (let dr = 0; dr < count; dr++) {
              const dy = h / 2 - gap - dh / 2 - dr * (dh + gap);
              const drawerGroup = new THREE.Group();
              drawerGroup.position.set(0, dy, frontZ);
              const face = buildDoorFrontGroup(mod, dw, dh, tFront, frontMat, false);
              face.children.forEach((ch) => {
                if (ch.position.z > tFront * 0.4 && Math.abs(ch.position.x) > dw * 0.2) {
                  ch.position.x = 0;
                }
              });
              const boxDepth = carcassD - 0.04;
              const drawerW = innerW - 0.026;
              const drawerBody = makeBox(drawerW, dh * 0.72, boxDepth, hidMat, true, false);
              drawerBody.position.set(0, -dh * 0.05, -boxDepth / 2 - tFront / 2);

              const innerSlideL = makeBox(0.008, 0.024, boxDepth, brushedNickelMat, false);
              innerSlideL.position.set(-drawerW / 2 - 0.005, -dh * 0.05, -boxDepth / 2 - tFront / 2);
              const innerSlideR = makeBox(0.008, 0.024, boxDepth, brushedNickelMat, false);
              innerSlideR.position.set(drawerW / 2 + 0.005, -dh * 0.05, -boxDepth / 2 - tFront / 2);

              const outerSlideL = makeBox(0.007, 0.028, carcassD - 0.03, blackSteelMat, false);
              outerSlideL.position.set(-innerW / 2 + 0.004, dy - dh * 0.05, carcassZOffset);
              const outerSlideR = makeBox(0.007, 0.028, carcassD - 0.03, blackSteelMat, false);
              outerSlideR.position.set(innerW / 2 - 0.004, dy - dh * 0.05, carcassZOffset);
              modGroup.add(outerSlideL, outerSlideR);

              drawerGroup.add(face, drawerBody, innerSlideL, innerSlideR);
              modGroup.add(drawerGroup);

              animatedPivots.push({
                moduleId: mod.id,
                kind: 'drawer',
                object: drawerGroup,
                basePos: drawerGroup.position.clone(),
                travelMeters: carcassD * 0.62 * (1 - dr * 0.06),
              });
              registerExplode(drawerGroup, new THREE.Vector3(0, 0, 0.22 + dr * 0.05));
            }
          } else if (mod.exterior.frontType === 'abattant') {
            const dw = w - 2 * gap;
            const dh = h - 2 * gap;
            const flapPivot = new THREE.Group();
            flapPivot.position.set(0, -dh / 2, frontZ);
            const flap = buildDoorFrontGroup(mod, dw, dh, tFront, frontMat, false);
            flap.position.set(0, dh / 2, 0);
            flapPivot.add(flap);

            const stayTargetL = new THREE.Object3D();
            stayTargetL.position.set(-innerW / 2 + 0.016, dh * 0.56, -tFront / 2 - 0.005);
            flapPivot.add(stayTargetL);

            const stayTargetR = new THREE.Object3D();
            stayTargetR.position.set(innerW / 2 - 0.016, dh * 0.56, -tFront / 2 - 0.005);
            flapPivot.add(stayTargetR);

            modGroup.add(flapPivot);
            createDynamicStrut(
              mod.id,
              'flap_stay',
              modGroup,
              new THREE.Vector3(-innerW / 2 + 0.016, dh * 0.18, frontZ - 0.14),
              stayTargetL,
            );
            createDynamicStrut(
              mod.id,
              'flap_stay',
              modGroup,
              new THREE.Vector3(innerW / 2 - 0.016, dh * 0.18, frontZ - 0.14),
              stayTargetR,
            );

            animatedPivots.push({
              moduleId: mod.id,
              kind: 'flap_down',
              object: flapPivot,
              basePos: flapPivot.position.clone(),
              travelMeters: 0,
            });
            registerExplode(flapPivot, new THREE.Vector3(0, 0, 0.24));
          }

          // Ground Swing-Clearance Arcs (cône d'encombrement au sol)
          const showSwingArcs = room.enabled && (room.showSwingArcs ?? true);
          if (showSwingArcs && isMovableFront(mod.exterior.frontType)) {
            const arcY = -modCenterY + 0.005;
            const arcZ = d / 2;
            const addFloorSector = (originX: number, radius: number, startAng: number, lenAng: number) => {
              const secGeo = new THREE.RingGeometry(0.01, radius, 20, 1, startAng, lenAng);
              createdGeometries.push(secGeo);
              const secMesh = new THREE.Mesh(secGeo, swingArcFillMat);
              secMesh.rotation.x = -Math.PI / 2;
              secMesh.position.set(originX, arcY, arcZ);
              secMesh.userData.isHelperOverlay = true;
              modGroup.add(secMesh);
            };
            const ft = mod.exterior.frontType;
            if (ft === 'porte_gauche') {
              addFloorSector(-w / 2, w - 2 * gap, 0, Math.PI * 0.5);
            } else if (ft === 'porte_droite') {
              addFloorSector(w / 2, w - 2 * gap, Math.PI * 0.5, Math.PI * 0.5);
            } else if (ft === 'double_porte') {
              const lw = (w - 3 * gap) / 2;
              addFloorSector(-w / 2, lw, 0, Math.PI * 0.5);
              addFloorSector(w / 2, lw, Math.PI * 0.5, Math.PI * 0.5);
            } else if (ft === 'tiroirs_2' || ft === 'tiroirs_3' || ft === 'abattant') {
              const reach = ft === 'abattant' ? Math.min(0.65, h) : carcassD * 0.65;
              const rectGeo = new THREE.PlaneGeometry(w - 0.02, reach);
              createdGeometries.push(rectGeo);
              const rectMesh = new THREE.Mesh(rectGeo, swingArcFillMat);
              rectMesh.rotation.x = -Math.PI / 2;
              rectMesh.position.set(0, arcY, arcZ + reach / 2);
              rectMesh.userData.isHelperOverlay = true;
              const rectEdge = new THREE.EdgesGeometry(rectGeo);
              createdGeometries.push(rectEdge);
              const rectLine = new THREE.LineSegments(rectEdge, swingArcLineMat);
              rectLine.rotation.x = -Math.PI / 2;
              rectLine.position.copy(rectMesh.position);
              rectLine.userData.isHelperOverlay = true;
              modGroup.add(rectMesh, rectLine);
            }
          }

          // Selection subtle wireframe border around selected module
          if (mod.id === stateRef.current.selectedModuleId) {
            const edgesGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(w + 0.012, h + 0.012, d + 0.012));
            createdGeometries.push(edgesGeo);
            const outline = new THREE.LineSegments(edgesGeo, highlightMat);
            modGroup.add(outline);
          }

          // Invisible clickable proxy for raycasting (ignored in GLB/USDZ exports)
          const proxyGeo = new THREE.BoxGeometry(w, h, d);
          createdGeometries.push(proxyGeo);
          const proxyMat = new THREE.MeshBasicMaterial({ visible: false });
          const proxy = new THREE.Mesh(proxyGeo, proxyMat);
          proxy.position.set(modCenterX, modCenterY, modCenterZ);
          proxy.userData.moduleId = mod.id;
          proxy.userData.isRaycastProxy = true;
          targetParent.add(proxy);
          clickableProxies.push(proxy);

          // Per-module CAD width callout (only on main wing to keep 3D clean)
          if (isPrimaryWing && stateRef.current.showDimensions) {
            addDimLine(
              new THREE.Vector3(localCursorX + 0.01, baseH + h + 0.09, wingMaxD / 2),
              new THREE.Vector3(localCursorX + w - 0.01, baseH + h + 0.09, wingMaxD / 2),
            );
            addDimensionLabelSprite(
              `${dims.widthMm} mm`,
              new THREE.Vector3(modCenterX, baseH + h + 0.16, wingMaxD / 2),
            );
          }

          localCursorX += w;
        });
      };

      // Render main linear run
      renderWing(activeMain, furnitureGroup, maxD, true);

      // Render right 90° wing (L / U layout)
      if (rightMods.length > 0) {
        const rightLen = rightMods.reduce((acc, item) => acc + item.dims.widthMm * MM, 0);
        const rightMaxD = Math.max(...rightMods.map((item) => item.dims.depthMm * MM));
        const rightWingGroup = new THREE.Group();
        rightWingGroup.rotation.y = -Math.PI / 2;
        rightWingGroup.position.set(totalW / 2 - rightMaxD / 2, 0, maxD / 2 + fillerM + rightLen / 2);
        furnitureGroup.add(rightWingGroup);
        renderWing(rightMods, rightWingGroup, rightMaxD, false);

        // Corner filler strip right
        const fillerPostR = makePanelBox(fillerM, maxH, tVis, cfg.visibleMaterialId, visMat, true);
        fillerPostR.position.set(totalW / 2 - rightMaxD + fillerM / 2, baseH + maxH / 2, maxD / 2 + fillerM / 2);
        furnitureGroup.add(fillerPostR);
      }

      // Render left 90° wing (U layout)
      if (leftMods.length > 0) {
        const leftLen = leftMods.reduce((acc, item) => acc + item.dims.widthMm * MM, 0);
        const leftMaxD = Math.max(...leftMods.map((item) => item.dims.depthMm * MM));
        const leftWingGroup = new THREE.Group();
        leftWingGroup.rotation.y = Math.PI / 2;
        leftWingGroup.position.set(-totalW / 2 + leftMaxD / 2, 0, maxD / 2 + fillerM + leftLen / 2);
        furnitureGroup.add(leftWingGroup);
        renderWing(leftMods, leftWingGroup, leftMaxD, false);

        // Corner filler strip left
        const fillerPostL = makePanelBox(fillerM, maxH, tVis, cfg.visibleMaterialId, visMat, true);
        fillerPostL.position.set(-totalW / 2 + leftMaxD - fillerM / 2, baseH + maxH / 2, maxD / 2 + fillerM / 2);
        furnitureGroup.add(fillerPostL);
      }

      // Global CAD dimensions (total width, height, depth)
      if (stateRef.current.showDimensions) {
        const frontZ = maxD / 2 + 0.14;
        addDimLine(new THREE.Vector3(-totalW / 2, 0.015, frontZ), new THREE.Vector3(totalW / 2, 0.015, frontZ));
        addDimensionLabelSprite(
          `L ${Math.round(totalW / MM)} mm`,
          new THREE.Vector3(0, 0.07, frontZ + 0.04),
        );

        const rightX = totalW / 2 + 0.1;
        addDimLine(new THREE.Vector3(rightX, 0, maxD / 2), new THREE.Vector3(rightX, baseH + maxH, maxD / 2));
        addDimensionLabelSprite(
          `H ${Math.round((baseH + maxH) / MM)} mm`,
          new THREE.Vector3(rightX + 0.08, (baseH + maxH) / 2 + 0.04, maxD / 2),
        );

        addDimLine(new THREE.Vector3(rightX, 0.015, -maxD / 2), new THREE.Vector3(rightX, 0.015, maxD / 2));
        addDimensionLabelSprite(
          `P ${Math.round(maxD / MM)} mm`,
          new THREE.Vector3(rightX + 0.04, 0.07, -0.02),
        );
      }

      // Immediately apply current open/exploded progress so rebuild preserves state
      applyTransformState(animExplodeCurrent);
    }

    function updateDynamicStruts() {
      if (dynamicStruts.length === 0) return;
      furnitureGroup.updateMatrixWorld(true);
      for (const s of dynamicStruts) {
        const parent = s.cylinder.parent;
        if (!parent) continue;
        s.movingTarget.getWorldPosition(scratchWorldTarget);
        scratchLocalTarget.copy(scratchWorldTarget);
        parent.worldToLocal(scratchLocalTarget);

        scratchDir.subVectors(scratchLocalTarget, s.chassisAnchor);
        const dist = Math.max(0.04, scratchDir.length());
        const dirNorm = scratchDir.clone().normalize();

        const cylLen = Math.min(dist * 0.62, 0.16);
        scratchMid.copy(s.chassisAnchor).addScaledVector(dirNorm, cylLen * 0.5);
        s.cylinder.position.copy(scratchMid);
        s.cylinder.scale.set(1, cylLen, 1);
        s.cylinder.quaternion.setFromUnitVectors(upAxis, dirNorm);

        scratchMid.copy(s.chassisAnchor).lerp(scratchLocalTarget, 0.55);
        s.rod.position.copy(scratchMid);
        s.rod.scale.set(1, dist * 0.9, 1);
        s.rod.quaternion.setFromUnitVectors(upAxis, dirNorm);
      }
    }

    function applyTransformState(explodeT: number) {
      for (const p of explodableParts) {
        p.object.position.copy(p.basePos).addScaledVector(p.offsetDir, explodeT);
      }
      for (const piv of animatedPivots) {
        const openT = openTByModule[piv.moduleId] ?? 0;
        if (piv.kind === 'hinge_left') {
          piv.object.rotation.y = -openT * (Math.PI * 0.44);
        } else if (piv.kind === 'hinge_right') {
          piv.object.rotation.y = openT * (Math.PI * 0.44);
        } else if (piv.kind === 'lid_up') {
          piv.object.rotation.x = -openT * (Math.PI * 0.36);
        } else if (piv.kind === 'flap_down') {
          piv.object.rotation.x = openT * (Math.PI * 0.44);
        } else if (piv.kind === 'drawer') {
          piv.object.position.z = piv.basePos.z + openT * piv.travelMeters;
        }
      }
      updateDynamicStruts();
    }

    function getSceneBoundsMetrics() {
      const cfg = stateRef.current.config;
      const shape = cfg.layoutShape ?? 'linear';
      const baseH = cfg.baseStyle === 'suspendu' ? 0.22 : cfg.baseHeightMm * MM;
      const mainMods = shape === 'linear' ? cfg.modules : cfg.modules.filter((m) => (m.wing ?? 'main') === 'main');
      const sideMods = shape === 'linear' ? [] : cfg.modules.filter((m) => m.wing === 'right' || m.wing === 'left');
      const mainW = (mainMods.length > 0 ? mainMods : cfg.modules).reduce(
        (acc, m) => acc + getEffectiveModuleDims(m, cfg).widthMm * MM,
        0,
      );
      const wingMaxLen = sideMods.reduce((acc, m) => Math.max(acc, getEffectiveModuleDims(m, cfg).widthMm * MM), 0);
      const totalW = Math.max(mainW, mainW + wingMaxLen * 0.45);
      const maxModH = Math.max(...cfg.modules.map((m) => getEffectiveModuleDims(m, cfg).heightMm * MM));
      return { totalW, totalH: maxModH + baseH };
    }

    function computeOrthoHalfH(totalW: number, totalH: number, asp: number) {
      return Math.max(1.42, totalW * 0.56, totalH * 0.85, (totalW * 0.78) / Math.max(0.45, asp));
    }

    let lastFittedTotalW = 0;
    let lastFittedTotalH = 0;

    function fitOrthoToCurrentWidth() {
      const containerEl = mountRef.current;
      const w = containerEl ? containerEl.clientWidth : width;
      const h = containerEl ? containerEl.clientHeight : height;
      const asp = Math.max(0.5, w / Math.max(200, h));
      const { totalW, totalH } = getSceneBoundsMetrics();
      lastFittedTotalW = totalW;
      lastFittedTotalH = totalH;
      const frustumHalf = computeOrthoHalfH(totalW, totalH, asp);
      orthoCamera.left = -frustumHalf * asp;
      orthoCamera.right = frustumHalf * asp;
      orthoCamera.top = frustumHalf;
      orthoCamera.bottom = -frustumHalf;
      orthoCamera.updateProjectionMatrix();
      controls.target.set(0.05, Math.max(0.24, totalH * 0.44), 0);
      controls.update();
    }

    function applyCameraPreset(preset: CameraPreset) {
      const containerEl = mountRef.current;
      const w = containerEl ? containerEl.clientWidth : width;
      const h = containerEl ? containerEl.clientHeight : height;
      const asp = Math.max(0.5, w / Math.max(200, h));

      const { totalW, totalH } = getSceneBoundsMetrics();
      lastFittedTotalW = totalW;
      lastFittedTotalH = totalH;
      const frustumHalf = computeOrthoHalfH(totalW, totalH, asp);
      const targetY = Math.max(0.24, totalH * 0.44);

      if (preset === 'perspective') {
        activeCamera = perspCamera;
        perspCamera.aspect = asp;
        const dist = Math.max(totalW * 1.18, totalH * 1.45);
        perspCamera.position.set(totalW * 0.78, Math.max(1.45, totalH * 0.95), dist);
        perspCamera.updateProjectionMatrix();
      } else {
        activeCamera = orthoCamera;
        orthoCamera.left = -frustumHalf * asp;
        orthoCamera.right = frustumHalf * asp;
        orthoCamera.top = frustumHalf;
        orthoCamera.bottom = -frustumHalf;
        orthoCamera.zoom = 1.0;
        if (preset === 'isometric') {
          orthoCamera.position.set(3.5, Math.max(2.4, targetY + 1.8), 3.9);
        } else if (preset === 'front') {
          orthoCamera.position.set(0, targetY, 4.2);
        } else if (preset === 'top') {
          orthoCamera.position.set(0, 4.8, 0.01);
        }
        orthoCamera.updateProjectionMatrix();
      }

      controls.object = activeCamera;
      controls.target.set(0.05, targetY, 0);
      controls.update();
      requestRender();
    }

    function syncFloorTexture() {
      const r = stateRef.current.roomContext;
      const desiredFloorKey: FloorStyle | 'studio' | 'studio_dark' = r.enabled
        ? r.floorStyle ?? 'parquet_chene'
        : stateRef.current.darkMode
          ? 'studio_dark'
          : 'studio';
      if (desiredFloorKey !== currentFloorKey) {
        currentFloorKey = desiredFloorKey;
        const oldTex = floorTex;
        floorTex = createRoomFloorTexture(maxAniso, desiredFloorKey);
        floorMat.map = floorTex;
        floorMat.needsUpdate = true;
        oldTex.dispose();
      }
    }

    function applyLightingPreset(preset: LightingPreset) {
      const isDarkUi = stateRef.current.darkMode;
      syncFloorTexture();
      if (preset === 'daylight') {
        const bg = isDarkUi ? '#1b1d22' : '#e3e0d7';
        scene.background = new THREE.Color(bg);
        scene.fog = new THREE.Fog(bg, 9, 22);
        keyLight.color.setHex(0xfff1dc);
        keyLight.intensity = isDarkUi ? 1.6 : 1.48;
        hemiLight.intensity = isDarkUi ? 0.62 : 0.52;
        renderer.toneMappingExposure = 0.94;
      } else if (preset === 'warm_evening') {
        scene.background = new THREE.Color('#272523');
        scene.fog = new THREE.Fog('#272523', 9, 22);
        keyLight.color.setHex(0xffcb8c);
        keyLight.intensity = 1.85;
        hemiLight.intensity = 0.42;
        renderer.toneMappingExposure = 0.96;
      } else {
        const bg = isDarkUi ? '#26272b' : '#f4f4f1';
        scene.background = new THREE.Color(bg);
        scene.fog = new THREE.Fog(bg, 10, 24);
        keyLight.color.setHex(0xffffff);
        keyLight.intensity = 1.45;
        hemiLight.intensity = 0.72;
        renderer.toneMappingExposure = 0.98;
      }
      requestRender();
    }

    // Coalesced on-demand rendering loop with software-WebGL afterDraw pacing
    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let disposed = false;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const status = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (sync && status === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function requestRender() {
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
        const dt = Math.min(0.08, Math.max(0.001, (now - lastTime) / 1000));
        lastTime = now;

        const isDemo = stateRef.current.demoCycle;
        if (isDemo) {
          demoElapsedSec += dt;
        }

        const movable = stateRef.current.config.modules.filter((m) => isMovableFront(m.exterior.frontType));
        const activeDemoIdx =
          isDemo && movable.length > 0 ? Math.floor(demoElapsedSec / 2.2) % movable.length : -1;

        let anyAnimating = isDemo;
        for (const m of stateRef.current.config.modules) {
          const idxInMovable = movable.findIndex((mv) => mv.id === m.id);
          const targetOpen =
            isDemo && idxInMovable >= 0
              ? idxInMovable === activeDemoIdx
                ? 1
                : 0
              : stateRef.current.openModules[m.id]
                ? 1
                : 0;
          const prevOpen = openTByModule[m.id] ?? 0;
          let nextOpen = THREE.MathUtils.damp(prevOpen, targetOpen, 7.5, dt);
          if (Math.abs(nextOpen - targetOpen) < 0.002) {
            nextOpen = targetOpen;
          } else {
            anyAnimating = true;
          }
          openTByModule[m.id] = nextOpen;
        }

        const targetExplode = stateRef.current.explodedRatio;
        animExplodeCurrent = THREE.MathUtils.damp(animExplodeCurrent, targetExplode, 8, dt);
        if (Math.abs(animExplodeCurrent - targetExplode) < 0.002) {
          animExplodeCurrent = targetExplode;
        } else {
          anyAnimating = true;
        }

        applyTransformState(animExplodeCurrent);
        const dampingActive = controls.update();

        renderer.render(scene, activeCamera);

        const stillAnimating = anyAnimating || dampingActive;

        const done = () => {
          renderBusy = false;
          if (renderDirty || stillAnimating) {
            requestRender();
          }
        };

        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    controls.addEventListener('change', () => {
      requestRender();
    });

    // Raycast click: selects module; clicking the already-selected movable module toggles opening
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const handlePointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, activeCamera);
      const hits = raycaster.intersectObjects(clickableProxies, false);
      if (hits.length > 0 && hits[0].object.userData.moduleId) {
        const hitId = String(hits[0].object.userData.moduleId);
        if (hitId === stateRef.current.selectedModuleId) {
          const hitMod = stateRef.current.config.modules.find((m) => m.id === hitId);
          if (hitMod && isMovableFront(hitMod.exterior.frontType)) {
            setDemoCycle(false);
            setOpenModules((prev) => ({ ...prev, [hitId]: !prev[hitId] }));
          }
        } else {
          onSelectModuleRef.current(hitId);
        }
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, activeCamera);
      const hits = raycaster.intersectObjects(clickableProxies, false);
      if (hits.length > 0 && hits[0].object.userData.moduleId) {
        const hitId = String(hits[0].object.userData.moduleId);
        const mod = stateRef.current.config.modules.find((m) => m.id === hitId);
        if (mod && isMovableFront(mod.exterior.frontType)) {
          const ft = mod.exterior.frontType;
          const arrow =
            ft === 'coffre'
              ? '↑ Couvercle vérins'
              : ft === 'abattant'
                ? '↓ Abattant compas'
                : ft === 'tiroirs_2' || ft === 'tiroirs_3'
                  ? '⇄ Tiroirs coulisses'
                  : '↻ Porte battante';
          setHoverHint(`${mod.name} · ${arrow} (${hitId === stateRef.current.selectedModuleId ? 'cliquer pour actionner' : 'cliquer pour sélectionner'})`);
          renderer.domElement.style.cursor = 'pointer';
          return;
        }
      }
      setHoverHint(null);
      renderer.domElement.style.cursor = 'grab';
    };

    const handlePointerLeave = () => {
      setHoverHint(null);
    };

    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    renderer.domElement.addEventListener('pointerup', handlePointerUp);
    renderer.domElement.addEventListener('pointermove', handlePointerMove);
    renderer.domElement.addEventListener('pointerleave', handlePointerLeave);

    // Resize observer
    const handleResize = () => {
      if (!mountRef.current || disposed) return;
      const w = Math.max(260, mountRef.current.clientWidth);
      const h = Math.max(260, mountRef.current.clientHeight);
      const asp = w / h;

      if (activeCamera === orthoCamera) {
        const { totalW, totalH } = getSceneBoundsMetrics();
        const halfH = computeOrthoHalfH(totalW, totalH, asp);
        orthoCamera.left = -halfH * asp;
        orthoCamera.right = halfH * asp;
        orthoCamera.top = halfH;
        orthoCamera.bottom = -halfH;
        orthoCamera.updateProjectionMatrix();
      } else {
        perspCamera.aspect = asp;
        perspCamera.updateProjectionMatrix();
      }
      renderer.setSize(w, h);
      requestRender();
    };
    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);

    rebuildFurniture();
    applyCameraPreset(stateRef.current.cameraMode);
    if (!isSoftwareGl) {
      renderer.compile(scene, activeCamera);
    }
    requestRender();

    sceneApiRef.current = {
      rebuildFurniture: () => {
        rebuildFurniture();
        const { totalW, totalH } = getSceneBoundsMetrics();
        if (
          activeCamera === orthoCamera &&
          (Math.abs(totalW - lastFittedTotalW) > 0.02 || Math.abs(totalH - lastFittedTotalH) > 0.02)
        ) {
          fitOrthoToCurrentWidth();
        }
        requestRender();
      },
      applyCameraPreset,
      applyLightingPreset,
      triggerRender: requestRender,
      resetView: () => {
        applyCameraPreset(stateRef.current.cameraMode);
      },
      exportGlb: () => generateGlbBlob(furnitureGroup),
      exportUsdz: () => generateUsdzBlob(furnitureGroup),
      launchWebXr: async () => {
        const navXr = (navigator as Navigator & { xr?: { isSessionSupported?: (mode: string) => Promise<boolean>; requestSession?: (mode: string, opts?: unknown) => Promise<XRSession> } }).xr;
        if (!navXr || typeof navXr.isSessionSupported !== 'function') {
          return 'WebXR non disponible sur ce navigateur bureau. Téléchargez le fichier .GLB (Android) ou .USDZ (iPhone AR Quick Look) ci-dessus pour visualiser le meuble à l’échelle 1:1 dans votre pièce.';
        }
        const supported = await navXr.isSessionSupported('immersive-ar');
        if (!supported || typeof navXr.requestSession !== 'function') {
          return 'La caméra AR WebXR immersive-ar nécessite un smartphone Android Chrome compatible ARCore ou un casque XR. Utilisez .USDZ sur iOS ou .GLB sur Android.';
        }
        renderer.xr.enabled = true;
        const session = await navXr.requestSession('immersive-ar', { optionalFeatures: ['hit-test', 'local-floor'] });
        await renderer.xr.setSession(session);
        return 'Session WebXR AR 1:1 active.';
      },
    };

    onRegisterExportHandlers?.({
      exportGlb: () => sceneApiRef.current!.exportGlb(),
      exportUsdz: () => sceneApiRef.current!.exportUsdz(),
      launchWebXr: () => sceneApiRef.current!.launchWebXr(),
    });

    return () => {
      disposed = true;
      onRegisterExportHandlers?.(null);
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      renderer.domElement.removeEventListener('pointerup', handlePointerUp);
      renderer.domElement.removeEventListener('pointermove', handlePointerMove);
      renderer.domElement.removeEventListener('pointerleave', handlePointerLeave);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
      controls.dispose();
      createdGeometries.forEach((g) => g.dispose());
      createdTextures.forEach((t) => t.dispose());
      materialCache.forEach((entry) => {
        entry.textures.forEach((t) => t.dispose());
        entry.material.dispose();
      });
      birchPlyEdge.texture.dispose();
      birchPlyEdge.material.dispose();
      edgeSeamMat.dispose();
      innerAoMat.dispose();
      swingArcFillMat.dispose();
      swingArcLineMat.dispose();
      radiatorMat.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      floorTex.dispose();
      contactGeo.dispose();
      contactMat.dispose();
      contactTex.dispose();
      wallMat.dispose();
      baseboardMat.dispose();
      windowSkyMat.dispose();
      brassMat.dispose();
      blackSteelMat.dispose();
      brushedNickelMat.dispose();
      leatherMat.dispose();
      glassMat.dispose();
      ledMat.dispose();
      highlightMat.dispose();
      dimLineMat.dispose();
      renderer.dispose();
    };
  }, []);

  // Trigger 3D rebuild whenever furniture geometry, materials, selection, room context, or dimensions change
  useEffect(() => {
    sceneApiRef.current?.rebuildFurniture();
  }, [config, selectedModuleId, showDimensions, roomContext]);

  useEffect(() => {
    sceneApiRef.current?.triggerRender();
  }, [openModules, demoCycle, explodedRatio]);

  useEffect(() => {
    sceneApiRef.current?.applyCameraPreset(cameraMode);
  }, [cameraMode]);

  useEffect(() => {
    sceneApiRef.current?.applyLightingPreset(lightingMode);
  }, [lightingMode, darkMode]);

  const totalW = config.modules.reduce((acc, m) => acc + getEffectiveModuleDims(m, config).widthMm, 0);
  const openIdsList = movableModules.filter((m) => openModules[m.id]).map((m) => m.id).join(',');

  return (
    <div
      className={`relative w-full h-full ${
        isFullscreen ? 'min-h-[calc(100vh-110px)]' : 'min-h-[460px] lg:min-h-[600px]'
      } bg-[#eae7df] dark:bg-zinc-900 rounded-2xl overflow-hidden border border-zinc-200 dark:border-zinc-800 select-none`}
      data-testid="three-viewport"
      data-camera={cameraMode}
      data-doors-open={anyModuleOpen ? 'true' : 'false'}
      data-open-modules={openIdsList}
      data-demo-active={demoCycle ? 'true' : 'false'}
      data-exploded={explodedRatio.toFixed(2)}
    >
      {/* Isolated WebGL mount container */}
      <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" />

      {webglLost && (
        <div className="absolute inset-0 flex items-center justify-center bg-zinc-100 text-zinc-700 text-sm font-medium">
          Contexte WebGL suspendu — restauration en cours.
        </div>
      )}

      {/* Minimal Top-Left Spec Readout (no backdrop-filter over WebGL!) */}
      <div className="pointer-events-none absolute top-4 left-4 flex flex-col gap-1.5">
        <div className="bg-[#ffffff]/92 dark:bg-zinc-900/92 border border-zinc-200 dark:border-zinc-700 rounded-lg px-3 py-2 text-xs text-zinc-800 dark:text-zinc-100 shadow-xs">
          <div className="font-semibold text-zinc-900 dark:text-zinc-50">{config.projectName}</div>
          <div className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 tabular-nums">
            {totalW} × {config.defaultDepthMm} × {config.defaultHeightMm} mm · {config.modules.length} compartiments
            {config.layoutShape && config.layoutShape !== 'linear' ? ` · ${config.layoutShape === 'u_shape' ? 'En U' : 'En L'}` : ''}
          </div>
        </div>
        {hoverHint && (
          <div className="bg-amber-950/90 text-amber-100 border border-amber-700/60 rounded-lg px-2.5 py-1 text-[11px] font-medium shadow-xs">
            {hoverHint}
          </div>
        )}
      </div>

      {/* Collapsible Bottom Control Dock inside 3D Viewport */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 flex flex-col items-center w-max max-w-[calc(100%-20px)]">
        <button
          type="button"
          onClick={() => setDockCollapsed((c) => !c)}
          aria-expanded={!dockCollapsed}
          className="mb-1 px-2.5 py-0.5 rounded-md bg-zinc-900/90 text-white text-[11px] font-medium hover:bg-zinc-900 transition-colors cursor-pointer whitespace-nowrap"
        >
          {dockCollapsed ? '▴ Contrôles 3D' : '▾ Masquer HUD'}
        </button>

        {!dockCollapsed && (
          <div className="bg-white/95 dark:bg-zinc-900/95 border border-zinc-200 dark:border-zinc-700 rounded-xl px-2.5 py-1.5 shadow-sm flex flex-wrap items-center justify-center gap-1.5">
            {/* Camera presets */}
            <div className="flex items-center gap-0.5 bg-zinc-100 dark:bg-zinc-800 p-0.5 rounded-lg">
              {(
                [
                  { id: 'isometric', label: 'Isométrique' },
                  { id: 'perspective', label: 'Perspective' },
                  { id: 'front', label: 'Façade' },
                  { id: 'top', label: 'Dessus' },
                ] as const
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setCameraMode(preset.id)}
                  className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    cameraMode === preset.id
                      ? 'bg-zinc-900 dark:bg-amber-600 text-white'
                      : 'text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            {/* Individual + Global Moving Front Controls */}
            {movableModules.length > 0 && (
              <div className="flex items-center gap-1 bg-zinc-100 p-0.5 rounded-lg">
                <button
                  type="button"
                  onClick={toggleAllModulesOpen}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    anyModuleOpen && !demoCycle
                      ? 'bg-amber-600 text-white'
                      : 'bg-white text-zinc-800 hover:bg-zinc-50'
                  }`}
                >
                  {anyModuleOpen ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                  <span>{anyModuleOpen ? 'Fermer tout' : 'Ouvrir tout'}</span>
                </button>

                {config.modules.map((mod, idx) => {
                  if (!isMovableFront(mod.exterior.frontType)) return null;
                  const isOpen = Boolean(openModules[mod.id]);
                  return (
                    <button
                      key={mod.id}
                      type="button"
                      onClick={() => toggleSingleModuleOpen(mod.id)}
                      title={`Actionner : ${mod.name}`}
                      aria-pressed={isOpen}
                      className={`px-1.5 py-1 rounded-md text-[11px] font-mono font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        isOpen && !demoCycle
                          ? 'bg-amber-600 text-white'
                          : 'text-zinc-700 hover:bg-white hover:text-zinc-950'
                      }`}
                    >
                      M{idx + 1}
                    </button>
                  );
                })}

                <button
                  type="button"
                  onClick={() => setDemoCycle((d) => !d)}
                  aria-pressed={demoCycle}
                  title="Tester chaque élément mobile automatiquement l'un après l'autre"
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    demoCycle
                      ? 'bg-zinc-900 text-white'
                      : 'text-zinc-700 hover:bg-white hover:text-zinc-950'
                  }`}
                >
                  {demoCycle ? <Square className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                  <span>{demoCycle ? 'Stop démo' : 'Démo animée'}</span>
                </button>
              </div>
            )}

            {/* Exploded view slider */}
            <label className="flex items-center gap-1.5 text-[11px] font-medium text-zinc-700 px-1 whitespace-nowrap">
              <Layers className="w-3.5 h-3.5 text-zinc-500" />
              <span>Éclaté</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={explodedRatio}
                aria-label="Vue éclatée 3D"
                onChange={(e) => setExplodedRatio(Number(e.target.value))}
                className="w-16 studio-slider cursor-pointer"
              />
            </label>

            {/* Dimension guides toggle */}
            <button
              type="button"
              onClick={onToggleDimensions}
              aria-pressed={showDimensions}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                showDimensions
                  ? 'bg-zinc-900 text-white border-zinc-900'
                  : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
              }`}
            >
              <Maximize2 className="w-3 h-3" />
              <span>Cotes</span>
            </button>

            {/* Lighting preset */}
            <button
              type="button"
              onClick={() =>
                setLightingMode((m) =>
                  m === 'daylight' ? 'warm_evening' : m === 'warm_evening' ? 'gallery' : 'daylight',
                )
              }
              title="Changer l'éclairage studio"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Sun className="w-3 h-3" />
              <span>
                {lightingMode === 'daylight'
                  ? 'Jour'
                  : lightingMode === 'warm_evening'
                    ? 'Soir'
                    : 'Galerie'}
              </span>
            </button>

            {/* Room interior & AR 1:1 toggles */}
            <button
              type="button"
              onClick={onToggleRoom}
              aria-pressed={roomContext.enabled}
              data-testid="btn-toggle-room"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                roomContext.enabled
                  ? 'bg-zinc-900 text-white border-zinc-900'
                  : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
              }`}
            >
              <Home className="w-3 h-3" />
              <span>Pièce</span>
            </button>

            <button
              type="button"
              onClick={onToggleArPanel}
              aria-pressed={arPanelOpen}
              data-testid="btn-toggle-ar"
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium border transition-colors whitespace-nowrap cursor-pointer ${
                arPanelOpen
                  ? 'bg-zinc-900 text-white border-zinc-900'
                  : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
              }`}
            >
              <Smartphone className="w-3 h-3" />
              <span>AR / GLB</span>
            </button>

            <button
              type="button"
              onClick={() => sceneApiRef.current?.resetView()}
              aria-label="Recentrer la caméra 3D"
              className="p-1 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>

            {onToggleFullscreen && (
              <button
                type="button"
                onClick={onToggleFullscreen}
                aria-label={isFullscreen ? 'Quitter le plein écran 3D' : 'Studio 3D plein écran'}
                data-testid="btn-toggle-fullscreen"
                className="p-1 rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 transition-colors cursor-pointer"
              >
                {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Fullscreen className="w-3.5 h-3.5" />}
              </button>
            )}
          </div>
        )}
      </div>

    </div>
  );
}
