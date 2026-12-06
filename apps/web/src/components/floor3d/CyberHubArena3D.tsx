import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Compass, Layers, Maximize2, Minus, Plus, RotateCcw } from "lucide-react";
import type { Floor3DMachine, Floor3DSnapshot } from "@cyberhub/api-contract";
import { cn } from "@/lib/utils";

export type Floor3DSelection =
  | { kind: "machine"; machineId: number }
  | { kind: "room"; room: "KITCHEN" | "INVENTORY" | "RECEPTION" };

interface CyberHubArena3DProps {
  snapshot: Floor3DSnapshot;
  selection: Floor3DSelection | null;
  onSelect: (sel: Floor3DSelection) => void;
  focusRoomRequest?: { room: string; nonce: number } | null;
  compact?: boolean;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Projected {
  x: number;
  y: number;
  depth: number;
}

interface DrawItem {
  depth: number;
  draw: (ctx: CanvasRenderingContext2D) => void;
}

interface HitRegion {
  selection: Floor3DSelection;
  label: string;
  sublabel: string;
  depth: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

interface CameraState {
  yaw: number;
  pitch: number;
  zoom: number;
  panX: number;
  panZ: number;
}

interface StationPlacement {
  machine: Floor3DMachine;
  x: number;
  z: number;
  facing: number; // 0 = +Z, Math.PI = -Z
  elev: number;
  deskW: number;
  accent: string;
  accentSoft: string;
  style: "STANDARD" | "FPS_PRO" | "VIP" | "COUPLE" | "SUPER_VIP" | "ESPORT_STAGE" | "STREAMER";
}

const ZONE_PALETTE: Record<
  string,
  { accent: string; accentSoft: string; floor: string; wall: string; glass: string; label: string }
> = {
  STANDARD: {
    accent: "#38bdf8",
    accentSoft: "rgba(56,189,248,0.22)",
    floor: "#111a2c",
    wall: "#1e293b",
    glass: "rgba(56,189,248,0.14)",
    label: "TIÊU CHUẨN & FPS PRO",
  },
  FPS_PRO: {
    accent: "#818cf8",
    accentSoft: "rgba(129,140,248,0.24)",
    floor: "#141830",
    wall: "#24264a",
    glass: "rgba(129,140,248,0.16)",
    label: "FPS PRO 240Hz",
  },
  VIP: {
    accent: "#22d3ee",
    accentSoft: "rgba(34,211,238,0.25)",
    floor: "#0e1d2e",
    wall: "#153243",
    glass: "rgba(34,211,238,0.16)",
    label: "PHÒNG VIP & SCRIM 360Hz",
  },
  COUPLE: {
    accent: "#f472b6",
    accentSoft: "rgba(244,114,182,0.24)",
    floor: "#1e1326",
    wall: "#341c38",
    glass: "rgba(244,114,182,0.16)",
    label: "COUPLE CABIN & 4K CINEMA",
  },
  SUPER_VIP: {
    accent: "#fbbf24",
    accentSoft: "rgba(251,191,36,0.26)",
    floor: "#1c1810",
    wall: "#332916",
    glass: "rgba(251,191,36,0.18)",
    label: "SUPER VIP SUITE",
  },
  ESPORT_STAGE: {
    accent: "#f59e0b",
    accentSoft: "rgba(245,158,11,0.26)",
    floor: "#181c28",
    wall: "#282b3a",
    glass: "rgba(245,158,11,0.15)",
    label: "SÂN KHẤU ESPORT 5v5",
  },
  STREAMER_STUDIO: {
    accent: "#c084fc",
    accentSoft: "rgba(192,132,252,0.28)",
    floor: "#1b1426",
    wall: "#332245",
    glass: "rgba(192,132,252,0.18)",
    label: "STREAMER RTX 5090",
  },
  KITCHEN: {
    accent: "#fb923c",
    accentSoft: "rgba(251,146,60,0.25)",
    floor: "#1f1812",
    wall: "#3a291a",
    glass: "rgba(251,146,60,0.18)",
    label: "PHÒNG BẾP · KDS",
  },
  INVENTORY: {
    accent: "#94a3b8",
    accentSoft: "rgba(148,163,184,0.24)",
    floor: "#151a22",
    wall: "#273242",
    glass: "rgba(148,163,184,0.16)",
    label: "PHÒNG KHO",
  },
  RECEPTION: {
    accent: "#38bdf8",
    accentSoft: "rgba(56,189,248,0.20)",
    floor: "#0f1726",
    wall: "#1e293b",
    glass: "rgba(56,189,248,0.15)",
    label: "QUẦY LỄ TÂN",
  },
};

function statusScreenColors(
  status: string,
  pulse: number,
  lowTime: boolean,
): { screen: string; glow: string; rim: string; label: string } {
  if (status === "IN_USE") {
    if (lowTime) {
      return {
        screen: "#fb7185",
        glow: `rgba(244,63,94,${0.32 + pulse * 0.25})`,
        rim: "#f43f5e",
        label: "Sắp hết giờ",
      };
    }
    return {
      screen: "#38bdf8",
      glow: `rgba(34,211,238,${0.25 + pulse * 0.16})`,
      rim: "#22d3ee",
      label: "Đang chơi",
    };
  }
  if (status === "RESERVED") {
    return {
      screen: "#c084fc",
      glow: `rgba(192,132,252,${0.30 + pulse * 0.22})`,
      rim: "#a855f7",
      label: "Đã giữ chỗ",
    };
  }
  if (status === "MAINTENANCE") {
    return {
      screen: "#f59e0b",
      glow: "rgba(245,158,11,0.18)",
      rim: "#d97706",
      label: "Bảo trì",
    };
  }
  return {
    screen: "#34d399",
    glow: "rgba(16,185,129,0.20)",
    rim: "#10b981",
    label: "Sẵn sàng",
  };
}

function projectPoint(
  p: Vec3,
  cam: CameraState,
  cx: number,
  cy: number,
  scale: number,
): Projected {
  const dx = p.x - cam.panX;
  const dz = p.z - cam.panZ;
  const cosY = Math.cos(cam.yaw);
  const sinY = Math.sin(cam.yaw);
  const rx = dx * cosY - dz * sinY;
  const rz = dx * sinY + dz * cosY;

  const cosP = Math.cos(cam.pitch);
  const sinP = Math.sin(cam.pitch);
  const ry = p.y * cosP - rz * sinP;
  const depth = p.y * sinP + rz * cosP;

  const persp = 66 / Math.max(18, 66 - depth * 0.44);
  return {
    x: cx + rx * scale * cam.zoom * persp,
    y: cy - ry * scale * cam.zoom * persp,
    depth,
  };
}

function sortMachines(list: Floor3DMachine[]): Floor3DMachine[] {
  return [...list].sort((a, b) =>
    a.machine_code.localeCompare(b.machine_code, undefined, { numeric: true }),
  );
}

function computeStationPlacements(machines: Floor3DMachine[]): StationPlacement[] {
  const stdA: Floor3DMachine[] = [];
  const fpsPro: Floor3DMachine[] = [];
  const vipA: Floor3DMachine[] = [];
  const vipOled: Floor3DMachine[] = [];
  const vipScrim: Floor3DMachine[] = [];
  const coupleAll: Floor3DMachine[] = [];
  const svipSuite: Floor3DMachine[] = [];
  const esportStage: Floor3DMachine[] = [];
  const streamerStudio: Floor3DMachine[] = [];

  for (const m of machines) {
    const sub = m.sub_zone || "";
    if (m.room_type === "STANDARD") {
      if (sub === "FPS_PRO") fpsPro.push(m);
      else stdA.push(m);
    } else if (m.room_type === "VIP") {
      if (sub === "VIP_SCRIM") vipScrim.push(m);
      else if (sub === "VIP_OLED") vipOled.push(m);
      else vipA.push(m);
    } else if (m.room_type === "COUPLE") {
      coupleAll.push(m);
    } else if (m.room_type === "SUPER_VIP") {
      if (sub === "STREAMER_STUDIO") streamerStudio.push(m);
      else if (sub === "ESPORT_STAGE") esportStage.push(m);
      else svipSuite.push(m);
    } else {
      stdA.push(m);
    }
  }

  const placements: StationPlacement[] = [];
  const stdCols = [-16.8, -12.9, -9.0, -5.1];

  // 1A. STANDARD_A (South-West Island 1: 2 back-to-back rows of 4)
  sortMachines(stdA).forEach((m, idx) => {
    const row = Math.floor(idx / 4);
    const col = idx % 4;
    const x = stdCols[col] ?? -16.8 + col * 3.9;
    const z = row % 2 === 0 ? 3.55 : 5.05;
    const facing = row % 2 === 0 ? Math.PI : 0;
    placements.push({
      machine: m,
      x,
      z: z + Math.floor(row / 2) * 1.1,
      facing,
      elev: 0.04,
      deskW: 1.85,
      accent: ZONE_PALETTE.STANDARD.accent,
      accentSoft: ZONE_PALETTE.STANDARD.accentSoft,
      style: "STANDARD",
    });
  });

  // 1B. FPS_PRO 240Hz (South-West Island 2: 2 back-to-back rows of 4)
  sortMachines(fpsPro).forEach((m, idx) => {
    const row = Math.floor(idx / 4);
    const col = idx % 4;
    const x = stdCols[col] ?? -16.8 + col * 3.9;
    const z = row % 2 === 0 ? 8.85 : 10.35;
    const facing = row % 2 === 0 ? Math.PI : 0;
    placements.push({
      machine: m,
      x,
      z: z + Math.floor(row / 2) * 1.1,
      facing,
      elev: 0.06,
      deskW: 1.85,
      accent: ZONE_PALETTE.FPS_PRO.accent,
      accentSoft: ZONE_PALETTE.FPS_PRO.accentSoft,
      style: "FPS_PRO",
    });
  });

  // 2. VIP SUITES (South-East: 3 glass-partitioned suites of 4 seats)
  const vipCols = [5.1, 9.0, 12.9, 16.8];
  const vipSuites: { list: Floor3DMachine[]; z: number; accent: string; soft: string }[] = [
    { list: sortMachines(vipA), z: 3.4, accent: "#22d3ee", soft: "rgba(34,211,238,0.26)" },
    { list: sortMachines(vipOled), z: 6.95, accent: "#2dd4bf", soft: "rgba(45,212,191,0.26)" },
    { list: sortMachines(vipScrim), z: 10.5, accent: "#34d399", soft: "rgba(52,211,153,0.28)" },
  ];
  for (const suite of vipSuites) {
    suite.list.forEach((m, idx) => {
      const col = idx % 4;
      const extraRow = Math.floor(idx / 4);
      placements.push({
        machine: m,
        x: vipCols[col] ?? 5.1 + col * 3.9,
        z: suite.z + extraRow * 1.4,
        facing: 0,
        elev: 0.08,
        deskW: 1.98,
        accent: suite.accent,
        accentSoft: suite.soft,
        style: "VIP",
      });
    });
  }

  // 3A. STREAMER PRO STUDIOS (North-West Corner: 2 acoustic RTX 5090 broadcast pods)
  const streamXs = [-18.0, -15.05];
  sortMachines(streamerStudio).forEach((m, idx) => {
    const x = streamXs[idx % 2] ?? -16.5;
    const rowOff = Math.floor(idx / 2) * 2.2;
    placements.push({
      machine: m,
      x,
      z: -10.1 + rowOff,
      facing: 0,
      elev: 0.22,
      deskW: 2.15,
      accent: ZONE_PALETTE.STREAMER_STUDIO.accent,
      accentSoft: ZONE_PALETTE.STREAMER_STUDIO.accentSoft,
      style: "STREAMER",
    });
  });

  // 3B. SUPER VIP PRIVATE SUITES (South-West of NW Wing: 2 executive suites)
  sortMachines(svipSuite).forEach((m, idx) => {
    const x = streamXs[idx % 2] ?? -16.5;
    const rowOff = Math.floor(idx / 2) * 2.2;
    placements.push({
      machine: m,
      x,
      z: -4.6 + rowOff,
      facing: 0,
      elev: 0.2,
      deskW: 2.15,
      accent: ZONE_PALETTE.SUPER_VIP.accent,
      accentSoft: ZONE_PALETTE.SUPER_VIP.accentSoft,
      style: "SUPER_VIP",
    });
  });

  // 3C. ESPORT TOURNAMENT STAGE 5v5 (Center-East of NW Wing: 2 opposing pro squads!)
  const stageCols = [-10.85, -7.8, -4.75];
  sortMachines(esportStage).forEach((m, idx) => {
    const isTeamCyan = idx >= 3;
    const col = idx % 3;
    placements.push({
      machine: m,
      x: stageCols[col] ?? -7.8,
      z: isTeamCyan ? -4.55 : -10.05,
      facing: isTeamCyan ? Math.PI : 0,
      elev: 0.3,
      deskW: 2.0,
      accent: isTeamCyan ? "#22d3ee" : "#f59e0b",
      accentSoft: isTeamCyan ? "rgba(34,211,238,0.28)" : "rgba(245,158,11,0.28)",
      style: "ESPORT_STAGE",
    });
  });

  // 4. COUPLE PRIVATE CABINS 1-3 (North-East Wing: 3 frosted-glass twin cabins)
  const sortedCouple = sortMachines(coupleAll);
  const cabinCenters = [5.3, 11.0, 16.7];
  sortedCouple.forEach((m, idx) => {
    const cabinIdx = Math.floor(idx / 2);
    const side = idx % 2 === 0 ? -1.18 : 1.18;
    const center = cabinCenters[cabinIdx % 3] ?? 11.0;
    const isLux = m.sub_zone === "COUPLE_LUX";
    placements.push({
      machine: m,
      x: center + side,
      z: -5.9 + Math.floor(cabinIdx / 3) * 2.2,
      facing: 0,
      elev: 0.14,
      deskW: 1.95,
      accent: isLux ? "#e879f9" : "#f472b6",
      accentSoft: isLux ? "rgba(232,121,249,0.26)" : "rgba(244,114,182,0.24)",
      style: "COUPLE",
    });
  });

  return placements;
}

export function CyberHubArena3D({
  snapshot,
  selection,
  onSelect,
  focusRoomRequest,
  compact = false,
}: CyberHubArena3DProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const hitRegionsRef = useRef<HitRegion[]>([]);
  const [hovered, setHovered] = useState<{ label: string; sublabel: string; x: number; y: number } | null>(null);
  const [activePreset, setActivePreset] = useState<string>("OVERVIEW");

  const visibleSet = useMemo(() => new Set(snapshot.visible_rooms), [snapshot.visible_rooms]);
  const showMachines =
    visibleSet.has("STANDARD") ||
    visibleSet.has("VIP") ||
    visibleSet.has("COUPLE") ||
    visibleSet.has("SUPER_VIP");
  const showKitchen = visibleSet.has("KITCHEN");
  const showInventory = visibleSet.has("INVENTORY");
  const showReception = visibleSet.has("RECEPTION");
  const inventoryOnlyMode = !showMachines && (showInventory || showKitchen);

  const hasEsportStage = useMemo(
    () => snapshot.machines.some((m) => m.sub_zone === "ESPORT_STAGE"),
    [snapshot.machines],
  );
  const hasStreamerStudio = useMemo(
    () => snapshot.machines.some((m) => m.sub_zone === "STREAMER_STUDIO"),
    [snapshot.machines],
  );
  const hasFpsPro = useMemo(
    () => snapshot.machines.some((m) => m.sub_zone === "FPS_PRO"),
    [snapshot.machines],
  );

  const defaultCam = useMemo<CameraState>(
    () =>
      inventoryOnlyMode
        ? { yaw: -0.52, pitch: 0.72, zoom: 1.45, panX: 0, panZ: -16.2 }
        : showKitchen || showInventory
          ? { yaw: -0.5, pitch: 0.68, zoom: 0.96, panX: 0, panZ: -1.4 }
          : { yaw: -0.48, pitch: 0.66, zoom: 1.08, panX: 0, panZ: 0.2 },
    [inventoryOnlyMode, showKitchen, showInventory],
  );

  const camRef = useRef<CameraState>({ ...defaultCam });
  const targetCamRef = useRef<CameraState>({ ...defaultCam });
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
    pan: boolean;
  }>({ active: false, startX: 0, startY: 0, lastX: 0, lastY: 0, moved: false, pan: false });

  const placements = useMemo(() => computeStationPlacements(snapshot.machines), [snapshot.machines]);

  const flyToPreset = useCallback(
    (preset: string) => {
      setActivePreset(preset);
      switch (preset) {
        case "OVERVIEW":
          targetCamRef.current = { ...defaultCam };
          break;
        case "TOP":
          targetCamRef.current = {
            yaw: 0,
            pitch: 1.32,
            zoom: inventoryOnlyMode ? 1.35 : showKitchen || showInventory ? 0.92 : 1.08,
            panX: 0,
            panZ: inventoryOnlyMode ? -16.2 : showKitchen || showInventory ? -1.4 : 0,
          };
          break;
        case "STANDARD":
          targetCamRef.current = { yaw: -0.42, pitch: 0.72, zoom: 1.68, panX: -11.0, panZ: 7.1 };
          break;
        case "FPS_PRO":
          targetCamRef.current = { yaw: -0.36, pitch: 0.7, zoom: 1.88, panX: -11.0, panZ: 9.6 };
          break;
        case "VIP":
          targetCamRef.current = { yaw: 0.42, pitch: 0.72, zoom: 1.68, panX: 11.0, panZ: 7.2 };
          break;
        case "SUPER_VIP":
          targetCamRef.current = { yaw: -0.44, pitch: 0.68, zoom: 1.75, panX: -12.5, panZ: -7.2 };
          break;
        case "ESPORT_STAGE":
          targetCamRef.current = { yaw: -0.36, pitch: 0.64, zoom: 2.05, panX: -7.8, panZ: -7.3 };
          break;
        case "STREAMER_STUDIO":
          targetCamRef.current = { yaw: -0.52, pitch: 0.66, zoom: 2.2, panX: -16.5, panZ: -9.8 };
          break;
        case "COUPLE":
          targetCamRef.current = { yaw: 0.4, pitch: 0.68, zoom: 1.72, panX: 11.0, panZ: -7.2 };
          break;
        case "KITCHEN":
          targetCamRef.current = { yaw: 0.45, pitch: 0.72, zoom: 1.82, panX: 11.0, panZ: -16.2 };
          break;
        case "INVENTORY":
          targetCamRef.current = { yaw: -0.45, pitch: 0.72, zoom: 1.82, panX: -11.0, panZ: -16.2 };
          break;
        default:
          targetCamRef.current = { ...defaultCam };
      }
    },
    [defaultCam, inventoryOnlyMode, showKitchen, showInventory],
  );

  useEffect(() => {
    if (!focusRoomRequest) return;
    flyToPreset(focusRoomRequest.room);
  }, [focusRoomRequest, flyToPreset]);

  useEffect(() => {
    let rafId = 0;
    const render = (nowMs: number) => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container) {
        rafId = requestAnimationFrame(render);
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = container.clientWidth;
      const height = container.clientHeight;
      if (width > 0 && height > 0) {
        const targetW = Math.round(width * dpr);
        const targetH = Math.round(height * dpr);
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
      }

      const ctx = canvas.getContext("2d");
      if (!ctx) {
        rafId = requestAnimationFrame(render);
        return;
      }

      const cam = camRef.current;
      const tgt = targetCamRef.current;
      const lerp = 0.14;
      cam.yaw += (tgt.yaw - cam.yaw) * lerp;
      cam.pitch += (tgt.pitch - cam.pitch) * lerp;
      cam.zoom += (tgt.zoom - cam.zoom) * lerp;
      cam.panX += (tgt.panX - cam.panX) * lerp;
      cam.panZ += (tgt.panZ - cam.panZ) * lerp;

      ctx.save();
      ctx.scale(dpr, dpr);

      const bg = ctx.createRadialGradient(width * 0.5, height * 0.34, 40, width * 0.5, height * 0.5, width * 0.88);
      bg.addColorStop(0, "#101b30");
      bg.addColorStop(0.58, "#080f1e");
      bg.addColorStop(1, "#040811");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);

      const cx = width * 0.5;
      const cy = height * 0.53;
      const baseScale = Math.min(width / 46, height / 31);
      const pulse = 0.5 + 0.5 * Math.sin(nowMs * 0.0038);
      const proj = (x: number, y: number, z: number) => projectPoint({ x, y, z }, cam, cx, cy, baseScale);

      const drawQueue: DrawItem[] = [];
      const hits: HitRegion[] = [];

      const pushQuad = (
        pts: Vec3[],
        fill: string,
        stroke?: string,
        lineWidth = 1,
        depthBias = 0,
      ) => {
        const p2 = pts.map((pt) => proj(pt.x, pt.y, pt.z));
        const avgDepth = p2.reduce((acc, q) => acc + q.depth, 0) / p2.length + depthBias;
        drawQueue.push({
          depth: avgDepth,
          draw: (c) => {
            c.beginPath();
            c.moveTo(p2[0].x, p2[0].y);
            for (let i = 1; i < p2.length; i++) c.lineTo(p2[i].x, p2[i].y);
            c.closePath();
            c.fillStyle = fill;
            c.fill();
            if (stroke) {
              c.strokeStyle = stroke;
              c.lineWidth = lineWidth;
              c.stroke();
            }
          },
        });
        return p2;
      };

      const pushBox = (
        x: number,
        y: number,
        z: number,
        w: number,
        h: number,
        d: number,
        colors: { top: string; front: string; side: string; stroke?: string },
        depthBias = 0,
      ) => {
        const x0 = x - w / 2;
        const x1 = x + w / 2;
        const y0 = y;
        const y1 = y + h;
        const z0 = z - d / 2;
        const z1 = z + d / 2;

        const sinY = Math.sin(cam.yaw);
        const cosY = Math.cos(cam.yaw);
        const allPts: Projected[] = [];

        if (cosY >= 0) {
          allPts.push(
            ...pushQuad(
              [
                { x: x0, y: y0, z: z1 },
                { x: x1, y: y0, z: z1 },
                { x: x1, y: y1, z: z1 },
                { x: x0, y: y1, z: z1 },
              ],
              colors.front,
              colors.stroke,
              0.7,
              depthBias,
            ),
          );
        } else {
          allPts.push(
            ...pushQuad(
              [
                { x: x1, y: y0, z: z0 },
                { x: x0, y: y0, z: z0 },
                { x: x0, y: y1, z: z0 },
                { x: x1, y: y1, z: z0 },
              ],
              colors.front,
              colors.stroke,
              0.7,
              depthBias,
            ),
          );
        }

        if (sinY >= 0) {
          allPts.push(
            ...pushQuad(
              [
                { x: x1, y: y0, z: z1 },
                { x: x1, y: y0, z: z0 },
                { x: x1, y: y1, z: z0 },
                { x: x1, y: y1, z: z1 },
              ],
              colors.side,
              colors.stroke,
              0.7,
              depthBias,
            ),
          );
        } else {
          allPts.push(
            ...pushQuad(
              [
                { x: x0, y: y0, z: z0 },
                { x: x0, y: y0, z: z1 },
                { x: x0, y: y1, z: z1 },
                { x: x0, y: y1, z: z0 },
              ],
              colors.side,
              colors.stroke,
              0.7,
              depthBias,
            ),
          );
        }

        allPts.push(
          ...pushQuad(
            [
              { x: x0, y: y1, z: z0 },
              { x: x1, y: y1, z: z0 },
              { x: x1, y: y1, z: z1 },
              { x: x0, y: y1, z: z1 },
            ],
            colors.top,
            colors.stroke,
            0.75,
            depthBias + 0.01,
          ),
        );

        return allPts;
      };

      const pushGlassWall = (
        x1: number,
        z1: number,
        x2: number,
        z2: number,
        h: number,
        tint: string,
        railColor: string,
        baseY = 0.06,
      ) => {
        pushQuad(
          [
            { x: x1, y: baseY, z: z1 },
            { x: x2, y: baseY, z: z2 },
            { x: x2, y: baseY + h, z: z2 },
            { x: x1, y: baseY + h, z: z1 },
          ],
          tint,
          railColor,
          1.1,
          0.02,
        );
      };

      const pushGlowLine = (a: Vec3, b: Vec3, color: string, lineWidth = 2, depthBias = 0.08) => {
        const pa = proj(a.x, a.y, a.z);
        const pb = proj(b.x, b.y, b.z);
        drawQueue.push({
          depth: (pa.depth + pb.depth) / 2 + depthBias,
          draw: (c) => {
            c.save();
            c.strokeStyle = color;
            c.lineWidth = lineWidth;
            c.shadowColor = color;
            c.shadowBlur = 7;
            c.beginPath();
            c.moveTo(pa.x, pa.y);
            c.lineTo(pb.x, pb.y);
            c.stroke();
            c.restore();
          },
        });
      };

      const pushFloorLabel = (
        x: number,
        y: number,
        z: number,
        title: string,
        subtitle: string,
        accent: string,
      ) => {
        const pt = proj(x, y, z);
        drawQueue.push({
          depth: pt.depth + 0.55,
          draw: (c) => {
            c.save();
            c.font = "700 10px 'JetBrains Mono', monospace";
            const tw = Math.max(c.measureText(title).width, c.measureText(subtitle).width) + 18;
            const bx = pt.x - tw / 2;
            const by = pt.y - 15;
            c.fillStyle = "rgba(8,14,27,0.88)";
            c.strokeStyle = accent;
            c.lineWidth = 1;
            c.beginPath();
            c.roundRect(bx, by, tw, 27, 7);
            c.fill();
            c.stroke();

            c.fillStyle = accent;
            c.textAlign = "center";
            c.fillText(title, pt.x, by + 11);
            c.font = "500 9px Inter, sans-serif";
            c.fillStyle = "#cbd5e1";
            c.fillText(subtitle, pt.x, by + 22);
            c.restore();
          },
        });
      };

      // ---------------------------------------------------------------------
      // 1. Main Grand Architectural Foundation Slab & Promenade Guides
      // ---------------------------------------------------------------------
      const slabZMin = showKitchen || showInventory ? -19.2 : -13.4;
      const slabZMax = showReception ? 16.6 : inventoryOnlyMode ? -13.0 : 13.4;
      const slabW = 41.6;
      const slabD = slabZMax - slabZMin;
      const slabCenterZ = (slabZMin + slabZMax) / 2;

      pushBox(
        0,
        -0.46,
        slabCenterZ,
        slabW,
        0.46,
        slabD,
        {
          top: "#0c1525",
          front: "#060b15",
          side: "#080f1c",
          stroke: "rgba(148,163,184,0.18)",
        },
        -35,
      );

      // Architectural concrete floor grid + glowing center runway strips
      drawQueue.push({
        depth: -32,
        draw: (c) => {
          c.save();
          c.strokeStyle = "rgba(148,163,184,0.06)";
          c.lineWidth = 0.8;
          for (let gx = -20; gx <= 20; gx += 2.5) {
            const a = proj(gx, 0.01, slabZMin + 0.3);
            const b = proj(gx, 0.01, slabZMax - 0.3);
            c.beginPath();
            c.moveTo(a.x, a.y);
            c.lineTo(b.x, b.y);
            c.stroke();
          }
          for (let gz = Math.ceil(slabZMin); gz <= Math.floor(slabZMax); gz += 2.5) {
            const a = proj(-20.4, 0.01, gz);
            const b = proj(20.4, 0.01, gz);
            c.beginPath();
            c.moveTo(a.x, a.y);
            c.lineTo(b.x, b.y);
            c.stroke();
          }
          // Subtle glowing central walkway tracks
          if (showMachines) {
            c.strokeStyle = "rgba(56,189,248,0.22)";
            c.lineWidth = 1.4;
            for (const wx of [-1.25, 1.25]) {
              const a = proj(wx, 0.02, -12.6);
              const b = proj(wx, 0.02, showReception ? 13.6 : 12.6);
              c.beginPath();
              c.moveTo(a.x, a.y);
              c.lineTo(b.x, b.y);
              c.stroke();
            }
          }
          c.restore();
        },
      });

      // ---------------------------------------------------------------------
      // 2. Gaming Wings & Specialty Sub-Zone Architecture
      // ---------------------------------------------------------------------
      if (showMachines) {
        // 2A. SOUTH-WEST WING: Standard 180Hz + FPS Pro 240Hz
        const stdMachines = snapshot.machines.filter((m) => m.room_type === "STANDARD");
        const stdAvail = stdMachines.filter((m) => m.status === "AVAILABLE").length;
        // Bay 1A: Standard 180Hz deck
        pushBox(
          -11.0,
          0,
          4.4,
          17.0,
          0.04,
          4.9,
          {
            top: "#101a2e",
            front: "#18263f",
            side: "#142038",
            stroke: "rgba(56,189,248,0.28)",
          },
          -24,
        );
        // Back-to-back spine divider on Standard Island 1
        pushBox(-11.0, 0.04, 4.3, 14.2, 0.92, 0.14, {
          top: "#1e293b",
          front: "#0f172a",
          side: "#162033",
          stroke: "rgba(56,189,248,0.35)",
        });
        // Bay 1B: FPS Pro 240Hz deck
        pushBox(
          -11.0,
          0,
          9.8,
          17.0,
          0.06,
          5.1,
          {
            top: "#13172e",
            front: "#202348",
            side: "#1a1e3c",
            stroke: "rgba(129,140,248,0.34)",
          },
          -24,
        );
        // Back-to-back spine divider on FPS Pro Island 2
        pushBox(-11.0, 0.06, 9.6, 14.2, 0.96, 0.14, {
          top: "#262952",
          front: "#151735",
          side: "#1d2045",
          stroke: "rgba(129,140,248,0.45)",
        });
        pushGlowLine({ x: -19.4, y: 0.08, z: 7.1 }, { x: -2.6, y: 0.08, z: 7.1 }, "rgba(129,140,248,0.45)", 1.6, -18);
        pushFloorLabel(
          -11.0,
          2.15,
          2.1,
          "STANDARD 180Hz & FPS PRO 240Hz",
          `${stdAvail}/${stdMachines.length} sẵn sàng · RTX 4060 / 4060 Ti`,
          ZONE_PALETTE.STANDARD.accent,
        );

        // 2B. SOUTH-EAST WING: 3 Glass-Walled VIP Suites (Suite A, OLED B, Scrim 360Hz C)
        const vipMachines = snapshot.machines.filter((m) => m.room_type === "VIP");
        const vipAvail = vipMachines.filter((m) => m.status === "AVAILABLE").length;
        const vipRes = vipMachines.filter((m) => m.status === "RESERVED").length;
        pushBox(
          11.0,
          0,
          7.25,
          17.0,
          0.08,
          10.6,
          {
            top: "#0d1d2d",
            front: "#143144",
            side: "#11293a",
            stroke: "rgba(34,211,238,0.3)",
          },
          -24,
        );
        // Outer & north glass walls + 2 suite dividers between A / B OLED / C Scrim
        pushGlassWall(2.5, 1.95, 19.5, 1.95, 1.8, "rgba(34,211,238,0.14)", "#22d3ee");
        pushGlassWall(19.5, 1.95, 19.5, 12.55, 1.8, "rgba(34,211,238,0.14)", "#22d3ee");
        pushGlassWall(4.2, 5.45, 19.5, 5.45, 1.55, "rgba(45,212,191,0.12)", "#2dd4bf");
        pushGlassWall(4.2, 9.0, 19.5, 9.0, 1.55, "rgba(52,211,153,0.13)", "#34d399");
        pushFloorLabel(
          11.0,
          2.25,
          2.1,
          "PHÒNG VIP · OLED & SCRIM 360Hz",
          vipRes > 0
            ? `${vipAvail} trống · ${vipRes} giữ chỗ · RTX 5070 / 5070 Ti`
            : `${vipAvail}/${vipMachines.length} sẵn sàng · 3 Suite kính`,
          ZONE_PALETTE.VIP.accent,
        );

        // 2C. NORTH-WEST FLAGSHIP WING: Streamer RTX 5090 + Super VIP Suite + Esport Stage 5v5
        // Streamer Pro Studios Deck (NW Corner)
        const streamMachines = snapshot.machines.filter((m) => m.sub_zone === "STREAMER_STUDIO");
        pushBox(
          -16.5,
          0,
          -9.95,
          5.8,
          0.22,
          4.9,
          {
            top: "#1b1428",
            front: "#312046",
            side: "#27193a",
            stroke: "rgba(192,132,252,0.42)",
          },
          -22,
        );
        pushGlassWall(-19.4, -12.4, -13.6, -12.4, 2.15, "rgba(192,132,252,0.16)", "#c084fc", 0.22);
        pushGlassWall(-19.4, -12.4, -19.4, -7.5, 2.15, "rgba(192,132,252,0.16)", "#c084fc", 0.22);
        pushGlassWall(-16.52, -12.4, -16.52, -7.7, 2.0, "rgba(192,132,252,0.14)", "#c084fc", 0.22);
        if (streamMachines.length > 0) {
          pushFloorLabel(
            -16.5,
            2.65,
            -12.1,
            "STREAMER RTX 5090",
            `${streamMachines.filter((m) => m.status === "AVAILABLE").length}/${streamMachines.length} phòng trống`,
            ZONE_PALETTE.STREAMER_STUDIO.accent,
          );
        }

        // Super VIP Executive Suites Deck (SW of NW Wing)
        const svipMachines = snapshot.machines.filter((m) => m.sub_zone === "SUPER_VIP_SUITE");
        pushBox(
          -16.5,
          0,
          -4.65,
          5.8,
          0.2,
          4.9,
          {
            top: "#1f1a10",
            front: "#362b17",
            side: "#2c2212",
            stroke: "rgba(251,191,36,0.4)",
          },
          -22,
        );
        pushGlassWall(-19.4, -7.1, -19.4, -2.2, 2.05, "rgba(251,191,36,0.16)", "#fbbf24", 0.2);
        pushGlassWall(-16.52, -7.1, -16.52, -2.5, 1.9, "rgba(251,191,36,0.14)", "#fbbf24", 0.2);
        // Executive leather lounge sofa behind PC19 & PC20
        pushBox(-16.5, 0.2, -6.45, 4.4, 0.56, 0.82, {
          top: "#332818",
          front: "#221a0f",
          side: "#2a2013",
          stroke: "rgba(251,191,36,0.35)",
        });
        if (svipMachines.length > 0) {
          pushFloorLabel(
            -16.5,
            2.5,
            -6.85,
            "SUPER VIP SUITE",
            `${svipMachines.filter((m) => m.status === "AVAILABLE").length}/${svipMachines.length} trống · RTX 4080S`,
            ZONE_PALETTE.SUPER_VIP.accent,
          );
        }

        // Esport Tournament Stage 5v5 Deck (Elevated Center-East of NW Wing!)
        const stageMachines = snapshot.machines.filter((m) => m.sub_zone === "ESPORT_STAGE");
        pushBox(
          -7.8,
          0,
          -7.3,
          10.4,
          0.3,
          10.2,
          {
            top: "#151a27",
            front: "#262b3d",
            side: "#1e2334",
            stroke: "rgba(245,158,11,0.42)",
          },
          -22,
        );
        // Smoked glass tournament backdrop on north wall
        pushGlassWall(-13.0, -12.4, -2.6, -12.4, 2.35, "rgba(245,158,11,0.12)", "#f59e0b", 0.3);
        // Dual-tone glowing floor deck trim (Gold North Team vs Cyan South Team)
        pushGlowLine({ x: -12.9, y: 0.32, z: -12.3 }, { x: -2.7, y: 0.32, z: -12.3 }, "#f59e0b", 2, -16);
        pushGlowLine({ x: -12.9, y: 0.32, z: -2.3 }, { x: -2.7, y: 0.32, z: -2.3 }, "#22d3ee", 2, -16);
        pushGlowLine({ x: -12.6, y: 0.32, z: -7.3 }, { x: -3.0, y: 0.32, z: -7.3 }, "rgba(255,255,255,0.22)", 1.3, -16);

        // Overhead Suspended 3D Tournament Lighting Truss (Gold + Cyan!)
        const trussY = 2.75;
        pushGlowLine({ x: -12.2, y: trussY, z: -10.8 }, { x: -3.4, y: trussY, z: -10.8 }, "#fbbf24", 2.4, 0.8);
        pushGlowLine({ x: -12.2, y: trussY, z: -7.3 }, { x: -3.4, y: trussY, z: -7.3 }, "#fbbf24", 1.8, 0.8);
        pushGlowLine({ x: -12.2, y: trussY, z: -3.8 }, { x: -3.4, y: trussY, z: -3.8 }, "#22d3ee", 2.4, 0.8);
        pushGlowLine({ x: -12.2, y: trussY, z: -10.8 }, { x: -12.2, y: trussY, z: -7.3 }, "#fbbf24", 2.0, 0.8);
        pushGlowLine({ x: -3.4, y: trussY, z: -10.8 }, { x: -3.4, y: trussY, z: -7.3 }, "#fbbf24", 2.0, 0.8);
        pushGlowLine({ x: -12.2, y: trussY, z: -7.3 }, { x: -12.2, y: trussY, z: -3.8 }, "#22d3ee", 2.0, 0.8);
        pushGlowLine({ x: -3.4, y: trussY, z: -7.3 }, { x: -3.4, y: trussY, z: -3.8 }, "#22d3ee", 2.0, 0.8);

        if (stageMachines.length > 0) {
          const stAvail = stageMachines.filter((m) => m.status === "AVAILABLE").length;
          pushFloorLabel(
            -7.8,
            3.15,
            -11.8,
            "SÂN KHẤU ESPORT 5v5 · 540Hz",
            `${stAvail}/${stageMachines.length} ghế trống · RTX 5080`,
            ZONE_PALETTE.ESPORT_STAGE.accent,
          );
        }

        // 2D. NORTH-EAST WING: 3 Private Acoustic Couple Cabins (Pod 1 + Cinema 4K Pods 2 & 3)
        const coupleMachines = snapshot.machines.filter((m) => m.room_type === "COUPLE");
        const coupleAvail = coupleMachines.filter((m) => m.status === "AVAILABLE").length;
        const coupleRes = coupleMachines.filter((m) => m.status === "RESERVED").length;
        pushBox(
          11.0,
          0,
          -7.3,
          17.0,
          0.14,
          10.4,
          {
            top: "#1e1226",
            front: "#351c3c",
            side: "#2b1632",
            stroke: "rgba(244,114,182,0.34)",
          },
          -24,
        );
        // Back & outer frosted glass walls + 2 acoustic cabin dividers (creating 3 Couple Pods!)
        pushGlassWall(2.5, -12.5, 19.5, -12.5, 1.95, "rgba(244,114,182,0.16)", "#f472b6", 0.14);
        pushGlassWall(19.5, -12.5, 19.5, -2.1, 1.95, "rgba(244,114,182,0.16)", "#f472b6", 0.14);
        pushGlassWall(8.15, -12.5, 8.15, -2.6, 1.85, "rgba(232,121,249,0.15)", "#e879f9", 0.14);
        pushGlassWall(13.85, -12.5, 13.85, -2.6, 1.85, "rgba(232,121,249,0.15)", "#e879f9", 0.14);
        // Plush twin lounge sofas inside each of the 3 Couple Pods
        for (const cxPod of [5.3, 11.0, 16.7]) {
          pushBox(cxPod, 0.14, -10.3, 3.6, 0.62, 1.15, {
            top: "#3b1d45",
            front: "#26122e",
            side: "#2e1638",
            stroke: "rgba(244,114,182,0.35)",
          });
        }
        pushFloorLabel(
          11.0,
          2.45,
          -12.1,
          "COUPLE CABIN & 4K CINEMA PODS",
          coupleRes > 0
            ? `${coupleAvail} trống · ${coupleRes} giữ chỗ · 3 Cabin đôi`
            : `${coupleAvail}/${coupleMachines.length} sẵn sàng · RTX 5070 Ti 4K`,
          ZONE_PALETTE.COUPLE.accent,
        );

        // -------------------------------------------------------------------
        // Render all 44+ 3D Workstations with Specialty Hardware Details
        // -------------------------------------------------------------------
        const compactBadge = cam.zoom < 1.18 && placements.length > 26;

        for (const st of placements) {
          const { machine, x, z, facing, elev, deskW, style } = st;
          const isSelected = selection?.kind === "machine" && selection.machineId === machine.machine_id;
          const lowTime =
            Boolean(machine.active_session) &&
            Number((machine.active_session as Record<string, unknown>).estimated_remaining_minutes ?? 99) < 15;
          const sc = statusScreenColors(machine.status, pulse, lowTime);
          const dir = facing === 0 ? 1 : -1;
          const deskD = style === "STREAMER" || style === "SUPER_VIP" ? 1.0 : 0.86;

          // Selection glowing floor halo
          if (isSelected) {
            pushQuad(
              [
                { x: x - deskW / 2 - 0.34, y: elev + 0.03, z: z - 1.1 },
                { x: x + deskW / 2 + 0.34, y: elev + 0.03, z: z - 1.1 },
                { x: x + deskW / 2 + 0.34, y: elev + 0.03, z: z + 1.1 },
                { x: x - deskW / 2 - 0.34, y: elev + 0.03, z: z + 1.1 },
              ],
              "rgba(34,211,238,0.24)",
              "#22d3ee",
              2.2,
              -2,
            );
          }

          // Matte Carbon / Walnut Desk
          const deskPts = pushBox(x, elev, z, deskW, 0.72, deskD, {
            top: isSelected ? "#1f324d" : style === "STREAMER" ? "#261c34" : "#182336",
            front: "#0e1624",
            side: "#111b2c",
            stroke: isSelected ? "#22d3ee" : st.accentSoft,
          });

          // Flagship Tempered-Glass PC Tower Chassis
          const towerH = style === "STREAMER" || style === "ESPORT_STAGE" ? 0.64 : 0.54;
          pushBox(x + deskW / 2 - 0.24, elev + 0.72, z - dir * 0.1, 0.32, towerH, 0.52, {
            top: "#1e293b",
            front: style === "STREAMER" ? "#2a1b3d" : "#0f172a",
            side: "#162033",
            stroke: sc.rim,
          });

          // Primary Gaming Monitor (4K Curved OLED / ZOWIE 540Hz / 240Hz)
          const monW =
            style === "STREAMER" || style === "SUPER_VIP"
              ? 1.15
              : style === "ESPORT_STAGE"
                ? 0.98
                : 0.9;
          const monPts = pushBox(
            x - 0.14,
            elev + 0.78,
            z - dir * 0.14,
            monW,
            0.55,
            0.12,
            {
              top: "#0b1220",
              front: sc.screen,
              side: "#111827",
              stroke: sc.rim,
            },
            0.05,
          );

          // Streamer Studio Extras: Vertical Secondary 27" Monitor + Warm Studio Keylight Column!
          if (style === "STREAMER") {
            pushBox(
              x - 0.84,
              elev + 0.76,
              z - dir * 0.04,
              0.24,
              0.68,
              0.12,
              {
                top: "#0b1220",
                front: "#c084fc",
                side: "#1e1b4b",
                stroke: "#e9d5ff",
              },
              0.06,
            );
            // Studio LED Keylight pillar behind desk
            pushBox(
              x - 0.96,
              elev + 0.72,
              z - dir * 0.38,
              0.14,
              1.15,
              0.14,
              {
                top: "#fde68a",
                front: "#fbbf24",
                side: "#c084fc",
                stroke: "#fef3c7",
              },
              0.07,
            );
          }

          // Ergonomic Pro Chair
          const chairZ = z + dir * 0.82;
          pushBox(x - 0.1, elev, chairZ, 0.64, 0.4, 0.58, {
            top: "#1e293b",
            front: "#0f172a",
            side: "#162033",
            stroke: "rgba(148,163,184,0.22)",
          });
          pushBox(x - 0.1, elev + 0.4, chairZ + dir * 0.22, 0.58, 0.74, 0.15, {
            top: st.accent,
            front: "#182234",
            side: "#111827",
            stroke: st.accentSoft,
          });

          // Station Code Tag & Live POS Kitchen Delivery Badge
          const labelPt = proj(x - 0.1, elev + 1.54, z - dir * 0.08);
          drawQueue.push({
            depth: labelPt.depth + 0.42,
            draw: (c) => {
              c.save();
              const fontSize = compactBadge && !isSelected ? 8.5 : 10;
              c.font = `700 ${fontSize}px 'JetBrains Mono', monospace`;
              const tag = machine.machine_code;
              const padX = compactBadge && !isSelected ? 8 : 11;
              const boxH = compactBadge && !isSelected ? 14.5 : 17;
              const tw = c.measureText(tag).width + padX;
              c.fillStyle = isSelected ? "#0891b2" : "rgba(9,15,29,0.9)";
              c.strokeStyle = isSelected ? "#67e8f9" : sc.rim;
              c.lineWidth = isSelected ? 1.7 : 0.95;
              c.beginPath();
              c.roundRect(labelPt.x - tw / 2, labelPt.y - boxH / 2, tw, boxH, 4.5);
              c.fill();
              c.stroke();

              c.fillStyle = "#f8fafc";
              c.textAlign = "center";
              c.fillText(tag, labelPt.x, labelPt.y + (compactBadge && !isSelected ? 2.8 : 3.3));

              if (machine.active_pos_orders > 0) {
                c.fillStyle = "#fb923c";
                c.beginPath();
                c.arc(labelPt.x + tw / 2 + 3.5, labelPt.y - boxH / 2 + 2, 5, 0, Math.PI * 2);
                c.fill();
                c.fillStyle = "#090d16";
                c.font = "800 7.5px 'JetBrains Mono', monospace";
                c.fillText(
                  String(machine.active_pos_orders),
                  labelPt.x + tw / 2 + 3.5,
                  labelPt.y - boxH / 2 + 4.5,
                );
              }
              c.restore();
            },
          });

          // Screen-space Hit Region
          const all = [...deskPts, ...monPts];
          const minX = Math.min(...all.map((q) => q.x)) - 5;
          const maxX = Math.max(...all.map((q) => q.x)) + 5;
          const minY = Math.min(...all.map((q) => q.y)) - 12;
          const maxY = Math.max(...all.map((q) => q.y)) + 6;
          const avgD = all.reduce((a, q) => a + q.depth, 0) / all.length;
          hits.push({
            selection: { kind: "machine", machineId: machine.machine_id },
            label: `${machine.machine_code} · ${machine.tier_label || machine.name}`,
            sublabel: `${sc.label} · ${Math.round(machine.hourly_rate / 1000)}k/h · ${machine.specs.gpu}${
              machine.active_pos_orders > 0 ? ` · ${machine.active_pos_orders} đơn bếp` : ""
            }`,
            depth: avgD,
            minX,
            maxX,
            minY,
            maxY,
          });
        }
      }

      // ---------------------------------------------------------------------
      // 3. Back-of-House Rooms (STRICTLY ROLE-GATED — NEVER SHOWN TO CUSTOMER!)
      // ---------------------------------------------------------------------
      if (showKitchen) {
        const kx = 11.0;
        const kz = -16.2;
        const pal = ZONE_PALETTE.KITCHEN;
        const isSel = selection?.kind === "room" && selection.room === "KITCHEN";
        const kPts = pushBox(
          kx,
          0,
          kz,
          17.0,
          0.14,
          4.8,
          {
            top: isSel ? "#2c2015" : pal.floor,
            front: pal.wall,
            side: pal.wall,
            stroke: isSel ? "#fb923c" : pal.accentSoft,
          },
          -20,
        );
        pushGlassWall(kx - 8.5, kz - 2.4, kx + 8.5, kz - 2.4, 2.1, pal.glass, pal.accent);
        pushGlassWall(kx + 8.5, kz - 2.4, kx + 8.5, kz + 2.4, 2.1, pal.glass, pal.accent);

        // Dual Stainless Prep Islands
        pushBox(kx - 3.6, 0.14, kz - 0.5, 6.2, 0.94, 1.35, {
          top: "#94a3b8",
          front: "#475569",
          side: "#64748b",
          stroke: "rgba(248,250,252,0.35)",
        });
        // Beverage & Cold-Brew Station
        pushBox(kx + 3.8, 0.14, kz - 0.55, 5.2, 1.06, 1.3, {
          top: "#334155",
          front: "#1e293b",
          side: "#273549",
          stroke: "#fb923c",
        });
        // Dual Wall-Mounted KDS Order Displays
        pushBox(kx - 3.6, 1.25, kz - 2.05, 3.0, 0.9, 0.14, {
          top: "#0f172a",
          front: "#fb923c",
          side: "#1e293b",
          stroke: "#fdba74",
        });

        const openOrders = snapshot.back_of_house.kitchen?.open_orders ?? 0;
        pushFloorLabel(
          kx,
          2.55,
          kz - 1.3,
          "PHÒNG BẾP & QUẦY PHA CHẾ · KDS",
          openOrders > 0 ? `${openOrders} đơn POS đang xử lý` : "Sẵn sàng nhận đơn POS",
          pal.accent,
        );

        hits.push({
          selection: { kind: "room", room: "KITCHEN" },
          label: "Phòng Bếp & Quầy Pha Chế (KDS)",
          sublabel: openOrders > 0 ? `${openOrders} đơn POS đang chế biến / giao` : "Trạng thái sẵn sàng",
          depth: kPts.reduce((a, q) => a + q.depth, 0) / kPts.length + 0.2,
          minX: Math.min(...kPts.map((q) => q.x)),
          maxX: Math.max(...kPts.map((q) => q.x)),
          minY: Math.min(...kPts.map((q) => q.y)) - 34,
          maxY: Math.max(...kPts.map((q) => q.y)),
        });
      }

      if (showInventory) {
        const ix = -11.0;
        const iz = -16.2;
        const pal = ZONE_PALETTE.INVENTORY;
        const isSel = selection?.kind === "room" && selection.room === "INVENTORY";
        const lowCount = snapshot.back_of_house.inventory?.low_stock_count ?? 0;
        const roomAccent = lowCount > 0 ? "#f59e0b" : pal.accent;

        const iPts = pushBox(
          ix,
          0,
          iz,
          17.0,
          0.14,
          4.8,
          {
            top: isSel ? "#1f2938" : pal.floor,
            front: pal.wall,
            side: pal.wall,
            stroke: isSel ? "#38bdf8" : roomAccent,
          },
          -20,
        );
        pushGlassWall(ix - 8.5, iz - 2.4, ix + 8.5, iz - 2.4, 2.1, pal.glass, roomAccent);
        pushGlassWall(ix - 8.5, iz - 2.4, ix - 8.5, iz + 2.4, 2.1, pal.glass, roomAccent);

        // Four industrial shelving racks + supply crates
        for (const rx of [-16.6, -13.2, -9.8, -6.4]) {
          pushBox(rx, 0.14, iz - 0.6, 2.1, 1.8, 1.1, {
            top: "#475569",
            front: "#1e293b",
            side: "#334155",
            stroke: "rgba(148,163,184,0.45)",
          });
          pushBox(rx - 0.48, 1.94, iz - 0.6, 0.72, 0.38, 0.75, {
            top: "#64748b",
            front: "#334155",
            side: "#475569",
          });
          pushBox(rx + 0.48, 1.94, iz - 0.6, 0.72, 0.38, 0.75, {
            top: lowCount > 0 ? "#f59e0b" : "#475569",
            front: "#334155",
            side: "#475569",
          });
        }
        // Walk-in Stainless Cold Storage Unit
        pushBox(-3.6, 0.14, iz - 0.6, 1.85, 2.05, 1.35, {
          top: "#cbd5e1",
          front: "#94a3b8",
          side: "#64748b",
          stroke: "rgba(255,255,255,0.4)",
        });

        const skuCount = snapshot.back_of_house.inventory?.total_ingredients ?? 0;
        pushFloorLabel(
          ix,
          2.6,
          iz - 1.3,
          "PHÒNG KHO & ĐÔNG LẠNH",
          lowCount > 0 ? `Cảnh báo ${lowCount} mặt hàng chạm ngưỡng` : `${skuCount} mặt hàng an toàn`,
          roomAccent,
        );

        hits.push({
          selection: { kind: "room", room: "INVENTORY" },
          label: "Phòng Kho & Dự Trữ Nguyên Liệu",
          sublabel: lowCount > 0 ? `${lowCount} mặt hàng chạm ngưỡng đặt lại` : `${skuCount} SKU đang quản lý`,
          depth: iPts.reduce((a, q) => a + q.depth, 0) / iPts.length + 0.2,
          minX: Math.min(...iPts.map((q) => q.x)),
          maxX: Math.max(...iPts.map((q) => q.x)),
          minY: Math.min(...iPts.map((q) => q.y)) - 34,
          maxY: Math.max(...iPts.map((q) => q.y)),
        });
      }

      // ---------------------------------------------------------------------
      // 4. Grand Reception & Check-In Lobby (Staff / Manager / Director)
      // ---------------------------------------------------------------------
      if (showReception) {
        const rx = 0;
        const rz = 14.9;
        const rPts = pushBox(rx, 0, rz, 9.4, 1.05, 1.5, {
          top: "#1e293b",
          front: "#0f172a",
          side: "#172033",
          stroke: "#38bdf8",
        });
        for (const tx of [-2.8, 0, 2.8]) {
          pushBox(tx, 1.05, rz - 0.1, 0.9, 0.46, 0.12, {
            top: "#0f172a",
            front: "#22d3ee",
            side: "#1e293b",
          });
        }
        pushFloorLabel(rx, 1.95, rz, "QUẦY LỄ TÂN & THU NGÂN", "3 Quầy POS · Check-in · VietQR", "#38bdf8");
        hits.push({
          selection: { kind: "room", room: "RECEPTION" },
          label: "Quầy Lễ Tân & Thu Ngân Trung Tâm",
          sublabel: "Check-in đặt chỗ, nạp ví VietQR & mở ca",
          depth: rPts.reduce((a, q) => a + q.depth, 0) / rPts.length + 0.2,
          minX: Math.min(...rPts.map((q) => q.x)),
          maxX: Math.max(...rPts.map((q) => q.x)),
          minY: Math.min(...rPts.map((q) => q.y)) - 22,
          maxY: Math.max(...rPts.map((q) => q.y)),
        });
      }

      drawQueue.sort((a, b) => a.depth - b.depth);
      for (const item of drawQueue) item.draw(ctx);
      ctx.restore();

      hits.sort((a, b) => b.depth - a.depth);
      hitRegionsRef.current = hits;

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [placements, selection, showInventory, showKitchen, showMachines, showReception, snapshot]);

  function findHit(clientX: number, clientY: number): HitRegion | null {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    for (const r of hitRegionsRef.current) {
      if (x >= r.minX && x <= r.maxX && y >= r.minY && y <= r.maxY) {
        return r;
      }
    }
    return null;
  }

  function handlePointerDown(e: React.PointerEvent<HTMLCanvasElement>) {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      moved: false,
      pan: e.shiftKey || e.button === 2,
    };
  }

  function handlePointerMove(e: React.PointerEvent<HTMLCanvasElement>) {
    const d = dragRef.current;
    if (d.active) {
      const dx = e.clientX - d.lastX;
      const dy = e.clientY - d.lastY;
      d.lastX = e.clientX;
      d.lastY = e.clientY;
      if (Math.hypot(e.clientX - d.startX, e.clientY - d.startY) > 5) {
        d.moved = true;
      }
      if (d.pan) {
        targetCamRef.current.panX = Math.max(-19, Math.min(19, targetCamRef.current.panX - dx * 0.045));
        targetCamRef.current.panZ = Math.max(-19, Math.min(16, targetCamRef.current.panZ - dy * 0.045));
      } else {
        targetCamRef.current.yaw += dx * 0.0085;
        targetCamRef.current.pitch = Math.max(0.32, Math.min(1.36, targetCamRef.current.pitch + dy * 0.0065));
      }
      setHovered(null);
      return;
    }

    const hit = findHit(e.clientX, e.clientY);
    if (hit && canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      setHovered({
        label: hit.label,
        sublabel: hit.sublabel,
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      });
    } else {
      setHovered(null);
    }
  }

  function handlePointerUp(e: React.PointerEvent<HTMLCanvasElement>) {
    const d = dragRef.current;
    d.active = false;
    if (!d.moved) {
      const hit = findHit(e.clientX, e.clientY);
      if (hit) {
        onSelect(hit.selection);
      }
    }
  }

  // Native non-passive wheel listener prevents browser page scrolling while zooming 3D view
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const factor = e.deltaY > 0 ? 0.92 : 1.09;
      targetCamRef.current.zoom = Math.max(0.65, Math.min(2.55, targetCamRef.current.zoom * factor));
    };
    canvas.addEventListener("wheel", onNativeWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onNativeWheel);
  }, []);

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

  return (
    <div className="relative overflow-hidden rounded-3xl border border-cyan-500/25 bg-[#070d1a] shadow-2xl">
      {/* Top Floating Architectural Camera Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#0b1324]/90 px-4 py-2.5 backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-1">
          {presetButtons.map((btn) => (
            <button
              key={btn.key}
              type="button"
              onClick={() => flyToPreset(btn.key)}
              className={cn(
                "rounded-lg px-2.5 py-1 text-[11.5px] font-semibold transition cursor-pointer",
                activePreset === btn.key
                  ? "bg-cyan-500/20 text-cyan-300 ring-1 ring-cyan-400/45"
                  : "text-slate-400 hover:bg-white/[0.06] hover:text-white",
              )}
            >
              {btn.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            title="Phóng to"
            onClick={() => {
              targetCamRef.current.zoom = Math.min(2.55, targetCamRef.current.zoom * 1.16);
            }}
            className="rounded-lg border border-white/10 bg-white/[0.04] p-1.5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Thu nhỏ"
            onClick={() => {
              targetCamRef.current.zoom = Math.max(0.65, targetCamRef.current.zoom * 0.86);
            }}
            className="rounded-lg border border-white/10 bg-white/[0.04] p-1.5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Đặt lại góc nhìn 3D"
            onClick={() => flyToPreset("OVERVIEW")}
            className="rounded-lg border border-white/10 bg-white/[0.04] p-1.5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 3D Interactive Canvas Viewport */}
      <div
        ref={containerRef}
        className={cn(
          "relative w-full select-none overscroll-contain",
          compact ? "h-[400px] sm:h-[450px]" : "h-[490px] sm:h-[580px]",
        )}
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={() => {
            dragRef.current.active = false;
            setHovered(null);
          }}
          onContextMenu={(e) => e.preventDefault()}
          className="h-full w-full touch-none cursor-grab active:cursor-grabbing"
        />

        {/* Hover Architectural Callout */}
        {hovered && (
          <div
            style={{ left: Math.min(hovered.x + 14, 380), top: Math.max(12, hovered.y - 48) }}
            className="pointer-events-none absolute z-20 rounded-xl border border-cyan-400/35 bg-[#081020]/95 px-3 py-2 text-xs text-white shadow-xl backdrop-blur-md"
          >
            <div className="font-mono font-bold text-cyan-300">{hovered.label}</div>
            <div className="mt-0.5 text-[11px] text-slate-300">{hovered.sublabel}</div>
          </div>
        )}

        {/* Bottom HUD Legend & Interaction Guide */}
        <div className="pointer-events-none absolute inset-x-3 bottom-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-[#081020]/85 px-3.5 py-2 text-[11px] text-slate-300 backdrop-blur-md">
          <div className="flex flex-wrap items-center gap-3.5">
            {showMachines && (
              <>
                <span className="font-mono font-bold text-white">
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
              <Compass className="h-3.5 w-3.5 text-cyan-400" /> Kéo xoay 360°
            </span>
            <span className="inline-flex items-center gap-1">
              <Maximize2 className="h-3 w-3 text-cyan-400" /> Cuộn phóng to
            </span>
            <span className="inline-flex items-center gap-1">
              <Layers className="h-3 w-3 text-cyan-400" /> Shift+Kéo dịch chuyển
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
