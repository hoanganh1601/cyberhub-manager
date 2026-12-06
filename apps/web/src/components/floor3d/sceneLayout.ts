import type { Floor3DMachine } from "@cyberhub/api-contract";

export type Floor3DSelection =
  | { kind: "machine"; machineId: number }
  | { kind: "room"; room: "KITCHEN" | "INVENTORY" | "RECEPTION" };

export type StationStyle =
  | "STANDARD"
  | "FPS_PRO"
  | "VIP"
  | "COUPLE"
  | "SUPER_VIP"
  | "ESPORT_STAGE"
  | "STREAMER";

export interface StationPlacement {
  machine: Floor3DMachine;
  x: number;
  z: number;
  /** Y rotation in radians: 0 = monitor faces +Z (chair at +Z), Math.PI = faces -Z (chair at -Z) */
  rotY: number;
  elev: number;
  deskW: number;
  accentHex: number;
  accentCss: string;
  style: StationStyle;
}

export interface CameraPreset {
  pos: [number, number, number];
  target: [number, number, number];
}

export interface RoomSignpost {
  id: string;
  preset: string;
  title: string;
  subtitle: string;
  accentCss: string;
  pos: [number, number, number];
  clickableRoom?: "KITCHEN" | "INVENTORY" | "RECEPTION";
}

export const STATUS_VISUALS: Record<
  string,
  { colorHex: number; colorCss: string; bgCss: string; label: string; badgeCode: string }
> = {
  AVAILABLE: {
    colorHex: 0x10b981,
    colorCss: "#34d399",
    bgCss: "rgba(16, 185, 129, 0.22)",
    label: "Sẵn sàng",
    badgeCode: "READY",
  },
  IN_USE: {
    colorHex: 0x06b6d4,
    colorCss: "#22d3ee",
    bgCss: "rgba(6, 182, 212, 0.24)",
    label: "Đang chơi",
    badgeCode: "LIVE",
  },
  LOW_TIME: {
    colorHex: 0xf43f5e,
    colorCss: "#fb7185",
    bgCss: "rgba(244, 63, 94, 0.28)",
    label: "Sắp hết giờ",
    badgeCode: "<15M",
  },
  RESERVED: {
    colorHex: 0xa855f7,
    colorCss: "#c084fc",
    bgCss: "rgba(168, 85, 247, 0.26)",
    label: "Đã giữ chỗ",
    badgeCode: "HOLD",
  },
  MAINTENANCE: {
    colorHex: 0xf59e0b,
    colorCss: "#fbbf24",
    bgCss: "rgba(245, 158, 11, 0.24)",
    label: "Bảo trì",
    badgeCode: "MAINT",
  },
};

export function resolveVisualStatus(machine: Floor3DMachine): keyof typeof STATUS_VISUALS {
  if (machine.status === "IN_USE") {
    const rem = Number(
      (machine.active_session as Record<string, unknown> | null)?.estimated_remaining_minutes ?? 99,
    );
    return rem < 15 ? "LOW_TIME" : "IN_USE";
  }
  if (machine.status === "RESERVED") return "RESERVED";
  if (machine.status === "MAINTENANCE") return "MAINTENANCE";
  return "AVAILABLE";
}

function sortByCode(list: Floor3DMachine[]): Floor3DMachine[] {
  return [...list].sort((a, b) =>
    a.machine_code.localeCompare(b.machine_code, undefined, { numeric: true }),
  );
}

/**
 * Computes spacious, zero-overlap 3D architectural coordinates (in meters)
 * for up to 44+ workstations across all 10 specialty sub-zones.
 *
 * Grand complex footprint:
 *   X in [-23, +23] (46m wide)
 *   Z in [-15, +14] (gaming hall) + [-21, -15.5] (RBAC back-of-house) + [+15, +18] (reception)
 */
export function computeStationPlacements(machines: Floor3DMachine[]): StationPlacement[] {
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
  const stdCols = [-20.4, -15.4, -10.4, -5.4];

  // 1A. STANDARD_A (South-West Island 1: 2 back-to-back rows of 4)
  sortByCode(stdA).forEach((m, idx) => {
    const row = Math.floor(idx / 4);
    const col = idx % 4;
    const isNorthRow = row % 2 === 0;
    placements.push({
      machine: m,
      x: stdCols[col] ?? -20.4 + col * 5.0,
      z: (isNorthRow ? 3.85 : 5.45) + Math.floor(row / 2) * 1.4,
      rotY: isNorthRow ? Math.PI : 0,
      elev: 0.08,
      deskW: 2.1,
      accentHex: 0x38bdf8,
      accentCss: "#38bdf8",
      style: "STANDARD",
    });
  });

  // 1B. FPS_PRO 240Hz (South-West Island 2: 2 back-to-back rows of 4)
  sortByCode(fpsPro).forEach((m, idx) => {
    const row = Math.floor(idx / 4);
    const col = idx % 4;
    const isNorthRow = row % 2 === 0;
    placements.push({
      machine: m,
      x: stdCols[col] ?? -20.4 + col * 5.0,
      z: (isNorthRow ? 9.75 : 11.35) + Math.floor(row / 2) * 1.4,
      rotY: isNorthRow ? Math.PI : 0,
      elev: 0.1,
      deskW: 2.1,
      accentHex: 0x818cf8,
      accentCss: "#818cf8",
      style: "FPS_PRO",
    });
  });

  // 2. VIP SUITES (South-East: 3 glass-walled 4-seat executive suites)
  const vipCols = [5.4, 10.4, 15.4, 20.4];
  const vipSuites: { list: Floor3DMachine[]; z: number; hex: number; css: string }[] = [
    { list: sortByCode(vipA), z: 3.7, hex: 0x22d3ee, css: "#22d3ee" },
    { list: sortByCode(vipOled), z: 7.55, hex: 0x2dd4bf, css: "#2dd4bf" },
    { list: sortByCode(vipScrim), z: 11.4, hex: 0x34d399, css: "#34d399" },
  ];
  for (const suite of vipSuites) {
    suite.list.forEach((m, idx) => {
      const col = idx % 4;
      const extraRow = Math.floor(idx / 4);
      placements.push({
        machine: m,
        x: vipCols[col] ?? 5.4 + col * 5.0,
        z: suite.z + extraRow * 1.5,
        rotY: 0,
        elev: 0.12,
        deskW: 2.25,
        accentHex: suite.hex,
        accentCss: suite.css,
        style: "VIP",
      });
    });
  }

  // 3A. STREAMER PRO STUDIOS (North-West Corner: 2 private RTX 5090 studios)
  const studioXs = [-22.6, -19.2];
  sortByCode(streamerStudio).forEach((m, idx) => {
    placements.push({
      machine: m,
      x: studioXs[idx % 2] ?? -20.9,
      z: -10.8 + Math.floor(idx / 2) * 2.4,
      rotY: 0,
      elev: 0.24,
      deskW: 2.45,
      accentHex: 0xc084fc,
      accentCss: "#c084fc",
      style: "STREAMER",
    });
  });

  // 3B. SUPER VIP EXECUTIVE SUITES (South-West of NW Wing: 2 private suites)
  sortByCode(svipSuite).forEach((m, idx) => {
    placements.push({
      machine: m,
      x: studioXs[idx % 2] ?? -20.9,
      z: -4.9 + Math.floor(idx / 2) * 2.4,
      rotY: 0,
      elev: 0.22,
      deskW: 2.4,
      accentHex: 0xfbbf24,
      accentCss: "#fbbf24",
      style: "SUPER_VIP",
    });
  });

  // 3C. ESPORT TOURNAMENT STAGE 5v5 (True FACE-TO-FACE soundproof booths separated by central glass at z=-7.8!)
  // Team Gold (North Booth, z=-9.6, rotY=Math.PI): players sit at z=-10.6 looking SOUTH (+Z) at Team Cyan
  // Team Cyan (South Booth, z=-6.0, rotY=0): players sit at z=-5.0 looking NORTH (-Z) at Team Gold
  const stageCols = [-14.3, -11.85, -9.4, -6.95, -4.5];
  sortByCode(esportStage).forEach((m, idx) => {
    const isTeamCyan = idx >= 5;
    const col = idx % 5;
    placements.push({
      machine: m,
      x: stageCols[col] ?? -9.4,
      z: isTeamCyan ? -6.0 : -9.6,
      rotY: isTeamCyan ? 0 : Math.PI,
      elev: 0.42,
      deskW: 1.95,
      accentHex: isTeamCyan ? 0x22d3ee : 0xf59e0b,
      accentCss: isTeamCyan ? "#22d3ee" : "#f59e0b",
      style: "ESPORT_STAGE",
    });
  });

  // 4. COUPLE PRIVATE CABINS 1-3 (North-East Wing: 3 spacious frosted-glass twin cabins)
  const sortedCouple = sortByCode(coupleAll);
  const cabinCenters = [6.0, 13.0, 20.0];
  sortedCouple.forEach((m, idx) => {
    const cabinIdx = Math.floor(idx / 2);
    const side = idx % 2 === 0 ? -1.4 : 1.4;
    const center = cabinCenters[cabinIdx % 3] ?? 13.0;
    const isLux = m.sub_zone === "COUPLE_LUX";
    placements.push({
      machine: m,
      x: center + side,
      z: -6.2 + Math.floor(cabinIdx / 3) * 2.4,
      rotY: 0,
      elev: 0.16,
      deskW: 2.2,
      accentHex: isLux ? 0xe879f9 : 0xf472b6,
      accentCss: isLux ? "#e879f9" : "#f472b6",
      style: "COUPLE",
    });
  });

  return placements;
}

export function getCameraPresets(opts: {
  inventoryOnly: boolean;
  hasBackOfHouse: boolean;
}): Record<string, CameraPreset> {
  const overview: CameraPreset = opts.inventoryOnly
    ? { pos: [0, 16.5, -3.0], target: [0, 0.8, -17.8] }
    : opts.hasBackOfHouse
      ? { pos: [-11.5, 32.0, 40.0], target: [0, 0.5, -1.8] }
      : { pos: [-10.0, 28.5, 35.5], target: [0, 0.5, -0.4] };

  return {
    OVERVIEW: overview,
    TOP: {
      pos: [0, opts.inventoryOnly ? 24 : opts.hasBackOfHouse ? 53 : 46, opts.inventoryOnly ? -17.5 : 0.1],
      target: [0, 0, opts.inventoryOnly ? -17.8 : opts.hasBackOfHouse ? -1.6 : -0.4],
    },
    STANDARD: { pos: [-21.5, 12.2, 17.5], target: [-12.9, 0.8, 6.2] },
    FPS_PRO: { pos: [-20.5, 9.8, 20.5], target: [-12.9, 0.8, 10.6] },
    VIP: { pos: [23.5, 12.2, 18.5], target: [12.9, 0.9, 7.6] },
    COUPLE: { pos: [22.5, 11.2, 4.5], target: [13.0, 0.9, -7.8] },
    SUPER_VIP: { pos: [-28.0, 9.2, 3.2], target: [-20.9, 1.0, -5.2] },
    ESPORT_STAGE: { pos: [-17.4, 9.4, 4.4], target: [-9.4, 1.3, -7.8] },
    STREAMER_STUDIO: { pos: [-27.5, 7.8, -3.5], target: [-20.9, 1.1, -10.8] },
    KITCHEN: { pos: [21.5, 10.8, -7.0], target: [12.9, 1.0, -17.8] },
    INVENTORY: { pos: [-21.5, 10.8, -7.0], target: [-12.9, 1.0, -17.8] },
    RECEPTION: { pos: [0, 8.5, 25.0], target: [0, 1.0, 16.2] },
  };
}
