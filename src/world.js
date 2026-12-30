// Procedural Mediterranean coastal town generator for ROOFTOP POST.
// Generates rooftops, striped café awnings, chimney updrafts, hanging brass
// bells / laundry lines, lighthouse mailbox checkpoints (every 400m), and
// deterministic architectural details for painterly flicker-free rendering.

export const WORLD = {
  SEA_Y: 620,
  PIXELS_PER_METER: 18,
  CHECKPOINT_METERS: 400,
  CHECKPOINT_PX: 400 * 18, // 7200 px per checkpoint
  SLING_BASE_X: 95,
  SLING_BASE_Y: 365,
  SLING_ORIGIN_X: 95,
  SLING_ORIGIN_Y: 292,
};

export const PALETTE = {
  ink: '#2B2523',
  plaster: ['#F4ECD8', '#E6DAC1', '#F0E3CC', '#ECE2CD'],
  shadow: '#C9BBA0',
  terracotta: ['#C85A32', '#A64424', '#BA4F2A'],
  roofDark: '#8F391D',
  ochre: '#E09F3E',
  cream: '#FFF8E7',
  sea: '#3B7A82',
  seaDeep: '#2F636B',
  sage: '#7A9A8B',
  oliveDark: '#556F61',
  wood: '#6B4834',
  woodLight: '#8E6447',
  linenColors: ['#FFF8E7', '#E6C9A8', '#C8765A', '#7A9A8B', '#E09F3E'],
};

// Simple deterministic PRNG (Mulberry32) so buildings never flicker or pop
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function getRoofY(building, worldX) {
  const localX = Math.max(0, Math.min(building.w, worldX - building.x));
  const t = building.w > 0 ? localX / building.w : 0;

  if (building.roofStyle === 'gable') {
    const peakT = building.gablePeakT ?? 0.5;
    if (t <= peakT) {
      return building.y - building.roofH * (t / peakT);
    }
    return building.y - building.roofH * ((1 - t) / (1 - peakT));
  }
  if (building.roofStyle === 'shed-down') {
    // Slopes gently downward toward right — awesome Tiny Wings ramp feel!
    return building.y - building.roofH * (1 - t);
  }
  if (building.roofStyle === 'shed-up') {
    return building.y - building.roofH * t;
  }
  // Flat terrace or lighthouse plaza
  return building.y;
}

export function getRoofSlope(building, worldX) {
  const eps = 2;
  const x1 = Math.max(building.x, worldX - eps);
  const x2 = Math.min(building.x + building.w, worldX + eps);
  if (x2 - x1 < 0.01) return 0;
  return (getRoofY(building, x2) - getRoofY(building, x1)) / (x2 - x1);
}

export class TownWorld {
  constructor(seed = 4219) {
    this.seed = seed >>> 0;
    this.buildings = [];
    this.awnings = [];
    this.chimneys = [];
    this.lines = []; // laundry lines with hanging brass bells
    this.mailboxes = [];
    this.clouds = [];
    this.gulls = [];
    this.boats = [];
    this.generatedUntilX = 0;
    this.nextBuildingId = 1;
    this.nextCheckpointIndex = 1;
    this.rng = mulberry32(this.seed);

    this.reset(seed);
  }

  reset(seed = Math.floor(Math.random() * 999999) + 1) {
    this.seed = seed >>> 0;
    this.rng = mulberry32(this.seed);
    this.buildings = [];
    this.awnings = [];
    this.chimneys = [];
    this.lines = [];
    this.mailboxes = [];
    this.generatedUntilX = 0;
    this.nextBuildingId = 1;
    this.nextCheckpointIndex = 1;

    this.initAmbient();
    this.buildStartingTerrace();
    this.ensureGenerated(2800);
  }

  initAmbient() {
    this.clouds = [];
    for (let i = 0; i < 14; i++) {
      this.clouds.push({
        x: i * 260 + this.rng() * 140 - 300,
        y: 55 + this.rng() * 190,
        scale: 0.65 + this.rng() * 0.95,
        speed: 4 + this.rng() * 8,
        puffs: 3 + Math.floor(this.rng() * 3),
        seed: Math.floor(this.rng() * 10000),
      });
    }

    this.gulls = [];
    for (let i = 0; i < 7; i++) {
      this.gulls.push({
        x: this.rng() * 2000,
        y: 90 + this.rng() * 180,
        speed: 22 + this.rng() * 26,
        phase: this.rng() * Math.PI * 2,
        scale: 0.65 + this.rng() * 0.55,
      });
    }

    this.boats = [];
    for (let i = 0; i < 6; i++) {
      this.boats.push({
        x: i * 480 + this.rng() * 260,
        scale: 0.65 + this.rng() * 0.5,
        drift: 5 + this.rng() * 9,
        sailTint: this.rng() > 0.45 ? PALETTE.cream : '#F0DEC6',
      });
    }
  }

  buildStartingTerrace() {
    const startBuilding = {
      id: this.nextBuildingId++,
      x: -280,
      w: 500,
      y: WORLD.SLING_BASE_Y,
      roofH: 0,
      roofStyle: 'flat',
      isStart: true,
      isPlaza: false,
      plaster: PALETTE.plaster[0],
      roofColor: PALETTE.terracotta[0],
      windows: [
        { rx: 80, ry: 55, w: 30, h: 42, arch: true, shutters: true, flower: true },
        { rx: 160, ry: 55, w: 30, h: 42, arch: true, shutters: true, flower: false },
        { rx: 245, ry: 55, w: 30, h: 42, arch: true, shutters: true, flower: true },
        { rx: 335, ry: 55, w: 30, h: 42, arch: true, shutters: true, flower: false },
        { rx: 415, ry: 55, w: 30, h: 42, arch: true, shutters: true, flower: true },
        { rx: 115, ry: 135, w: 32, h: 48, arch: false, shutters: true, flower: false },
        { rx: 280, ry: 135, w: 32, h: 48, arch: false, shutters: true, flower: false },
        { rx: 390, ry: 135, w: 32, h: 48, arch: false, shutters: true, flower: false },
      ],
      door: { rx: 192, ry: 168, w: 46, h: 72 },
      trees: [
        { rx: 28, r: 22, kind: 'olive' },
        { rx: 64, r: 16, kind: 'cypress' },
        { rx: 455, r: 17, kind: 'olive' },
      ],
      banner: { rx: 155, w: 120 },
      balconies: [{ rx: 235, ry: 96, w: 50 }],
      chimneys: [],
    };
    this.buildings.push(startBuilding);

    // First welcoming striped café awning right after launch terrace so players feel instant joy!
    const firstAwning = {
      id: this.nextBuildingId++,
      x: 315,
      y: 418,
      w: 132,
      h: 22,
      stripes: 6,
      compression: 0,
      compVel: 0,
      hitFlash: 0,
      bounceCount: 0,
      onRoof: false,
      supportLeft: 418,
      supportRight: 418,
    };
    this.awnings.push(firstAwning);

    // Second building right beneath that welcome awning
    const b2 = this.createBuilding(300, 260, 442, 'shed-down', 28, false);
    this.buildings.push(b2);
    // Add welcoming chimney smoke updraft on b2 edge
    this.chimneys.push({
      id: this.nextBuildingId++,
      x: b2.x + 215,
      y: getRoofY(b2, b2.x + 215) - 24,
      w: 24,
      h: 26,
      colW: 96,
      colH: 270,
      strength: 760,
      phase: this.rng() * 10,
    });

    // First warm hanging brass bell line anchored cleanly to b2's roof
    this.addLaundryLine(420, 342, 548, 346, 2, true, getRoofY(b2, 420), getRoofY(b2, 548));

    // Next friendly terrace with another awning
    const b3 = this.createBuilding(675, 250, 430, 'flat', 0, false);
    this.buildings.push(b3);
    this.awnings.push({
      id: this.nextBuildingId++,
      x: b3.x + 65,
      y: b3.y - 16,
      w: 124,
      h: 20,
      stripes: 6,
      compression: 0,
      compVel: 0,
      hitFlash: 0,
      bounceCount: 0,
      onRoof: true,
      supportLeft: b3.y,
      supportRight: b3.y,
    });

    this.generatedUntilX = b3.x + b3.w;
  }

  ensureGenerated(targetX) {
    while (this.generatedUntilX < targetX) {
      const nextCheckpointX = this.nextCheckpointIndex * WORLD.CHECKPOINT_PX + WORLD.SLING_ORIGIN_X;
      // Place Lighthouse / Plaza Mailbox checkpoint cleanly every 400m
      if (this.generatedUntilX + 380 >= nextCheckpointX - 180) {
        this.generateCheckpointPlaza(nextCheckpointX, this.nextCheckpointIndex);
        this.nextCheckpointIndex += 1;
      } else {
        this.generateNextSegment();
      }
    }
  }

  pruneBehind(minX) {
    this.buildings = this.buildings.filter((b) => b.x + b.w > minX);
    this.awnings = this.awnings.filter((a) => a.x + a.w > minX);
    this.chimneys = this.chimneys.filter((c) => c.x + c.colW > minX);
    this.lines = this.lines.filter((l) => l.x2 > minX);
    this.mailboxes = this.mailboxes.filter((m) => m.x + 260 > minX);
  }

  generateCheckpointPlaza(centerX, index) {
    const gap = Math.max(95, Math.min(180, centerX - 240 - this.generatedUntilX));
    const x = Math.max(this.generatedUntilX + 85, centerX - 230);
    const w = 460;
    const y = 395;

    const plaza = this.createBuilding(x, w, y, 'flat', 0, true);
    plaza.plaster = '#F6EFE0';
    plaza.roofColor = '#C85A32';
    plaza.checkpointIndex = index;
    plaza.lighthouse = {
      rx: 365,
      w: 62,
      h: 215,
    };
    this.buildings.push(plaza);

    // Bridge awning in the gap before plaza if wide
    if (gap > 115) {
      this.awnings.push({
        id: this.nextBuildingId++,
        x: x - 118,
        y: y + 18,
        w: 110,
        h: 20,
        stripes: 5,
        compression: 0,
        compVel: 0,
        hitFlash: 0,
        bounceCount: 0,
        onRoof: false,
        supportLeft: WORLD.SEA_Y,
        supportRight: WORLD.SEA_Y,
      });
    }

    // Festoon bells leading right into the mailbox
    this.addLaundryLine(x + 25, y - 92, x + 230, y - 84, 2, true, y, y);

    const mailboxX = x + 215;
    this.mailboxes.push({
      id: this.nextBuildingId++,
      index,
      meters: index * WORLD.CHECKPOINT_METERS,
      x: mailboxX,
      y,
      captured: false,
      flagAngle: 0,
      flagVel: 0,
      captureFlash: 0,
      themeName: index % 3 === 1 ? 'GOLDEN HOUR' : index % 3 === 2 ? 'WARM DUSK' : 'MORNING COVE',
    });

    // Helpful updraft on the far edge of the plaza to keep flight rolling!
    this.chimneys.push({
      id: this.nextBuildingId++,
      x: x + 422,
      y: y - 22,
      w: 24,
      h: 22,
      colW: 110,
      colH: 310,
      strength: 820,
      phase: this.rng() * 10,
    });

    this.generatedUntilX = x + w;
  }

  generateNextSegment() {
    const prev = this.buildings[this.buildings.length - 1];
    const distMeters = Math.max(0, (this.generatedUntilX - WORLD.SLING_ORIGIN_X) / WORLD.PIXELS_PER_METER);
    const difficulty = Math.min(1, distMeters / 1600);

    // Coastal alley / water gap
    const minGap = 68 + difficulty * 38;
    const maxGap = 152 + difficulty * 78;
    const gap = minGap + this.rng() * (maxGap - minGap);

    const w = 175 + this.rng() * 185;
    const x = this.generatedUntilX + gap;

    // Height oscillates harmoniously so rooftops form playful coastal hills
    const wave = Math.sin(x * 0.0014) * 50;
    const baseTarget = 408 + wave + (this.rng() - 0.5) * 95;
    const prevY = prev ? prev.y : 420;
    const deltaClamped = Math.max(-78, Math.min(82, baseTarget - prevY));
    const y = Math.max(315, Math.min(508, prevY + deltaClamped));

    // Roof silhouette mix
    const roll = this.rng();
    let roofStyle = 'flat';
    let roofH = 0;
    if (roll < 0.34) {
      roofStyle = 'gable';
      roofH = 26 + this.rng() * 28;
    } else if (roll < 0.58) {
      roofStyle = 'shed-down';
      roofH = 22 + this.rng() * 24;
    } else if (roll < 0.72) {
      roofStyle = 'shed-up';
      roofH = 18 + this.rng() * 20;
    } else {
      roofStyle = 'flat';
      roofH = 0;
    }

    const building = this.createBuilding(x, w, y, roofStyle, roofH, false);
    this.buildings.push(building);

    // 1. Striped Café Awning (high frequency so game feels super bouncy & joyful!)
    const wantsAwning = this.rng() < 0.72;
    if (wantsAwning) {
      const awningW = 104 + this.rng() * 44;
      let ax = x + 16 + this.rng() * Math.max(10, w - awningW - 32);
      // Often cantilever slightly over the gap for forgiving catches
      if (this.rng() < 0.32 && gap > 92) {
        ax = x - 26;
      }
      const refX = Math.max(x + 4, Math.min(x + w - 4, ax + awningW * 0.5));
      const ay = getRoofY(building, refX) - 18 - this.rng() * 8;
      this.awnings.push({
        id: this.nextBuildingId++,
        x: ax,
        y: ay,
        w: awningW,
        h: 20,
        stripes: Math.max(4, Math.round(awningW / 22)),
        compression: 0,
        compVel: 0,
        hitFlash: 0,
        bounceCount: 0,
        onRoof: ax >= x && ax + awningW <= x + w,
        supportLeft: getRoofY(building, Math.max(x, Math.min(x + w, ax))),
        supportRight: getRoofY(building, Math.max(x, Math.min(x + w, ax + awningW))),
      });
    }

    // 2. Chimney Smoke Updraft (~38% chance, great lift over valleys)
    if (this.rng() < 0.38) {
      const cx = x + 28 + this.rng() * Math.max(12, w - 56);
      const cy = getRoofY(building, cx) - 22;
      this.chimneys.push({
        id: this.nextBuildingId++,
        x: cx,
        y: cy,
        w: 22 + this.rng() * 6,
        h: 26,
        colW: 90 + this.rng() * 24,
        colH: 250 + this.rng() * 85,
        strength: 730 + this.rng() * 140,
        phase: this.rng() * 20,
      });
    }

    // 3. Hanging Brass Bells / Laundry Lines spanning between rooftops
    if (prev && gap >= 72 && this.rng() < 0.66) {
      const x1 = prev.x + prev.w - 16;
      const x2 = x + 16;
      const roof1 = getRoofY(prev, x1);
      const roof2 = getRoofY(building, x2);
      const y1 = roof1 - 66 - this.rng() * 54;
      const y2 = roof2 - 66 - this.rng() * 54;
      const bellCount = gap > 140 ? 2 : 1;
      this.addLaundryLine(x1, y1, x2, y2, bellCount, true, roof1, roof2);
    } else if (w > 220 && this.rng() < 0.38) {
      // High festive bell line floating above wider rooftops
      const lx1 = x + 20;
      const lx2 = x + w - 20;
      const roof1 = getRoofY(building, lx1);
      const roof2 = getRoofY(building, lx2);
      const ly = y - 105 - this.rng() * 48;
      this.addLaundryLine(lx1, ly, lx2, ly + (this.rng() - 0.5) * 14, 2, true, roof1, roof2);
    }

    this.generatedUntilX = x + w;
  }

  addLaundryLine(x1, y1, x2, y2, bellCount, hasPoles, poleBottomY1 = null, poleBottomY2 = null) {
    const sag = 18 + Math.min(28, (x2 - x1) * 0.11);
    const items = [];
    const span = x2 - x1;
    const totalSlots = Math.max(bellCount + 2, Math.floor(span / 46));

    // Place brass bells near evenly spaced interior spots
    const bellSlots = new Set();
    for (let i = 0; i < bellCount; i++) {
      const slot = Math.round(((i + 1) / (bellCount + 1)) * (totalSlots - 1));
      bellSlots.add(slot);
    }

    for (let s = 0; s < totalSlots; s++) {
      const t = (s + 0.5) / totalSlots;
      if (bellSlots.has(s)) {
        items.push({
          kind: 'bell',
          t,
          rung: false,
          angle: (this.rng() - 0.5) * 0.12,
          angVel: 0,
          ringFlash: 0,
          r: 13,
        });
      } else {
        items.push({
          kind: this.rng() < 0.35 ? 'flag' : 'linen',
          t,
          color: PALETTE.linenColors[Math.floor(this.rng() * PALETTE.linenColors.length)],
          w: 16 + this.rng() * 14,
          h: 18 + this.rng() * 18,
          phase: this.rng() * Math.PI * 2,
          sway: 0,
        });
      }
    }

    this.lines.push({
      id: this.nextBuildingId++,
      x1,
      y1,
      x2,
      y2,
      sag,
      hasPoles,
      poleBottomY1: poleBottomY1 ?? y1 + 68,
      poleBottomY2: poleBottomY2 ?? y2 + 68,
      items,
    });
  }

  createBuilding(x, w, y, roofStyle, roofH, isPlaza) {
    const plaster = PALETTE.plaster[Math.floor(this.rng() * PALETTE.plaster.length)];
    const roofColor = PALETTE.terracotta[Math.floor(this.rng() * PALETTE.terracotta.length)];
    const windows = [];
    const cols = Math.max(2, Math.floor((w - 38) / 56));
    const colSpacing = (w - 44) / Math.max(1, cols);
    const maxRows = Math.max(1, Math.floor((WORLD.SEA_Y - y - 24) / 68));

    for (let r = 0; r < maxRows; r++) {
      for (let c = 0; c < cols; c++) {
        if (!isPlaza && this.rng() < 0.16) continue;
        windows.push({
          rx: 28 + c * colSpacing + (colSpacing - 24) * 0.5,
          ry: 38 + r * 66,
          w: 22 + this.rng() * 5,
          h: 32 + this.rng() * 8,
          arch: this.rng() < 0.55 || isPlaza,
          shutters: this.rng() < 0.72,
          flower: this.rng() < 0.42,
          lit: this.rng() < 0.65,
        });
      }
    }

    const trees = [];
    if (!isPlaza && roofStyle === 'flat' && this.rng() < 0.65) {
      trees.push({
        rx: 24 + this.rng() * Math.max(10, w - 48),
        r: 14 + this.rng() * 10,
        kind: this.rng() < 0.5 ? 'olive' : 'cypress',
      });
    } else if (isPlaza) {
      trees.push({ rx: 40, r: 22, kind: 'cypress' });
      trees.push({ rx: 80, r: 19, kind: 'olive' });
      trees.push({ rx: 315, r: 20, kind: 'olive' });
    }

    const balconies = [];
    if (cols >= 3 && maxRows >= 2 && this.rng() < 0.5) {
      const pick = windows[Math.floor(this.rng() * Math.min(cols, windows.length))];
      if (pick) {
        balconies.push({ rx: pick.rx - 10, ry: pick.ry + pick.h + 2, w: pick.w + 20 });
      }
    }

    return {
      id: this.nextBuildingId++,
      x,
      w,
      y,
      roofH,
      roofStyle,
      gablePeakT: 0.35 + this.rng() * 0.3,
      isStart: false,
      isPlaza,
      plaster,
      roofColor,
      windows,
      trees,
      balconies,
      door: isPlaza ? { rx: 145, ry: 162, w: 44, h: 64 } : null,
      seed: Math.floor(this.rng() * 100000),
      trimOffset: Math.floor(this.rng() * 8),
    };
  }
}

export function getLineItemPosition(line, item) {
  const t = item.t;
  const x = line.x1 + (line.x2 - line.x1) * t;
  const baseY = line.y1 + (line.y2 - line.y1) * t;
  const sagY = 4 * line.sag * t * (1 - t);
  return { x, y: baseY + sagY };
}
