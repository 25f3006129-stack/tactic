// Poki SDK lifecycle wrapper & Incognito-safe storage for ROOFTOP POST.
// Runs silently and cleanly when window.PokiSDK is not present locally.

const SAVE_KEY = 'rooftop_post_save_v1';

const DEFAULT_SAVE = {
  stamps: 0,
  bestDistance: 0,
  bestCheckpoint: 0,
  totalRuns: 0,
  muted: false,
  hasLaunched: false,
  hasDived: false,
  hasSeenDemo: false,
  hasBouncedAwning: false,
  upgrades: {
    elastic: 0,
    fold: 0,
    lucky: 0,
  },
};

const memoryStorage = new Map();

export function safeGetItem(key) {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(key);
    }
  } catch {
    // Incognito or sandboxed iframe fallback
  }
  return memoryStorage.has(key) ? memoryStorage.get(key) : null;
}

export function safeSetItem(key, value) {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
      return true;
    }
  } catch {
    // Incognito or sandboxed iframe fallback
  }
  memoryStorage.set(key, String(value));
  return false;
}

export function loadSave() {
  const raw = safeGetItem(SAVE_KEY);
  if (!raw) return structuredCloneSafe(DEFAULT_SAVE);
  try {
    const parsed = JSON.parse(raw);
    return {
      stamps: Number.isFinite(parsed.stamps) ? Math.max(0, Math.floor(parsed.stamps)) : 0,
      bestDistance: Number.isFinite(parsed.bestDistance) ? Math.max(0, parsed.bestDistance) : 0,
      bestCheckpoint: Number.isFinite(parsed.bestCheckpoint) ? Math.max(0, parsed.bestCheckpoint) : 0,
      totalRuns: Number.isFinite(parsed.totalRuns) ? Math.max(0, parsed.totalRuns) : 0,
      muted: Boolean(parsed.muted),
      hasLaunched: Boolean(parsed.hasLaunched),
      hasDived: Boolean(parsed.hasDived),
      hasSeenDemo: Boolean(parsed.hasSeenDemo),
      hasBouncedAwning: Boolean(parsed.hasBouncedAwning),
      upgrades: {
        elastic: clampInt(parsed.upgrades?.elastic, 0, 20),
        fold: clampInt(parsed.upgrades?.fold, 0, 20),
        lucky: clampInt(parsed.upgrades?.lucky, 0, 20),
      },
    };
  } catch {
    return structuredCloneSafe(DEFAULT_SAVE);
  }
}

export function persistSave(save) {
  try {
    safeSetItem(SAVE_KEY, JSON.stringify(save));
  } catch {
    // Silently ignore serialization or quota failures
  }
}

function clampInt(val, min, max) {
  const n = Number.isFinite(val) ? Math.floor(val) : min;
  return Math.max(min, Math.min(max, n));
}

function structuredCloneSafe(obj) {
  return JSON.parse(JSON.stringify(obj));
}

class PokiManager {
  constructor() {
    this.sdk = null;
    this.initialized = false;
    this.loadingFinishedSent = false;
    this.gameplayActive = false;
    this.inAdBreak = false;
  }

  hasRealSdk() {
    return typeof window !== 'undefined' && Boolean(window.PokiSDK);
  }

  async init() {
    if (this.initialized) return;
    this.initialized = true;

    if (this.hasRealSdk()) {
      this.sdk = window.PokiSDK;
      try {
        await this.sdk.init();
      } catch {
        // Ad blocker or offline environment — continue safely
      }
    }

    this.gameLoadingFinished();
  }

  gameLoadingFinished() {
    if (this.loadingFinishedSent) return;
    this.loadingFinishedSent = true;
    if (this.sdk && typeof this.sdk.gameLoadingFinished === 'function') {
      try {
        this.sdk.gameLoadingFinished();
      } catch {
        // Ignore SDK errors
      }
    }
  }

  gameplayStart() {
    if (this.gameplayActive) return;
    this.gameplayActive = true;
    if (this.sdk && typeof this.sdk.gameplayStart === 'function') {
      try {
        this.sdk.gameplayStart();
      } catch {
        // Ignore SDK errors
      }
    }
  }

  gameplayStop() {
    if (!this.gameplayActive) return;
    this.gameplayActive = false;
    if (this.sdk && typeof this.sdk.gameplayStop === 'function') {
      try {
        this.sdk.gameplayStop();
      } catch {
        // Ignore SDK errors
      }
    }
  }

  async commercialBreak(onMute, onUnmute) {
    if (this.inAdBreak) return;
    this.inAdBreak = true;
    this.gameplayStop();
    if (typeof onMute === 'function') onMute(true);

    try {
      if (this.sdk && typeof this.sdk.commercialBreak === 'function') {
        await this.sdk.commercialBreak();
      }
    } catch {
      // Safe fallback when ads are blocked or unavailable
    } finally {
      this.inAdBreak = false;
      if (typeof onUnmute === 'function') onUnmute(false);
    }
  }

  async rewardedBreak(onMute, onUnmute) {
    if (this.inAdBreak) return false;
    this.inAdBreak = true;
    this.gameplayStop();
    if (typeof onMute === 'function') onMute(true);

    let rewarded = false;
    try {
      if (this.sdk && typeof this.sdk.rewardedBreak === 'function') {
        rewarded = Boolean(await this.sdk.rewardedBreak());
      } else {
        // Local fallback without Poki script: grant reward cleanly for playtesting
        await new Promise((resolve) => setTimeout(resolve, 260));
        rewarded = true;
      }
    } catch {
      rewarded = false;
    } finally {
      this.inAdBreak = false;
      if (typeof onUnmute === 'function') onUnmute(false);
    }

    return rewarded;
  }

  happyTime(intensity = 0.5) {
    if (this.sdk && typeof this.sdk.happyTime === 'function') {
      try {
        this.sdk.happyTime(Math.max(0, Math.min(1, intensity)));
      } catch {
        // Ignore
      }
    }
  }
}

export const poki = new PokiManager();
