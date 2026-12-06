import * as THREE from "three";
import { STATUS_VISUALS, type StationPlacement } from "./sceneLayout";

export interface SharedRigResources {
  // Shared geometries for high-FPS instancing of 44+ sculpted rigs
  legGeo: THREE.BoxGeometry;
  padGeo: THREE.BoxGeometry;
  kbGeo: THREE.BoxGeometry;
  kbGlowGeo: THREE.BoxGeometry;
  mouseGeo: THREE.BoxGeometry;
  standBaseGeo: THREE.BoxGeometry;
  standNeckGeo: THREE.BoxGeometry;
  towerGeo: THREE.BoxGeometry;
  fanRingGeo: THREE.TorusGeometry;
  chairStemGeo: THREE.CylinderGeometry;
  chairSpokeGeo: THREE.BoxGeometry;
  chairSeatGeo: THREE.BoxGeometry;
  chairBackGeo: THREE.BoxGeometry;
  chairHeadGeo: THREE.BoxGeometry;
  chairArmGeo: THREE.BoxGeometry;
  // Shared PBR materials
  darkSteelMat: THREE.MeshStandardMaterial;
  chromeMat: THREE.MeshStandardMaterial;
  carbonDeskMat: THREE.MeshStandardMaterial;
  walnutDeskMat: THREE.MeshStandardMaterial;
  mousepadMat: THREE.MeshStandardMaterial;
  kbBodyMat: THREE.MeshStandardMaterial;
  bezelMat: THREE.MeshStandardMaterial;
  towerChassisMat: THREE.MeshStandardMaterial;
  chairLeatherMat: THREE.MeshStandardMaterial;
  // Texture cache keyed by `${code}|${visualStatus}`
  screenTextures: Map<string, THREE.CanvasTexture>;
  // Disposable extra resources
  disposables: { dispose: () => void }[];
}

export interface StationRigHandle {
  machineId: number;
  group: THREE.Group;
  screenMat: THREE.MeshStandardMaterial;
  rgbMat: THREE.MeshStandardMaterial;
  selectionHalo: THREE.Mesh;
  hitMesh: THREE.Mesh;
  labelAnchor: THREE.Vector3;
  lastStatusKey: string;
}

export function createBasaltFloorTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#0b1322";
    ctx.fillRect(0, 0, 512, 512);

    // Subtle brushed architectural basalt tiles (4x4 per repeat)
    const step = 128;
    for (let gx = 0; gx < 4; gx++) {
      for (let gy = 0; gy < 4; gy++) {
        const shade = (gx + gy) % 2 === 0 ? "#0e1729" : "#0c1424";
        ctx.fillStyle = shade;
        ctx.fillRect(gx * step + 2, gy * step + 2, step - 4, step - 4);
      }
    }
    ctx.strokeStyle = "rgba(148, 163, 184, 0.14)";
    ctx.lineWidth = 2;
    for (let i = 0; i <= 512; i += step) {
      ctx.beginPath();
      ctx.moveTo(i, 0);
      ctx.lineTo(i, 512);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, i);
      ctx.lineTo(512, i);
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(12, 10);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createScreenTexture(
  cache: Map<string, THREE.CanvasTexture>,
  code: string,
  visualStatus: keyof typeof STATUS_VISUALS,
): THREE.CanvasTexture {
  const key = `${code}|${visualStatus}`;
  const existing = cache.get(key);
  if (existing) return existing;

  const vis = STATUS_VISUALS[visualStatus] ?? STATUS_VISUALS.AVAILABLE;
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 144;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createLinearGradient(0, 0, 256, 144);
    grad.addColorStop(0, "#07101f");
    grad.addColorStop(1, "#0f1e36");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 144);

    // Glowing architectural top header bar
    ctx.fillStyle = vis.colorCss;
    ctx.fillRect(0, 0, 256, 14);

    // Subtle cyber HUD grid lines
    ctx.strokeStyle = "rgba(255,255,255,0.06)";
    ctx.lineWidth = 1;
    for (let x = 24; x < 256; x += 32) {
      ctx.beginPath();
      ctx.moveTo(x, 16);
      ctx.lineTo(x, 144);
      ctx.stroke();
    }
    for (let y = 36; y < 144; y += 28) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(256, y);
      ctx.stroke();
    }

    // Crisp luminous status glow ring in background
    const rad = ctx.createRadialGradient(128, 76, 8, 128, 76, 82);
    rad.addColorStop(0, vis.bgCss);
    rad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = rad;
    ctx.fillRect(0, 14, 256, 130);

    // Bold Machine Code right on the monitor screen
    ctx.fillStyle = "#f8fafc";
    ctx.font = "800 44px 'JetBrains Mono', monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(code, 128, 74);

    // Live Status Pill
    ctx.fillStyle = vis.colorCss;
    ctx.font = "700 18px 'JetBrains Mono', monospace";
    ctx.fillText(vis.badgeCode, 128, 118);

    // Screen rim
    ctx.strokeStyle = vis.colorCss;
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, 252, 140);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  cache.set(key, tex);
  return tex;
}

export function createSharedRigResources(): SharedRigResources {
  return {
    legGeo: new THREE.BoxGeometry(0.08, 0.74, 0.08),
    padGeo: new THREE.BoxGeometry(1.1, 0.014, 0.44),
    kbGeo: new THREE.BoxGeometry(0.46, 0.028, 0.16),
    kbGlowGeo: new THREE.BoxGeometry(0.47, 0.012, 0.17),
    mouseGeo: new THREE.BoxGeometry(0.08, 0.032, 0.13),
    standBaseGeo: new THREE.BoxGeometry(0.32, 0.025, 0.22),
    standNeckGeo: new THREE.BoxGeometry(0.06, 0.34, 0.05),
    towerGeo: new THREE.BoxGeometry(0.28, 0.56, 0.52),
    fanRingGeo: new THREE.TorusGeometry(0.055, 0.012, 8, 18),
    chairStemGeo: new THREE.CylinderGeometry(0.04, 0.045, 0.38, 10),
    chairSpokeGeo: new THREE.BoxGeometry(0.56, 0.04, 0.055),
    chairSeatGeo: new THREE.BoxGeometry(0.58, 0.1, 0.54),
    chairBackGeo: new THREE.BoxGeometry(0.54, 0.82, 0.1),
    chairHeadGeo: new THREE.BoxGeometry(0.3, 0.14, 0.09),
    chairArmGeo: new THREE.BoxGeometry(0.07, 0.22, 0.34),

    darkSteelMat: new THREE.MeshStandardMaterial({ color: 0x162032, roughness: 0.48, metalness: 0.65 }),
    chromeMat: new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.25, metalness: 0.85 }),
    carbonDeskMat: new THREE.MeshStandardMaterial({ color: 0x1a263b, roughness: 0.38, metalness: 0.28 }),
    walnutDeskMat: new THREE.MeshStandardMaterial({ color: 0x3b261c, roughness: 0.46, metalness: 0.14 }),
    mousepadMat: new THREE.MeshStandardMaterial({ color: 0x0b101b, roughness: 0.9, metalness: 0.05 }),
    kbBodyMat: new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.5, metalness: 0.3 }),
    bezelMat: new THREE.MeshStandardMaterial({ color: 0x0a0f1a, roughness: 0.32, metalness: 0.45 }),
    towerChassisMat: new THREE.MeshStandardMaterial({ color: 0x111a2b, roughness: 0.28, metalness: 0.58 }),
    chairLeatherMat: new THREE.MeshStandardMaterial({ color: 0x141c2c, roughness: 0.62, metalness: 0.12 }),

    screenTextures: new Map(),
    disposables: [],
  };
}

export function disposeSharedRigResources(res: SharedRigResources): void {
  res.legGeo.dispose();
  res.padGeo.dispose();
  res.kbGeo.dispose();
  res.kbGlowGeo.dispose();
  res.mouseGeo.dispose();
  res.standBaseGeo.dispose();
  res.standNeckGeo.dispose();
  res.towerGeo.dispose();
  res.fanRingGeo.dispose();
  res.chairStemGeo.dispose();
  res.chairSpokeGeo.dispose();
  res.chairSeatGeo.dispose();
  res.chairBackGeo.dispose();
  res.chairHeadGeo.dispose();
  res.chairArmGeo.dispose();
  res.darkSteelMat.dispose();
  res.chromeMat.dispose();
  res.carbonDeskMat.dispose();
  res.walnutDeskMat.dispose();
  res.mousepadMat.dispose();
  res.kbBodyMat.dispose();
  res.bezelMat.dispose();
  res.towerChassisMat.dispose();
  res.chairLeatherMat.dispose();
  res.screenTextures.forEach((t) => t.dispose());
  res.disposables.forEach((d) => d.dispose());
}

/**
 * Builds a realistic, high-clarity sculpted 3D gaming workstation rig
 * (desk + XL pad + RGB keyboard/mouse + glowing monitor(s) + glass PC tower with RGB fans + ergonomic gaming chair).
 */
export function buildWorkstationRig(
  placement: StationPlacement,
  visualStatus: keyof typeof STATUS_VISUALS,
  isSelected: boolean,
  res: SharedRigResources,
): StationRigHandle {
  const { machine, x, z, rotY, elev, deskW, accentHex, style } = placement;
  const vis = STATUS_VISUALS[visualStatus] ?? STATUS_VISUALS.AVAILABLE;

  const group = new THREE.Group();
  group.position.set(x, elev, z);
  group.rotation.y = rotY;

  const deskD = style === "STREAMER" || style === "SUPER_VIP" ? 1.02 : 0.9;
  const deskH = 0.76;

  // 1. Matte Carbon / Walnut Tabletop + Steel Legs + LED Front Trim
  const topGeo = new THREE.BoxGeometry(deskW, 0.06, deskD);
  res.disposables.push(topGeo);
  const topMesh = new THREE.Mesh(
    topGeo,
    style === "STREAMER" || style === "SUPER_VIP" ? res.walnutDeskMat : res.carbonDeskMat,
  );
  topMesh.position.set(0, deskH, 0);
  topMesh.castShadow = true;
  topMesh.receiveShadow = true;
  group.add(topMesh);

  // Accent LED edge trim along desk front/back
  const accentMat = new THREE.MeshStandardMaterial({
    color: accentHex,
    emissive: accentHex,
    emissiveIntensity: 0.7,
    roughness: 0.25,
  });
  res.disposables.push(accentMat);
  const trimGeo = new THREE.BoxGeometry(deskW - 0.04, 0.025, 0.03);
  res.disposables.push(trimGeo);
  const frontTrim = new THREE.Mesh(trimGeo, accentMat);
  frontTrim.position.set(0, deskH - 0.01, deskD / 2 + 0.005);
  group.add(frontTrim);

  // 4 Steel Desk Legs
  for (const lx of [-deskW / 2 + 0.1, deskW / 2 - 0.1]) {
    for (const lz of [-deskD / 2 + 0.1, deskD / 2 - 0.1]) {
      const leg = new THREE.Mesh(res.legGeo, res.darkSteelMat);
      leg.position.set(lx, deskH / 2, lz);
      leg.castShadow = true;
      group.add(leg);
    }
  }

  // 2. Live Status RGB Accent Material (PC fans + keyboard underglow)
  const rgbMat = new THREE.MeshStandardMaterial({
    color: vis.colorHex,
    emissive: vis.colorHex,
    emissiveIntensity: 1.35,
    roughness: 0.2,
  });
  res.disposables.push(rgbMat);

  // 3. XL Gaming Mousepad + Mechanical RGB Keyboard + Esports Mouse
  const pad = new THREE.Mesh(res.padGeo, res.mousepadMat);
  pad.position.set(-0.14, deskH + 0.037, 0.15);
  group.add(pad);

  const kbGlow = new THREE.Mesh(res.kbGlowGeo, rgbMat);
  kbGlow.position.set(-0.24, deskH + 0.045, 0.16);
  group.add(kbGlow);
  const kb = new THREE.Mesh(res.kbGeo, res.kbBodyMat);
  kb.position.set(-0.24, deskH + 0.056, 0.16);
  group.add(kb);

  const mouse = new THREE.Mesh(res.mouseGeo, res.kbBodyMat);
  mouse.position.set(0.18, deskH + 0.056, 0.17);
  group.add(mouse);

  // 4. Primary Gaming Monitor (Articulated Stand + Slim Bezel + Illuminated Live CanvasTexture Screen)
  const monW = style === "STREAMER" || style === "SUPER_VIP" ? 1.18 : style === "ESPORT_STAGE" ? 1.02 : 0.94;
  const monH = style === "STREAMER" ? 0.62 : 0.54;
  const monX = style === "STREAMER" ? -0.1 : -0.16;
  const monZ = -0.22;

  const base = new THREE.Mesh(res.standBaseGeo, res.darkSteelMat);
  base.position.set(monX, deskH + 0.042, monZ - 0.02);
  group.add(base);
  const neck = new THREE.Mesh(res.standNeckGeo, res.chromeMat);
  neck.position.set(monX, deskH + 0.22, monZ - 0.05);
  group.add(neck);

  const bezelGeo = new THREE.BoxGeometry(monW + 0.05, monH + 0.05, 0.045);
  res.disposables.push(bezelGeo);
  const bezel = new THREE.Mesh(bezelGeo, res.bezelMat);
  bezel.position.set(monX, deskH + 0.44, monZ);
  bezel.castShadow = true;
  group.add(bezel);

  const screenTex = createScreenTexture(res.screenTextures, machine.machine_code, visualStatus);
  const screenMat = new THREE.MeshStandardMaterial({
    map: screenTex,
    emissive: new THREE.Color(0xffffff),
    emissiveMap: screenTex,
    emissiveIntensity: 1.08,
    roughness: 0.16,
    metalness: 0.04,
  });
  res.disposables.push(screenMat);

  const screenGeo = new THREE.PlaneGeometry(monW, monH);
  res.disposables.push(screenGeo);
  const screen = new THREE.Mesh(screenGeo, screenMat);
  // Facing +Z (towards chair)
  screen.position.set(monX, deskH + 0.44, monZ + 0.025);
  group.add(screen);

  // Top & back luminous status lightbars so every PC status is unmistakably clear from top-down AND rear angles!
  const backBarGeo = new THREE.BoxGeometry(monW * 0.78, 0.045, 0.018);
  const topBarGeo = new THREE.BoxGeometry(monW * 0.9, 0.032, 0.055);
  res.disposables.push(backBarGeo, topBarGeo);
  const backBar = new THREE.Mesh(backBarGeo, rgbMat);
  backBar.position.set(monX, deskH + 0.46, monZ - 0.028);
  group.add(backBar);
  const topBar = new THREE.Mesh(topBarGeo, rgbMat);
  topBar.position.set(monX, deskH + 0.44 + monH / 2 + 0.035, monZ);
  group.add(topBar);

  // 5. Flagship Tempered-Glass PC Tower with 3 Glowing Front RGB Fans
  const towerX = deskW / 2 - 0.22;
  const towerZ = -0.14;
  const tower = new THREE.Mesh(res.towerGeo, res.towerChassisMat);
  tower.position.set(towerX, deskH + 0.31, towerZ);
  tower.castShadow = true;
  group.add(tower);

  for (const fy of [0.16, 0.31, 0.46]) {
    const fan = new THREE.Mesh(res.fanRingGeo, rgbMat);
    fan.position.set(towerX, deskH + fy, towerZ + 0.266);
    group.add(fan);
  }

  // 6. Streamer Studio Pro Extras: Vertical 27" Side Display + Warm Softbox Keylight + Broadcast Mic
  if (style === "STREAMER") {
    const sideBezelGeo = new THREE.BoxGeometry(0.42, 0.68, 0.04);
    const sideScreenGeo = new THREE.PlaneGeometry(0.38, 0.64);
    const keylightPoleGeo = new THREE.CylinderGeometry(0.02, 0.02, 1.25, 8);
    const keylightPanelGeo = new THREE.BoxGeometry(0.34, 0.24, 0.04);
    const keylightMat = new THREE.MeshStandardMaterial({
      color: 0xfef3c7,
      emissive: 0xfde68a,
      emissiveIntensity: 1.5,
      roughness: 0.2,
    });
    res.disposables.push(sideBezelGeo, sideScreenGeo, keylightPoleGeo, keylightPanelGeo, keylightMat);

    const sideGroup = new THREE.Group();
    sideGroup.position.set(-0.88, deskH + 0.46, -0.08);
    sideGroup.rotation.y = 0.42;
    sideGroup.add(new THREE.Mesh(sideBezelGeo, res.bezelMat));
    const sideScreen = new THREE.Mesh(sideScreenGeo, screenMat);
    sideScreen.position.z = 0.022;
    sideGroup.add(sideScreen);
    group.add(sideGroup);

    const pole = new THREE.Mesh(keylightPoleGeo, res.darkSteelMat);
    pole.position.set(-1.05, deskH + 0.64, -0.36);
    group.add(pole);
    const panel = new THREE.Mesh(keylightPanelGeo, keylightMat);
    panel.position.set(-1.02, deskH + 1.26, -0.32);
    panel.rotation.x = 0.28;
    panel.rotation.y = 0.35;
    group.add(panel);
  }

  // 7. Sculpted Ergonomic Pro Gaming Chair (5-star base + gas lift + contoured seat + racing backrest + headrest + armrests)
  const chairGroup = new THREE.Group();
  chairGroup.position.set(-0.12, 0, deskD / 2 + 0.56);

  // 5-spoke star wheelbase
  const spoke1 = new THREE.Mesh(res.chairSpokeGeo, res.darkSteelMat);
  spoke1.position.y = 0.05;
  chairGroup.add(spoke1);
  const spoke2 = new THREE.Mesh(res.chairSpokeGeo, res.darkSteelMat);
  spoke2.position.y = 0.05;
  spoke2.rotation.y = Math.PI / 3;
  chairGroup.add(spoke2);
  const spoke3 = new THREE.Mesh(res.chairSpokeGeo, res.darkSteelMat);
  spoke3.position.y = 0.05;
  spoke3.rotation.y = -Math.PI / 3;
  chairGroup.add(spoke3);

  const stem = new THREE.Mesh(res.chairStemGeo, res.chromeMat);
  stem.position.y = 0.24;
  chairGroup.add(stem);

  const seat = new THREE.Mesh(res.chairSeatGeo, res.chairLeatherMat);
  seat.position.y = 0.45;
  seat.castShadow = true;
  chairGroup.add(seat);

  const back = new THREE.Mesh(res.chairBackGeo, res.chairLeatherMat);
  back.position.set(0, 0.88, 0.24);
  back.rotation.x = 0.1;
  back.castShadow = true;
  chairGroup.add(back);

  // Racing accent stripe on chair backrest
  const stripeGeo = new THREE.BoxGeometry(0.14, 0.74, 0.112);
  res.disposables.push(stripeGeo);
  const stripe = new THREE.Mesh(stripeGeo, accentMat);
  stripe.position.set(0, 0.88, 0.24);
  stripe.rotation.x = 0.1;
  chairGroup.add(stripe);

  const headrest = new THREE.Mesh(res.chairHeadGeo, res.chairLeatherMat);
  headrest.position.set(0, 1.22, 0.2);
  chairGroup.add(headrest);

  for (const ax of [-0.31, 0.31]) {
    const arm = new THREE.Mesh(res.chairArmGeo, res.darkSteelMat);
    arm.position.set(ax, 0.58, 0.02);
    chairGroup.add(arm);
  }
  group.add(chairGroup);

  // 8. Luminous 3D Selection Halo on the floor around the workstation
  const haloGeo = new THREE.RingGeometry(
    Math.max(deskW * 0.54, 1.05),
    Math.max(deskW * 0.62, 1.22),
    36,
  );
  const haloMat = new THREE.MeshBasicMaterial({
    color: 0x22d3ee,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.85,
  });
  res.disposables.push(haloGeo, haloMat);
  const selectionHalo = new THREE.Mesh(haloGeo, haloMat);
  selectionHalo.rotation.x = -Math.PI / 2;
  selectionHalo.position.set(0, 0.03, 0.28);
  selectionHalo.visible = isSelected;
  group.add(selectionHalo);

  // 9. Generous Invisible Raycast Hit Box for Effortless Clicking & Hovering
  const hitGeo = new THREE.BoxGeometry(deskW + 0.25, 1.55, deskD + 1.25);
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  res.disposables.push(hitGeo, hitMat);
  const hitMesh = new THREE.Mesh(hitGeo, hitMat);
  hitMesh.position.set(0, 0.78, 0.28);
  hitMesh.userData = { hitKind: "machine", machineId: machine.machine_id };
  group.add(hitMesh);

  return {
    machineId: machine.machine_id,
    group,
    screenMat,
    rgbMat,
    selectionHalo,
    hitMesh,
    labelAnchor: new THREE.Vector3(x, elev + 1.82, z),
    lastStatusKey: `${machine.machine_code}|${visualStatus}`,
  };
}

/**
 * Adds a sleek framed architectural smoked-glass partition wall with metallic mullions & LED cornice.
 */
export function addGlassPartition(
  parent: THREE.Group,
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  height: number,
  baseY: number,
  accentHex: number,
  disposables: { dispose: () => void }[],
): void {
  const dx = x2 - x1;
  const dz = z2 - z1;
  const len = Math.hypot(dx, dz);
  if (len < 0.1) return;
  const cx = (x1 + x2) / 2;
  const cz = (z1 + z2) / 2;
  const angle = Math.atan2(dx, dz) - Math.PI / 2;

  const wallGroup = new THREE.Group();
  wallGroup.position.set(cx, baseY, cz);
  wallGroup.rotation.y = angle;

  const glassGeo = new THREE.BoxGeometry(len, height, 0.05);
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: accentHex,
    transparent: true,
    opacity: 0.16,
    roughness: 0.12,
    metalness: 0.1,
    transmission: 0.35,
    depthWrite: false,
  });
  const railGeo = new THREE.BoxGeometry(len, 0.07, 0.09);
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.75 });
  const ledGeo = new THREE.BoxGeometry(len, 0.03, 0.095);
  const ledMat = new THREE.MeshStandardMaterial({
    color: accentHex,
    emissive: accentHex,
    emissiveIntensity: 0.9,
    roughness: 0.2,
  });
  disposables.push(glassGeo, glassMat, railGeo, frameMat, ledGeo, ledMat);

  const pane = new THREE.Mesh(glassGeo, glassMat);
  pane.position.y = height / 2;
  wallGroup.add(pane);

  const botRail = new THREE.Mesh(railGeo, frameMat);
  botRail.position.y = 0.035;
  wallGroup.add(botRail);

  const topRail = new THREE.Mesh(railGeo, frameMat);
  topRail.position.y = height;
  wallGroup.add(topRail);

  const topLed = new THREE.Mesh(ledGeo, ledMat);
  topLed.position.y = height + 0.045;
  wallGroup.add(topLed);

  // Vertical metallic mullions every ~4.5m
  const segments = Math.max(2, Math.round(len / 4.5));
  const postGeo = new THREE.BoxGeometry(0.08, height + 0.06, 0.09);
  disposables.push(postGeo);
  for (let i = 0; i <= segments; i++) {
    const px = -len / 2 + (len * i) / segments;
    const post = new THREE.Mesh(postGeo, frameMat);
    post.position.set(px, height / 2, 0);
    wallGroup.add(post);
  }

  parent.add(wallGroup);
}

/**
 * Adds a sculpted 3D leather executive lounge sofa + coffee table (Couple Cabins & Super VIP Suites).
 */
export function addExecutiveSofa(
  parent: THREE.Group,
  x: number,
  baseY: number,
  z: number,
  width: number,
  accentHex: number,
  disposables: { dispose: () => void }[],
): void {
  const g = new THREE.Group();
  g.position.set(x, baseY, z);

  const leatherMat = new THREE.MeshStandardMaterial({ color: 0x261d31, roughness: 0.65, metalness: 0.1 });
  const cushionMat = new THREE.MeshStandardMaterial({ color: 0x352745, roughness: 0.72, metalness: 0.08 });
  const accentMat = new THREE.MeshStandardMaterial({
    color: accentHex,
    emissive: accentHex,
    emissiveIntensity: 0.35,
    roughness: 0.4,
  });

  const baseGeo = new THREE.BoxGeometry(width, 0.38, 1.05);
  const backGeo = new THREE.BoxGeometry(width, 0.58, 0.24);
  const armGeo = new THREE.BoxGeometry(0.22, 0.56, 1.05);
  const pillowGeo = new THREE.BoxGeometry(0.38, 0.3, 0.16);
  disposables.push(leatherMat, cushionMat, accentMat, baseGeo, backGeo, armGeo, pillowGeo);

  const base = new THREE.Mesh(baseGeo, cushionMat);
  base.position.set(0, 0.19, 0);
  base.castShadow = true;
  g.add(base);

  const back = new THREE.Mesh(backGeo, leatherMat);
  back.position.set(0, 0.52, -0.4);
  back.castShadow = true;
  g.add(back);

  for (const ax of [-width / 2 + 0.11, width / 2 - 0.11]) {
    const arm = new THREE.Mesh(armGeo, leatherMat);
    arm.position.set(ax, 0.28, 0);
    g.add(arm);
  }

  for (const px of [-width * 0.28, width * 0.28]) {
    const p = new THREE.Mesh(pillowGeo, accentMat);
    p.position.set(px, 0.48, -0.2);
    p.rotation.x = -0.2;
    g.add(p);
  }

  parent.add(g);
}

/**
 * Adds a real 3D suspended tournament steel lighting truss with dual Gold / Cyan illuminated beams.
 */
export function addEsportStageTruss(
  parent: THREE.Group,
  cx: number,
  cz: number,
  w: number,
  d: number,
  baseY: number,
  disposables: { dispose: () => void }[],
): void {
  const trussH = 3.55;
  const g = new THREE.Group();
  g.position.set(cx, baseY, cz);

  const steelMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.35, metalness: 0.85 });
  const goldLedMat = new THREE.MeshStandardMaterial({
    color: 0xfbbf24,
    emissive: 0xf59e0b,
    emissiveIntensity: 1.8,
  });
  const cyanLedMat = new THREE.MeshStandardMaterial({
    color: 0x38bdf8,
    emissive: 0x22d3ee,
    emissiveIntensity: 1.8,
  });

  const towerGeo = new THREE.BoxGeometry(0.18, trussH, 0.18);
  const beamXGeo = new THREE.BoxGeometry(w, 0.16, 0.16);
  const beamZGeo = new THREE.BoxGeometry(0.16, 0.16, d);
  const ledXGeo = new THREE.BoxGeometry(w - 0.3, 0.055, 0.07);
  const ledZHalfGeo = new THREE.BoxGeometry(0.07, 0.055, d / 2 - 0.15);
  disposables.push(steelMat, goldLedMat, cyanLedMat, towerGeo, beamXGeo, beamZGeo, ledXGeo, ledZHalfGeo);

  // 4 corner truss columns
  for (const tx of [-w / 2, w / 2]) {
    for (const tz of [-d / 2, d / 2]) {
      const col = new THREE.Mesh(towerGeo, steelMat);
      col.position.set(tx, trussH / 2, tz);
      col.castShadow = true;
      g.add(col);
    }
  }

  // Overhead perimeter steel truss + center divider beam
  for (const bz of [-d / 2, 0, d / 2]) {
    const bx = new THREE.Mesh(beamXGeo, steelMat);
    bx.position.set(0, trussH, bz);
    g.add(bx);
  }
  for (const bx of [-w / 2, w / 2]) {
    const bz = new THREE.Mesh(beamZGeo, steelMat);
    bz.position.set(bx, trussH, 0);
    g.add(bz);
  }

  // Luminous Gold (North Team) & Cyan (South Team) tournament LED strips under the truss
  const goldBar = new THREE.Mesh(ledXGeo, goldLedMat);
  goldBar.position.set(0, trussH - 0.1, -d / 2);
  g.add(goldBar);
  const cyanBar = new THREE.Mesh(ledXGeo, cyanLedMat);
  cyanBar.position.set(0, trussH - 0.1, d / 2);
  g.add(cyanBar);

  for (const sx of [-w / 2, w / 2]) {
    const gSide = new THREE.Mesh(ledZHalfGeo, goldLedMat);
    gSide.position.set(sx, trussH - 0.1, -d / 4);
    g.add(gSide);
    const cSide = new THREE.Mesh(ledZHalfGeo, cyanLedMat);
    cSide.position.set(sx, trussH - 0.1, d / 4);
    g.add(cSide);
  }

  parent.add(g);
}
