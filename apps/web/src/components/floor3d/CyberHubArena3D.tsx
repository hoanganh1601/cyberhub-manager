import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  Compass,
  Crosshair,
  Eye,
  EyeOff,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
  RotateCcw,
} from "lucide-react";
import type { Floor3DMachine, Floor3DSnapshot } from "@cyberhub/api-contract";
import { cn } from "@/lib/utils";
import {
  addEsportStageTruss,
  addExecutiveSofa,
  addGlassPartition,
  buildWorkstationRig,
  createBasaltFloorTexture,
  createScreenTexture,
  createSharedRigResources,
  disposeSharedRigResources,
  type SharedRigResources,
  type StationRigHandle,
} from "./sceneBuilders";
import {
  computeStationPlacements,
  getCameraPresets,
  resolveVisualStatus,
  STATUS_VISUALS,
  type Floor3DSelection,
  type RoomSignpost,
} from "./sceneLayout";

export type { Floor3DSelection } from "./sceneLayout";

interface CyberHubArena3DProps {
  snapshot: Floor3DSnapshot;
  selection: Floor3DSelection | null;
  onSelect: (sel: Floor3DSelection) => void;
  focusRoomRequest?: { room: string; nonce: number } | null;
  focusMachineRequest?: { machineId: number; nonce: number } | null;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  compact?: boolean;
  topBarRightSlot?: React.ReactNode;
  overlayRightSlot?: React.ReactNode;
}

export function CyberHubArena3D({
  snapshot,
  selection,
  onSelect,
  focusRoomRequest,
  focusMachineRequest,
  isFullscreen = false,
  onToggleFullscreen,
  compact = false,
  topBarRightSlot,
  overlayRightSlot,
}: CyberHubArena3DProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const labelRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const signpostRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  const [activePreset, setActivePreset] = useState<string>("OVERVIEW");
  const [showLabels, setShowLabels] = useState(true);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [hovered, setHovered] = useState<{
    title: string;
    subtitle: string;
    gpu?: string;
    x: number;
    y: number;
  } | null>(null);

  const visibleSet = useMemo(() => new Set(snapshot.visible_rooms), [snapshot.visible_rooms]);
  const showMachines =
    visibleSet.has("STANDARD") ||
    visibleSet.has("VIP") ||
    visibleSet.has("COUPLE") ||
    visibleSet.has("SUPER_VIP");
  const showKitchen = visibleSet.has("KITCHEN");
  const showInventory = visibleSet.has("INVENTORY");
  const showReception = visibleSet.has("RECEPTION");
  const inventoryOnly = !showMachines && (showInventory || showKitchen);
  const hasBackOfHouse = showKitchen || showInventory;

  const placements = useMemo(
    () => (showMachines ? computeStationPlacements(snapshot.machines) : []),
    [showMachines, snapshot.machines],
  );
  const placementById = useMemo(
    () => new Map(placements.map((p) => [p.machine.machine_id, p])),
    [placements],
  );
  const machineById = useMemo(
    () => new Map(snapshot.machines.map((m) => [m.machine_id, m])),
    [snapshot.machines],
  );

  // Structural key so SSE status updates NEVER rebuild the 3D scene
  const layoutKey = useMemo(
    () =>
      [
        snapshot.store_id,
        snapshot.visible_rooms.join(","),
        placements.map((p) => `${p.machine.machine_id}:${p.x.toFixed(1)}:${p.z.toFixed(1)}`).join("|"),
      ].join("::"),
    [placements, snapshot.store_id, snapshot.visible_rooms],
  );

  const presets = useMemo(
    () => getCameraPresets({ inventoryOnly, hasBackOfHouse }),
    [inventoryOnly, hasBackOfHouse],
  );

  const signposts = useMemo<RoomSignpost[]>(() => {
    const list: RoomSignpost[] = [];
    if (showMachines) {
      const stdList = snapshot.machines.filter((m) => m.room_type === "STANDARD");
      const vipList = snapshot.machines.filter((m) => m.room_type === "VIP");
      const cplList = snapshot.machines.filter((m) => m.room_type === "COUPLE");
      const svipList = snapshot.machines.filter((m) => m.sub_zone === "SUPER_VIP_SUITE");
      const stageList = snapshot.machines.filter((m) => m.sub_zone === "ESPORT_STAGE");
      const streamList = snapshot.machines.filter((m) => m.sub_zone === "STREAMER_STUDIO");

      list.push(
        {
          id: "STANDARD",
          preset: "STANDARD",
          title: "STANDARD & FPS PRO",
          subtitle: `${stdList.filter((m) => m.status === "AVAILABLE").length}/${stdList.length} trống · RTX 4060 / 4060 Ti`,
          accentCss: "#38bdf8",
          pos: [-12.9, 1.35, 13.7],
        },
        {
          id: "VIP",
          preset: "VIP",
          title: "PHÒNG VIP · OLED & 360Hz",
          subtitle: `${vipList.filter((m) => m.status === "AVAILABLE").length}/${vipList.length} trống · RTX 5070 / 5070 Ti`,
          accentCss: "#22d3ee",
          pos: [12.9, 1.35, 13.7],
        },
        {
          id: "COUPLE",
          preset: "COUPLE",
          title: "COUPLE 4K CINEMA PODS",
          subtitle: `${cplList.filter((m) => m.status === "AVAILABLE").length}/${cplList.length} trống · 3 Cabin đôi`,
          accentCss: "#f472b6",
          pos: [13.0, 3.35, -13.7],
        },
      );
      if (stageList.length > 0) {
        list.push({
          id: "ESPORT_STAGE",
          preset: "ESPORT_STAGE",
          title: "SÂN KHẤU ESPORT 5v5 · 540Hz",
          subtitle: `${stageList.filter((m) => m.status === "AVAILABLE").length}/${stageList.length} trống · 5v5 RTX 5080`,
          accentCss: "#f59e0b",
          pos: [-9.4, 4.75, -13.7],
        });
      }
      if (streamList.length > 0) {
        list.push({
          id: "STREAMER_STUDIO",
          preset: "STREAMER_STUDIO",
          title: "STREAMER RTX 5090",
          subtitle: `${streamList.filter((m) => m.status === "AVAILABLE").length}/${streamList.length} phòng trống`,
          accentCss: "#c084fc",
          pos: [-20.9, 3.85, -13.7],
        });
      }
      if (svipList.length > 0) {
        list.push({
          id: "SUPER_VIP",
          preset: "SUPER_VIP",
          title: "SUPER VIP SUITE",
          subtitle: `${svipList.filter((m) => m.status === "AVAILABLE").length}/${svipList.length} trống · RTX 4080S`,
          accentCss: "#fbbf24",
          pos: [-25.0, 2.75, -4.9],
        });
      }
    }
    if (showKitchen) {
      const openOrders = snapshot.back_of_house.kitchen?.open_orders ?? 0;
      list.push({
        id: "KITCHEN",
        preset: "KITCHEN",
        title: "PHÒNG BẾP · KDS",
        subtitle: openOrders > 0 ? `${openOrders} đơn POS đang xử lý` : "Sẵn sàng nhận đơn",
        accentCss: "#fb923c",
        pos: [12.9, 3.2, -19.8],
        clickableRoom: "KITCHEN",
      });
    }
    if (showInventory) {
      const lowCount = snapshot.back_of_house.inventory?.low_stock_count ?? 0;
      const skus = snapshot.back_of_house.inventory?.total_ingredients ?? 0;
      list.push({
        id: "INVENTORY",
        preset: "INVENTORY",
        title: "PHÒNG KHO NGUYÊN LIỆU",
        subtitle: lowCount > 0 ? `Cảnh báo ${lowCount} mặt hàng sắp hết` : `${skus} SKU an toàn`,
        accentCss: lowCount > 0 ? "#f59e0b" : "#94a3b8",
        pos: [-12.9, 3.2, -19.8],
        clickableRoom: "INVENTORY",
      });
    }
    if (showReception) {
      list.push({
        id: "RECEPTION",
        preset: "RECEPTION",
        title: "QUẦY LỄ TÂN & THU NGÂN",
        subtitle: "3 Quầy POS · Check-in · VietQR",
        accentCss: "#38bdf8",
        pos: [0, 2.55, 16.2],
        clickableRoom: "RECEPTION",
      });
    }
    return list;
  }, [showInventory, showKitchen, showMachines, showReception, snapshot]);

  // Live mutable refs read inside the 60FPS WebGL loop
  const engineRef = useRef<{
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    rigs: Map<number, StationRigHandle>;
    sharedRes: SharedRigResources;
    flyGoal: { pos: THREE.Vector3; target: THREE.Vector3 } | null;
  } | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const machineByIdRef = useRef(machineById);
  machineByIdRef.current = machineById;
  const placementByIdRef = useRef(placementById);
  placementByIdRef.current = placementById;
  const signpostsRef = useRef(signposts);
  signpostsRef.current = signposts;
  const showLabelsRef = useRef(showLabels);
  showLabelsRef.current = showLabels;
  const selectionRef = useRef(selection);
  selectionRef.current = selection;

  const flyCameraTo = useCallback((pos: [number, number, number], target: [number, number, number]) => {
    const eng = engineRef.current;
    if (!eng) return;
    eng.flyGoal = {
      pos: new THREE.Vector3(...pos),
      target: new THREE.Vector3(...target),
    };
  }, []);

  const flyToPreset = useCallback(
    (presetKey: string) => {
      setActivePreset(presetKey);
      const p = presets[presetKey] ?? presets.OVERVIEW;
      flyCameraTo(p.pos, p.target);
    },
    [flyCameraTo, presets],
  );

  const flyToMachine = useCallback(
    (machineId: number) => {
      const p = placementByIdRef.current.get(machineId);
      if (!p) return;
      // Stand cleanly in front of the desk at human/studio angle so monitor, tower, keyboard & chair look crystal clear!
      const sinR = Math.sin(p.rotY);
      const cosR = Math.cos(p.rotY);
      const sideX = p.x >= 0 ? 1.5 : -1.5;
      flyCameraTo(
        [p.x + sinR * 4.2 + sideX, p.elev + 3.0, p.z + cosR * 4.2],
        [p.x, p.elev + 0.95, p.z],
      );
      setActivePreset("DETAIL");
    },
    [flyCameraTo],
  );

  useEffect(() => {
    if (!focusRoomRequest) return;
    flyToPreset(focusRoomRequest.room);
  }, [focusRoomRequest, flyToPreset]);

  useEffect(() => {
    if (!focusMachineRequest) return;
    flyToMachine(focusMachineRequest.machineId);
  }, [focusMachineRequest, flyToMachine]);

  // Escape key exits fullscreen cleanly
  useEffect(() => {
    if (!isFullscreen || !onToggleFullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onToggleFullscreen();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isFullscreen, onToggleFullscreen]);

  // ---------------------------------------------------------------------------
  // Initialize Three.js WebGL Architectural Studio Engine
  // ---------------------------------------------------------------------------
  useEffect(() => {
    const host = canvasHostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: "high-performance",
      });
    } catch {
      setWebglError("Trình duyệt chưa hỗ trợ tăng tốc phần cứng WebGL 3D.");
      return;
    }
    setWebglError(null);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(host.clientWidth || 960, host.clientHeight || 620);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    renderer.domElement.style.outline = "none";
    host.innerHTML = "";
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x060c18);
    scene.fog = new THREE.FogExp2(0x060c18, 0.0115);

    const camera = new THREE.PerspectiveCamera(
      40,
      Math.max(1, host.clientWidth) / Math.max(1, host.clientHeight),
      0.5,
      160,
    );
    const initPreset = presets.OVERVIEW;
    camera.position.set(...initPreset.pos);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.rotateSpeed = 0.72;
    controls.zoomSpeed = 1.05;
    controls.panSpeed = 0.85;
    controls.minDistance = 4.2;
    controls.maxDistance = 62;
    controls.maxPolarAngle = Math.PI / 2 - 0.09; // Never clip below the floor slab
    controls.target.set(...initPreset.target);
    controls.update();

    // Cancel camera fly-to animation immediately if user interacts
    const cancelFly = () => {
      if (engineRef.current) engineRef.current.flyGoal = null;
    };
    controls.addEventListener("start", cancelFly);

    // -------------------------------------------------------------------------
    // Studio Architectural Lighting Rig (Hemisphere + Soft Shadow Key + Room Accents)
    // -------------------------------------------------------------------------
    const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x0f172a, 1.15);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xf8fafc, 1.45);
    keyLight.position.set(22, 36, 26);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 5;
    keyLight.shadow.camera.far = 95;
    keyLight.shadow.camera.left = -28;
    keyLight.shadow.camera.right = 28;
    keyLight.shadow.camera.top = 28;
    keyLight.shadow.camera.bottom = -28;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.55);
    rimLight.position.set(-24, 18, -22);
    scene.add(rimLight);

    if (showMachines) {
      // Dramatic warm-gold + cyan spotlights over the 5v5 Esport Stage
      const stageGold = new THREE.PointLight(0xfbbf24, 22, 22, 1.5);
      stageGold.position.set(-9.4, 4.4, -10.4);
      scene.add(stageGold);

      const stageCyan = new THREE.PointLight(0x22d3ee, 22, 22, 1.5);
      stageCyan.position.set(-9.4, 4.4, -5.0);
      scene.add(stageCyan);

      // Warm amber/violet studio glow in Streamer RTX 5090 wing
      const streamLight = new THREE.PointLight(0xc084fc, 14, 15, 1.6);
      streamLight.position.set(-20.9, 3.6, -10.5);
      scene.add(streamLight);

      // Soft rose lounge glow over Couple Cabins
      const coupleLight = new THREE.PointLight(0xf472b6, 13, 22, 1.6);
      coupleLight.position.set(13.0, 3.8, -8.0);
      scene.add(coupleLight);

      // Cool cyan wash over VIP Suites
      const vipLight = new THREE.PointLight(0x22d3ee, 12, 24, 1.6);
      vipLight.position.set(12.9, 4.0, 7.5);
      scene.add(vipLight);
    }

    const sharedRes = createSharedRigResources();
    const disposables = sharedRes.disposables;
    const worldGroup = new THREE.Group();
    scene.add(worldGroup);

    const interactiveMeshes: THREE.Object3D[] = [];

    // -------------------------------------------------------------------------
    // 1. Main Basalt Foundation Slab & Illuminated Central Promenade
    // -------------------------------------------------------------------------
    const floorTex = createBasaltFloorTexture();
    disposables.push(floorTex);

    const slabZMin = hasBackOfHouse ? -21.2 : -14.6;
    const slabZMax = showReception ? 18.2 : inventoryOnly ? -14.0 : 14.4;
    const slabW = 52.0;
    const slabD = slabZMax - slabZMin;
    const slabCenterZ = (slabZMin + slabZMax) / 2;

    const slabGeo = new THREE.BoxGeometry(slabW, 0.6, slabD);
    const slabMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.56,
      metalness: 0.18,
    });
    const slabSideMat = new THREE.MeshStandardMaterial({
      color: 0x09101d,
      roughness: 0.7,
      metalness: 0.35,
    });
    disposables.push(slabGeo, slabMat, slabSideMat);
    const slabMesh = new THREE.Mesh(slabGeo, [
      slabSideMat,
      slabSideMat,
      slabMat,
      slabSideMat,
      slabSideMat,
      slabSideMat,
    ]);
    slabMesh.position.set(0, -0.3, slabCenterZ);
    slabMesh.receiveShadow = true;
    worldGroup.add(slabMesh);

    // Architectural perimeter glowing curb frame
    const addFloorDeck = (
      x: number,
      z: number,
      w: number,
      d: number,
      h: number,
      colorHex: number,
      accentHex: number,
    ) => {
      const g = new THREE.BoxGeometry(w, h, d);
      const m = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.5, metalness: 0.22 });
      const borderMat = new THREE.MeshStandardMaterial({
        color: accentHex,
        emissive: accentHex,
        emissiveIntensity: 0.65,
      });
      disposables.push(g, m, borderMat);
      const deck = new THREE.Mesh(g, m);
      deck.position.set(x, h / 2, z);
      deck.receiveShadow = true;
      worldGroup.add(deck);

      // Luminous architectural edge strips (North & South)
      const stripX = new THREE.BoxGeometry(w, 0.03, 0.06);
      const stripZ = new THREE.BoxGeometry(0.06, 0.03, d);
      disposables.push(stripX, stripZ);
      for (const sz of [-d / 2, d / 2]) {
        const s = new THREE.Mesh(stripX, borderMat);
        s.position.set(x, h + 0.01, z + sz);
        worldGroup.add(s);
      }
      for (const sx of [-w / 2, w / 2]) {
        const s = new THREE.Mesh(stripZ, borderMat);
        s.position.set(x + sx, h + 0.01, z);
        worldGroup.add(s);
      }
    };

    if (showMachines) {
      // Glowing central walkway guide tracks
      const runwayGeo = new THREE.BoxGeometry(0.07, 0.02, (showReception ? 14.5 : 13.6) - -13.6);
      const runwayMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x38bdf8,
        emissiveIntensity: 0.8,
      });
      disposables.push(runwayGeo, runwayMat);
      for (const rx of [-1.4, 1.4]) {
        const r = new THREE.Mesh(runwayGeo, runwayMat);
        r.position.set(rx, 0.015, showReception ? 0.45 : 0);
        worldGroup.add(r);
      }

      // 2A. SOUTH-WEST WING: Standard 180Hz & FPS Pro 240Hz Islands
      addFloorDeck(-12.9, 4.75, 21.0, 5.4, 0.08, 0x101c31, 0x38bdf8);
      addFloorDeck(-12.9, 10.65, 21.0, 5.5, 0.1, 0x141834, 0x818cf8);

      // Central acoustic cable dividers down the middle of both back-to-back islands
      const spineGeo = new THREE.BoxGeometry(17.8, 1.02, 0.14);
      const spineMat = new THREE.MeshStandardMaterial({ color: 0x162238, roughness: 0.45, metalness: 0.55 });
      disposables.push(spineGeo, spineMat);
      const spine1 = new THREE.Mesh(spineGeo, spineMat);
      spine1.position.set(-12.9, 0.59, 4.65);
      spine1.castShadow = true;
      worldGroup.add(spine1);
      const spine2 = new THREE.Mesh(spineGeo, spineMat);
      spine2.position.set(-12.9, 0.61, 10.55);
      spine2.castShadow = true;
      worldGroup.add(spine2);

      // 2B. SOUTH-EAST WING: 3 Glass-Walled Executive VIP Suites (A, OLED B, Scrim 360Hz C)
      addFloorDeck(12.9, 7.65, 21.0, 11.4, 0.12, 0x0e1f30, 0x22d3ee);
      addGlassPartition(worldGroup, 2.4, 1.95, 23.4, 1.95, 2.15, 0.12, 0x22d3ee, disposables);
      addGlassPartition(worldGroup, 23.4, 1.95, 23.4, 13.35, 2.15, 0.12, 0x22d3ee, disposables);
      addGlassPartition(worldGroup, 4.2, 5.75, 23.4, 5.75, 1.9, 0.12, 0x2dd4bf, disposables);
      addGlassPartition(worldGroup, 4.2, 9.6, 23.4, 9.6, 1.9, 0.12, 0x34d399, disposables);

      // 2C. NORTH-WEST FLAGSHIP WING: Streamer RTX 5090 + Super VIP Suite + Full 5v5 (10-seat) Esport Stage
      // Streamer Pro Studios (NW Corner)
      addFloorDeck(-20.9, -10.8, 7.0, 5.4, 0.24, 0x1f172e, 0xc084fc);
      addGlassPartition(worldGroup, -24.4, -13.5, -17.4, -13.5, 2.45, 0.24, 0xc084fc, disposables);
      addGlassPartition(worldGroup, -24.4, -13.5, -24.4, -8.1, 2.45, 0.24, 0xc084fc, disposables);
      addGlassPartition(worldGroup, -20.9, -13.5, -20.9, -8.4, 2.25, 0.24, 0xc084fc, disposables);

      // Super VIP Executive Suites (SW of NW Wing)
      addFloorDeck(-20.9, -4.9, 7.0, 5.4, 0.22, 0x241d11, 0xfbbf24);
      addGlassPartition(worldGroup, -24.4, -7.6, -24.4, -2.2, 2.35, 0.22, 0xfbbf24, disposables);
      addGlassPartition(worldGroup, -20.9, -7.6, -20.9, -2.5, 2.15, 0.22, 0xfbbf24, disposables);
      addExecutiveSofa(worldGroup, -20.9, 0.22, -6.75, 4.8, 0xfbbf24, disposables);

      // Esport Tournament Stage 5v5 (Elevated 14.4m podium + TWO Soundproof Face-to-Face Glass Booths + 3D Truss!)
      addFloorDeck(-9.4, -7.8, 14.4, 11.4, 0.42, 0x141926, 0xf59e0b);
      // North back glass enclosure (Team Gold Booth) & South front partial glass enclosure (Team Cyan Booth)
      addGlassPartition(worldGroup, -16.6, -13.5, -2.2, -13.5, 2.7, 0.42, 0xf59e0b, disposables);
      addGlassPartition(worldGroup, -16.6, -2.1, -4.4, -2.1, 2.55, 0.42, 0x22d3ee, disposables);
      // West & East acoustic booth side walls (leaving entry doors on east rear corners for each squad)
      addGlassPartition(worldGroup, -16.6, -13.5, -16.6, -2.1, 2.6, 0.42, 0x94a3b8, disposables);
      addGlassPartition(worldGroup, -2.2, -11.4, -2.2, -4.2, 2.6, 0.42, 0x94a3b8, disposables);
      // CENTRAL CRYSTAL-CLEAR SOUNDPROOF GLASS DIVIDER between Team Gold & Team Cyan (Face-to-Face Comms Isolation!)
      addGlassPartition(worldGroup, -16.55, -7.8, -2.25, -7.8, 2.65, 0.42, 0xe0f2fe, disposables);
      addEsportStageTruss(worldGroup, -9.4, -7.8, 13.2, 8.8, 0.42, disposables);

      // 2D. NORTH-EAST WING: 3 Spacious Frosted-Glass Acoustic Couple Pods (with Plush Twin Lounge Sofas!)
      addFloorDeck(13.0, -7.8, 21.0, 11.4, 0.16, 0x201329, 0xf472b6);
      addGlassPartition(worldGroup, 2.5, -13.5, 23.5, -13.5, 2.25, 0.16, 0xf472b6, disposables);
      addGlassPartition(worldGroup, 23.5, -13.5, 23.5, -2.1, 2.25, 0.16, 0xf472b6, disposables);
      addGlassPartition(worldGroup, 9.5, -13.5, 9.5, -2.8, 2.1, 0.16, 0xe879f9, disposables);
      addGlassPartition(worldGroup, 16.5, -13.5, 16.5, -2.8, 2.1, 0.16, 0xe879f9, disposables);
      for (const cxPod of [6.0, 13.0, 20.0]) {
        addExecutiveSofa(worldGroup, cxPod, 0.16, -11.0, 4.4, 0xf472b6, disposables);
      }
    }

    // -------------------------------------------------------------------------
    // 3. Build All 44+ Sculpted 3D Workstation Rigs
    // -------------------------------------------------------------------------
    const rigs = new Map<number, StationRigHandle>();
    const currentSel = selectionRef.current;
    for (const p of placements) {
      const vs = resolveVisualStatus(p.machine);
      const isSel = currentSel?.kind === "machine" && currentSel.machineId === p.machine.machine_id;
      const handle = buildWorkstationRig(p, vs, isSel, sharedRes);
      worldGroup.add(handle.group);
      rigs.set(p.machine.machine_id, handle);
      interactiveMeshes.push(handle.hitMesh);
    }

    // -------------------------------------------------------------------------
    // 4. Role-Gated Back-of-House Rooms (Kitchen KDS & Inventory Warehouse)
    // -------------------------------------------------------------------------
    if (showKitchen) {
      const kx = 12.9;
      const kz = -17.8;
      addFloorDeck(kx, kz, 21.0, 5.4, 0.16, 0x221912, 0xfb923c);
      addGlassPartition(worldGroup, kx - 10.5, kz - 2.7, kx + 10.5, kz - 2.7, 2.4, 0.16, 0xfb923c, disposables);
      addGlassPartition(worldGroup, kx + 10.5, kz - 2.7, kx + 10.5, kz + 2.7, 2.4, 0.16, 0xfb923c, disposables);

      const steelMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.25, metalness: 0.82 });
      const barMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.42, metalness: 0.45 });
      const kdsMat = new THREE.MeshStandardMaterial({
        color: 0xfb923c,
        emissive: 0xf97316,
        emissiveIntensity: 1.15,
      });
      const prepGeo = new THREE.BoxGeometry(6.8, 0.96, 1.45);
      const hoodGeo = new THREE.BoxGeometry(6.4, 0.45, 1.3);
      const drinkGeo = new THREE.BoxGeometry(5.8, 1.08, 1.35);
      const kdsGeo = new THREE.BoxGeometry(3.2, 0.95, 0.12);
      const kHitGeo = new THREE.BoxGeometry(19.0, 2.4, 5.4);
      const kHitMat = new THREE.MeshBasicMaterial({ visible: false });
      disposables.push(steelMat, barMat, kdsMat, prepGeo, hoodGeo, drinkGeo, kdsGeo, kHitGeo, kHitMat);

      const prep = new THREE.Mesh(prepGeo, steelMat);
      prep.position.set(kx - 4.0, 0.64, kz - 0.5);
      prep.castShadow = true;
      worldGroup.add(prep);

      const hood = new THREE.Mesh(hoodGeo, steelMat);
      hood.position.set(kx - 4.0, 2.25, kz - 0.5);
      worldGroup.add(hood);

      const bar = new THREE.Mesh(drinkGeo, barMat);
      bar.position.set(kx + 4.2, 0.7, kz - 0.5);
      bar.castShadow = true;
      worldGroup.add(bar);

      const kds = new THREE.Mesh(kdsGeo, kdsMat);
      kds.position.set(kx - 4.0, 1.85, kz - 2.3);
      worldGroup.add(kds);

      const kHit = new THREE.Mesh(kHitGeo, kHitMat);
      kHit.position.set(kx, 1.2, kz);
      kHit.userData = { hitKind: "room", room: "KITCHEN" };
      worldGroup.add(kHit);
      interactiveMeshes.push(kHit);
    }

    if (showInventory) {
      const ix = -12.9;
      const iz = -17.8;
      const lowCnt = snapshot.back_of_house.inventory?.low_stock_count ?? 0;
      const invAccent = lowCnt > 0 ? 0xf59e0b : 0x94a3b8;
      addFloorDeck(ix, iz, 21.0, 5.4, 0.16, 0x151b24, invAccent);
      addGlassPartition(worldGroup, ix - 10.5, iz - 2.7, ix + 10.5, iz - 2.7, 2.4, 0.16, invAccent, disposables);
      addGlassPartition(worldGroup, ix - 10.5, iz - 2.7, ix - 10.5, iz + 2.7, 2.4, 0.16, invAccent, disposables);

      const rackMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.7 });
      const crateMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.7 });
      const alertCrateMat = new THREE.MeshStandardMaterial({
        color: 0xf59e0b,
        emissive: 0xd97706,
        emissiveIntensity: 0.45,
      });
      const freezerMat = new THREE.MeshStandardMaterial({ color: 0xdbeafe, roughness: 0.22, metalness: 0.85 });
      const rackPostGeo = new THREE.BoxGeometry(2.3, 2.1, 1.2);
      const crateGeo = new THREE.BoxGeometry(0.85, 0.46, 0.85);
      const freezerGeo = new THREE.BoxGeometry(2.2, 2.35, 1.5);
      const iHitGeo = new THREE.BoxGeometry(19.0, 2.4, 5.4);
      const iHitMat = new THREE.MeshBasicMaterial({ visible: false });
      disposables.push(
        rackMat,
        crateMat,
        alertCrateMat,
        freezerMat,
        rackPostGeo,
        crateGeo,
        freezerGeo,
        iHitGeo,
        iHitMat,
      );

      for (const rx of [-18.2, -14.6, -11.0, -7.4]) {
        const rack = new THREE.Mesh(rackPostGeo, rackMat);
        rack.position.set(rx, 1.21, iz - 0.6);
        rack.castShadow = true;
        worldGroup.add(rack);
        const c1 = new THREE.Mesh(crateGeo, crateMat);
        c1.position.set(rx - 0.52, 2.49, iz - 0.6);
        worldGroup.add(c1);
        const c2 = new THREE.Mesh(crateGeo, lowCnt > 0 ? alertCrateMat : crateMat);
        c2.position.set(rx + 0.52, 2.49, iz - 0.6);
        worldGroup.add(c2);
      }

      const freezer = new THREE.Mesh(freezerGeo, freezerMat);
      freezer.position.set(-4.0, 1.34, iz - 0.6);
      freezer.castShadow = true;
      worldGroup.add(freezer);

      const iHit = new THREE.Mesh(iHitGeo, iHitMat);
      iHit.position.set(ix, 1.2, iz);
      iHit.userData = { hitKind: "room", room: "INVENTORY" };
      worldGroup.add(iHit);
      interactiveMeshes.push(iHit);
    }

    if (showReception) {
      const rz = 16.2;
      const deskGeo = new THREE.BoxGeometry(10.4, 1.08, 1.65);
      const deskMat = new THREE.MeshStandardMaterial({ color: 0x162238, roughness: 0.3, metalness: 0.45 });
      const stripGeo = new THREE.BoxGeometry(10.45, 0.08, 1.7);
      const stripMat = new THREE.MeshStandardMaterial({
        color: 0x38bdf8,
        emissive: 0x22d3ee,
        emissiveIntensity: 1.1,
      });
      const posGeo = new THREE.BoxGeometry(0.95, 0.52, 0.08);
      const rHitGeo = new THREE.BoxGeometry(10.8, 1.8, 2.2);
      const rHitMat = new THREE.MeshBasicMaterial({ visible: false });
      disposables.push(deskGeo, deskMat, stripGeo, stripMat, posGeo, rHitGeo, rHitMat);

      const desk = new THREE.Mesh(deskGeo, deskMat);
      desk.position.set(0, 0.54, rz);
      desk.castShadow = true;
      worldGroup.add(desk);

      const strip = new THREE.Mesh(stripGeo, stripMat);
      strip.position.set(0, 0.96, rz);
      worldGroup.add(strip);

      for (const tx of [-3.2, 0, 3.2]) {
        const pos = new THREE.Mesh(posGeo, stripMat);
        pos.position.set(tx, 1.36, rz - 0.1);
        worldGroup.add(pos);
      }

      const rHit = new THREE.Mesh(rHitGeo, rHitMat);
      rHit.position.set(0, 0.9, rz);
      rHit.userData = { hitKind: "room", room: "RECEPTION" };
      worldGroup.add(rHit);
      interactiveMeshes.push(rHit);
    }

    engineRef.current = {
      camera,
      controls,
      rigs,
      sharedRes,
      flyGoal: null,
    };

    // -------------------------------------------------------------------------
    // Accurate 3D Raycasting (Hover, Click, Double-Click Fly-to-Desk)
    // -------------------------------------------------------------------------
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    let downX = 0;
    let downY = 0;

    const pickAt = (clientX: number, clientY: number) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(interactiveMeshes, false);
      return hits[0]?.object ?? null;
    };

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.buttons !== 0) {
        setHovered(null);
        return;
      }
      const obj = pickAt(e.clientX, e.clientY);
      const rect = renderer.domElement.getBoundingClientRect();
      if (obj?.userData?.hitKind === "machine") {
        const m = machineByIdRef.current.get(obj.userData.machineId);
        if (m) {
          const vis = STATUS_VISUALS[resolveVisualStatus(m)] ?? STATUS_VISUALS.AVAILABLE;
          renderer.domElement.style.cursor = "pointer";
          setHovered({
            title: `${m.machine_code} · ${m.tier_label || m.name}`,
            subtitle: `${vis.label} · ${
              m.booking_scope === "ESPORT_ROOM"
                ? `Bao trọn ${m.bundle_seat_count ?? 10} máy (${Math.round(m.recommended_deposit / 1000)}k/h)`
                : `${Math.round(m.hourly_rate / 1000)}k/h`
            }${m.active_pos_orders > 0 ? ` · ${m.active_pos_orders} đơn bếp` : ""}`,
            gpu: `${m.specs.gpu} · ${m.specs.monitor}`,
            x: e.clientX - rect.left,
            y: e.clientY - rect.top,
          });
          return;
        }
      } else if (obj?.userData?.hitKind === "room") {
        const room = obj.userData.room as "KITCHEN" | "INVENTORY" | "RECEPTION";
        renderer.domElement.style.cursor = "pointer";
        setHovered({
          title:
            room === "KITCHEN"
              ? "Phòng Bếp & Quầy Pha Chế (KDS)"
              : room === "INVENTORY"
                ? "Phòng Kho & Đông Lạnh Nguyên Liệu"
                : "Quầy Lễ Tân & Thu Ngân Trung Tâm",
          subtitle: "Nhấn để mở bảng điều khiển khu vực",
          x: e.clientX - rect.left,
          y: e.clientY - rect.top,
        });
        return;
      }
      renderer.domElement.style.cursor = "grab";
      setHovered(null);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
      const obj = pickAt(e.clientX, e.clientY);
      if (obj?.userData?.hitKind === "machine") {
        onSelectRef.current({ kind: "machine", machineId: obj.userData.machineId });
      } else if (obj?.userData?.hitKind === "room") {
        onSelectRef.current({ kind: "room", room: obj.userData.room });
      }
    };

    const onDblClick = (e: MouseEvent) => {
      const obj = pickAt(e.clientX, e.clientY);
      if (obj?.userData?.hitKind === "machine") {
        const id = obj.userData.machineId as number;
        onSelectRef.current({ kind: "machine", machineId: id });
        flyToMachine(id);
      } else if (obj?.userData?.hitKind === "room") {
        const room = obj.userData.room as "KITCHEN" | "INVENTORY" | "RECEPTION";
        onSelectRef.current({ kind: "room", room });
        flyToPreset(room);
      }
    };

    // Strict non-passive wheel lock so zooming NEVER scrolls the outer page!
    const onWheelGuard = (e: WheelEvent) => {
      e.preventDefault();
    };

    const dom = renderer.domElement;
    dom.addEventListener("pointerdown", onPointerDown);
    dom.addEventListener("pointermove", onPointerMove);
    dom.addEventListener("pointerup", onPointerUp);
    dom.addEventListener("dblclick", onDblClick);
    dom.addEventListener("wheel", onWheelGuard, { passive: false });

    // Responsive ResizeObserver (automatically handles Fullscreen & sidebar collapse!)
    const ro = new ResizeObserver(() => {
      const w = Math.max(1, host.clientWidth);
      const h = Math.max(1, host.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    ro.observe(host);

    // -------------------------------------------------------------------------
    // 60FPS Render Loop + Zero-Rerender 3D-to-2D Projected DOM Labels
    // -------------------------------------------------------------------------
    const projVec = new THREE.Vector3();
    let rafId = 0;

    const animate = (nowMs: number) => {
      rafId = requestAnimationFrame(animate);
      const eng = engineRef.current;
      if (!eng) return;

      // Smooth camera preset / fly-to interpolation
      if (eng.flyGoal) {
        camera.position.lerp(eng.flyGoal.pos, 0.11);
        controls.target.lerp(eng.flyGoal.target, 0.11);
        if (
          camera.position.distanceTo(eng.flyGoal.pos) < 0.08 &&
          controls.target.distanceTo(eng.flyGoal.target) < 0.08
        ) {
          eng.flyGoal = null;
        }
      }

      controls.update();

      // Gentle pulse on selected station halo
      const pulseScale = 1 + 0.045 * Math.sin(nowMs * 0.005);
      for (const rig of eng.rigs.values()) {
        if (rig.selectionHalo.visible) {
          rig.selectionHalo.scale.set(pulseScale, pulseScale, 1);
        }
      }

      renderer.render(scene, camera);

      // Update projected crisp HTML labels directly on DOM elements (no React state lag!)
      const w = host.clientWidth;
      const h = host.clientHeight;
      const labelsVisible = showLabelsRef.current;

      for (const [mid, rig] of eng.rigs) {
        const el = labelRefs.current.get(mid);
        if (!el) continue;
        if (!labelsVisible) {
          el.style.opacity = "0";
          el.style.pointerEvents = "none";
          continue;
        }
        projVec.copy(rig.labelAnchor).project(camera);
        if (projVec.z > 1 || projVec.z < -1) {
          el.style.opacity = "0";
          el.style.pointerEvents = "none";
          continue;
        }
        const sx = (projVec.x * 0.5 + 0.5) * w;
        const sy = (-projVec.y * 0.5 + 0.5) * h;
        const dist = camera.position.distanceTo(rig.labelAnchor);
        const scale = Math.max(0.76, Math.min(1.08, 22 / Math.max(10, dist)));
        const inBounds = sx > -20 && sx < w + 20 && sy > -20 && sy < h + 20;
        el.style.opacity = inBounds ? "1" : "0";
        el.style.pointerEvents = inBounds ? "auto" : "none";
        el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%) scale(${scale.toFixed(2)})`;
      }

      for (const sp of signpostsRef.current) {
        const el = signpostRefs.current.get(sp.id);
        if (!el) continue;
        projVec.set(sp.pos[0], sp.pos[1], sp.pos[2]).project(camera);
        if (projVec.z > 1 || projVec.z < -1) {
          el.style.opacity = "0";
          el.style.pointerEvents = "none";
          continue;
        }
        const sx = (projVec.x * 0.5 + 0.5) * w;
        const sy = (-projVec.y * 0.5 + 0.5) * h;
        const inBounds = sx > -40 && sx < w + 40 && sy > -20 && sy < h + 20;
        el.style.opacity = inBounds ? "1" : "0";
        el.style.pointerEvents = inBounds ? "auto" : "none";
        el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -50%)`;
      }
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      controls.removeEventListener("start", cancelFly);
      controls.dispose();
      dom.removeEventListener("pointerdown", onPointerDown);
      dom.removeEventListener("pointermove", onPointerMove);
      dom.removeEventListener("pointerup", onPointerUp);
      dom.removeEventListener("dblclick", onDblClick);
      dom.removeEventListener("wheel", onWheelGuard);
      disposeSharedRigResources(sharedRes);
      renderer.dispose();
      engineRef.current = null;
    };
    // Rebuild scene ONLY when physical floor layout / visible rooms change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layoutKey]);

  // ---------------------------------------------------------------------------
  // Live In-Place Updates (Status changes, SSE events, Selection Halo — 0ms!)
  // ---------------------------------------------------------------------------
  useEffect(() => {
    const eng = engineRef.current;
    if (!eng) return;
    for (const m of snapshot.machines) {
      const rig = eng.rigs.get(m.machine_id);
      if (!rig) continue;
      const isSel = selection?.kind === "machine" && selection.machineId === m.machine_id;
      rig.selectionHalo.visible = isSel;

      const vs = resolveVisualStatus(m);
      const statusKey = `${m.machine_code}|${vs}`;
      if (rig.lastStatusKey !== statusKey) {
        const vis = STATUS_VISUALS[vs] ?? STATUS_VISUALS.AVAILABLE;
        const tex = createScreenTexture(eng.sharedRes.screenTextures, m.machine_code, vs);
        rig.screenMat.map = tex;
        rig.screenMat.emissiveMap = tex;
        rig.screenMat.needsUpdate = true;
        rig.rgbMat.color.setHex(vis.colorHex);
        rig.rgbMat.emissive.setHex(vis.colorHex);
        rig.lastStatusKey = statusKey;
      }
    }
  }, [selection, snapshot.machines]);

  const zoomStep = (multiplier: number) => {
    const eng = engineRef.current;
    if (!eng) return;
    const offset = eng.camera.position.clone().sub(eng.controls.target);
    const nextLen = Math.max(4.5, Math.min(60, offset.length() * multiplier));
    offset.setLength(nextLen);
    const goalPos = eng.controls.target.clone().add(offset);
    eng.flyGoal = { pos: goalPos, target: eng.controls.target.clone() };
  };

  const hasFpsPro = useMemo(
    () => snapshot.machines.some((m) => m.sub_zone === "FPS_PRO"),
    [snapshot.machines],
  );
  const hasEsportStage = useMemo(
    () => snapshot.machines.some((m) => m.sub_zone === "ESPORT_STAGE"),
    [snapshot.machines],
  );
  const hasStreamerStudio = useMemo(
    () => snapshot.machines.some((m) => m.sub_zone === "STREAMER_STUDIO"),
    [snapshot.machines],
  );

  const presetButtons = useMemo(() => {
    const list: { key: string; label: string }[] = [
      { key: "OVERVIEW", label: "Toàn cảnh 3D" },
      { key: "TOP", label: "Mặt bằng" },
    ];
    if (showMachines) {
      list.push({ key: "STANDARD", label: "Tiêu Chuẩn" });
      if (hasFpsPro) list.push({ key: "FPS_PRO", label: "FPS Pro" });
      list.push(
        { key: "VIP", label: "Phòng VIP" },
        { key: "COUPLE", label: "Couple" },
        { key: "SUPER_VIP", label: "Super VIP" },
      );
      if (hasEsportStage) list.push({ key: "ESPORT_STAGE", label: "Sân khấu 5v5" });
      if (hasStreamerStudio) list.push({ key: "STREAMER_STUDIO", label: "Streamer 5090" });
    }
    if (showKitchen) list.push({ key: "KITCHEN", label: "Phòng Bếp" });
    if (showInventory) list.push({ key: "INVENTORY", label: "Phòng Kho" });
    return list;
  }, [hasEsportStage, hasFpsPro, hasStreamerStudio, showInventory, showKitchen, showMachines]);

  const selectedMachineId = selection?.kind === "machine" ? selection.machineId : null;

  return (
    <div
      ref={viewportRef}
      className={cn(
        "relative flex flex-col overflow-hidden border border-cyan-500/25 bg-[#060c18] shadow-2xl",
        isFullscreen ? "fixed inset-0 z-50 rounded-none border-0" : "rounded-3xl",
      )}
    >
      {/* Top Architectural Camera Control Bar */}
      <div className="z-20 flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#0a1222]/95 px-4 py-2.5 backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-1">
          {presetButtons.map((btn) => (
            <button
              key={btn.key}
              type="button"
              onClick={() => flyToPreset(btn.key)}
              className={cn(
                "rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer",
                activePreset === btn.key
                  ? "bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-400/50"
                  : "text-slate-400 hover:bg-white/[0.06] hover:text-white",
              )}
            >
              {btn.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          {selectedMachineId && (
            <button
              type="button"
              title="Phóng cận cảnh máy đang chọn"
              onClick={() => flyToMachine(selectedMachineId)}
              className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/35 bg-cyan-500/15 px-2.5 py-1 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25 cursor-pointer"
            >
              <Crosshair className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Cận cảnh</span>
            </button>
          )}
          <button
            type="button"
            title={showLabels ? "Ẩn nhãn mã máy" : "Hiện nhãn mã máy"}
            onClick={() => setShowLabels((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            {showLabels ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
            <span className="hidden md:inline">Nhãn</span>
          </button>
          <button
            type="button"
            title="Phóng to"
            onClick={() => zoomStep(0.76)}
            className="rounded-lg border border-white/10 bg-white/[0.04] p-1.5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Thu nhỏ"
            onClick={() => zoomStep(1.3)}
            className="rounded-lg border border-white/10 bg-white/[0.04] p-1.5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Đặt lại góc nhìn"
            onClick={() => flyToPreset("OVERVIEW")}
            className="rounded-lg border border-white/10 bg-white/[0.04] p-1.5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          {topBarRightSlot}
          {onToggleFullscreen && (
            <button
              type="button"
              title={isFullscreen ? "Thu gọn (ESC)" : "Mở rộng toàn màn hình 3D"}
              onClick={onToggleFullscreen}
              className="inline-flex items-center gap-1 rounded-lg border border-cyan-400/35 bg-cyan-500/12 px-2.5 py-1 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/25 cursor-pointer"
            >
              {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">{isFullscreen ? "Thu gọn" : "Toàn màn hình"}</span>
            </button>
          )}
        </div>
      </div>

      {/* Expansive Cinema WebGL Viewport (+ Side-by-Side Non-Overlapping Split Drawer!) */}
      <div
        className={cn(
          "relative flex w-full min-h-0",
          isFullscreen
            ? "flex-1"
            : compact
              ? "h-[460px] sm:h-[510px]"
              : "h-[540px] sm:h-[590px] xl:h-[630px]",
        )}
      >
        <div className="relative min-w-0 flex-1 select-none overscroll-contain">
          <div ref={canvasHostRef} className="h-full w-full touch-none" />

          {webglError && (
            <div className="absolute inset-0 flex items-center justify-center bg-[#060c18] p-6 text-center text-sm text-slate-300">
              {webglError}
            </div>
          )}

          {/* Crisp Projected 3D Room Nameplates */}
          <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
            {signposts.map((sp) => (
              <button
                key={sp.id}
                ref={(el) => {
                  if (el) signpostRefs.current.set(sp.id, el);
                  else signpostRefs.current.delete(sp.id);
                }}
                type="button"
                onClick={() => {
                  flyToPreset(sp.preset);
                  if (sp.clickableRoom) onSelect({ kind: "room", room: sp.clickableRoom });
                }}
                style={{
                  opacity: 0,
                  borderColor: sp.accentCss,
                }}
                className="pointer-events-auto absolute left-0 top-0 rounded-lg border bg-[#07101f]/90 px-2.5 py-1 text-center shadow-lg backdrop-blur-md transition-colors hover:bg-[#0e1c36] cursor-pointer"
              >
                <div
                  style={{ color: sp.accentCss }}
                  className="whitespace-nowrap font-mono text-[10px] font-extrabold tracking-wider"
                >
                  {sp.title}
                </div>
                <div className="whitespace-nowrap text-[9.5px] font-medium text-slate-300">
                  {sp.subtitle}
                </div>
              </button>
            ))}

            {/* Crisp Projected 3D Station Code Pills */}
            {placements.map(({ machine }: { machine: Floor3DMachine }) => {
              const vs = resolveVisualStatus(machine);
              const vis = STATUS_VISUALS[vs] ?? STATUS_VISUALS.AVAILABLE;
              const isSel = selectedMachineId === machine.machine_id;
              return (
                <button
                  key={machine.machine_id}
                  ref={(el) => {
                    if (el) labelRefs.current.set(machine.machine_id, el);
                    else labelRefs.current.delete(machine.machine_id);
                  }}
                  type="button"
                  onClick={() => onSelect({ kind: "machine", machineId: machine.machine_id })}
                  onDoubleClick={() => {
                    onSelect({ kind: "machine", machineId: machine.machine_id });
                    flyToMachine(machine.machine_id);
                  }}
                  style={{
                    opacity: 0,
                    borderColor: isSel ? "#67e8f9" : vis.colorCss,
                  }}
                  className={cn(
                    "pointer-events-auto absolute left-0 top-0 inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-bold shadow-md backdrop-blur-sm transition-colors cursor-pointer",
                    isSel
                      ? "z-20 bg-cyan-600/95 text-white ring-2 ring-cyan-300/60"
                      : "bg-[#081020]/88 text-slate-100 hover:bg-[#10203a]",
                  )}
                >
                  <span
                    style={{ backgroundColor: vis.colorCss }}
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                  />
                  <span>{machine.machine_code}</span>
                  {machine.active_pos_orders > 0 && (
                    <span className="ml-0.5 rounded-full bg-orange-400 px-1 text-[8.5px] font-black text-slate-950">
                      {machine.active_pos_orders}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* Floating Hover Telemetry Tooltip */}
          {hovered && (
            <div
              style={{
                left: Math.min(hovered.x + 16, Math.max(16, (canvasHostRef.current?.clientWidth ?? 600) - 290)),
                top: Math.max(14, hovered.y - 68),
              }}
              className="pointer-events-none absolute z-30 max-w-xs rounded-xl border border-cyan-400/40 bg-[#07101f]/95 px-3.5 py-2.5 text-xs text-white shadow-2xl backdrop-blur-md"
            >
              <div className="font-mono font-bold text-cyan-300">{hovered.title}</div>
              <div className="mt-0.5 text-[11px] font-medium text-slate-200">{hovered.subtitle}</div>
              {hovered.gpu && <div className="mt-0.5 text-[10.5px] text-slate-400">{hovered.gpu}</div>}
            </div>
          )}

          {/* Bottom Architectural HUD Legend & Controls Guide */}
          <div className="pointer-events-none absolute inset-x-3 bottom-3 z-20 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-[#07101f]/88 px-4 py-2 text-[11px] text-slate-300 backdrop-blur-md">
            <div className="flex flex-wrap items-center gap-3.5">
              {showMachines && (
                <>
                  <span className="font-mono font-extrabold text-white">
                    {snapshot.counts.total ?? snapshot.machines.length} máy
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-emerald-400 shadow-[0_0_8px_#34d399]" />
                    Sẵn sàng ({snapshot.counts.available ?? 0})
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-cyan-400 shadow-[0_0_8px_#22d3ee]" />
                    Đang chơi ({snapshot.counts.in_use ?? 0})
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-purple-400 shadow-[0_0_8px_#c084fc]" />
                    Giữ chỗ ({snapshot.counts.reserved ?? 0})
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-amber-400" />
                    Bảo trì ({snapshot.counts.maintenance ?? 0})
                  </span>
                </>
              )}
              {showKitchen && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-orange-400" />
                  Phòng Bếp KDS
                </span>
              )}
              {showInventory && (
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-slate-400" />
                  Phòng Kho
                </span>
              )}
            </div>
            <div className="hidden items-center gap-3 font-mono text-[10.5px] text-slate-400 lg:flex">
              <span className="inline-flex items-center gap-1">
                <Compass className="h-3.5 w-3.5 text-cyan-400" /> Kéo xoay 360° · Chuột phải dịch chuyển
              </span>
              <span className="inline-flex items-center gap-1">
                <Crosshair className="h-3 w-3 text-cyan-400" /> Nhấn đúp máy để phóng cận cảnh
              </span>
            </div>
          </div>
        </div>

        {/* Non-Overlapping Side-by-Side Dock (ONLY rendered in Fullscreen mode when expanded!) */}
        {overlayRightSlot}
      </div>
    </div>
  );
}
