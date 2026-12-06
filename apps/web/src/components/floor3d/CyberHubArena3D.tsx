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
  yaw: number; // radians
  pitch: number; // radians
  zoom: number;
  panX: number;
  panZ: number;
}

interface StationPlacement {
  machine: Floor3DMachine;
  x: number;
  z: number;
  facing: number; // 0 = +Z, Math.PI = -Z, Math.PI/2 = +X, -Math.PI/2 = -X
  accent: string;
  accentSoft: string;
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
    label: "KHU TIÊU CHUẨN",
  },
  VIP: {
    accent: "#22d3ee",
    accentSoft: "rgba(34,211,238,0.25)",
    floor: "#0e1d2e",
    wall: "#153243",
    glass: "rgba(34,211,238,0.18)",
    label: "PHÒNG VIP",
  },
  COUPLE: {
    accent: "#f472b6",
    accentSoft: "rgba(244,114,182,0.24)",
    floor: "#1e1326",
    wall: "#341c38",
    glass: "rgba(244,114,182,0.18)",
    label: "PHÒNG COUPLE",
  },
  SUPER_VIP: {
    accent: "#fbbf24",
    accentSoft: "rgba(251,191,36,0.26)",
    floor: "#1c1810",
    wall: "#332916",
    glass: "rgba(251,191,36,0.20)",
    label: "PHÒNG SUPER VIP",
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

  const persp = 44 / Math.max(12, 44 - depth * 0.52);
  return {
    x: cx + rx * scale * cam.zoom * persp,
    y: cy - ry * scale * cam.zoom * persp,
    depth,
  };
}

function computeStationPlacements(machines: Floor3DMachine[]): StationPlacement[] {
  const byRoom: Record<string, Floor3DMachine[]> = {
    STANDARD: [],
    VIP: [],
    COUPLE: [],
    SUPER_VIP: [],
  };
  for (const m of machines) {
    const key = byRoom[m.room_type] ? m.room_type : "STANDARD";
    byRoom[key].push(m);
  }
  for (const list of Object.values(byRoom)) {
    list.sort((a, b) => a.machine_code.localeCompare(b.machine_code, undefined, { numeric: true }));
  }

  const placements: StationPlacement[] = [];

  // 1. STANDARD (South-West: x in [-12.5, -2.0], z in [2.2, 8.6]) — 2 clean back-to-back rows
  byRoom.STANDARD.forEach((m, idx) => {
    const row = Math.floor(idx / 4);
    const col = idx % 4;
    const x = -11.4 + col * 3.0;
    const z = row === 0 ? 3.5 : 7.4 - Math.floor(row / 2) * 1.4;
    const facing = row % 2 === 0 ? Math.PI : 0;
    placements.push({
      machine: m,
      x,
      z,
      facing,
      accent: ZONE_PALETTE.STANDARD.accent,
      accentSoft: ZONE_PALETTE.STANDARD.accentSoft,
    });
  });

  // 2. VIP (South-East: x in [2.0, 12.5], z in [2.2, 8.6]) — 2 glass suites of 4 stations
  byRoom.VIP.forEach((m, idx) => {
    const row = Math.floor(idx / 4);
    const col = idx % 4;
    const x = 2.8 + col * 3.0;
    const z = row === 0 ? 3.5 : 7.4;
    const facing = row % 2 === 0 ? Math.PI : 0;
    placements.push({
      machine: m,
      x,
      z,
      facing,
      accent: ZONE_PALETTE.VIP.accent,
      accentSoft: ZONE_PALETTE.VIP.accentSoft,
    });
  });

  // 3. SUPER_VIP (North-West private flagship suites: x in [-12.5, -2.0], z in [-8.6, -2.4])
  byRoom.SUPER_VIP.forEach((m, idx) => {
    const count = Math.max(1, byRoom.SUPER_VIP.length);
    const span = Math.min(8.2, (count - 1) * 4.8);
    const startX = -7.2 - span / 2;
    const x = count === 1 ? -7.2 : startX + idx * (span / Math.max(1, count - 1));
    placements.push({
      machine: m,
      x,
      z: -5.6,
      facing: 0,
      accent: ZONE_PALETTE.SUPER_VIP.accent,
      accentSoft: ZONE_PALETTE.SUPER_VIP.accentSoft,
    });
  });

  // 4. COUPLE (North-East private glass pod: x in [2.0, 12.5], z in [-8.6, -2.4])
  byRoom.COUPLE.forEach((m, idx) => {
    const count = Math.max(1, byRoom.COUPLE.length);
    const span = Math.min(7.2, (count - 1) * 3.8);
    const startX = 7.2 - span / 2;
    const x = count === 1 ? 7.2 : startX + idx * (span / Math.max(1, count - 1));
    placements.push({
      machine: m,
      x,
      z: -5.6,
      facing: 0,
      accent: ZONE_PALETTE.COUPLE.accent,
      accentSoft: ZONE_PALETTE.COUPLE.accentSoft,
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

  const defaultCam = useMemo<CameraState>(
    () =>
      inventoryOnlyMode
        ? { yaw: -0.58, pitch: 0.72, zoom: 1.25, panX: 0, panZ: -12.4 }
        : showKitchen || showInventory
          ? { yaw: -0.54, pitch: 0.68, zoom: 0.92, panX: 0, panZ: -1.4 }
          : { yaw: -0.52, pitch: 0.66, zoom: 1.06, panX: 0, panZ: 0.2 },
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
            zoom: inventoryOnlyMode ? 1.2 : showKitchen || showInventory ? 0.88 : 1.04,
            panX: 0,
            panZ: inventoryOnlyMode ? -12.4 : showKitchen || showInventory ? -1.4 : 0,
          };
          break;
        case "STANDARD":
          targetCamRef.current = { yaw: -0.45, pitch: 0.72, zoom: 1.48, panX: -7.2, panZ: 5.4 };
          break;
        case "VIP":
          targetCamRef.current = { yaw: 0.45, pitch: 0.72, zoom: 1.48, panX: 7.2, panZ: 5.4 };
          break;
        case "SUPER_VIP":
          targetCamRef.current = { yaw: -0.42, pitch: 0.68, zoom: 1.58, panX: -7.2, panZ: -5.5 };
          break;
        case "COUPLE":
          targetCamRef.current = { yaw: 0.42, pitch: 0.68, zoom: 1.58, panX: 7.2, panZ: -5.5 };
          break;
        case "KITCHEN":
          targetCamRef.current = { yaw: 0.48, pitch: 0.72, zoom: 1.62, panX: 7.2, panZ: -12.6 };
          break;
        case "INVENTORY":
          targetCamRef.current = { yaw: -0.48, pitch: 0.72, zoom: 1.62, panX: -7.2, panZ: -12.6 };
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

      // Smoothly interpolate camera towards target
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

      // Deep architectural studio backdrop
      const bg = ctx.createRadialGradient(width * 0.5, height * 0.36, 40, width * 0.5, height * 0.5, width * 0.85);
      bg.addColorStop(0, "#101b30");
      bg.addColorStop(0.6, "#09101f");
      bg.addColorStop(1, "#050912");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, width, height);

      const cx = width * 0.5;
      const cy = height * 0.54;
      const baseScale = Math.min(width / 32, height / 22);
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

        // Determine visible vertical faces from camera azimuth
        const sinY = Math.sin(cam.yaw);
        const cosY = Math.cos(cam.yaw);
        const allPts: Projected[] = [];

        // Front (+Z) or Back (-Z)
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
              0.75,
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
              0.75,
              depthBias,
            ),
          );
        }

        // Right (+X) or Left (-X)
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
              0.75,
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
              0.75,
              depthBias,
            ),
          );
        }

        // Top face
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
            0.8,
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
      ) => {
        pushQuad(
          [
            { x: x1, y: 0.04, z: z1 },
            { x: x2, y: 0.04, z: z2 },
            { x: x2, y: h, z: z2 },
            { x: x1, y: h, z: z1 },
          ],
          tint,
          railColor,
          1.2,
          0.02,
        );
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
          depth: pt.depth + 0.35,
          draw: (c) => {
            c.save();
            c.font = "700 10.5px 'JetBrains Mono', monospace";
            const tw = Math.max(c.measureText(title).width, c.measureText(subtitle).width) + 20;
            const bx = pt.x - tw / 2;
            const by = pt.y - 16;
            c.fillStyle = "rgba(8,14,27,0.86)";
            c.strokeStyle = accent;
            c.lineWidth = 1;
            c.beginPath();
            c.roundRect(bx, by, tw, 28, 7);
            c.fill();
            c.stroke();

            c.fillStyle = accent;
            c.textAlign = "center";
            c.fillText(title, pt.x, by + 11);
            c.font = "500 9.5px Inter, sans-serif";
            c.fillStyle = "#cbd5e1";
            c.fillText(subtitle, pt.x, by + 23);
            c.restore();
          },
        });
      };

      // ---------------------------------------------------------------------
      // 1. Main Architectural Foundation Slab & Grid
      // ---------------------------------------------------------------------
      const slabZMin = showKitchen || showInventory ? -15.6 : -10.2;
      const slabZMax = showReception ? 12.8 : inventoryOnlyMode ? -9.4 : 10.2;
      const slabW = 29.4;
      const slabD = slabZMax - slabZMin;
      const slabCenterZ = (slabZMin + slabZMax) / 2;

      pushBox(
        0,
        -0.42,
        slabCenterZ,
        slabW,
        0.42,
        slabD,
        {
          top: "#0d1626",
          front: "#070c17",
          side: "#09101d",
          stroke: "rgba(148,163,184,0.18)",
        },
        -30,
      );

      // Subtle architectural concrete floor lines
      const gridStep = 2.5;
      drawQueue.push({
        depth: -28,
        draw: (c) => {
          c.save();
          c.strokeStyle = "rgba(148,163,184,0.065)";
          c.lineWidth = 0.8;
          for (let gx = -14; gx <= 14; gx += gridStep) {
            const a = proj(gx, 0.01, slabZMin + 0.3);
            const b = proj(gx, 0.01, slabZMax - 0.3);
            c.beginPath();
            c.moveTo(a.x, a.y);
            c.lineTo(b.x, b.y);
            c.stroke();
          }
          for (let gz = Math.ceil(slabZMin); gz <= Math.floor(slabZMax); gz += gridStep) {
            const a = proj(-14.2, 0.01, gz);
            const b = proj(14.2, 0.01, gz);
            c.beginPath();
            c.moveTo(a.x, a.y);
            c.lineTo(b.x, b.y);
            c.stroke();
          }
          c.restore();
        },
      });

      // ---------------------------------------------------------------------
      // 2. Four Gaming Zones (STANDARD, VIP, COUPLE, SUPER_VIP)
      // ---------------------------------------------------------------------
      if (showMachines) {
        const zoneBounds: {
          key: "STANDARD" | "VIP" | "COUPLE" | "SUPER_VIP";
          x: number;
          z: number;
          w: number;
          d: number;
          elev: number;
          glass: boolean;
        }[] = [
          { key: "STANDARD", x: -7.2, z: 5.4, w: 12.2, d: 8.2, elev: 0.04, glass: false },
          { key: "VIP", x: 7.2, z: 5.4, w: 12.2, d: 8.2, elev: 0.06, glass: true },
          { key: "SUPER_VIP", x: -7.2, z: -5.5, w: 12.2, d: 7.6, elev: 0.14, glass: true },
          { key: "COUPLE", x: 7.2, z: -5.5, w: 12.2, d: 7.6, elev: 0.10, glass: true },
        ];

        for (const zb of zoneBounds) {
          const pal = ZONE_PALETTE[zb.key];
          pushBox(
            zb.x,
            0,
            zb.z,
            zb.w,
            zb.elev,
            zb.d,
            {
              top: pal.floor,
              front: pal.wall,
              side: pal.wall,
              stroke: pal.accentSoft,
            },
            -20,
          );

          // Glowing perimeter architectural floor trim
          const hx = zb.w / 2;
          const hz = zb.d / 2;
          const pFloor = [
            proj(zb.x - hx, zb.elev + 0.02, zb.z - hz),
            proj(zb.x + hx, zb.elev + 0.02, zb.z - hz),
            proj(zb.x + hx, zb.elev + 0.02, zb.z + hz),
            proj(zb.x - hx, zb.elev + 0.02, zb.z + hz),
          ];
          drawQueue.push({
            depth: -18,
            draw: (c) => {
              c.save();
              c.strokeStyle = pal.accent;
              c.globalAlpha = 0.55;
              c.lineWidth = 1.6;
              c.beginPath();
              c.moveTo(pFloor[0].x, pFloor[0].y);
              pFloor.slice(1).forEach((p) => c.lineTo(p.x, p.y));
              c.closePath();
              c.stroke();
              c.restore();
            },
          });

          // Architectural glass enclosures for VIP, COUPLE, SUPER_VIP
          if (zb.glass) {
            const wallH = zb.key === "SUPER_VIP" ? 2.1 : 1.75;
            // North back wall
            pushGlassWall(zb.x - hx, zb.z - hz, zb.x + hx, zb.z - hz, wallH, pal.glass, pal.accent);
            // Outer side wall
            const outerX = zb.x < 0 ? zb.x - hx : zb.x + hx;
            pushGlassWall(outerX, zb.z - hz, outerX, zb.z + hz, wallH, pal.glass, pal.accent);
            // Partial front smoked-glass partition with open doorway
            const innerX = zb.x < 0 ? zb.x + hx : zb.x - hx;
            pushGlassWall(innerX, zb.z - hz, innerX, zb.z - 0.8, wallH * 0.88, pal.glass, pal.accent);
          }

          // Super VIP executive lounge sofa & acoustic slat divider
          if (zb.key === "SUPER_VIP") {
            pushBox(-7.2, zb.elev, -8.4, 4.2, 0.55, 0.9, {
              top: "#2e2618",
              front: "#1f1910",
              side: "#261f14",
              stroke: "rgba(251,191,36,0.35)",
            });
            // Central divider between PC19 and PC20 suites
            pushGlassWall(-7.2, -9.2, -7.2, -2.6, 1.85, "rgba(251,191,36,0.12)", "#fbbf24");
          }

          const roomMachines = snapshot.machines.filter((m) => m.room_type === zb.key);
          const availCnt = roomMachines.filter((m) => m.status === "AVAILABLE").length;
          const resCnt = roomMachines.filter((m) => m.status === "RESERVED").length;
          const sub =
            resCnt > 0
              ? `${availCnt} trống · ${resCnt} giữ chỗ · ${roomMachines.length} máy`
              : `${availCnt}/${roomMachines.length} máy sẵn sàng`;
          pushFloorLabel(zb.x, zb.elev + 2.25, zb.z - hz + 0.5, pal.label, sub, pal.accent);
        }

        // Render every 3D workstation (desk + PC tower + glowing monitor + ergonomic chair)
        for (const st of placements) {
          const { machine, x, z, facing } = st;
          const isSelected = selection?.kind === "machine" && selection.machineId === machine.machine_id;
          const baseElev =
            machine.room_type === "SUPER_VIP"
              ? 0.14
              : machine.room_type === "COUPLE"
                ? 0.10
                : machine.room_type === "VIP"
                  ? 0.06
                  : 0.04;
          const lowTime =
            Boolean(machine.active_session) &&
            Number((machine.active_session as Record<string, unknown>).estimated_remaining_minutes ?? 99) < 15;
          const sc = statusScreenColors(machine.status, pulse, lowTime);
          const dir = facing === 0 ? 1 : -1; // +1 faces +Z, -1 faces -Z
          const deskW = machine.room_type === "SUPER_VIP" ? 2.5 : machine.room_type === "COUPLE" ? 2.1 : 1.75;
          const deskD = 0.95;

          // Selection floor halo
          if (isSelected) {
            pushQuad(
              [
                { x: x - deskW / 2 - 0.35, y: baseElev + 0.03, z: z - 1.15 },
                { x: x + deskW / 2 + 0.35, y: baseElev + 0.03, z: z - 1.15 },
                { x: x + deskW / 2 + 0.35, y: baseElev + 0.03, z: z + 1.15 },
                { x: x - deskW / 2 - 0.35, y: baseElev + 0.03, z: z + 1.15 },
              ],
              "rgba(34,211,238,0.22)",
              "#22d3ee",
              2.2,
              -2,
            );
          }

          // Desk legs & matte carbon tabletop
          const deskPts = pushBox(x, baseElev, z, deskW, 0.72, deskD, {
            top: isSelected ? "#1f324d" : "#182336",
            front: "#0e1624",
            side: "#111b2c",
            stroke: isSelected ? "#22d3ee" : st.accentSoft,
          });

          // PC Tower chassis on desk corner
          pushBox(x + deskW / 2 - 0.24, baseElev + 0.72, z - dir * 0.12, 0.32, 0.56, 0.52, {
            top: "#1e293b",
            front: "#0f172a",
            side: "#162033",
            stroke: sc.rim,
          });

          // Widescreen 3D Gaming Monitor with live luminous screen
          const monW = machine.room_type === "SUPER_VIP" ? 1.18 : 0.92;
          const monPts = pushBox(
            x - 0.14,
            baseElev + 0.78,
            z - dir * 0.16,
            monW,
            0.56,
            0.12,
            {
              top: "#0b1220",
              front: sc.screen,
              side: "#111827",
              stroke: sc.rim,
            },
            0.05,
          );

          // Ergonomic 3D Gaming Chair (seat + high backrest)
          const chairZ = z + dir * 0.88;
          pushBox(x - 0.1, baseElev, chairZ, 0.68, 0.42, 0.64, {
            top: "#1e293b",
            front: "#0f172a",
            side: "#162033",
            stroke: "rgba(148,163,184,0.25)",
          });
          pushBox(x - 0.1, baseElev + 0.42, chairZ + dir * 0.24, 0.62, 0.78, 0.16, {
            top: st.accent,
            front: "#182234",
            side: "#111827",
            stroke: st.accentSoft,
          });

          // Crisp architectural station badge & POS delivery dot
          const labelPt = proj(x - 0.1, baseElev + 1.56, z - dir * 0.1);
          drawQueue.push({
            depth: labelPt.depth + 0.45,
            draw: (c) => {
              c.save();
              c.font = "700 10px 'JetBrains Mono', monospace";
              const tag = machine.machine_code;
              const tw = c.measureText(tag).width + 12;
              c.fillStyle = isSelected ? "#0891b2" : "rgba(9,15,29,0.9)";
              c.strokeStyle = isSelected ? "#67e8f9" : sc.rim;
              c.lineWidth = isSelected ? 1.6 : 1;
              c.beginPath();
              c.roundRect(labelPt.x - tw / 2, labelPt.y - 9, tw, 17, 5);
              c.fill();
              c.stroke();

              c.fillStyle = "#f8fafc";
              c.textAlign = "center";
              c.fillText(tag, labelPt.x, labelPt.y + 3);

              // Live POS kitchen delivery marker (Staff/Kitchen/Manager/Director only)
              if (machine.active_pos_orders > 0) {
                c.fillStyle = "#fb923c";
                c.beginPath();
                c.arc(labelPt.x + tw / 2 + 4, labelPt.y - 6, 5.5, 0, Math.PI * 2);
                c.fill();
                c.fillStyle = "#090d16";
                c.font = "800 8px 'JetBrains Mono', monospace";
                c.fillText(String(machine.active_pos_orders), labelPt.x + tw / 2 + 4, labelPt.y - 3);
              }
              c.restore();
            },
          });

          // Compute exact screen-space hit region for clicking/hovering
          const all = [...deskPts, ...monPts];
          const minX = Math.min(...all.map((q) => q.x)) - 6;
          const maxX = Math.max(...all.map((q) => q.x)) + 6;
          const minY = Math.min(...all.map((q) => q.y)) - 14;
          const maxY = Math.max(...all.map((q) => q.y)) + 8;
          const avgD = all.reduce((a, q) => a + q.depth, 0) / all.length;
          hits.push({
            selection: { kind: "machine", machineId: machine.machine_id },
            label: `${machine.machine_code} · ${ZONE_PALETTE[machine.room_type]?.label ?? machine.room_type}`,
            sublabel: `${sc.label} · ${Math.round(machine.hourly_rate / 1000)}k/h${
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
        const kx = 7.2;
        const kz = -12.6;
        const pal = ZONE_PALETTE.KITCHEN;
        const isSel = selection?.kind === "room" && selection.room === "KITCHEN";
        const kPts = pushBox(
          kx,
          0,
          kz,
          12.2,
          0.12,
          4.4,
          {
            top: isSel ? "#2c2015" : pal.floor,
            front: pal.wall,
            side: pal.wall,
            stroke: isSel ? "#fb923c" : pal.accentSoft,
          },
          -19,
        );
        pushGlassWall(kx - 6.1, kz - 2.2, kx + 6.1, kz - 2.2, 2.0, pal.glass, pal.accent);
        pushGlassWall(kx + 6.1, kz - 2.2, kx + 6.1, kz + 2.2, 2.0, pal.glass, pal.accent);

        // Stainless steel commercial prep island & beverage counter
        pushBox(kx - 1.6, 0.12, kz - 0.5, 5.2, 0.92, 1.35, {
          top: "#94a3b8",
          front: "#475569",
          side: "#64748b",
          stroke: "rgba(248,250,252,0.35)",
        });
        // Beverage / espresso station
        pushBox(kx + 3.4, 0.12, kz - 0.6, 2.8, 1.05, 1.2, {
          top: "#334155",
          front: "#1e293b",
          side: "#273549",
          stroke: "#fb923c",
        });
        // Wall-mounted KDS display screen
        pushBox(kx - 1.6, 1.15, kz - 1.85, 2.4, 0.85, 0.14, {
          top: "#0f172a",
          front: "#fb923c",
          side: "#1e293b",
          stroke: "#fdba74",
        });

        const openOrders = snapshot.back_of_house.kitchen?.open_orders ?? 0;
        pushFloorLabel(
          kx,
          2.35,
          kz - 1.2,
          "PHÒNG BẾP · KDS",
          openOrders > 0 ? `${openOrders} đơn đang chế biến / giao` : "Sẵn sàng nhận đơn POS",
          pal.accent,
        );

        hits.push({
          selection: { kind: "room", room: "KITCHEN" },
          label: "Phòng Bếp & Quầy Pha Chế (KDS)",
          sublabel: openOrders > 0 ? `${openOrders} đơn POS đang xử lý` : "Trạng thái sẵn sàng",
          depth: kPts.reduce((a, q) => a + q.depth, 0) / kPts.length + 0.2,
          minX: Math.min(...kPts.map((q) => q.x)),
          maxX: Math.max(...kPts.map((q) => q.x)),
          minY: Math.min(...kPts.map((q) => q.y)) - 34,
          maxY: Math.max(...kPts.map((q) => q.y)),
        });
      }

      if (showInventory) {
        const ix = -7.2;
        const iz = -12.6;
        const pal = ZONE_PALETTE.INVENTORY;
        const isSel = selection?.kind === "room" && selection.room === "INVENTORY";
        const lowCount = snapshot.back_of_house.inventory?.low_stock_count ?? 0;
        const roomAccent = lowCount > 0 ? "#f59e0b" : pal.accent;

        const iPts = pushBox(
          ix,
          0,
          iz,
          12.2,
          0.12,
          4.4,
          {
            top: isSel ? "#1f2938" : pal.floor,
            front: pal.wall,
            side: pal.wall,
            stroke: isSel ? "#38bdf8" : roomAccent,
          },
          -19,
        );
        pushGlassWall(ix - 6.1, iz - 2.2, ix + 6.1, iz - 2.2, 2.0, pal.glass, roomAccent);
        pushGlassWall(ix - 6.1, iz - 2.2, ix - 6.1, iz + 2.2, 2.0, pal.glass, roomAccent);

        // Three industrial multi-tier shelving racks with aligned crates
        for (const rx of [-10.8, -7.8, -4.8]) {
          pushBox(rx, 0.12, iz - 0.6, 1.85, 1.75, 1.05, {
            top: "#475569",
            front: "#1e293b",
            side: "#334155",
            stroke: "rgba(148,163,184,0.45)",
          });
          // Supply crates on top shelf
          pushBox(rx - 0.42, 1.87, iz - 0.6, 0.65, 0.36, 0.72, {
            top: "#64748b",
            front: "#334155",
            side: "#475569",
          });
          pushBox(rx + 0.42, 1.87, iz - 0.6, 0.65, 0.36, 0.72, {
            top: lowCount > 0 ? "#f59e0b" : "#475569",
            front: "#334155",
            side: "#475569",
          });
        }
        // Stainless cold-storage freezer unit
        pushBox(-2.2, 0.12, iz - 0.6, 1.5, 1.95, 1.25, {
          top: "#cbd5e1",
          front: "#94a3b8",
          side: "#64748b",
          stroke: "rgba(255,255,255,0.4)",
        });

        const skuCount = snapshot.back_of_house.inventory?.total_ingredients ?? 0;
        pushFloorLabel(
          ix,
          2.45,
          iz - 1.2,
          "PHÒNG KHO NGUYÊN LIỆU",
          lowCount > 0 ? `Cảnh báo ${lowCount} mặt hàng sắp hết` : `${skuCount} mặt hàng an toàn`,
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
      // 4. Reception / Cashier Counter (Staff, Manager, Director)
      // ---------------------------------------------------------------------
      if (showReception) {
        const rx = 0;
        const rz = 11.2;
        const rPts = pushBox(rx, 0, rz, 6.4, 1.02, 1.35, {
          top: "#1e293b",
          front: "#0f172a",
          side: "#172033",
          stroke: "#38bdf8",
        });
        pushBox(-1.4, 1.02, rz - 0.1, 0.85, 0.45, 0.12, {
          top: "#0f172a",
          front: "#22d3ee",
          side: "#1e293b",
        });
        pushBox(1.4, 1.02, rz - 0.1, 0.85, 0.45, 0.12, {
          top: "#0f172a",
          front: "#22d3ee",
          side: "#1e293b",
        });
        pushFloorLabel(rx, 1.85, rz, "QUẦY LỄ TÂN & THU NGÂN", "Check-in · Nạp ví · VietQR", "#38bdf8");
        hits.push({
          selection: { kind: "room", room: "RECEPTION" },
          label: "Quầy Lễ Tân & Thu Ngân",
          sublabel: "Check-in khách đặt chỗ & quản lý ca",
          depth: rPts.reduce((a, q) => a + q.depth, 0) / rPts.length + 0.2,
          minX: Math.min(...rPts.map((q) => q.x)),
          maxX: Math.max(...rPts.map((q) => q.x)),
          minY: Math.min(...rPts.map((q) => q.y)) - 22,
          maxY: Math.max(...rPts.map((q) => q.y)),
        });
      }

      // Painter's Algorithm sort (far to near)
      drawQueue.sort((a, b) => a.depth - b.depth);
      for (const item of drawQueue) item.draw(ctx);
      ctx.restore();

      // Store hit regions sorted front-to-back for pixel-accurate picking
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
        targetCamRef.current.panX = Math.max(-14, Math.min(14, targetCamRef.current.panX - dx * 0.035));
        targetCamRef.current.panZ = Math.max(-16, Math.min(14, targetCamRef.current.panZ - dy * 0.035));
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

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const factor = e.deltaY > 0 ? 0.92 : 1.09;
      targetCamRef.current.zoom = Math.max(0.62, Math.min(2.05, targetCamRef.current.zoom * factor));
    };
    canvas.addEventListener("wheel", onNativeWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onNativeWheel);
  }, []);

  const presetButtons = useMemo(() => {
    const list: { key: string; label: string }[] = [
      { key: "OVERVIEW", label: "Toàn cảnh 3D" },
      { key: "TOP", label: "Mặt bằng trên cao" },
    ];
    if (showMachines) {
      list.push(
        { key: "STANDARD", label: "Tiêu Chuẩn" },
        { key: "VIP", label: "Phòng VIP" },
        { key: "COUPLE", label: "Phòng Couple" },
        { key: "SUPER_VIP", label: "Super VIP" },
      );
    }
    if (showKitchen) list.push({ key: "KITCHEN", label: "Phòng Bếp" });
    if (showInventory) list.push({ key: "INVENTORY", label: "Phòng Kho" });
    return list;
  }, [showInventory, showKitchen, showMachines]);

  return (
    <div className="relative overflow-hidden rounded-3xl border border-cyan-500/25 bg-[#070d1a] shadow-2xl">
      {/* Top Floating Architectural Camera Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#0b1324]/90 px-4 py-2.5 backdrop-blur-md">
        <div className="flex flex-wrap items-center gap-1.5">
          {presetButtons.map((btn) => (
            <button
              key={btn.key}
              type="button"
              onClick={() => flyToPreset(btn.key)}
              className={cn(
                "rounded-lg px-2.5 py-1 text-xs font-semibold transition cursor-pointer",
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
              targetCamRef.current.zoom = Math.min(2.05, targetCamRef.current.zoom * 1.15);
            }}
            className="rounded-lg border border-white/10 bg-white/[0.04] p-1.5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Thu nhỏ"
            onClick={() => {
              targetCamRef.current.zoom = Math.max(0.62, targetCamRef.current.zoom * 0.86);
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
          compact ? "h-[380px] sm:h-[430px]" : "h-[460px] sm:h-[540px]",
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
            style={{ left: Math.min(hovered.x + 14, 380), top: Math.max(12, hovered.y - 46) }}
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
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-emerald-400 shadow-[0_0_8px_#34d399]" />
                  Sẵn sàng
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-cyan-400 shadow-[0_0_8px_#22d3ee]" />
                  Đang chơi
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-purple-400 shadow-[0_0_8px_#c084fc]" />
                  Đã giữ chỗ
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-sm bg-amber-400" />
                  Bảo trì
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
          <div className="hidden items-center gap-3 font-mono text-[10.5px] text-slate-400 md:flex">
            <span className="inline-flex items-center gap-1">
              <Compass className="h-3.5 w-3.5 text-cyan-400" /> Kéo để xoay 360°
            </span>
            <span className="inline-flex items-center gap-1">
              <Maximize2 className="h-3 w-3 text-cyan-400" /> Cuộn để phóng to
            </span>
            <span className="inline-flex items-center gap-1">
              <Layers className="h-3 w-3 text-cyan-400" /> Nhấn máy / phòng để thao tác
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
