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

    // State machine: 'demo' | 'title' | 'ready' | 'playing' | 'paused' | 'ended'
    this.mode = 'title';
    this.time = 0;
    this.timeOfDay = 0;
    this.targetTimeOfDay = 0;
    this.accumulator = 0;
    this.lastFrameTime = performance.now();

    // Live 4-second auto-demo state (never fires Poki gameplayStart or modifies save!)
    this.demoTime = 0;
    this.demoLaunched = false;
    this.demoStats = getUpgradeStats({ elastic: 0, fold: 0, lucky: 0 });
    this.demoPointer = null;
    this.demoAutoOpenGuide = true;
    this.guideReturnMode = 'title';
    this.deviceMode = this.detectDeviceMode();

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
    this.elHelp = document.getElementById('help-btn');
    this.elIconOn = document.getElementById('icon-sound-on');
    this.elIconOff = document.getElementById('icon-sound-off');

    this.elDemoBar = document.getElementById('demo-bar');
    this.elDemoStep = document.getElementById('demo-step');
    this.elDemoCaption = document.getElementById('demo-caption');
    this.elDemoSkip = document.getElementById('demo-skip');

    this.elGuide = document.getElementById('guide-overlay');
    this.elTabLaptop = document.getElementById('tab-laptop');
    this.elTabPhone = document.getElementById('tab-phone');
    this.elGuideLaunchAct = document.getElementById('guide-launch-act');
    this.elGuideDiveAct = document.getElementById('guide-dive-act');
    this.elBtnGuidePlay = document.getElementById('btn-guide-play');
    this.elBtnGuideDemo = document.getElementById('btn-guide-demo');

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

    this.applyDeviceMode(this.deviceMode);
    this.updateMuteIcon();
    this.updateTitleBest();
    this.bindEvents();
    this.initPoki();

    this.resetCameraImmediate();
    // Play a crisp ~4-second live demo automatically for 1st-time visitors!
    if (!this.save.hasSeenDemo) {
      this.startDemo(true);
    }
    requestAnimationFrame((t) => this.loop(t));
  }

  detectDeviceMode() {
    try {
      const coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
      const small = window.innerWidth <= 640;
      return coarse || small ? 'phone' : 'laptop';
    } catch {
      return 'laptop';
    }
  }

  applyDeviceMode(mode) {
    this.deviceMode = mode === 'phone' ? 'phone' : 'laptop';
    const isPhone = this.deviceMode === 'phone';
    this.elTabLaptop.classList.toggle('active', !isPhone);
    this.elTabLaptop.setAttribute('aria-selected', String(!isPhone));
    this.elTabPhone.classList.toggle('active', isPhone);
    this.elTabPhone.setAttribute('aria-selected', String(isPhone));
    this.elGuideLaunchAct.textContent = isPhone ? 'Touch & drag back' : 'Click & drag back';
    this.elGuideDiveAct.textContent = isPhone ? 'Press & hold screen' : 'Hold Click or Space';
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
        if (this.elGuide.classList.contains('visible')) {
          this.closeGuide();
        } else if (this.mode === 'demo') {
          this.finishDemo(false);
        } else {
          this.togglePause();
        }
        return;
      }

      if (e.code === 'Space' && !e.repeat) {
        this.audio.unlock();
        if (this.mode === 'demo') {
          this.finishDemo(false);
          return;
        }
        if (this.mode === 'playing' && this.parcel.airborne && !this.elGuide.classList.contains('visible')) {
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

    // Help / Quick Guide button
    this.elHelp.addEventListener('click', (e) => {
      e.stopPropagation();
      this.audio.unlock();
      this.audio.playTap();
      if (this.elGuide.classList.contains('visible')) {
        this.closeGuide();
      } else {
        this.openGuide();
      }
    });

    // Device control tabs inside Quick Guide
    this.elTabLaptop.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playTap();
      this.applyDeviceMode('laptop');
    });
    this.elTabPhone.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playTap();
      this.applyDeviceMode('phone');
    });

    // Quick Guide actions
    this.elBtnGuidePlay.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playTap();
      this.closeGuide();
    });
    this.elBtnGuideDemo.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playTap();
      this.elGuide.classList.remove('visible');
      this.startDemo(false);
    });

    // Demo Skip button
    this.elDemoSkip.addEventListener('click', (e) => {
      e.stopPropagation();
      this.audio.unlock();
      this.audio.playTap();
      this.finishDemo(false);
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
    if (this.elGuide.classList.contains('visible')) return;
    this.audio.unlock();

    if (this.mode === 'demo') {
      this.finishDemo(false);
      return;
    }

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

  openGuide() {
    if (this.mode === 'demo') {
      this.finishDemo(false);
    }
    this.guideReturnMode = this.mode;
    if (this.mode === 'playing') {
      this.mode = 'paused';
      this.parcel.diving = false;
      this.spaceHeld = false;
      this.audio.updateWind(0, false, false);
      poki.gameplayStop();
    }
    this.applyDeviceMode(this.deviceMode);
    this.elGuide.classList.add('visible');
  }

  closeGuide() {
    this.elGuide.classList.remove('visible');
    if (this.guideReturnMode === 'playing' && this.mode === 'paused') {
      this.mode = 'playing';
      this.lastFrameTime = performance.now();
      poki.gameplayStart();
    } else if (this.mode === 'title' && this.save.hasSeenDemo) {
      this.elTitle.classList.remove('hidden');
    }
  }

  startDemo(autoOpenGuide = true) {
    this.elTitle.classList.add('hidden');
    this.elEnd.classList.remove('visible');
    this.elPause.classList.remove('visible');
    this.elGuide.classList.remove('visible');

    this.demoAutoOpenGuide = autoOpenGuide;
    this.demoTime = 0;
    this.demoLaunched = false;
    this.demoPointer = null;
    this.aiming = true;
    this.pull = { px: 0, py: 0, mag: 0, ratio: 0 };
    this.trajectory = [];

    // Deterministic seed 1001 + base stats guarantees exact pull -> dive -> awning spring -> double bell!
    this.world.reset(1001);
    this.parcel = createInitialParcel();
    this.particles = [];
    this.popups = [];
    this.bannerToast = null;
    this.timeOfDay = 0;
    this.targetTimeOfDay = 0;
    this.mode = 'demo';
    this.resetCameraImmediate();

    this.elDemoBar.classList.add('visible');
    this.updateDemoCaption();
  }

  updateDemoCaption() {
    const isPhone = this.deviceMode === 'phone';
    const t = this.demoTime;
    if (t < 1.0) {
      this.elDemoStep.textContent = '1/4 · AIM';
      this.elDemoCaption.textContent = isPhone
        ? 'Touch & drag back to launch'
        : 'Click & drag back to launch';
    } else if (t < 1.82) {
      this.elDemoStep.textContent = '2/4 · DIVE';
      this.elDemoCaption.textContent = isPhone
        ? 'Hold screen to dive faster'
        : 'Hold Click or Space to dive';
    } else if (t < 2.55) {
      this.elDemoStep.textContent = '3/4 · SPRING!';
      this.elDemoCaption.textContent = 'Striped awnings JUMP you high!';
    } else {
      this.elDemoStep.textContent = '4/4 · SCORE';
      this.elDemoCaption.textContent = 'Ring bells & glide for Stamps!';
    }
  }

  stepDemo(dt) {
    this.demoTime += dt;
    const t = this.demoTime;
    const isPhone = this.deviceMode === 'phone';
    this.updateDemoCaption();

    // Guaranteed physics-verified shot: mag=65, deg=18 -> hits awning @0.84s, rings BOTH bells @0.89s & @0.94s!
    const targetMag = 65;
    const targetRad = (18 * Math.PI) / 180;
    const targetDx = -Math.cos(targetRad) * targetMag;
    const targetDy = Math.sin(targetRad) * targetMag;

    if (t < 1.0) {
      const ease = Math.min(1, t / 0.72);
      const s = ease * ease * (3 - 2 * ease);
      const pull = clampPull(targetDx * s, targetDy * s);
      this.aiming = true;
      this.pull = pull;
      this.parcel.x = WORLD.SLING_ORIGIN_X + pull.px * 0.66;
      this.parcel.y = WORLD.SLING_ORIGIN_Y + pull.py * 0.66;
      this.parcel.angle = Math.atan2(-pull.py, Math.max(8, -pull.px));
      if (pull.mag >= PHYSICS.MIN_PULL) {
        const vel = computeLaunchVelocity(pull, this.demoStats);
        this.trajectory = predictTrajectory(
          this.parcel.x,
          this.parcel.y,
          vel.vx,
          vel.vy,
          this.demoStats,
          0.6,
          16
        );
      }
      this.demoPointer = {
        x: this.parcel.x - 14,
        y: this.parcel.y + 12,
        pressing: true,
        label: isPhone ? 'DRAG BACK' : 'CLICK & DRAG',
      };
      return;
    }

    if (!this.demoLaunched) {
      this.demoLaunched = true;
      this.aiming = false;
      this.trajectory = [];
      const pull = clampPull(targetDx, targetDy);
      const vel = computeLaunchVelocity(pull, this.demoStats);
      this.parcel.vx = vel.vx;
      this.parcel.vy = vel.vy;
      this.parcel.airborne = true;
      this.parcel.angle = Math.atan2(vel.vy, vel.vx);
      this.audio.playLaunch(vel.ratio);
      this.camera.shakeMag = 3;
      this.spawnBurst(this.parcel.x, this.parcel.y, PALETTE.cream, 10, 140, 0.45);
    }

    const flightT = t - 1.0;
    const shouldDive = flightT >= 0.36 && flightT <= 0.85 && this.parcel.awningBounces === 0;
    this.parcel.diving = shouldDive;

    if (shouldDive) {
      this.demoPointer = {
        x: this.parcel.x + 28,
        y: this.parcel.y + 24,
        pressing: true,
        label: isPhone ? 'HOLD!' : 'HOLD SPACE',
      };
    } else if (flightT > 0.85 && flightT < 1.35) {
      this.demoPointer = {
        x: this.parcel.x,
        y: this.parcel.y - 34,
        pressing: false,
        label: 'RELEASE → SWOOP!',
      };
    } else {
      this.demoPointer = null;
    }

    this.accumulator += dt;
    const events = [];
    while (this.accumulator >= PHYSICS.FIXED_DT) {
      stepParcelPhysics(this.parcel, this.world, this.demoStats, PHYSICS.FIXED_DT, events);
      this.accumulator -= PHYSICS.FIXED_DT;
    }
    if (events.length > 0) this.handlePhysicsEvents(events, true);

    this.world.ensureGenerated(this.camera.x + this.renderer.viewW / this.camera.zoom + 1400);

    if (t >= 3.95) {
      this.finishDemo(this.demoAutoOpenGuide);
    }
  }

  finishDemo(openGuideCard = false) {
    this.elDemoBar.classList.remove('visible');
    this.demoPointer = null;
    this.aiming = false;
    this.trajectory = [];
    this.pull = { px: 0, py: 0, mag: 0, ratio: 0 };
    this.accumulator = 0;

    if (!this.save.hasSeenDemo) {
      this.save.hasSeenDemo = true;
      persistSave(this.save);
    }

    this.world.reset(Math.floor(Math.random() * 999999) + 1);
    this.parcel = createInitialParcel();
    this.particles = [];
    this.popups = [];
    this.bannerToast = null;
    this.timeOfDay = 0;
    this.targetTimeOfDay = 0;
    this.gameplayStartedForRun = false;
    this.mode = openGuideCard ? 'title' : 'ready';
    this.resetCameraImmediate();

    if (openGuideCard) {
      this.elTitle.classList.remove('hidden');
      this.guideReturnMode = 'title';
      this.elGuide.classList.add('visible');
    } else {
      this.elTitle.classList.toggle('hidden', this.save.hasLaunched);
      this.mode = this.save.hasLaunched ? 'ready' : 'title';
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

  handlePhysicsEvents(events, isDemo = false) {
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      switch (ev.type) {
        case 'awning': {
          if (!isDemo && !this.save.hasBouncedAwning) {
            this.save.hasBouncedAwning = true;
            persistSave(this.save);
          }
          this.audio.playAwningBounce(ev.combo, ev.superBounce);
          this.camera.shakeMag = Math.max(this.camera.shakeMag, ev.superBounce ? 6.5 : 4.2);
          this.spawnBurst(ev.x, ev.y, PALETTE.cream, ev.superBounce ? 14 : 9, 175, 0.48);
          this.spawnBurst(ev.x, ev.y, PALETTE.ochre, ev.superBounce ? 8 : 5, 130, 0.42);
          this.spawnRing(ev.x, ev.y, PALETTE.ochre, ev.superBounce ? 28 : 20);
          const label = isDemo ? 'SPRING! ↑' : ev.superBounce ? `BOING! ×${ev.combo}` : `+${ev.stamps}`;
          this.addPopup(ev.x, ev.y - 26, label, PALETTE.ochre, ev.superBounce ? 24 : 20);
          if (ev.superBounce && !isDemo) {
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
          if (!isDemo) poki.happyTime(0.45);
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

    if (this.mode === 'title' || this.mode === 'ready' || (this.mode === 'demo' && !this.demoLaunched)) {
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
      const maxZoomOut = this.mode === 'demo' ? 0.30 : 0.24;
      const zoomOut = Math.min(maxZoomOut, speed / 4200 + alt / (this.mode === 'demo' ? 1100 : 1600));
      const targetZoom = baseScale * (1 - zoomOut);
      this.camera.zoom += (targetZoom - this.camera.zoom) * Math.min(1, dt * 3.5);

      const vw = viewW / this.camera.zoom;
      const vh = viewH / this.camera.zoom;

      // Velocity-based camera look-ahead
      const lookAheadX = Math.max(70, Math.min(260, this.parcel.vx * 0.34));
      const lookAheadY = Math.max(-70, Math.min(90, this.parcel.vy * 0.14));
      const yAnchor = this.mode === 'demo' ? 0.44 : 0.52;
      const tx = this.parcel.x + lookAheadX - vw * 0.34;
      const ty = Math.min(WORLD.SEA_Y - vh + 58, Math.max(-240, this.parcel.y + lookAheadY - vh * yAnchor));

      this.camera.x += (tx - this.camera.x) * Math.min(1, dt * 6.5);
      this.camera.y += (ty - this.camera.y) * Math.min(1, dt * (this.mode === 'demo' ? 8.5 : 5.2));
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

      if (this.mode === 'demo') {
        this.stepDemo(dt);
        this.audio.updateWind(0, false, false);
      } else if (this.mode === 'playing') {
        this.accumulator += dt;
        const events = [];
        while (this.accumulator >= PHYSICS.FIXED_DT) {
          stepParcelPhysics(this.parcel, this.world, this.stats, PHYSICS.FIXED_DT, events);
          this.accumulator -= PHYSICS.FIXED_DT;
        }
        if (events.length > 0) this.handlePhysicsEvents(events, false);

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
      showDragCue: !this.save.hasLaunched && !this.elGuide.classList.contains('visible'),
      showDiveCue: !this.save.hasDived,
      showAwningHint: !this.save.hasBouncedAwning || this.mode === 'demo',
      demoPointer: this.demoPointer,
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
