// Main game loop, fixed-timestep simulation, input handling, and UI state machine
// for ROOFTOP POST.

import { poki, loadSave, persistSave } from './poki.js';
import { SoundEngine } from './audio.js';
import { TownWorld, WORLD, PALETTE } from './world.js';
import {
  PHYSICS,
  UPGRADE_MAX_LEVEL,
  getUpgradeCost,
  getUpgradeStats,
  createInitialParcel,
  clampPull,
  computeLaunchVelocity,
  predictTrajectory,
  stepParcelPhysics,
  calculateRunReward,
} from './physics.js';
import { GouacheRenderer } from './renderer.js';

class RooftopPostGame {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.renderer = new GouacheRenderer(this.canvas);
    this.save = loadSave();
    this.audio = new SoundEngine(this.save.muted);
    this.world = new TownWorld(Date.now() & 0xfffffff);

    this.stats = getUpgradeStats(this.save.upgrades);
    this.parcel = createInitialParcel();

    // State machine: 'title' | 'ready' | 'playing' | 'paused' | 'ended'
    this.mode = 'title';
    this.time = 0;
    this.timeOfDay = 0;
    this.targetTimeOfDay = 0;
    this.accumulator = 0;
    this.lastFrameTime = performance.now();

    // Camera with smooth velocity look-ahead & subtle micro-shake
    this.camera = {
      x: -115,
      y: 25,
      zoom: this.renderer.worldScale,
      shakeMag: 0,
      shakeX: 0,
      shakeY: 0,
    };

    // Input state
    this.aiming = false;
    this.activePointerId = null;
    this.dragStartScreen = { x: 0, y: 0 };
    this.pull = { px: 0, py: 0, mag: 0, ratio: 0 };
    this.trajectory = [];
    this.spaceHeld = false;

    // Juice VFX pools
    this.particles = [];
    this.popups = [];
    this.bannerToast = null;

    // Run reward state
    this.lastReward = null;
    this.doubledThisRun = false;
    this.pendingEndTimer = 0;
    this.gameplayStartedForRun = false;

    // Cache DOM elements
    this.elTitle = document.getElementById('title-overlay');
    this.elTitleBest = document.getElementById('title-best');
    this.elPause = document.getElementById('pause-overlay');
    this.elEnd = document.getElementById('end-overlay');
    this.elMute = document.getElementById('mute-btn');
    this.elIconOn = document.getElementById('icon-sound-on');
    this.elIconOff = document.getElementById('icon-sound-off');

    this.elEndHeadline = document.getElementById('end-headline');
    this.elEndDist = document.getElementById('end-dist');
    this.elEndBest = document.getElementById('end-best-badge');
    this.elBankStamps = document.getElementById('bank-stamps');
    this.elStatDist = document.getElementById('stat-dist');
    this.elStatAwnings = document.getElementById('stat-awnings');
    this.elStatBells = document.getElementById('stat-bells');
    this.elStatPosts = document.getElementById('stat-posts');
    this.elStatEarned = document.getElementById('stat-earned');
    this.elBtnLaunch = document.getElementById('btn-launch');
    this.elBtnDouble = document.getElementById('btn-double-ad');
    this.elBtnResume = document.getElementById('btn-resume');

    this.upgradeButtons = {
      elastic: document.getElementById('upg-elastic'),
      fold: document.getElementById('upg-fold'),
      lucky: document.getElementById('upg-lucky'),
    };

    this.updateMuteIcon();
    this.updateTitleBest();
    this.bindEvents();
    this.initPoki();

    this.resetCameraImmediate();
    requestAnimationFrame((t) => this.loop(t));
  }

  async initPoki() {
    await poki.init();
  }

  bindEvents() {
    window.addEventListener('resize', () => {
      this.renderer.resize();
      if (this.mode === 'title' || this.mode === 'ready') {
        this.resetCameraImmediate();
      }
    });

    // Pointer input (unified Mouse & Touch)
    this.canvas.addEventListener('pointerdown', (e) => this.onPointerDown(e));
    window.addEventListener('pointermove', (e) => this.onPointerMove(e));
    window.addEventListener('pointerup', (e) => this.onPointerUp(e));
    window.addEventListener('pointercancel', (e) => this.onPointerUp(e));

    // Keyboard controls (Space to dive, ESC to pause, prevent scrolling)
    window.addEventListener('keydown', (e) => {
      if (
        e.code === 'Space' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight'
      ) {
        e.preventDefault();
      }

      if (e.code === 'Escape' && !e.repeat) {
        this.togglePause();
        return;
      }

      if (e.code === 'Space' && !e.repeat) {
        this.audio.unlock();
        if (this.mode === 'playing' && this.parcel.airborne) {
          this.spaceHeld = true;
          this.parcel.diving = true;
          if (!this.save.hasDived) {
            this.save.hasDived = true;
            persistSave(this.save);
          }
        }
      }
    });

    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        this.spaceHeld = false;
        if (this.mode === 'playing' && this.activePointerId === null) {
          this.parcel.diving = false;
        }
      }
    });

    // Mute toggle
    this.elMute.addEventListener('click', (e) => {
      e.stopPropagation();
      this.audio.unlock();
      this.save.muted = !this.save.muted;
      this.audio.setMuted(this.save.muted);
      if (!this.save.muted) this.audio.playTap();
      this.updateMuteIcon();
      persistSave(this.save);
    });

    // Resume from pause
    this.elBtnResume.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playTap();
      if (this.mode === 'paused') {
        this.mode = 'playing';
        this.elPause.classList.remove('visible');
        this.lastFrameTime = performance.now();
        poki.gameplayStart();
      }
    });

    // Launch Again (fires Poki commercialBreak with muted audio!)
    this.elBtnLaunch.addEventListener('click', async () => {
      this.audio.unlock();
      this.audio.playTap();
      this.elBtnLaunch.disabled = true;
      this.elBtnDouble.disabled = true;

      await poki.commercialBreak(
        () => this.audio.setAdMuted(true),
        () => this.audio.setAdMuted(false)
      );

      this.startFreshRun();
    });

    // Optional 2x Stamps (Rewarded Ad)
    this.elBtnDouble.addEventListener('click', async () => {
      if (this.doubledThisRun || !this.lastReward) return;
      this.audio.unlock();
      this.audio.playTap();
      this.elBtnDouble.disabled = true;
      this.elBtnDouble.textContent = 'Loading...';

      const rewarded = await poki.rewardedBreak(
        () => this.audio.setAdMuted(true),
        () => this.audio.setAdMuted(false)
      );

      if (rewarded && !this.doubledThisRun && this.lastReward) {
        this.doubledThisRun = true;
        const extra = this.lastReward.totalStamps;
        this.save.stamps += extra;
        persistSave(this.save);
        this.audio.playCheckpoint();
        this.elBtnDouble.textContent = 'Doubled! ✓';
        this.elStatEarned.textContent = `+${extra * 2}`;
        this.refreshUpgradeUI();
      } else {
        this.elBtnDouble.textContent = '2x Stamps (Ad)';
        this.elBtnDouble.disabled = false;
      }
    });

    // 3 one-tap upgrade cards
    Object.entries(this.upgradeButtons).forEach(([key, btn]) => {
      btn.addEventListener('click', () => this.tryBuyUpgrade(key, btn));
    });
  }

  onPointerDown(e) {
    if (e.button !== undefined && e.button !== 0) return;
    this.audio.unlock();

    if (this.mode === 'title' || this.mode === 'ready') {
      this.aiming = true;
      this.activePointerId = e.pointerId;
      this.dragStartScreen = { x: e.clientX, y: e.clientY };
      this.pull = { px: 0, py: 0, mag: 0, ratio: 0 };
      this.trajectory = [];
      this.canvas.classList.add('dragging');
      this.audio.resetStretch();
      // Hide title card cleanly as soon as player grabs the slingshot
      if (this.mode === 'title') {
        this.mode = 'ready';
        this.elTitle.classList.add('hidden');
      }
      // Fire Poki gameplayStart strictly on player's first drag (never twice in a row)
      if (!this.gameplayStartedForRun) {
        this.gameplayStartedForRun = true;
        poki.gameplayStart();
      }
    } else if (this.mode === 'playing') {
      this.activePointerId = e.pointerId;
      if (this.parcel.airborne) {
        this.parcel.diving = true;
        if (!this.save.hasDived) {
          this.save.hasDived = true;
          persistSave(this.save);
        }
      }
    }
  }

  onPointerMove(e) {
    if (this.activePointerId !== e.pointerId) return;
    if (!this.aiming || (this.mode !== 'ready' && this.mode !== 'title')) return;

    const rawDx = (e.clientX - this.dragStartScreen.x) / this.camera.zoom;
    const rawDy = (e.clientY - this.dragStartScreen.y) / this.camera.zoom;

    // Require dragging generally back/down to pull the pouch
    const pull = clampPull(rawDx, rawDy);
    this.pull = pull;

    this.parcel.x = WORLD.SLING_ORIGIN_X + pull.px * 0.66;
    this.parcel.y = WORLD.SLING_ORIGIN_Y + pull.py * 0.66;
    this.parcel.angle = Math.atan2(-pull.py, Math.max(8, -pull.px));

    if (pull.mag >= PHYSICS.MIN_PULL) {
      const vel = computeLaunchVelocity(pull, this.stats);
      this.trajectory = predictTrajectory(
        this.parcel.x,
        this.parcel.y,
        vel.vx,
        vel.vy,
        this.stats,
        0.6,
        16
      );
      this.audio.playStretchCreak(pull.ratio);
    } else {
      this.trajectory = [];
    }
  }

  onPointerUp(e) {
    if (this.activePointerId !== e.pointerId) return;
    this.activePointerId = null;
    this.canvas.classList.remove('dragging');

    if (this.aiming && (this.mode === 'ready' || this.mode === 'title')) {
      this.aiming = false;
      if (this.pull.mag >= PHYSICS.MIN_PULL) {
        this.launchParcel();
      } else {
        // Snap gently back to slingshot rest
        this.parcel.x = WORLD.SLING_ORIGIN_X;
        this.parcel.y = WORLD.SLING_ORIGIN_Y;
        this.parcel.angle = -0.25;
        this.trajectory = [];
      }
    } else if (this.mode === 'playing') {
      if (!this.spaceHeld) {
        this.parcel.diving = false;
      }
    }
  }

  launchParcel() {
    const vel = computeLaunchVelocity(this.pull, this.stats);
    this.parcel.vx = vel.vx;
    this.parcel.vy = vel.vy;
    this.parcel.airborne = true;
    this.parcel.angle = Math.atan2(vel.vy, vel.vx);
    this.trajectory = [];
    this.mode = 'playing';
    this.pendingEndTimer = 0;

    if (!this.save.hasLaunched) {
      this.save.hasLaunched = true;
      persistSave(this.save);
    }

    if (!this.gameplayStartedForRun) {
      this.gameplayStartedForRun = true;
      poki.gameplayStart();
    }

    this.audio.playLaunch(vel.ratio);
    this.camera.shakeMag = 3 + vel.ratio * 4;
    this.spawnBurst(this.parcel.x, this.parcel.y, PALETTE.cream, 10, 140, 0.45);
  }

  togglePause() {
    if (this.mode === 'playing') {
      this.mode = 'paused';
      this.parcel.diving = false;
      this.spaceHeld = false;
      this.elPause.classList.add('visible');
      this.audio.updateWind(0, false, false);
      poki.gameplayStop();
    } else if (this.mode === 'paused') {
      this.mode = 'playing';
      this.elPause.classList.remove('visible');
      this.lastFrameTime = performance.now();
      poki.gameplayStart();
    }
  }

  startFreshRun() {
    this.elEnd.classList.remove('visible');
    this.elTitle.classList.add('hidden');
    this.elBtnLaunch.disabled = false;
    this.elBtnDouble.disabled = false;
    this.elBtnDouble.textContent = '2x Stamps (Ad)';

    this.stats = getUpgradeStats(this.save.upgrades);
    this.world.reset(Math.floor(Math.random() * 999999) + 1);
    this.parcel = createInitialParcel();
    this.particles = [];
    this.popups = [];
    this.bannerToast = null;
    this.aiming = false;
    this.pull = { px: 0, py: 0, mag: 0, ratio: 0 };
    this.trajectory = [];
    this.spaceHeld = false;
    this.activePointerId = null;
    this.doubledThisRun = false;
    this.lastReward = null;
    this.pendingEndTimer = 0;
    this.gameplayStartedForRun = false;

    this.timeOfDay = 0;
    this.targetTimeOfDay = 0;
    this.mode = 'ready';
    this.resetCameraImmediate();
  }

  resetCameraImmediate() {
    const viewW = this.renderer.viewW;
    const viewH = this.renderer.viewH;
    this.camera.zoom = this.renderer.worldScale;
    const vw = viewW / this.camera.zoom;
    const vh = viewH / this.camera.zoom;
    this.camera.x = WORLD.SLING_ORIGIN_X - vw * 0.22;
    this.camera.y = WORLD.SLING_ORIGIN_Y - vh * 0.48;
  }

  tryBuyUpgrade(key, btn) {
    const lvl = this.save.upgrades[key] ?? 0;
    if (lvl >= UPGRADE_MAX_LEVEL) return;
    const cost = getUpgradeCost(key, lvl);
    if (this.save.stamps < cost) return;

    this.audio.unlock();
    this.save.stamps -= cost;
    this.save.upgrades[key] = lvl + 1;
    this.stats = getUpgradeStats(this.save.upgrades);
    persistSave(this.save);

    this.audio.playUpgrade();
    btn.classList.remove('flash');
    void btn.offsetWidth;
    btn.classList.add('flash');
    this.refreshUpgradeUI();
  }

  finishRun() {
    if (this.mode === 'ended') return;
    this.mode = 'ended';
    this.audio.updateWind(0, false, false);
    this.gameplayStartedForRun = false;
    poki.gameplayStop();

    const reward = calculateRunReward(this.parcel, this.stats);
    this.lastReward = reward;

    const isBest = reward.distanceMeters > this.save.bestDistance;
    if (isBest) {
      this.save.bestDistance = reward.distanceMeters;
      poki.happyTime(0.6);
    }
    if (reward.checkpointsHit > this.save.bestCheckpoint) {
      this.save.bestCheckpoint = reward.checkpointsHit;
    }
    this.save.stamps += reward.totalStamps;
    this.save.totalRuns += 1;
    persistSave(this.save);

    this.updateTitleBest();

    // Populate clean postcard overlay
    this.elEndHeadline.textContent = this.parcel.splashed ? 'SPLASH!' : 'DELIVERED!';
    this.elEndDist.textContent = `${reward.distanceMeters}m`;
    this.elEndBest.classList.toggle('visible', isBest);
    this.elStatDist.textContent = `+${reward.distanceStamps}`;
    this.elStatAwnings.textContent = `${reward.awningBounces}`;
    this.elStatBells.textContent = `${reward.bellsRung}`;
    this.elStatPosts.textContent = `${reward.checkpointsHit}`;
    this.elStatEarned.textContent = `+${reward.totalStamps}`;

    this.elBtnLaunch.disabled = false;
    this.elBtnDouble.disabled = false;
    this.elBtnDouble.textContent = '2x Stamps (Ad)';

    this.refreshUpgradeUI();
    this.elEnd.classList.add('visible');
  }

  refreshUpgradeUI() {
    this.elBankStamps.textContent = `${this.save.stamps}`;

    ['elastic', 'fold', 'lucky'].forEach((key) => {
      const btn = this.upgradeButtons[key];
      const lvl = this.save.upgrades[key] ?? 0;
      const maxed = lvl >= UPGRADE_MAX_LEVEL;
      const cost = getUpgradeCost(key, lvl);
      const affordable = !maxed && this.save.stamps >= cost;

      btn.classList.toggle('affordable', affordable);
      btn.classList.toggle('maxed', maxed);
      btn.disabled = maxed || !affordable;

      const pipsEl = document.getElementById(`pips-${key}`);
      let pipsHtml = '';
      for (let i = 0; i < UPGRADE_MAX_LEVEL; i++) {
        pipsHtml += `<span class="pip${i < lvl ? ' filled' : ''}"></span>`;
      }
      pipsEl.innerHTML = pipsHtml;

      const costEl = document.getElementById(`cost-${key}`);
      costEl.textContent = maxed ? 'MAXED' : `${cost} Stamps`;
    });
  }

  updateTitleBest() {
    if (this.save.bestDistance > 0) {
      this.elTitleBest.textContent = `BEST ${this.save.bestDistance}m`;
      this.elTitleBest.style.display = 'inline-block';
    }
  }

  updateMuteIcon() {
    this.elIconOn.style.display = this.save.muted ? 'none' : 'block';
    this.elIconOff.style.display = this.save.muted ? 'block' : 'none';
  }

  handlePhysicsEvents(events) {
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      switch (ev.type) {
        case 'awning': {
          this.audio.playAwningBounce(ev.combo, ev.superBounce);
          this.camera.shakeMag = Math.max(this.camera.shakeMag, ev.superBounce ? 6.5 : 4.2);
          this.spawnBurst(ev.x, ev.y, PALETTE.cream, ev.superBounce ? 14 : 9, 175, 0.48);
          this.spawnBurst(ev.x, ev.y, PALETTE.ochre, ev.superBounce ? 8 : 5, 130, 0.42);
          this.spawnRing(ev.x, ev.y, PALETTE.ochre, ev.superBounce ? 28 : 20);
          const label = ev.superBounce ? `BOING! ×${ev.combo}` : `+${ev.stamps}`;
          this.addPopup(ev.x, ev.y - 26, label, PALETTE.ochre, ev.superBounce ? 24 : 20);
          if (ev.superBounce) {
            this.addPopup(ev.x, ev.y - 52, `+${ev.stamps}`, PALETTE.cream, 16);
          }
          break;
        }
        case 'bell': {
          this.audio.playBellChime(ev.combo);
          this.camera.shakeMag = Math.max(this.camera.shakeMag, 2.2);
          this.spawnBurst(ev.x, ev.y, '#F3C767', 11, 135, 0.55);
          this.spawnRing(ev.x, ev.y, PALETTE.cream, 22);
          this.addPopup(ev.x, ev.y - 20, `♪ +${ev.stamps}`, '#FFE8A3', 20);
          break;
        }
        case 'checkpoint': {
          this.audio.playCheckpoint();
          poki.happyTime(0.45);
          this.camera.shakeMag = Math.max(this.camera.shakeMag, 5);
          // Smoothly shift Mediterranean time-of-day lighting!
          this.targetTimeOfDay = ev.index;
          this.bannerToast = {
            text: `${ev.meters}m · ${ev.themeName}`,
            life: 2.3,
            maxLife: 2.3,
          };
          this.addPopup(ev.x, ev.y - 36, `+${ev.stamps} POST!`, '#FFE8A3', 25);
          this.spawnConfetti(ev.x, ev.y - 20, 22);
          break;
        }
        case 'diveTuck':
          this.audio.playDiveTuck();
          break;
        case 'swoop': {
          this.audio.playSwoop(ev.ratio);
          this.spawnRing(ev.x, ev.y, PALETTE.cream, 18 + ev.ratio * 12);
          if (ev.ratio > 0.48) {
            this.addPopup(ev.x, ev.y - 24, 'SWOOP!', PALETTE.cream, 18);
          }
          break;
        }
        case 'updraft':
          this.audio.playUpdraftPulse();
          if (Math.random() < 0.25) {
            this.particles.push({
              x: ev.x + (Math.random() - 0.5) * 32,
              y: ev.y + 8,
              vx: (Math.random() - 0.5) * 28,
              vy: -90 - Math.random() * 90,
              size: 5 + Math.random() * 5,
              color: PALETTE.cream,
              alpha: 0.65,
              life: 0.5,
              maxLife: 0.5,
              grow: true,
            });
          }
          break;
        case 'roofHop':
          this.audio.playTap();
          this.spawnBurst(ev.x, ev.y, PALETTE.terracotta[0], 6, 95, 0.35);
          break;
        case 'land':
          this.audio.playRoofSlide(Math.min(1, ev.speed / 500));
          this.spawnBurst(ev.x, ev.y, PALETTE.terracotta[0], 8, 90, 0.4);
          break;
        case 'slide':
          this.audio.playRoofSlide(Math.min(1, ev.speed / 450));
          if (Math.random() < 0.3) {
            this.particles.push({
              x: ev.x - 8,
              y: ev.y,
              vx: -30 - Math.random() * 55,
              vy: -18 - Math.random() * 40,
              size: 3 + Math.random() * 3,
              color: Math.random() < 0.5 ? PALETTE.terracotta[0] : PALETTE.cream,
              alpha: 0.7,
              life: 0.32,
              maxLife: 0.32,
            });
          }
          break;
        case 'wallBump':
          this.audio.playTap();
          this.spawnBurst(ev.x, ev.y, PALETTE.plaster[0], 7, 90, 0.35);
          break;
        case 'splash':
          this.audio.playSplash();
          this.camera.shakeMag = Math.max(this.camera.shakeMag, 6);
          this.spawnBurst(ev.x, ev.y, PALETTE.cream, 20, 220, 0.75);
          this.spawnBurst(ev.x, ev.y + 4, '#6CA6AD', 12, 160, 0.65);
          this.pendingEndTimer = 0.52;
          break;
        case 'delivered':
          this.audio.playDelivered();
          this.pendingEndTimer = 0.42;
          break;
      }
    }
  }

  spawnBurst(x, y, color, count, speed, life) {
    for (let i = 0; i < count; i++) {
      const ang = -Math.PI * Math.random() * 1.1 + 0.05;
      const spd = speed * (0.35 + Math.random() * 0.75);
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 30,
        size: 3.5 + Math.random() * 4,
        color,
        alpha: 0.9,
        life: life * (0.7 + Math.random() * 0.45),
        maxLife: life,
        gravity: 240,
      });
    }
  }

  spawnRing(x, y, color, size) {
    this.particles.push({
      x,
      y,
      vx: 0,
      vy: 0,
      size,
      color,
      alpha: 0.85,
      life: 0.34,
      maxLife: 0.34,
      shape: 'ring',
    });
  }

  spawnConfetti(x, y, count) {
    const colors = [PALETTE.terracotta[0], PALETTE.ochre, PALETTE.cream, PALETTE.sage];
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 70 + Math.random() * 210;
      this.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 120,
        size: 7 + Math.random() * 5,
        color: colors[i % colors.length],
        alpha: 0.95,
        life: 0.9 + Math.random() * 0.55,
        maxLife: 1.4,
        gravity: 190,
        shape: 'rect',
        rot: Math.random() * Math.PI,
        rotVel: (Math.random() - 0.5) * 9,
      });
    }
  }

  addPopup(x, y, text, color, size = 20) {
    this.popups.push({
      x,
      y,
      vy: -56,
      text,
      color,
      size,
      life: 0.92,
      maxLife: 0.92,
    });
  }

  updateVFX(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      if (p.gravity) p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.rotVel) p.rot += p.rotVel * dt;
    }

    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pop = this.popups[i];
      pop.life -= dt;
      if (pop.life <= 0) {
        this.popups.splice(i, 1);
        continue;
      }
      pop.y += pop.vy * dt;
      pop.vy *= Math.exp(-2.8 * dt);
    }

    if (this.bannerToast) {
      this.bannerToast.life -= dt;
      if (this.bannerToast.life <= 0) this.bannerToast = null;
    }
  }

  updateCamera(dt) {
    const viewW = this.renderer.viewW;
    const viewH = this.renderer.viewH;
    const baseScale = this.renderer.worldScale;

    if (this.mode === 'title' || this.mode === 'ready') {
      this.camera.zoom += (baseScale - this.camera.zoom) * Math.min(1, dt * 6);
      const vw = viewW / this.camera.zoom;
      const vh = viewH / this.camera.zoom;
      const tx = WORLD.SLING_ORIGIN_X - vw * 0.22;
      const ty = WORLD.SLING_ORIGIN_Y - vh * 0.48;
      this.camera.x += (tx - this.camera.x) * Math.min(1, dt * 5);
      this.camera.y += (ty - this.camera.y) * Math.min(1, dt * 5);
    } else {
      // Smooth dynamic zoom-out at higher altitude/speed so players always read upcoming roofs!
      const speed = Math.hypot(this.parcel.vx, this.parcel.vy);
      const alt = Math.max(0, 320 - this.parcel.y);
      const zoomOut = Math.min(0.24, speed / 4200 + alt / 1600);
      const targetZoom = baseScale * (1 - zoomOut);
      this.camera.zoom += (targetZoom - this.camera.zoom) * Math.min(1, dt * 3.5);

      const vw = viewW / this.camera.zoom;
      const vh = viewH / this.camera.zoom;

      // Velocity-based camera look-ahead
      const lookAheadX = Math.max(70, Math.min(260, this.parcel.vx * 0.34));
      const lookAheadY = Math.max(-70, Math.min(90, this.parcel.vy * 0.14));
      const tx = this.parcel.x + lookAheadX - vw * 0.34;
      const ty = Math.min(WORLD.SEA_Y - vh + 58, Math.max(-180, this.parcel.y + lookAheadY - vh * 0.52));

      this.camera.x += (tx - this.camera.x) * Math.min(1, dt * 6.5);
      this.camera.y += (ty - this.camera.y) * Math.min(1, dt * 5.2);
    }

    // Subtle micro-shake decay
    if (this.camera.shakeMag > 0.08) {
      this.camera.shakeX = (Math.random() - 0.5) * this.camera.shakeMag * 2;
      this.camera.shakeY = (Math.random() - 0.5) * this.camera.shakeMag * 2;
      this.camera.shakeMag *= Math.exp(-16 * dt);
    } else {
      this.camera.shakeMag = 0;
      this.camera.shakeX = 0;
      this.camera.shakeY = 0;
    }
  }

  loop(now) {
    const rawDt = (now - this.lastFrameTime) / 1000;
    this.lastFrameTime = now;
    const dt = Math.min(0.05, Math.max(0, rawDt));

    if (this.mode !== 'paused') {
      this.time += dt;
      // Smoothly transition sky lighting between Morning -> Golden Hour -> Warm Dusk
      this.timeOfDay += (this.targetTimeOfDay - this.timeOfDay) * Math.min(1, dt * 0.72);

      if (this.mode === 'playing') {
        this.accumulator += dt;
        const events = [];
        while (this.accumulator >= PHYSICS.FIXED_DT) {
          stepParcelPhysics(this.parcel, this.world, this.stats, PHYSICS.FIXED_DT, events);
          this.accumulator -= PHYSICS.FIXED_DT;
        }
        if (events.length > 0) this.handlePhysicsEvents(events);

        // Stream procedural rooftops seamlessly ahead of glider
        this.world.ensureGenerated(this.camera.x + this.renderer.viewW / this.camera.zoom + 1600);
        this.world.pruneBehind(this.camera.x - 650);

        const speed = Math.hypot(this.parcel.vx, this.parcel.vy);
        this.audio.updateWind(speed, this.parcel.diving, this.parcel.airborne && !this.parcel.splashed);

        if (this.pendingEndTimer > 0) {
          this.pendingEndTimer -= dt;
          if (this.pendingEndTimer <= 0) {
            this.finishRun();
          }
        }
      } else {
        this.audio.updateWind(0, false, false);
      }

      this.updateVFX(dt);
      this.updateCamera(dt);
    }

    const liveRunStamps =
      Math.round(Math.floor(this.parcel.maxDistancePx / WORLD.PIXELS_PER_METER) * 0.22 * this.stats.coinMultiplier) +
      this.parcel.bonusStamps;

    this.renderer.render({
      world: this.world,
      parcel: this.parcel,
      camera: this.camera,
      time: this.time,
      timeOfDay: this.timeOfDay,
      aiming: this.aiming,
      pull: this.pull,
      trajectory: this.trajectory,
      particles: this.particles,
      popups: this.popups,
      mode: this.mode,
      showDragCue: !this.save.hasLaunched,
      showDiveCue: !this.save.hasDived,
      totalStamps: this.save.stamps,
      runStamps: liveRunStamps,
      bannerToast: this.bannerToast,
    });

    requestAnimationFrame((t) => this.loop(t));
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new RooftopPostGame();
});
