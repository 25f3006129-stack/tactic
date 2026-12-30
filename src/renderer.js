// Handcrafted Mediterranean gouache storybook renderer for ROOFTOP POST.
// Zero external textures or fonts. Features procedural offscreen paper grain,
// parallax sage hills, time-of-day sky transitions, and juicy game feedback.

import { WORLD, PALETTE, getRoofY, getLineItemPosition } from './world.js';

const FONT_SERIF = 'Georgia, "Palatino Linotype", "Book Antiqua", serif';
const FONT_SANS = 'ui-rounded, "Trebuchet MS", "Hiragino Maru Gothic ProN", system-ui, -apple-system, sans-serif';

// Warm storybook lighting keyframes (Morning -> Golden Hour -> Warm Dusk)
// Strictly NO neon, NO pure black, NO cyber gradients.
const SKY_KEYS = [
  {
    name: 'Morning Cove',
    zenith: [156, 196, 209],  // #9CC4D1
    mid: [212, 224, 221],     // soft sunlit haze
    horizon: [247, 239, 226], // #F7EFE2
    sun: [255, 245, 214],
    sunY: 165,
    hillFar: [148, 174, 165],
    hillNear: [122, 154, 139], // #7A9A8B
    seaTop: [74, 140, 147],
    seaBot: [59, 122, 130],    // #3B7A82
    cloudLit: [255, 250, 240],
    cloudShade: [228, 222, 208],
    tint: [255, 248, 232, 0.0],
    windowGlow: 0.0,
  },
  {
    name: 'Golden Hour',
    zenith: [179, 134, 124],  // warm dusty terracotta sky
    mid: [232, 174, 132],
    horizon: [242, 166, 121], // #F2A679
    sun: [255, 228, 168],
    sunY: 285,
    hillFar: [154, 142, 130],
    hillNear: [120, 131, 114],
    seaTop: [108, 132, 130],
    seaBot: [60, 104, 112],
    cloudLit: [255, 232, 200],
    cloudShade: [218, 165, 138],
    tint: [242, 166, 121, 0.08],
    windowGlow: 0.42,
  },
  {
    name: 'Warm Dusk',
    zenith: [92, 109, 126],   // soft coastal slate-indigo
    mid: [156, 120, 121],     // muted dusty rose
    horizon: [236, 172, 132], // warm apricot dusk band
    sun: [248, 198, 138],
    sunY: 382,
    hillFar: [106, 112, 118],
    hillNear: [82, 99, 98],
    seaTop: [70, 96, 108],
    seaBot: [48, 76, 86],
    cloudLit: [242, 196, 164],
    cloudShade: [148, 118, 122],
    tint: [110, 92, 112, 0.11],
    windowGlow: 0.92,
  },
];

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function lerpRGB(c1, c2, t) {
  const r = Math.round(lerp(c1[0], c2[0], t));
  const g = Math.round(lerp(c1[1], c2[1], t));
  const b = Math.round(lerp(c1[2], c2[2], t));
  return `rgb(${r},${g},${b})`;
}

function sampleSky(timeOfDay) {
  const wrapped = ((timeOfDay % 3) + 3) % 3;
  const i0 = Math.floor(wrapped) % 3;
  const i1 = (i0 + 1) % 3;
  const t = wrapped - Math.floor(wrapped);
  const k0 = SKY_KEYS[i0];
  const k1 = SKY_KEYS[i1];
  const s = t * t * (3 - 2 * t); // smoothstep

  return {
    zenith: lerpRGB(k0.zenith, k1.zenith, s),
    mid: lerpRGB(k0.mid, k1.mid, s),
    horizon: lerpRGB(k0.horizon, k1.horizon, s),
    sun: lerpRGB(k0.sun, k1.sun, s),
    sunY: lerp(k0.sunY, k1.sunY, s),
    hillFar: lerpRGB(k0.hillFar, k1.hillFar, s),
    hillNear: lerpRGB(k0.hillNear, k1.hillNear, s),
    seaTop: lerpRGB(k0.seaTop, k1.seaTop, s),
    seaBot: lerpRGB(k0.seaBot, k1.seaBot, s),
    cloudLit: lerpRGB(k0.cloudLit, k1.cloudLit, s),
    cloudShade: lerpRGB(k0.cloudShade, k1.cloudShade, s),
    tintColor: `rgba(${Math.round(lerp(k0.tint[0], k1.tint[0], s))},${Math.round(lerp(k0.tint[1], k1.tint[1], s))},${Math.round(lerp(k0.tint[2], k1.tint[2], s))},${lerp(k0.tint[3], k1.tint[3], s).toFixed(3)})`,
    windowGlow: lerp(k0.windowGlow, k1.windowGlow, s),
  };
}

export class GouacheRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dpr = 1;
    this.viewW = 1280;
    this.viewH = 720;
    this.worldScale = 1;
    this.paperPattern = null;

    this.createPaperGrainTexture();
    this.resize();
  }

  resize() {
    const rect = this.canvas.parentElement?.getBoundingClientRect();
    const w = Math.max(320, Math.round(rect?.width || window.innerWidth));
    const h = Math.max(320, Math.round(rect?.height || window.innerHeight));
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.viewW = w;
    this.viewH = h;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;

    // Scale virtual vertical framing cleanly across 16:9 desktop, tablets, and mobile
    const targetVirtualH = w < h ? 760 : 660;
    this.worldScale = h / targetVirtualH;
    this.paperPattern = null;
  }

  createPaperGrainTexture() {
    const size = 256;
    const off = document.createElement('canvas');
    off.width = size;
    off.height = size;
    const octx = off.getContext('2d');

    // Warm cream gouache paper base
    octx.fillStyle = '#F7F1E6';
    octx.fillRect(0, 0, size, size);

    // Subtle organic grain speckles
    for (let i = 0; i < 4800; i++) {
      const x = Math.random() * size;
      const y = Math.random() * size;
      const r = Math.random() < 0.85 ? 1 : 1.7;
      const dark = Math.random() < 0.52;
      octx.fillStyle = dark
        ? `rgba(74, 58, 44, ${(Math.random() * 0.055).toFixed(3)})`
        : `rgba(255, 252, 244, ${(Math.random() * 0.14).toFixed(3)})`;
      octx.fillRect(x, y, r, r);
    }

    // Fine cotton paper fibers
    octx.lineWidth = 0.6;
    for (let i = 0; i < 160; i++) {
      const x = Math.random() * size;
      const y = Math.random() * size;
      const len = 8 + Math.random() * 20;
      const ang = (Math.random() - 0.5) * 0.6 + (Math.random() < 0.5 ? 0 : Math.PI * 0.5);
      octx.strokeStyle = `rgba(92, 74, 56, ${(0.015 + Math.random() * 0.028).toFixed(3)})`;
      octx.beginPath();
      octx.moveTo(x, y);
      octx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      octx.stroke();
    }

    this.paperCanvas = off;
  }

  getPaperPattern(ctx) {
    if (!this.paperPattern && this.paperCanvas) {
      this.paperPattern = ctx.createPattern(this.paperCanvas, 'repeat');
    }
    return this.paperPattern;
  }

  screenToWorld(clientX, clientY, camera) {
    const rect = this.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const wx = sx / camera.zoom + camera.x;
    const wy = sy / camera.zoom + camera.y;
    return { x: wx, y: wy };
  }

  render(state) {
    const ctx = this.ctx;
    const {
      world,
      parcel,
      camera,
      time,
      timeOfDay,
      aiming,
      pull,
      trajectory,
      particles,
      popups,
      mode,
      showDragCue,
      showDiveCue,
      showAwningHint,
      demoPointer,
      totalStamps,
      runStamps,
      bannerToast,
    } = state;

    const sky = sampleSky(timeOfDay);

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // 1. Sky gradient (gouache wash)
    const skyGrad = ctx.createLinearGradient(0, 0, 0, this.viewH);
    skyGrad.addColorStop(0, sky.zenith);
    skyGrad.addColorStop(0.55, sky.mid);
    skyGrad.addColorStop(1, sky.horizon);
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, this.viewW, this.viewH);

    // 2. Painterly Sun & concentric warm wash rings (no neon glow!)
    this.drawSun(ctx, sky, time);

    // 3. Layered fluffy clouds (parallax)
    this.drawClouds(ctx, world.clouds, camera, sky, time);

    // 4. Distant coastal gulls
    this.drawGulls(ctx, world.gulls, camera, time, sky);

    // 5. Parallax dusty-sage hills with tiny hillside houses & cypress trees
    this.drawParallaxHills(ctx, camera, sky);

    // 6. Distant sea horizon band behind town
    const seaScreenY = (WORLD.SEA_Y - camera.y) * camera.zoom;
    const bgSeaGrad = ctx.createLinearGradient(0, Math.max(0, seaScreenY - 50), 0, this.viewH);
    bgSeaGrad.addColorStop(0, sky.seaTop);
    bgSeaGrad.addColorStop(1, sky.seaBot);
    ctx.fillStyle = bgSeaGrad;
    ctx.fillRect(0, Math.max(0, seaScreenY - 24), this.viewW, this.viewH - Math.max(0, seaScreenY - 24));

    // Distant tiny sailboats
    this.drawBoats(ctx, world.boats, camera, seaScreenY, time);

    // === WORLD SPACE TRANSFORM ===
    ctx.save();
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-camera.x + camera.shakeX, -camera.y + camera.shakeY);

    const viewLeft = camera.x - 140;
    const viewRight = camera.x + this.viewW / camera.zoom + 160;

    // 7. Chimney smoke updraft columns (behind foreground buildings/parcel)
    this.drawChimneyUpdrafts(ctx, world.chimneys, viewLeft, viewRight, time);

    // 8. Coastal town rooftops & lighthouse plazas
    for (let i = 0; i < world.buildings.length; i++) {
      const b = world.buildings[i];
      if (b.x + b.w < viewLeft || b.x > viewRight) continue;
      this.drawBuilding(ctx, b, sky, time);
    }

    // 9. Lighthouse mailboxes (every 400m checkpoints)
    for (let i = 0; i < world.mailboxes.length; i++) {
      const mb = world.mailboxes[i];
      if (mb.x + 120 < viewLeft || mb.x - 120 > viewRight) continue;
      this.drawMailbox(ctx, mb, time);
    }

    // 10. Striped café awnings (with squash-and-stretch)
    for (let i = 0; i < world.awnings.length; i++) {
      const a = world.awnings[i];
      if (a.x + a.w < viewLeft || a.x > viewRight) continue;
      this.drawAwning(ctx, a);
      if (showAwningHint && i === 0 && a.bounceCount === 0) {
        this.drawAwningHint(ctx, a, time);
      }
    }

    // 11. Hanging brass bells & laundry lines
    for (let i = 0; i < world.lines.length; i++) {
      const l = world.lines[i];
      if (l.x2 < viewLeft || l.x1 > viewRight) continue;
      this.drawLaundryLine(ctx, l, time);
    }

    // 12. Hand-drawn chalk dotted trajectory preview (0.6s) while aiming
    if (aiming && trajectory.length > 1) {
      this.drawChalkTrajectory(ctx, trajectory, time);
    }

    // 13. Wooden slingshot (back prong & back elastic band)
    this.drawSlingshotBack(ctx, aiming, pull, parcel, mode);

    // 14. Trailing ink/wind ribbons behind wingtips
    if (parcel.trail.length > 1) {
      this.drawWindRibbons(ctx, parcel);
    }

    // 15. The Paper-Glider Parcel
    if (!parcel.splashed) {
      this.drawParcel(ctx, parcel, time);
    }

    // 16. Wooden slingshot (front elastic band & front prong)
    this.drawSlingshotFront(ctx, aiming, pull, parcel, mode);

    // 17. Animated first-launch drag cue directly on the slingshot
    if (showDragCue && !aiming && (mode === 'title' || mode === 'ready')) {
      this.drawDragCue(ctx, time);
    }

    // 17b. Animated demo pointer (drag & hold visualization during 4s live preview)
    if (demoPointer && mode === 'demo') {
      this.drawDemoPointer(ctx, demoPointer, time);
    }

    // 18. Foreground sea swells & foam crests
    this.drawForegroundSea(ctx, viewLeft, viewRight, sky, time);

    // 19. Juice particles
    this.drawParticles(ctx, particles);

    // 20. Floating hand-lettered score popups
    this.drawPopups(ctx, popups);

    ctx.restore();
    // === END WORLD SPACE ===

    // 21. Subtle time-of-day atmospheric glaze
    if (sky.tintColor && !sky.tintColor.endsWith(',0.000)')) {
      ctx.fillStyle = sky.tintColor;
      ctx.fillRect(0, 0, this.viewW, this.viewH);
    }

    // 22. Tactile procedural offscreen paper grain overlay
    const pat = this.getPaperPattern(ctx);
    if (pat) {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, this.viewW, this.viewH);
      ctx.restore();
    }

    // 23. Gentle warm storybook vignette
    const vig = ctx.createRadialGradient(
      this.viewW * 0.5,
      this.viewH * 0.48,
      Math.min(this.viewW, this.viewH) * 0.34,
      this.viewW * 0.5,
      this.viewH * 0.5,
      Math.max(this.viewW, this.viewH) * 0.78
    );
    vig.addColorStop(0, 'rgba(43,37,35,0)');
    vig.addColorStop(1, 'rgba(43,37,35,0.14)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, this.viewW, this.viewH);

    // 24. Minimal in-canvas HUD (when playing or on title)
    if (mode === 'playing' || mode === 'ready' || mode === 'paused') {
      this.drawHUD(ctx, parcel, totalStamps, runStamps, time, bannerToast, mode);
    }

    // 25. First mid-air tiny cue ("HOLD TO DIVE")
    if (showDiveCue && mode === 'playing' && parcel.airborne) {
      this.drawDiveCue(ctx, time);
    }

    ctx.restore();
  }

  drawSun(ctx, sky, time) {
    const sx = this.viewW * 0.74;
    const sy = sky.sunY * (this.viewH / 680);
    const pulse = Math.sin(time * 0.6) * 2.5;
    const r = Math.min(this.viewW, this.viewH) * 0.088;

    ctx.save();
    // Solid concentric gouache rings — warm picture-book aesthetic
    ctx.fillStyle = sky.sun;
    ctx.globalAlpha = 0.16;
    ctx.beginPath();
    ctx.arc(sx, sy, r * 2.25 + pulse, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalAlpha = 0.24;
    ctx.beginPath();
    ctx.arc(sx, sy, r * 1.55 - pulse * 0.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalAlpha = 0.94;
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawClouds(ctx, clouds, camera, sky, time) {
    ctx.save();
    const wrapW = this.viewW + 520;
    for (let i = 0; i < clouds.length; i++) {
      const c = clouds[i];
      const px = ((c.x + time * c.speed - camera.x * 0.11) % wrapW + wrapW) % wrapW - 260;
      const py = c.y * (this.viewH / 700) - camera.y * 0.05;
      const s = c.scale * (this.viewH / 700);

      ctx.save();
      ctx.translate(px, py);
      ctx.scale(s, s);

      // Soft underside gouache tint
      ctx.fillStyle = sky.cloudShade;
      ctx.globalAlpha = 0.72;
      ctx.beginPath();
      ctx.roundRect(-52, -4, 104, 24, 12);
      ctx.fill();

      // Fluffy cream top puffs
      ctx.fillStyle = sky.cloudLit;
      ctx.globalAlpha = 0.9;
      ctx.beginPath();
      ctx.arc(-28, 0, 18, 0, Math.PI * 2);
      ctx.arc(-2, -10, 26, 0, Math.PI * 2);
      ctx.arc(28, -2, 20, 0, Math.PI * 2);
      if (c.puffs >= 4) ctx.arc(46, 5, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillRect(-34, 0, 74, 16);

      ctx.restore();
    }
    ctx.restore();
  }

  drawGulls(ctx, gulls, camera, time, sky) {
    ctx.save();
    ctx.strokeStyle = PALETTE.ink;
    ctx.globalAlpha = 0.42;
    ctx.lineCap = 'round';
    const wrapW = this.viewW + 400;
    for (let i = 0; i < gulls.length; i++) {
      const g = gulls[i];
      const x = ((g.x + time * g.speed - camera.x * 0.22) % wrapW + wrapW) % wrapW - 180;
      const y = g.y * (this.viewH / 680) + Math.sin(time * 2.2 + g.phase) * 8;
      const flap = Math.sin(time * 5.2 + g.phase) * 5;
      const s = g.scale;

      ctx.lineWidth = 1.6 * s;
      ctx.beginPath();
      ctx.moveTo(x - 10 * s, y + flap * s);
      ctx.quadraticCurveTo(x - 4 * s, y - 5 * s, x, y);
      ctx.quadraticCurveTo(x + 4 * s, y - 5 * s, x + 10 * s, y + flap * s);
      ctx.stroke();
    }
    ctx.restore();
    void sky;
  }

  drawParallaxHills(ctx, camera, sky) {
    const seaScreenY = (WORLD.SEA_Y - camera.y) * camera.zoom;

    // Far coastal mountain ridge
    this.drawRidge(ctx, seaScreenY - 12, camera.x * 0.08, 125, 0.0021, 1.4, sky.hillFar, 0.72, false);
    // Mid sage headland with tiny hillside Mediterranean silhouettes
    this.drawRidge(ctx, seaScreenY + 2, camera.x * 0.16, 88, 0.0029, 3.8, sky.hillNear, 0.88, true);
  }

  drawRidge(ctx, baseY, offset, amp, freq, phase, color, alpha, withVillage) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(-20, baseY + 120);
    const step = 32;
    for (let sx = -20; sx <= this.viewW + 40; sx += step) {
      const wx = sx + offset;
      const h =
        Math.sin(wx * freq + phase) * amp * 0.55 +
        Math.sin(wx * freq * 2.1 + phase * 1.7) * amp * 0.25 +
        amp * 0.6;
      ctx.lineTo(sx, baseY - h);
    }
    ctx.lineTo(this.viewW + 40, baseY + 120);
    ctx.closePath();
    ctx.fill();

    // Subtle tiny distant white/terracotta village clusters on the sage hills
    if (withVillage) {
      const spacing = 340;
      const startIdx = Math.floor((offset - 120) / spacing);
      const endIdx = Math.ceil((offset + this.viewW + 120) / spacing);
      for (let idx = startIdx; idx <= endIdx; idx++) {
        const wx = idx * spacing + 130;
        const sx = wx - offset;
        const hillY =
          baseY -
          (Math.sin(wx * freq + phase) * amp * 0.55 +
            Math.sin(wx * freq * 2.1 + phase * 1.7) * amp * 0.25 +
            amp * 0.6);

        ctx.globalAlpha = 0.72;
        ctx.fillStyle = PALETTE.plaster[Math.abs(idx) % 2];
        ctx.fillRect(sx - 9, hillY - 8, 14, 12);
        ctx.fillStyle = PALETTE.terracotta[0];
        ctx.beginPath();
        ctx.moveTo(sx - 11, hillY - 8);
        ctx.lineTo(sx - 2, hillY - 14);
        ctx.lineTo(sx + 7, hillY - 8);
        ctx.closePath();
        ctx.fill();

        // Companion tiny house
        ctx.fillStyle = PALETTE.plaster[1];
        ctx.fillRect(sx + 8, hillY - 5, 11, 10);
        ctx.fillStyle = PALETTE.terracotta[1];
        ctx.beginPath();
        ctx.moveTo(sx + 6, hillY - 5);
        ctx.lineTo(sx + 13.5, hillY - 10);
        ctx.lineTo(sx + 21, hillY - 5);
        ctx.closePath();
        ctx.fill();

        // Slender cypress silhouette
        ctx.fillStyle = PALETTE.oliveDark;
        ctx.beginPath();
        ctx.ellipse(sx - 17, hillY - 8, 3.2, 11, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  drawBoats(ctx, boats, camera, seaScreenY, time) {
    if (seaScreenY > this.viewH + 40) return;
    const wrapW = this.viewW + 460;
    ctx.save();
    for (let i = 0; i < boats.length; i++) {
      const b = boats[i];
      const bx = ((b.x + time * b.drift - camera.x * 0.26) % wrapW + wrapW) % wrapW - 180;
      const by = seaScreenY - 8 + Math.sin(time * 1.8 + i) * 2.5;
      const s = b.scale * 0.85;

      ctx.save();
      ctx.translate(bx, by);
      ctx.scale(s, s);
      // Hull
      ctx.fillStyle = PALETTE.wood;
      ctx.beginPath();
      ctx.moveTo(-14, 0);
      ctx.lineTo(14, 0);
      ctx.lineTo(10, 6);
      ctx.lineTo(-10, 6);
      ctx.closePath();
      ctx.fill();
      // Sail
      ctx.fillStyle = b.sailTint;
      ctx.beginPath();
      ctx.moveTo(-1, -2);
      ctx.lineTo(-1, -28);
      ctx.lineTo(12, -4);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  drawChimneyUpdrafts(ctx, chimneys, viewLeft, viewRight, time) {
    for (let i = 0; i < chimneys.length; i++) {
      const ch = chimneys[i];
      if (ch.x + ch.colW < viewLeft || ch.x - ch.colW > viewRight) continue;

      // Organic soft tapered rising air plume (no boxy rectangular edge!)
      ctx.save();
      for (let band = 0; band < 4; band++) {
        const bf = band / 4;
        const plumeY = ch.y - 36 - bf * (ch.colH * 0.78);
        const plumeR = 26 + bf * 30;
        const g = ctx.createRadialGradient(ch.x, plumeY, 4, ch.x, plumeY, plumeR);
        g.addColorStop(0, `rgba(255, 248, 231, ${(0.20 - bf * 0.04).toFixed(3)})`);
        g.addColorStop(1, 'rgba(255, 248, 231, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(ch.x, plumeY, plumeR, 0, Math.PI * 2);
        ctx.fill();
      }

      // Animated rising smoke swirl puffs
      for (let p = 0; p < 7; p++) {
        const cycle = (time * 0.65 + p / 7 + ch.phase * 0.1) % 1;
        const py = ch.y - 6 - cycle * ch.colH;
        const sway = Math.sin(cycle * Math.PI * 3 + time * 1.8 + ch.phase) * (8 + cycle * 22);
        const radius = 8 + cycle * 22;
        ctx.fillStyle = PALETTE.cream;
        ctx.globalAlpha = (1 - cycle) * 0.44;
        ctx.beginPath();
        ctx.arc(ch.x + sway, py, radius, 0, Math.PI * 2);
        ctx.fill();
      }

      // Soft curved upward wind ribbons inside column
      ctx.strokeStyle = PALETTE.cream;
      ctx.lineCap = 'round';
      ctx.lineWidth = 2;
      for (let w = 0; w < 2; w++) {
        const cycle = (time * 0.85 + w * 0.5 + ch.phase) % 1;
        const y0 = ch.y - cycle * (ch.colH - 35);
        const xOff = w === 0 ? -16 : 16;
        ctx.globalAlpha = Math.sin(cycle * Math.PI) * 0.48;
        ctx.beginPath();
        ctx.moveTo(ch.x + xOff, y0 + 28);
        ctx.quadraticCurveTo(ch.x + xOff * 0.2, y0 + 8, ch.x + xOff, y0 - 18);
        ctx.stroke();

        // Tiny upward chevron tip
        ctx.beginPath();
        ctx.moveTo(ch.x + xOff - 4, y0 - 12);
        ctx.lineTo(ch.x + xOff, y0 - 20);
        ctx.lineTo(ch.x + xOff + 4, y0 - 12);
        ctx.stroke();
      }
      ctx.restore();

      // Terracotta chimney stack itself
      ctx.save();
      ctx.fillStyle = PALETTE.terracotta[1];
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(ch.x - ch.w * 0.5, ch.y, ch.w, ch.h + 12, 2);
      ctx.fill();
      ctx.stroke();

      // Lip crown
      ctx.fillStyle = PALETTE.cream;
      ctx.beginPath();
      ctx.roundRect(ch.x - ch.w * 0.65, ch.y - 4, ch.w * 1.3, 8, 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  drawBuilding(ctx, b, sky, time) {
    ctx.save();
    const bottomY = WORLD.SEA_Y + 95;
    const bodyH = bottomY - b.y;

    // 1. Terrace potted olive & cypress trees behind roof lip
    for (let i = 0; i < b.trees.length; i++) {
      const tr = b.trees[i];
      const tx = b.x + tr.rx;
      const ty = getRoofY(b, tx);
      this.drawTree(ctx, tx, ty, tr, time);
    }

    // 2. Lighthouse tower on Checkpoint Plazas (every 400m)
    if (b.lighthouse) {
      this.drawLighthouse(ctx, b.x + b.lighthouse.rx, b.y, b.lighthouse, sky, time);
    }

    // 3. Main plaster building facade matching exact roof slope/gable silhouette
    ctx.fillStyle = b.plaster;
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(b.x, bottomY);
    ctx.lineTo(b.x, getRoofY(b, b.x));
    if (b.roofStyle === 'gable') {
      const peakX = b.x + b.w * (b.gablePeakT ?? 0.5);
      ctx.lineTo(peakX, b.y - b.roofH);
      ctx.lineTo(b.x + b.w, getRoofY(b, b.x + b.w));
    } else {
      ctx.lineTo(b.x + b.w, getRoofY(b, b.x + b.w));
    }
    ctx.lineTo(b.x + b.w, bottomY);
    ctx.closePath();
    ctx.fill();

    // Clip interior shadows and plinth cleanly inside building silhouette
    ctx.save();
    ctx.clip();

    // Soft warm right-side plaster shadow band
    ctx.fillStyle = PALETTE.shadow;
    ctx.globalAlpha = 0.48;
    ctx.fillRect(b.x + b.w - 22, b.y - b.roofH - 10, 22, bodyH + b.roofH + 10);
    ctx.globalAlpha = 1;

    // Subtle stone plinth near sea level
    ctx.fillStyle = '#B8AB93';
    ctx.fillRect(b.x, WORLD.SEA_Y - 26, b.w, 120);
    ctx.strokeStyle = 'rgba(43,37,35,0.22)';
    ctx.lineWidth = 1.2;
    for (let sx = b.x + 22; sx < b.x + b.w - 10; sx += 34) {
      ctx.beginPath();
      ctx.moveTo(sx, WORLD.SEA_Y - 26);
      ctx.lineTo(sx, WORLD.SEA_Y + 20);
      ctx.stroke();
    }

    // Eave shadow cast downward beneath roof overhang
    ctx.fillStyle = PALETTE.shadow;
    ctx.globalAlpha = 0.55;
    ctx.beginPath();
    ctx.moveTo(b.x, getRoofY(b, b.x));
    if (b.roofStyle === 'gable') {
      const peakX = b.x + b.w * (b.gablePeakT ?? 0.5);
      ctx.lineTo(peakX, b.y - b.roofH);
      ctx.lineTo(b.x + b.w, getRoofY(b, b.x + b.w));
      ctx.lineTo(b.x + b.w, getRoofY(b, b.x + b.w) + 22);
      ctx.lineTo(peakX, b.y - b.roofH + 22);
      ctx.lineTo(b.x, getRoofY(b, b.x) + 22);
    } else {
      ctx.lineTo(b.x + b.w, getRoofY(b, b.x + b.w));
      ctx.lineTo(b.x + b.w, getRoofY(b, b.x + b.w) + 22);
      ctx.lineTo(b.x, getRoofY(b, b.x) + 22);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Crisp outer ink outline around the exact building walls (no flat top seam!)
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(b.x, bottomY);
    ctx.lineTo(b.x, getRoofY(b, b.x));
    if (b.roofStyle === 'gable') {
      const peakX = b.x + b.w * (b.gablePeakT ?? 0.5);
      ctx.lineTo(peakX, b.y - b.roofH);
      ctx.lineTo(b.x + b.w, getRoofY(b, b.x + b.w));
    } else {
      ctx.lineTo(b.x + b.w, getRoofY(b, b.x + b.w));
    }
    ctx.lineTo(b.x + b.w, bottomY);
    ctx.stroke();

    // 4. Windows with sage shutters, potted geraniums & dusk warm glow
    for (let i = 0; i < b.windows.length; i++) {
      const win = b.windows[i];
      const wx = b.x + win.rx;
      const wy = b.y + win.ry;
      if (wy + win.h > WORLD.SEA_Y - 30) continue;

      // Shutters
      if (win.shutters) {
        ctx.fillStyle = '#6C8B7D';
        ctx.strokeStyle = PALETTE.ink;
        ctx.lineWidth = 1.4;
        ctx.fillRect(wx - 8, wy + 2, 7, win.h - 2);
        ctx.strokeRect(wx - 8, wy + 2, 7, win.h - 2);
        ctx.fillRect(wx + win.w + 1, wy + 2, 7, win.h - 2);
        ctx.strokeRect(wx + win.w + 1, wy + 2, 7, win.h - 2);
      }

      // Window recess (warm charcoal-slate in daylight, sunlit cream lantern glow at dusk)
      ctx.fillStyle = '#4B4440';
      if (sky.windowGlow > 0.05 && win.lit !== false) {
        ctx.fillStyle = lerpRGB([75, 68, 64], [250, 214, 134], sky.windowGlow);
      }
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      if (win.arch) {
        const r = win.w * 0.5;
        ctx.moveTo(wx, wy + win.h);
        ctx.lineTo(wx, wy + r);
        ctx.arc(wx + r, wy + r, r, Math.PI, 0);
        ctx.lineTo(wx + win.w, wy + win.h);
        ctx.closePath();
      } else {
        ctx.rect(wx, wy, win.w, win.h);
      }
      ctx.fill();
      ctx.stroke();

      // Mullion cross
      ctx.strokeStyle = sky.windowGlow > 0.35 ? 'rgba(94,68,48,0.55)' : 'rgba(247,239,226,0.32)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(wx + win.w * 0.5, wy + 2);
      ctx.lineTo(wx + win.w * 0.5, wy + win.h);
      ctx.moveTo(wx, wy + win.h * 0.52);
      ctx.lineTo(wx + win.w, wy + win.h * 0.52);
      ctx.stroke();

      // Window sill
      ctx.fillStyle = PALETTE.cream;
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 1.4;
      ctx.fillRect(wx - 4, wy + win.h, win.w + 8, 5);
      ctx.strokeRect(wx - 4, wy + win.h, win.w + 8, 5);

      // Little terracotta flower pot
      if (win.flower) {
        ctx.fillStyle = PALETTE.terracotta[0];
        ctx.fillRect(wx + win.w * 0.5 - 5, wy + win.h - 6, 10, 6);
        ctx.fillStyle = '#556F61';
        ctx.beginPath();
        ctx.arc(wx + win.w * 0.5, wy + win.h - 8, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#D96B4B';
        ctx.beginPath();
        ctx.arc(wx + win.w * 0.5 - 2, wy + win.h - 10, 2.2, 0, Math.PI * 2);
        ctx.arc(wx + win.w * 0.5 + 3, wy + win.h - 9, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 5. Door on starting Post Office & Checkpoint Plazas
    if (b.door) {
      const dx = b.x + b.door.rx;
      const dy = b.y + b.door.ry;
      ctx.fillStyle = PALETTE.wood;
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      const dr = b.door.w * 0.5;
      ctx.moveTo(dx, dy + b.door.h);
      ctx.lineTo(dx, dy + dr);
      ctx.arc(dx + dr, dy + dr, dr, Math.PI, 0);
      ctx.lineTo(dx + b.door.w, dy + b.door.h);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Small brass doorknob
      ctx.fillStyle = PALETTE.ochre;
      ctx.beginPath();
      ctx.arc(dx + b.door.w - 10, dy + b.door.h * 0.58, 3, 0, Math.PI * 2);
      ctx.fill();
    }

    // 6. Wrought-iron balconies
    for (let i = 0; i < (b.balconies || []).length; i++) {
      const bal = b.balconies[i];
      const bx = b.x + bal.rx;
      const by = b.y + bal.ry;
      ctx.fillStyle = PALETTE.shadow;
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 1.8;
      ctx.fillRect(bx, by + 10, bal.w, 6);
      ctx.strokeRect(bx, by + 10, bal.w, 6);
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + bal.w, by);
      for (let rx = bx + 4; rx < bx + bal.w; rx += 8) {
        ctx.moveTo(rx, by);
        ctx.lineTo(rx, by + 10);
      }
      ctx.stroke();
    }

    // 7. Terracotta Post Banner on starting terrace
    if (b.isStart && b.banner) {
      const bx = b.x + b.banner.rx;
      const by = b.y + 12;
      ctx.fillStyle = PALETTE.terracotta[0];
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(bx, by, b.banner.w, 28, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = PALETTE.cream;
      ctx.font = `700 13px ${FONT_SERIF}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('ROOFTOP POST', bx + b.banner.w * 0.5, by + 14.5);
    }

    // 8. Terracotta roof slab with scalloped hand-inked tile lines
    this.drawTerracottaRoof(ctx, b);

    ctx.restore();
  }

  drawTerracottaRoof(ctx, b) {
    const overhang = 9;
    const thick = 16;
    ctx.fillStyle = b.roofColor;
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2.2;

    if (b.roofStyle === 'gable') {
      const peakX = b.x + b.w * (b.gablePeakT ?? 0.5);
      const peakY = b.y - b.roofH;
      ctx.beginPath();
      ctx.moveTo(b.x - overhang, b.y + 4);
      ctx.lineTo(peakX, peakY - 4);
      ctx.lineTo(b.x + b.w + overhang, b.y + 4);
      ctx.lineTo(b.x + b.w + overhang - 2, b.y + thick);
      ctx.lineTo(peakX, peakY + thick - 5);
      ctx.lineTo(b.x - overhang + 2, b.y + thick);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Sunlit ridge highlight
      ctx.strokeStyle = '#E0865E';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(b.x - overhang + 4, b.y + 3);
      ctx.lineTo(peakX, peakY - 2);
      ctx.lineTo(b.x + b.w + overhang - 4, b.y + 3);
      ctx.stroke();

      // Scalloped tile notches along gable eaves
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 1.4;
      for (let tx = b.x; tx <= b.x + b.w - 12; tx += 18) {
        const ty = getRoofY(b, tx + 9) + thick - 2;
        ctx.beginPath();
        ctx.arc(tx + 9, ty - 2, 7, 0.1 * Math.PI, 0.9 * Math.PI);
        ctx.stroke();
      }
    } else if (b.roofStyle === 'shed-down' || b.roofStyle === 'shed-up') {
      const ly = getRoofY(b, b.x);
      const ry = getRoofY(b, b.x + b.w);
      ctx.beginPath();
      ctx.moveTo(b.x - overhang, ly - 3);
      ctx.lineTo(b.x + b.w + overhang, ry - 3);
      ctx.lineTo(b.x + b.w + overhang, ry + thick);
      ctx.lineTo(b.x - overhang, ly + thick);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = '#E0865E';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(b.x - overhang + 3, ly);
      ctx.lineTo(b.x + b.w + overhang - 3, ry);
      ctx.stroke();

      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 1.4;
      for (let tx = b.x + 2; tx < b.x + b.w - 12; tx += 18) {
        const ty = getRoofY(b, tx + 9) + thick - 3;
        ctx.beginPath();
        ctx.arc(tx + 9, ty, 6.5, 0.1 * Math.PI, 0.9 * Math.PI);
        ctx.stroke();
      }
    } else {
      // Flat Mediterranean terrace with terracotta coping
      ctx.beginPath();
      ctx.roundRect(b.x - overhang, b.y - 4, b.w + overhang * 2, thick, 3);
      ctx.fill();
      ctx.stroke();

      // Sunlit top ledge
      ctx.fillStyle = '#DF7B52';
      ctx.fillRect(b.x - overhang + 2, b.y - 3, b.w + overhang * 2 - 4, 5);

      // Subtle vertical tile dividers
      ctx.strokeStyle = 'rgba(43,37,35,0.38)';
      ctx.lineWidth = 1.3;
      for (let tx = b.x + 12; tx < b.x + b.w; tx += 22) {
        ctx.beginPath();
        ctx.moveTo(tx, b.y - 3);
        ctx.lineTo(tx, b.y + thick - 5);
        ctx.stroke();
      }
    }
  }

  drawTree(ctx, x, y, tr, time) {
    const sway = Math.sin(time * 1.4 + x * 0.03) * 2.5;
    ctx.save();
    // Terracotta pot
    ctx.fillStyle = PALETTE.terracotta[0];
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(x - 10, y - 16);
    ctx.lineTo(x + 10, y - 16);
    ctx.lineTo(x + 7, y);
    ctx.lineTo(x - 7, y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    if (tr.kind === 'cypress') {
      ctx.fillStyle = PALETTE.oliveDark;
      ctx.beginPath();
      ctx.ellipse(x + sway * 0.6, y - 16 - tr.r * 1.5, tr.r * 0.48, tr.r * 1.65, sway * 0.015, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      // Olive trunk
      ctx.strokeStyle = PALETTE.wood;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x, y - 16);
      ctx.lineTo(x + sway * 0.4, y - 34);
      ctx.stroke();

      // Dusty sage foliage cluster (clean merged gouache silhouette)
      const r1 = tr.r * 0.68;
      const r2 = tr.r * 0.62;
      const r3 = tr.r * 0.78;
      ctx.fillStyle = PALETTE.ink;
      ctx.beginPath();
      ctx.arc(x - 9 + sway, y - 38, r1 + 1.8, 0, Math.PI * 2);
      ctx.arc(x + 9 + sway, y - 36, r2 + 1.8, 0, Math.PI * 2);
      ctx.arc(x + sway, y - 47, r3 + 1.8, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = PALETTE.sage;
      ctx.beginPath();
      ctx.arc(x - 9 + sway, y - 38, r1, 0, Math.PI * 2);
      ctx.arc(x + 9 + sway, y - 36, r2, 0, Math.PI * 2);
      ctx.arc(x + sway, y - 47, r3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawLighthouse(ctx, x, groundY, lh, sky, time) {
    const w = lh.w;
    const h = lh.h;
    const topY = groundY - h;

    ctx.save();
    // Soft rotating warm sunbeam cone (especially painterly at golden hour & dusk!)
    const beamAlpha = 0.09 + sky.windowGlow * 0.16;
    const sweep = Math.sin(time * 0.9) * 0.16;
    ctx.save();
    ctx.translate(x, topY + 14);
    ctx.rotate(sweep);
    const beamGrad = ctx.createLinearGradient(0, 0, -240, -60);
    beamGrad.addColorStop(0, `rgba(255, 240, 195, ${beamAlpha.toFixed(3)})`);
    beamGrad.addColorStop(1, 'rgba(255, 240, 195, 0)');
    ctx.fillStyle = beamGrad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-260, -85);
    ctx.lineTo(-260, 45);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Striped tapered cream & terracotta lighthouse tower
    const stripes = 5;
    for (let s = 0; s < stripes; s++) {
      const t0 = s / stripes;
      const t1 = (s + 1) / stripes;
      const y0 = groundY - t0 * h;
      const y1 = groundY - t1 * h;
      const w0 = lerp(w, w * 0.56, t0);
      const w1 = lerp(w, w * 0.56, t1);

      ctx.fillStyle = s % 2 === 0 ? PALETTE.cream : PALETTE.terracotta[0];
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x - w0 * 0.5, y0);
      ctx.lineTo(x + w0 * 0.5, y0);
      ctx.lineTo(x + w1 * 0.5, y1);
      ctx.lineTo(x - w1 * 0.5, y1);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Lantern balcony
    ctx.fillStyle = PALETTE.ink;
    ctx.fillRect(x - w * 0.36, topY - 4, w * 0.72, 7);

    // Warm lantern glass room
    ctx.fillStyle = '#FFE9A8';
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2;
    ctx.fillRect(x - w * 0.25, topY - 30, w * 0.5, 26);
    ctx.strokeRect(x - w * 0.25, topY - 30, w * 0.5, 26);

    // Conical terracotta roof dome
    ctx.fillStyle = PALETTE.terracotta[1];
    ctx.beginPath();
    ctx.moveTo(x - w * 0.34, topY - 30);
    ctx.lineTo(x, topY - 58);
    ctx.lineTo(x + w * 0.34, topY - 30);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  drawMailbox(ctx, mb, time) {
    const { x, y, captured, flagAngle, captureFlash, meters } = mb;
    ctx.save();

    // Subtle vertical checkpoint ribbon beam up into the sky (easy sightline!)
    if (!captured) {
      const beamAlpha = 0.14 + Math.sin(time * 2.5) * 0.05;
      ctx.fillStyle = `rgba(224, 159, 62, ${beamAlpha.toFixed(3)})`;
      ctx.fillRect(x - 16, y - 340, 32, 340);

      // Tiny overhead flag banner pointing at the postbox
      ctx.fillStyle = PALETTE.ochre;
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(x - 28, y - 108 + Math.sin(time * 3) * 3, 56, 22, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = PALETTE.ink;
      ctx.font = `700 12px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${meters}m`, x, y - 97 + Math.sin(time * 3) * 3);
    } else if (captureFlash > 0) {
      ctx.fillStyle = `rgba(255, 248, 231, ${(captureFlash * 0.45).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, y - 42, (1 - captureFlash) * 95 + 24, 0, Math.PI * 2);
      ctx.fill();
    }

    // Wooden post
    ctx.fillStyle = PALETTE.wood;
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2;
    ctx.fillRect(x - 6, y - 46, 12, 46);
    ctx.strokeRect(x - 6, y - 46, 12, 46);

    // Coastal arched mailbox body
    ctx.fillStyle = captured ? '#3B7A82' : PALETTE.terracotta[0];
    ctx.beginPath();
    ctx.roundRect(x - 24, y - 74, 48, 32, [14, 14, 3, 3]);
    ctx.fill();
    ctx.stroke();

    // Cream brass door rim & emblem
    ctx.fillStyle = PALETTE.cream;
    ctx.beginPath();
    ctx.roundRect(x - 16, y - 66, 32, 16, 4);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = PALETTE.ochre;
    ctx.beginPath();
    ctx.arc(x, y - 58, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // Animated red/terracotta postal flag that flips up when captured!
    ctx.save();
    ctx.translate(x + 22, y - 58);
    ctx.rotate(-Math.PI * 0.5 * flagAngle);
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(18, 0);
    ctx.stroke();
    ctx.fillStyle = captured ? PALETTE.ochre : PALETTE.cream;
    ctx.beginPath();
    ctx.rect(12, -10, 12, 10);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  drawAwning(ctx, a) {
    const comp = a.compression; // >0 pressed down, <0 springing up
    const squashY = comp * 14;
    const stretchX = comp * 10;
    const leftX = a.x - stretchX;
    const w = a.w + stretchX * 2;
    const topY = a.y + squashY;
    const h = Math.max(12, a.h - squashY * 0.35);

    ctx.save();

    // Wooden support poles anchoring awning cleanly
    ctx.strokeStyle = PALETTE.wood;
    ctx.lineWidth = 4.5;
    ctx.lineCap = 'round';
    if (a.onRoof) {
      ctx.beginPath();
      ctx.moveTo(a.x + 12, topY + h * 0.5);
      ctx.lineTo(a.x + 12, a.supportLeft + 4);
      ctx.moveTo(a.x + a.w - 12, topY + h * 0.5);
      ctx.lineTo(a.x + a.w - 12, a.supportRight + 4);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(a.x + 14, topY + h * 0.5);
      ctx.lineTo(a.x + 14, Math.min(WORLD.SEA_Y + 20, a.supportLeft + 24));
      ctx.moveTo(a.x + a.w - 14, topY + h * 0.5);
      ctx.lineTo(a.x + a.w - 14, Math.min(WORLD.SEA_Y + 20, a.supportRight + 24));
      ctx.stroke();
    }

    // Soft grounded shadow underneath awning
    ctx.fillStyle = 'rgba(43,37,35,0.16)';
    ctx.beginPath();
    ctx.ellipse(leftX + w * 0.5, topY + h + 8, w * 0.44, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Striped canopy body (ochre #E09F3E & cream #FFF8E7)
    const stripeW = w / a.stripes;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(leftX + 4, topY);
    ctx.quadraticCurveTo(leftX + w * 0.5, topY + squashY * 0.45, leftX + w - 4, topY);
    ctx.lineTo(leftX + w, topY + h);
    ctx.lineTo(leftX, topY + h);
    ctx.closePath();
    ctx.clip();

    for (let s = 0; s < a.stripes; s++) {
      ctx.fillStyle = s % 2 === 0 ? PALETTE.ochre : PALETTE.cream;
      if (a.hitFlash > 0.2 && s % 2 === 0) {
        ctx.fillStyle = '#F2C15E';
      }
      ctx.fillRect(leftX + s * stripeW - 1, topY - 12, stripeW + 2, h + 28);
    }
    ctx.restore();

    // Crisp hand-inked outline around canopy top
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(leftX + 4, topY);
    ctx.quadraticCurveTo(leftX + w * 0.5, topY + squashY * 0.45, leftX + w - 4, topY);
    ctx.lineTo(leftX + w, topY + h);
    ctx.lineTo(leftX, topY + h);
    ctx.closePath();
    ctx.stroke();

    // Scalloped decorative front fringe
    const scallopR = stripeW * 0.5;
    for (let s = 0; s < a.stripes; s++) {
      const cx = leftX + (s + 0.5) * stripeW;
      ctx.fillStyle = s % 2 === 0 ? PALETTE.ochre : PALETTE.cream;
      ctx.beginPath();
      ctx.arc(cx, topY + h, scallopR, 0, Math.PI);
      ctx.fill();
      ctx.stroke();
    }

    // Subtle cream highlight stroke across bouncy lip so players immediately spot it
    ctx.strokeStyle = PALETTE.cream;
    ctx.globalAlpha = 0.65;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(leftX + 8, topY + 2.5);
    ctx.quadraticCurveTo(leftX + w * 0.5, topY + 2.5 + squashY * 0.45, leftX + w - 8, topY + 2.5);
    ctx.stroke();

    ctx.restore();
  }

  drawLaundryLine(ctx, line, time) {
    ctx.save();

    // Slender wooden masts anchored cleanly to the rooftops beneath them
    if (line.hasPoles) {
      ctx.strokeStyle = PALETTE.wood;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(line.x1, line.y1);
      ctx.lineTo(line.x1, (line.poleBottomY1 ?? line.y1 + 68) + 2);
      ctx.moveTo(line.x2, line.y2);
      ctx.lineTo(line.x2, (line.poleBottomY2 ?? line.y2 + 68) + 2);
      ctx.stroke();
    }

    // Sagging twine rope
    const midX = (line.x1 + line.x2) * 0.5;
    const midY = (line.y1 + line.y2) * 0.5 + line.sag * 2;
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(line.x1, line.y1);
    ctx.quadraticCurveTo(midX, midY, line.x2, line.y2);
    ctx.stroke();

    // Items along line
    for (let i = 0; i < line.items.length; i++) {
      const item = line.items[i];
      const pos = getLineItemPosition(line, item);

      if (item.kind === 'bell') {
        ctx.save();
        ctx.translate(pos.x, pos.y);

        // Chime expanding sound ring on clip!
        if (item.ringFlash > 0) {
          ctx.strokeStyle = PALETTE.ochre;
          ctx.lineWidth = 2.5;
          ctx.globalAlpha = item.ringFlash * 0.85;
          ctx.beginPath();
          ctx.arc(0, 12, 16 + (1 - item.ringFlash) * 44, 0, Math.PI * 2);
          ctx.stroke();
          ctx.globalAlpha = 1;
        }

        const idleSwing = Math.sin(time * 2.1 + pos.x * 0.05) * 0.07;
        ctx.rotate(item.angle + idleSwing);

        // Hanging cord
        ctx.strokeStyle = PALETTE.ink;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, 8);
        ctx.stroke();

        // Warm brass bell body
        ctx.fillStyle = item.rung ? '#F3C767' : '#D9A043';
        ctx.strokeStyle = PALETTE.ink;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(-6, 9);
        ctx.quadraticCurveTo(-8, 18, -11, 22);
        ctx.lineTo(11, 22);
        ctx.quadraticCurveTo(8, 18, 6, 9);
        ctx.arc(0, 9, 6, 0, Math.PI, true);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Highlight glint
        ctx.fillStyle = PALETTE.cream;
        ctx.globalAlpha = 0.7;
        ctx.beginPath();
        ctx.ellipse(-3.5, 13, 2, 4.5, 0.25, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;

        // Bell clapper bead
        ctx.fillStyle = PALETTE.ink;
        ctx.beginPath();
        ctx.arc(0, 24, 3, 0, Math.PI * 2);
        ctx.fill();

        ctx.restore();
      } else if (item.kind === 'flag') {
        const flutter = Math.sin(time * 3.8 + item.phase) * 4 + item.sway * 18;
        ctx.fillStyle = item.color;
        ctx.strokeStyle = PALETTE.ink;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(pos.x - 9, pos.y + 1);
        ctx.lineTo(pos.x + 9, pos.y + 1);
        ctx.lineTo(pos.x + flutter, pos.y + 20);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        // Fluttering Mediterranean linen
        const flutter = Math.sin(time * 3.1 + item.phase) * 5 + item.sway * 22;
        ctx.fillStyle = item.color;
        ctx.strokeStyle = PALETTE.ink;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(pos.x - item.w * 0.5, pos.y + 1);
        ctx.lineTo(pos.x + item.w * 0.5, pos.y + 1);
        ctx.quadraticCurveTo(
          pos.x + item.w * 0.5 + flutter * 0.6,
          pos.y + item.h * 0.5,
          pos.x + item.w * 0.5 + flutter,
          pos.y + item.h
        );
        ctx.lineTo(pos.x - item.w * 0.5 + flutter, pos.y + item.h);
        ctx.quadraticCurveTo(
          pos.x - item.w * 0.5 + flutter * 0.4,
          pos.y + item.h * 0.5,
          pos.x - item.w * 0.5,
          pos.y + 1
        );
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  drawChalkTrajectory(ctx, points, time) {
    ctx.save();
    for (let i = 1; i < points.length; i++) {
      const p = points[i];
      const frac = 1 - i / points.length;
      const wobble = Math.sin(i * 3.7 + time * 4) * 0.6;
      const r = 2.6 + frac * 3.4;

      // Soft ink rim so chalk pops clearly against both cream & cerulean sky
      ctx.fillStyle = PALETTE.ink;
      ctx.globalAlpha = frac * 0.34;
      ctx.beginPath();
      ctx.arc(p.x + wobble + 0.8, p.y + 0.8, r + 1.2, 0, Math.PI * 2);
      ctx.fill();

      // Hand-drawn warm chalk dot
      ctx.fillStyle = PALETTE.cream;
      ctx.globalAlpha = frac * 0.92;
      ctx.beginPath();
      ctx.arc(p.x + wobble, p.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawSlingshotBack(ctx, aiming, pull, parcel, mode) {
    const bx = WORLD.SLING_BASE_X;
    const by = WORLD.SLING_BASE_Y;
    const ox = WORLD.SLING_ORIGIN_X;
    const oy = WORLD.SLING_ORIGIN_Y;

    ctx.save();
    // Base wooden mounting block on terrace
    ctx.fillStyle = PALETTE.wood;
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.roundRect(bx - 18, by - 12, 36, 14, 3);
    ctx.fill();
    ctx.stroke();

    // Back prong of the forked wooden slingshot
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 14;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(bx, by - 8);
    ctx.quadraticCurveTo(bx + 10, by - 36, ox + 16, oy);
    ctx.stroke();

    ctx.strokeStyle = PALETTE.wood;
    ctx.lineWidth = 9.5;
    ctx.beginPath();
    ctx.moveTo(bx, by - 8);
    ctx.quadraticCurveTo(bx + 10, by - 36, ox + 16, oy);
    ctx.stroke();

    // Back elastic band stretched to parcel
    const bandEndX = aiming || mode === 'ready' || mode === 'title' ? parcel.x : ox;
    const bandEndY = aiming || mode === 'ready' || mode === 'title' ? parcel.y : oy;
    if (Math.hypot(bandEndX - ox, bandEndY - oy) < 165) {
      ctx.strokeStyle = '#523426';
      ctx.lineWidth = aiming ? 4.8 : 4;
      ctx.beginPath();
      ctx.moveTo(ox + 16, oy);
      ctx.lineTo(bandEndX, bandEndY);
      ctx.stroke();
    }
    void pull;
    ctx.restore();
  }

  drawSlingshotFront(ctx, aiming, pull, parcel, mode) {
    const bx = WORLD.SLING_BASE_X;
    const by = WORLD.SLING_BASE_Y;
    const ox = WORLD.SLING_ORIGIN_X;
    const oy = WORLD.SLING_ORIGIN_Y;

    ctx.save();
    // Front elastic band stretched to parcel
    const bandEndX = aiming || mode === 'ready' || mode === 'title' ? parcel.x : ox;
    const bandEndY = aiming || mode === 'ready' || mode === 'title' ? parcel.y : oy;
    if (Math.hypot(bandEndX - ox, bandEndY - oy) < 165) {
      // Leather pouch cradling parcel when resting/aiming
      if (aiming || mode === 'ready' || mode === 'title') {
        ctx.fillStyle = PALETTE.woodLight;
        ctx.strokeStyle = PALETTE.ink;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.ellipse(bandEndX - 4, bandEndY + 2, 7, 10, Math.atan2(oy - bandEndY, ox - bandEndX), 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      ctx.strokeStyle = '#7C4B32';
      ctx.lineWidth = aiming ? 5.2 : 4.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ox - 12, oy + 2);
      ctx.lineTo(bandEndX, bandEndY);
      ctx.stroke();
    }

    // Front stem & prong
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 15.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(bx, by - 8);
    ctx.quadraticCurveTo(bx - 6, by - 36, ox - 12, oy + 2);
    ctx.stroke();

    ctx.strokeStyle = PALETTE.woodLight;
    ctx.lineWidth = 10.5;
    ctx.beginPath();
    ctx.moveTo(bx, by - 8);
    ctx.quadraticCurveTo(bx - 6, by - 36, ox - 12, oy + 2);
    ctx.stroke();

    // Twine wraps around fork base
    ctx.strokeStyle = PALETTE.cream;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(bx - 7, by - 22);
    ctx.lineTo(bx + 7, by - 20);
    ctx.moveTo(bx - 7, by - 17);
    ctx.lineTo(bx + 7, by - 15);
    ctx.stroke();

    // Tiny terracotta tension arc at high pull
    if (aiming && pull && pull.ratio > 0.7) {
      ctx.strokeStyle = PALETTE.terracotta[0];
      ctx.globalAlpha = (pull.ratio - 0.65) * 1.4;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(ox, oy, 26 + Math.sin(performance.now() * 0.04) * 2, 0.3, 2.5);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawWindRibbons(ctx, parcel) {
    const trail = parcel.trail;
    if (trail.length < 3) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (let i = 1; i < trail.length; i++) {
      const p0 = trail[i - 1];
      const p1 = trail[i];
      const frac = i / trail.length;
      const spreadOffset = (4 + p1.spread * 8);
      const nx = -Math.sin(p1.angle);
      const ny = Math.cos(p1.angle);
      const nx0 = -Math.sin(p0.angle);
      const ny0 = Math.cos(p0.angle);

      // Soft cream air ribbon (top wingtip)
      ctx.strokeStyle = p1.diving ? '#E09F3E' : PALETTE.cream;
      ctx.globalAlpha = frac * (p1.diving ? 0.72 : 0.62);
      ctx.lineWidth = frac * (p1.diving ? 4.4 : 3.4);
      ctx.beginPath();
      ctx.moveTo(p0.x + nx0 * spreadOffset, p0.y + ny0 * spreadOffset);
      ctx.lineTo(p1.x + nx * spreadOffset, p1.y + ny * spreadOffset);
      ctx.stroke();

      // Secondary lower wingtip ribbon (warm charcoal ink hint)
      ctx.strokeStyle = p1.diving ? PALETTE.terracotta[0] : PALETTE.ink;
      ctx.globalAlpha = frac * (p1.diving ? 0.36 : 0.22);
      ctx.lineWidth = frac * 2.5;
      ctx.beginPath();
      ctx.moveTo(p0.x - nx0 * spreadOffset, p0.y - ny0 * spreadOffset);
      ctx.lineTo(p1.x - nx * spreadOffset, p1.y - ny * spreadOffset);
      ctx.stroke();
    }
    ctx.restore();
  }

  drawParcel(ctx, parcel, time) {
    ctx.save();
    ctx.translate(parcel.x, parcel.y);
    ctx.rotate(parcel.angle);

    // Subtle gouache dive-energy wind-ring when holding dive or swooping
    if (parcel.diveEnergy > 45 || parcel.swoopFlash > 0.08) {
      const energyAlpha = Math.min(0.62, Math.max(parcel.diveEnergy / 450, parcel.swoopFlash * 0.55));
      ctx.strokeStyle = parcel.diving ? PALETTE.ochre : PALETTE.cream;
      ctx.globalAlpha = energyAlpha;
      ctx.lineWidth = 2.4;
      ctx.setLineDash([7, 7]);
      ctx.beginPath();
      ctx.arc(0, 0, 22 + parcel.swoopFlash * 8, time * 2, time * 2 + Math.PI * 1.45);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }

    // Morph wing silhouette smoothly between tucked dart (0) and broad glider (1)
    const spread = parcel.wingSpread;
    const wingSpan = 9 + spread * 10;
    const noseX = 20 + (1 - spread) * 5;
    const tailX = -17;

    // Under-wing shadow fold
    ctx.fillStyle = '#DFD1B4';
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2.1;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(noseX, 0);
    ctx.lineTo(tailX - 2, wingSpan * 0.85);
    ctx.lineTo(tailX + 5, 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Main sunlit cream envelope glider wing
    ctx.fillStyle = PALETTE.cream;
    ctx.beginPath();
    ctx.moveTo(noseX, 0);
    ctx.lineTo(tailX, -wingSpan);
    ctx.lineTo(tailX + 6, 0);
    ctx.lineTo(tailX + 2, 5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Crisp center paper fold crease
    ctx.strokeStyle = 'rgba(43,37,35,0.45)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(noseX - 1, 0);
    ctx.lineTo(tailX + 5, 0);
    ctx.stroke();

    // Twine parcel stripe & tiny terracotta red wax seal
    ctx.strokeStyle = '#9C724D';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(-2, -wingSpan * 0.42);
    ctx.lineTo(3, 3);
    ctx.stroke();

    ctx.fillStyle = PALETTE.terracotta[0];
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(0, -1, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  drawDragCue(ctx, time) {
    const ox = WORLD.SLING_ORIGIN_X;
    const oy = WORLD.SLING_ORIGIN_Y;
    const cycle = (time * 0.72) % 1;
    const pullEase = cycle < 0.55 ? Math.sin((cycle / 0.55) * Math.PI * 0.5) : 1 - (cycle - 0.55) / 0.45;
    const hx = ox - 12 - pullEase * 68;
    const hy = oy + 14 + pullEase * 32;
    const alpha = cycle < 0.85 ? 0.9 : (1 - cycle) / 0.15;

    ctx.save();
    ctx.globalAlpha = Math.max(0, alpha);

    // Subtle dotted drag arrow
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2.2;
    ctx.setLineDash([5, 6]);
    ctx.beginPath();
    ctx.moveTo(ox - 10, oy + 12);
    ctx.lineTo(ox - 78, oy + 46);
    ctx.stroke();
    ctx.setLineDash([]);

    // Hand-drawn soft cream pointer circle
    ctx.fillStyle = PALETTE.cream;
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(hx, hy, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Inner dot
    ctx.fillStyle = PALETTE.terracotta[0];
    ctx.beginPath();
    ctx.arc(hx, hy, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // Crisp pill floating cleanly in open sky above slingshot
    ctx.fillStyle = 'rgba(255, 248, 231, 0.92)';
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(ox - 84, oy - 56, 152, 24, 12);
    ctx.fill();
    ctx.stroke();

    ctx.font = `700 10.5px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = PALETTE.ink;
    ctx.fillText('DRAG BACK TO LAUNCH', ox - 8, oy - 43.5);

    ctx.restore();
  }

  drawForegroundSea(ctx, viewLeft, viewRight, sky, time) {
    const seaY = WORLD.SEA_Y;
    ctx.save();

    // Back swell wave
    ctx.fillStyle = sky.seaTop;
    ctx.beginPath();
    ctx.moveTo(viewLeft, seaY + 140);
    for (let x = Math.floor(viewLeft / 28) * 28; x <= viewRight + 28; x += 28) {
      const wy = seaY - 5 + Math.sin(x * 0.018 + time * 1.9) * 5;
      ctx.lineTo(x, wy);
    }
    ctx.lineTo(viewRight + 28, seaY + 140);
    ctx.closePath();
    ctx.fill();

    // Front teal wave
    ctx.fillStyle = sky.seaBot;
    ctx.beginPath();
    ctx.moveTo(viewLeft, seaY + 140);
    for (let x = Math.floor(viewLeft / 24) * 24; x <= viewRight + 24; x += 24) {
      const wy = seaY + 4 + Math.sin(x * 0.024 - time * 2.4) * 5.5;
      ctx.lineTo(x, wy);
    }
    ctx.lineTo(viewRight + 24, seaY + 140);
    ctx.closePath();
    ctx.fill();

    // Hand-inked sunlit foam crest
    ctx.strokeStyle = PALETTE.cream;
    ctx.globalAlpha = 0.65;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    for (let x = Math.floor(viewLeft / 24) * 24; x <= viewRight + 24; x += 24) {
      const wy = seaY + 4 + Math.sin(x * 0.024 - time * 2.4) * 5.5;
      if (x <= viewLeft + 24) ctx.moveTo(x, wy);
      else ctx.lineTo(x, wy);
    }
    ctx.stroke();

    ctx.restore();
  }

  drawParticles(ctx, particles) {
    ctx.save();
    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const lifeRatio = Math.max(0, p.life / p.maxLife);
      ctx.globalAlpha = lifeRatio * (p.alpha ?? 1);
      ctx.fillStyle = p.color;

      if (p.shape === 'rect') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot || 0);
        ctx.fillRect(-p.size * 0.5, -p.size * 0.3, p.size, p.size * 0.6);
        ctx.restore();
      } else if (p.shape === 'ring') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2.2 * lifeRatio;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (1.8 - lifeRatio * 0.8), 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (p.grow ? 1.5 - lifeRatio * 0.5 : lifeRatio), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  drawPopups(ctx, popups) {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i < popups.length; i++) {
      const pop = popups[i];
      const t = 1 - pop.life / pop.maxLife;
      const scale = t < 0.15 ? lerp(0.55, 1.18, t / 0.15) : lerp(1.18, 0.96, (t - 0.15) / 0.85);
      const alpha = t < 0.65 ? 1 : (1 - t) / 0.35;

      ctx.save();
      ctx.translate(pop.x, pop.y);
      ctx.scale(scale, scale);
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.font = `700 ${pop.size || 20}px ${FONT_SERIF}`;
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 4.2;
      ctx.lineJoin = 'round';
      ctx.strokeText(pop.text, 0, 0);
      ctx.fillStyle = pop.color || PALETTE.cream;
      ctx.fillText(pop.text, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }

  drawHUD(ctx, parcel, totalStamps, runStamps, time, bannerToast, mode) {
    const pad = this.viewW < 600 ? 12 : 18;
    const distM = Math.floor(parcel.maxDistancePx / WORLD.PIXELS_PER_METER);
    const nextGoal = (Math.floor(distM / WORLD.CHECKPOINT_METERS) + 1) * WORLD.CHECKPOINT_METERS;
    const segProgress = (distM % WORLD.CHECKPOINT_METERS) / WORLD.CHECKPOINT_METERS;

    ctx.save();

    // Top-left: Distance & Checkpoint Progress Stamp Pill
    ctx.fillStyle = 'rgba(255, 248, 231, 0.92)';
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(pad, pad, 146, 52, 8);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = PALETTE.ink;
    ctx.font = `700 22px ${FONT_SERIF}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`${distM}m`, pad + 12, pad + 6);

    ctx.font = `700 10px ${FONT_SANS}`;
    ctx.fillStyle = PALETTE.terracotta[0];
    ctx.textAlign = 'right';
    ctx.fillText(`${nextGoal}m`, pad + 134, pad + 13);

    // Mini checkpoint progress bar
    ctx.fillStyle = '#E6DAC1';
    ctx.beginPath();
    ctx.roundRect(pad + 12, pad + 36, 122, 7, 4);
    ctx.fill();
    ctx.fillStyle = PALETTE.ochre;
    if (segProgress > 0.01) {
      ctx.beginPath();
      ctx.roundRect(pad + 12, pad + 36, Math.max(7, 122 * segProgress), 7, 4);
      ctx.fill();
    }

    // Top-right (left of Help & Mute buttons): Postage Stamp bank + live run gain
    const btnSpace = this.viewW < 600 ? 92 : 102;
    const stampRight = this.viewW - pad - btnSpace;
    const stampW = this.viewW < 600 ? 92 : 108;
    ctx.fillStyle = 'rgba(255, 248, 231, 0.92)';
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(stampRight - stampW, pad, stampW, 42, 8);
    ctx.fill();
    ctx.stroke();

    // Cute miniature postage stamp icon
    const ix = stampRight - stampW + 18;
    const iy = pad + 21;
    ctx.fillStyle = PALETTE.terracotta[0];
    ctx.beginPath();
    ctx.roundRect(ix - 9, iy - 11, 18, 22, 2);
    ctx.fill();
    ctx.strokeStyle = PALETTE.cream;
    ctx.lineWidth = 1.6;
    ctx.strokeRect(ix - 6, iy - 8, 12, 16);

    ctx.fillStyle = PALETTE.ink;
    ctx.font = `700 18px ${FONT_SERIF}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const shownStamps = mode === 'playing' ? totalStamps + runStamps : totalStamps;
    ctx.fillText(`${shownStamps}`, stampRight - 11, pad + 22);

    // Live combo ribbon badge (appears when combo >= 2)
    if (parcel.combo >= 2 && mode === 'playing') {
      const pulse = 1 + Math.sin(time * 9) * 0.04;
      ctx.save();
      ctx.translate(this.viewW * 0.5, pad + 24);
      ctx.scale(pulse, pulse);
      ctx.fillStyle = PALETTE.ochre;
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.roundRect(-42, -16, 84, 32, 16);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = PALETTE.ink;
      ctx.font = `700 16px ${FONT_SERIF}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`×${parcel.combo}`, 0, 1);
      ctx.restore();
    }

    // Time-of-day milestone banner toast
    if (bannerToast && bannerToast.life > 0) {
      const t = Math.min(1, bannerToast.life / 0.4, (bannerToast.maxLife - bannerToast.life) / 0.35 + 0.05);
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, t));
      ctx.translate(this.viewW * 0.5, this.viewH * 0.19);
      ctx.fillStyle = PALETTE.cream;
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.roundRect(-124, -22, 248, 44, 10);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = PALETTE.terracotta[0];
      ctx.font = `700 18px ${FONT_SERIF}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(bannerToast.text, 0, 1);
      ctx.restore();
    }

    ctx.restore();
  }

  drawDiveCue(ctx, time) {
    const cx = this.viewW * 0.5;
    const cy = this.viewH - 54;
    const pulse = 1 + Math.sin(time * 5.2) * 0.06;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(pulse, pulse);

    ctx.fillStyle = 'rgba(255, 248, 231, 0.92)';
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-84, -20, 168, 40, 20);
    ctx.fill();
    ctx.stroke();

    // Small downward arrow icon
    ctx.fillStyle = PALETTE.terracotta[0];
    ctx.beginPath();
    ctx.moveTo(-60, -4);
    ctx.lineTo(-48, -4);
    ctx.lineTo(-54, 7);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = PALETTE.ink;
    ctx.font = `700 13px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('HOLD TO DIVE', 8, 1);

    ctx.restore();
  }

  drawAwningHint(ctx, a, time) {
    const cx = a.x + a.w * 0.5;
    const bounce = Math.abs(Math.sin(time * 4.2)) * 9;
    const cy = a.y - 34 - bounce;

    ctx.save();
    // Little bouncing pill showing the striped awning acts like a spring!
    ctx.fillStyle = 'rgba(255, 248, 231, 0.94)';
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 1.9;
    ctx.beginPath();
    ctx.roundRect(cx - 48, cy - 13, 96, 26, 13);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = PALETTE.terracotta[0];
    ctx.font = `800 11px ${FONT_SANS}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('BOUNCE! ↑', cx, cy + 0.5);

    // Cute spring chevron pointing down to the awning
    ctx.strokeStyle = PALETTE.terracotta[0];
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - 6, cy + 18);
    ctx.lineTo(cx, cy + 25);
    ctx.lineTo(cx + 6, cy + 18);
    ctx.stroke();
    ctx.restore();
  }

  drawDemoPointer(ctx, ptr, time) {
    ctx.save();
    const pulse = ptr.pressing ? 0.9 + Math.sin(time * 12) * 0.08 : 1;
    ctx.translate(ptr.x, ptr.y);
    ctx.scale(pulse, pulse);

    if (ptr.pressing) {
      ctx.strokeStyle = PALETTE.ochre;
      ctx.globalAlpha = 0.72;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 22 + Math.sin(time * 10) * 3, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    // Warm illustrated hand/pointer dot
    ctx.fillStyle = PALETTE.cream;
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(0, 0, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = ptr.pressing ? PALETTE.terracotta[0] : PALETTE.ochre;
    ctx.beginPath();
    ctx.arc(0, 0, 5, 0, Math.PI * 2);
    ctx.fill();

    if (ptr.label) {
      ctx.font = `800 11px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const w = Math.max(82, ptr.label.length * 7.2 + 20);
      ctx.fillStyle = 'rgba(255, 248, 231, 0.94)';
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(-w * 0.5, 19, w, 24, 12);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = PALETTE.ink;
      ctx.fillText(ptr.label, 0, 31.5);
    }

    ctx.restore();
  }
}
