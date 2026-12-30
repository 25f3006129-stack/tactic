// Tactile slingshot + Tiny Wings / Alto's Odyssey inspired paper-glider physics.

import { WORLD, getRoofY, getRoofSlope, getLineItemPosition } from './world.js';

export const PHYSICS = {
  FIXED_DT: 1 / 120,
  GRAVITY: 560,
  DIVE_GRAVITY_MUL: 2.38,
  MAX_PULL: 145,
  MIN_PULL: 18,
  PARCEL_RADIUS: 11,
  HIT_STOP_AWNING: 0.04, // crisp 40ms hit-stop on awning bounce
  COMBO_DURATION: 4.5,
};

export function getUpgradeCost(key, level) {
  const base = key === 'elastic' ? 20 : key === 'fold' ? 24 : 28;
  return Math.round(base * Math.pow(1.48, level));
}

export const UPGRADE_MAX_LEVEL = 10;

export function getUpgradeStats(upgrades) {
  const elastic = upgrades?.elastic ?? 0;
  const fold = upgrades?.fold ?? 0;
  const lucky = upgrades?.lucky ?? 0;

  return {
    maxLaunchSpeed: 740 + elastic * 52,         // 740 -> 1260 px/s
    awningElasticity: 1 + elastic * 0.025 + lucky * 0.045,
    liftCoeff: 0.62 + fold * 0.055,             // stronger gentle glide lift
    swoopEfficiency: 1.0 + fold * 0.085,        // better dive->swoop momentum conversion
    dragCoeff: Math.max(0.055, 0.14 - fold * 0.008),
    diveDragCoeff: Math.max(0.03, 0.06 - fold * 0.003),
    maxDiveEnergy: 260 + fold * 28,
    coinMultiplier: 1 + lucky * 0.25,
    awningSpeedBoost: 78 + lucky * 16 + elastic * 6,
    bellBonus: Math.round(12 * (1 + lucky * 0.25)),
    checkpointBonus: Math.round(60 * (1 + lucky * 0.3)),
  };
}

export function createInitialParcel() {
  return {
    x: WORLD.SLING_ORIGIN_X,
    y: WORLD.SLING_ORIGIN_Y,
    vx: 0,
    vy: 0,
    angle: -0.25,
    wingSpread: 1,
    diving: false,
    wasDiving: false,
    diveEnergy: 0,
    swoopFlash: 0,
    airborne: false,
    grounded: false,
    groundBuilding: null,
    groundStopTimer: 0,
    inUpdraft: false,
    lastAwningId: -1,
    awningCooldown: 0,
    combo: 0,
    comboTimer: 0,
    maxDistancePx: 0,
    awningBounces: 0,
    bellsRung: 0,
    checkpointsHit: 0,
    bonusStamps: 0,
    splashed: false,
    delivered: false,
    hitStopTimer: 0,
    trail: [],
    lastTrailX: WORLD.SLING_ORIGIN_X,
    lastTrailY: WORLD.SLING_ORIGIN_Y,
  };
}

export function clampPull(dx, dy) {
  // Dragging back (left/down) aims forward (right/up)
  let px = dx;
  let py = dy;
  let mag = Math.hypot(px, py);
  if (mag > PHYSICS.MAX_PULL) {
    const s = PHYSICS.MAX_PULL / mag;
    px *= s;
    py *= s;
    mag = PHYSICS.MAX_PULL;
  }

  // Ensure launch direction stays forward-facing and playable (no shooting backward)
  let launchX = -px;
  let launchY = -py;
  if (mag > 4) {
    const rawAngle = Math.atan2(launchY, launchX);
    // Allowable launch angle between -74 deg (high arc) and -6 deg (flat dart)
    const clampedAngle = Math.max(-1.29, Math.min(-0.10, rawAngle));
    if (launchX < 8) {
      launchX = Math.cos(clampedAngle) * mag;
      launchY = Math.sin(clampedAngle) * mag;
    } else if (rawAngle !== clampedAngle) {
      launchX = Math.cos(clampedAngle) * mag;
      launchY = Math.sin(clampedAngle) * mag;
    }
    px = -launchX;
    py = -launchY;
  }

  return { px, py, mag, ratio: mag / PHYSICS.MAX_PULL };
}

export function computeLaunchVelocity(pull, stats) {
  const ratio = Math.max(0, Math.min(1, pull.mag / PHYSICS.MAX_PULL));
  const powerCurve = Math.pow(ratio, 0.88);
  const speed = 220 + powerCurve * (stats.maxLaunchSpeed - 220);
  const dirX = -pull.px;
  const dirY = -pull.py;
  const len = Math.hypot(dirX, dirY) || 1;
  return {
    vx: (dirX / len) * speed,
    vy: (dirY / len) * speed,
    ratio,
  };
}

// Predict exact first 0.6s of neutral flight for the hand-drawn chalk preview
export function predictTrajectory(originX, originY, vx0, vy0, stats, duration = 0.6, steps = 16) {
  const points = [];
  let x = originX;
  let y = originY;
  let vx = vx0;
  let vy = vy0;
  const dt = PHYSICS.FIXED_DT;
  const totalSubsteps = Math.round(duration / dt);
  const sampleEvery = Math.max(1, Math.floor(totalSubsteps / steps));

  for (let i = 0; i <= totalSubsteps; i++) {
    if (i % sampleEvery === 0) {
      points.push({ x, y, t: i * dt });
    }
    const step = integrateAero(vx, vy, false, 0, stats, dt);
    vx = step.vx;
    vy = step.vy;
    x += vx * dt;
    y += vy * dt;
    if (y > WORLD.SEA_Y) break;
  }
  return points;
}

function integrateAero(vx, vy, diving, diveEnergy, stats, dt) {
  let nextVx = vx;
  let nextVy = vy;
  let nextEnergy = diveEnergy;

  if (diving) {
    // Tucked dart dive: strong downward pull, low drag, stores swoop momentum!
    nextVy += PHYSICS.GRAVITY * PHYSICS.DIVE_GRAVITY_MUL * dt;
    const diveDrag = Math.exp(-stats.diveDragCoeff * dt);
    nextVx *= diveDrag;
    // Gently accelerate forward as wings fold down into a dive
    if (nextVy > 60) {
      const convert = Math.min(260, nextVy * 0.32) * dt * stats.swoopEfficiency;
      nextVx += convert;
      nextEnergy = Math.min(stats.maxDiveEnergy, nextEnergy + (195 + nextVy * 0.16) * dt * stats.swoopEfficiency);
    }
  } else {
    // Spread wings glide: aerodynamic lift counters gravity proportionally to forward speed
    const speedFactor = Math.max(0, Math.min(1.45, nextVx / 480));
    const lift = PHYSICS.GRAVITY * Math.min(0.88, stats.liftCoeff * speedFactor * 0.92);
    // Extra cushioning when descending swiftly (smooth paper plane flare)
    const descendCushion = nextVy > 0 ? Math.min(nextVy * 1.45 * speedFactor, 460) : 0;

    nextVy += (PHYSICS.GRAVITY - lift - descendCushion) * dt;

    // Release stored dive energy into a juicy upward & forward SWOOP!
    if (nextEnergy > 2) {
      const release = Math.min(nextEnergy, (340 + nextEnergy * 2.2) * dt);
      nextEnergy -= release;
      nextVy -= release * 1.28 * stats.swoopEfficiency;
      nextVx += release * 0.56 * stats.swoopEfficiency;
    }

    // Gentle forward drag
    const drag = Math.exp(-stats.dragCoeff * dt);
    nextVx *= drag;

    // Slight natural forward glide acceleration when descending smoothly
    if (nextVy > 15 && nextVx < 760) {
      nextVx += Math.min(140, nextVy * 0.28) * dt;
    }
  }

  // Clamp extremes so physics always stay silky and controllable
  nextVx = Math.max(-60, Math.min(1380, nextVx));
  nextVy = Math.max(-880, Math.min(980, nextVy));

  return { vx: nextVx, vy: nextVy, diveEnergy: nextEnergy };
}

export function stepParcelPhysics(parcel, world, stats, dt, events) {
  // Update ambient spring animations on awnings, bells & mailboxes even during hit-stop
  updateInteractiveSprings(world, dt);

  if (parcel.hitStopTimer > 0) {
    parcel.hitStopTimer = Math.max(0, parcel.hitStopTimer - dt);
    return;
  }

  if (parcel.splashed || parcel.delivered) return;

  if (parcel.awningCooldown > 0) {
    parcel.awningCooldown = Math.max(0, parcel.awningCooldown - dt);
  }
  if (parcel.comboTimer > 0) {
    parcel.comboTimer -= dt;
    if (parcel.comboTimer <= 0) {
      parcel.combo = 0;
      parcel.comboTimer = 0;
    }
  }
  if (parcel.swoopFlash > 0) {
    parcel.swoopFlash = Math.max(0, parcel.swoopFlash - dt * 2.4);
  }

  // Smoothly morph wing spread between wide glide (1) and tucked dive (0)
  const targetSpread = parcel.diving && !parcel.grounded ? 0.08 : 1.0;
  parcel.wingSpread += (targetSpread - parcel.wingSpread) * Math.min(1, dt * 16);

  // Detect fresh release from dive for juicy swoop feedback
  if (parcel.wasDiving && !parcel.diving && parcel.airborne && parcel.diveEnergy > 65) {
    const ratio = Math.min(1, parcel.diveEnergy / stats.maxDiveEnergy);
    parcel.swoopFlash = Math.max(parcel.swoopFlash, 0.55 + ratio * 0.45);
    events.push({ type: 'swoop', x: parcel.x, y: parcel.y, ratio });
  }
  if (!parcel.wasDiving && parcel.diving && parcel.airborne) {
    events.push({ type: 'diveTuck', x: parcel.x, y: parcel.y });
  }
  parcel.wasDiving = parcel.diving;

  const prevX = parcel.x;
  const prevY = parcel.y;

  if (parcel.grounded && parcel.groundBuilding) {
    stepGroundedSlide(parcel, dt, events);
  } else {
    parcel.airborne = true;
    const aero = integrateAero(parcel.vx, parcel.vy, parcel.diving, parcel.diveEnergy, stats, dt);
    parcel.vx = aero.vx;
    parcel.vy = aero.vy;
    parcel.diveEnergy = aero.diveEnergy;

    // Chimney updraft buoyancy
    parcel.inUpdraft = false;
    for (let i = 0; i < world.chimneys.length; i++) {
      const ch = world.chimneys[i];
      const halfW = ch.colW * 0.5;
      if (
        parcel.x >= ch.x - halfW &&
        parcel.x <= ch.x + halfW &&
        parcel.y <= ch.y + 18 &&
        parcel.y >= ch.y - ch.colH
      ) {
        const heightNorm = Math.max(0, Math.min(1, (parcel.y - (ch.y - ch.colH)) / ch.colH));
        const liftFactor = 0.55 + heightNorm * 0.7;
        parcel.vy -= ch.strength * liftFactor * dt;
        // Soften downward velocity faster inside warm updraft
        if (parcel.vy > 120) parcel.vy *= Math.exp(-3.5 * dt);
        parcel.vx += 42 * dt;
        parcel.diveEnergy = Math.min(stats.maxDiveEnergy, parcel.diveEnergy + 45 * dt);
        parcel.inUpdraft = true;
        events.push({ type: 'updraft', x: parcel.x, y: parcel.y });
        break;
      }
    }

    parcel.x += parcel.vx * dt;
    parcel.y += parcel.vy * dt;

    // Ceiling cushion so player doesn't fly off into outer space
    if (parcel.y < -180) {
      parcel.y = -180;
      if (parcel.vy < 0) parcel.vy *= 0.4;
    }

    // Smooth nose angle following flight vector
    const targetAngle = Math.atan2(parcel.vy, Math.max(85, parcel.vx));
    const clampedTarget = Math.max(-0.92, Math.min(1.08, targetAngle));
    parcel.angle += (clampedTarget - parcel.angle) * Math.min(1, dt * 11);

    // 1. Check Striped Café Awning bounces (generous swept top check)
    if (parcel.awningCooldown <= 0 && parcel.vy >= -40) {
      for (let i = 0; i < world.awnings.length; i++) {
        const a = world.awnings[i];
        const padX = 12;
        if (parcel.x >= a.x - padX && parcel.x <= a.x + a.w + padX) {
          const surfaceY = a.y;
          const crossed = prevY + PHYSICS.PARCEL_RADIUS <= surfaceY + 18 && parcel.y + PHYSICS.PARCEL_RADIUS >= surfaceY - 4;
          if (crossed) {
            handleAwningBounce(parcel, a, stats, events);
            break;
          }
        }
      }
    }

    // 2. Check Rooftop collisions
    if (!parcel.grounded && parcel.hitStopTimer <= 0) {
      for (let i = 0; i < world.buildings.length; i++) {
        const b = world.buildings[i];
        if (parcel.x + PHYSICS.PARCEL_RADIUS < b.x || parcel.x - PHYSICS.PARCEL_RADIUS > b.x + b.w) {
          continue;
        }
        const roofY = getRoofY(b, parcel.x);
        const prevRoofY = getRoofY(b, prevX);
        const onTopBefore = prevY + PHYSICS.PARCEL_RADIUS <= prevRoofY + 20;

        if (onTopBefore && parcel.y + PHYSICS.PARCEL_RADIUS >= roofY && parcel.vy >= 0) {
          const slope = getRoofSlope(b, parcel.x);
          // Landing on a downward slope or fast shallow skim gives a delightful hop!
          if ((slope > 0.04 && parcel.vx > 240) || (parcel.diving && slope >= 0 && parcel.vx > 320)) {
            parcel.y = roofY - PHYSICS.PARCEL_RADIUS;
            parcel.vy = -Math.max(190, Math.abs(parcel.vy) * 0.42);
            parcel.vx = Math.min(1260, parcel.vx + 45 + slope * 180);
            parcel.diveEnergy = Math.min(stats.maxDiveEnergy, parcel.diveEnergy + 45);
            events.push({ type: 'roofHop', x: parcel.x, y: roofY });
          } else {
            // Smooth landing & slide
            parcel.y = roofY - PHYSICS.PARCEL_RADIUS;
            parcel.vy = 0;
            parcel.grounded = true;
            parcel.airborne = false;
            parcel.groundBuilding = b;
            parcel.groundStopTimer = 0;
            parcel.diving = false;
            parcel.diveEnergy = 0;
            events.push({ type: 'land', x: parcel.x, y: roofY, speed: parcel.vx });
          }
          break;
        }

        // Front wall side impact (with generous lip vault so close clears feel awesome!)
        const hitFrontWall = prevX + PHYSICS.PARCEL_RADIUS <= b.x + 6 && parcel.x + PHYSICS.PARCEL_RADIUS >= b.x;
        const leftRoofY = getRoofY(b, b.x);
        if (hitFrontWall && parcel.y + PHYSICS.PARCEL_RADIUS > leftRoofY) {
          if (parcel.y < leftRoofY + 22) {
            // Forgiving lip-vault!
            parcel.y = leftRoofY - PHYSICS.PARCEL_RADIUS;
            parcel.vy = Math.min(parcel.vy, -140);
            parcel.vx *= 0.88;
            events.push({ type: 'roofHop', x: b.x, y: leftRoofY });
          } else {
            // Soft bump off plaster facade
            parcel.x = b.x - PHYSICS.PARCEL_RADIUS;
            parcel.vx = -Math.max(70, Math.abs(parcel.vx) * 0.28);
            parcel.vy = Math.min(parcel.vy, -40);
            events.push({ type: 'wallBump', x: b.x, y: parcel.y });
          }
          break;
        }
      }
    }
  }

  // 3. Check Hanging Brass Bells (always active when skimming nearby!)
  for (let i = 0; i < world.lines.length; i++) {
    const line = world.lines[i];
    if (parcel.x < line.x1 - 45 || parcel.x > line.x2 + 45) continue;
    for (let j = 0; j < line.items.length; j++) {
      const item = line.items[j];
      const pos = getLineItemPosition(line, item);
      const dist = Math.hypot(parcel.x - pos.x, parcel.y - (pos.y + 10));
      if (item.kind === 'bell' && !item.rung && dist < item.r + PHYSICS.PARCEL_RADIUS + 18) {
        item.rung = true;
        item.ringFlash = 1;
        item.angVel = Math.sign(parcel.vx || 1) * Math.min(18, Math.max(8, Math.abs(parcel.vx) * 0.024));
        parcel.combo += 1;
        parcel.comboTimer = PHYSICS.COMBO_DURATION;
        parcel.bellsRung += 1;
        const stampGain = Math.round(stats.bellBonus * (1 + Math.min(parcel.combo - 1, 8) * 0.15));
        parcel.bonusStamps += stampGain;
        // Subtle joyous lift & speed kiss when clipping a bell
        if (!parcel.grounded) {
          parcel.vy = Math.min(parcel.vy, parcel.vy * 0.65 - 65);
          parcel.vx = Math.min(1320, parcel.vx + 28);
        }
        events.push({
          type: 'bell',
          x: pos.x,
          y: pos.y + 10,
          combo: parcel.combo,
          stamps: stampGain,
        });
      } else if (item.kind !== 'bell' && dist < 34) {
        // Make fluttering linens ripple as parcel breezes past!
        item.sway = Math.max(-1.4, Math.min(1.4, (parcel.vx || 100) * 0.002));
      }
    }
  }

  // 4. Check Lighthouse / Plaza Mailbox Checkpoints (every 400m)
  for (let i = 0; i < world.mailboxes.length; i++) {
    const mb = world.mailboxes[i];
    if (mb.captured) continue;
    const crossedX = prevX <= mb.x + 28 && parcel.x >= mb.x - 36;
    const nearY = parcel.y <= mb.y + 14 && parcel.y >= mb.y - 360;
    if (crossedX && nearY) {
      mb.captured = true;
      mb.flagVel = 16;
      mb.captureFlash = 1.0;
      parcel.checkpointsHit += 1;
      parcel.combo += 1;
      parcel.comboTimer = PHYSICS.COMBO_DURATION + 1.5;
      parcel.bonusStamps += stats.checkpointBonus;
      if (!parcel.grounded) {
        parcel.vy = Math.min(parcel.vy, -240);
        parcel.vx = Math.min(1340, parcel.vx + 110);
        parcel.diveEnergy = Math.min(stats.maxDiveEnergy, parcel.diveEnergy + 90);
      }
      events.push({
        type: 'checkpoint',
        x: mb.x,
        y: mb.y - 45,
        meters: mb.meters,
        index: mb.index,
        stamps: stats.checkpointBonus,
        themeName: mb.themeName,
      });
    }
  }

  // 5. Sea splash check
  if (parcel.y + PHYSICS.PARCEL_RADIUS >= WORLD.SEA_Y + 4) {
    parcel.y = WORLD.SEA_Y + 4;
    parcel.splashed = true;
    parcel.airborne = false;
    events.push({ type: 'splash', x: parcel.x, y: WORLD.SEA_Y });
    return;
  }

  // Track max distance
  const distPx = Math.max(0, parcel.x - WORLD.SLING_ORIGIN_X);
  if (distPx > parcel.maxDistancePx) {
    parcel.maxDistancePx = distPx;
  }

  // Append smooth ink/wind ribbon trail point
  if (Math.hypot(parcel.x - parcel.lastTrailX, parcel.y - parcel.lastTrailY) >= 6) {
    parcel.trail.push({
      x: parcel.x,
      y: parcel.y,
      angle: parcel.angle,
      spread: parcel.wingSpread,
      speed: Math.hypot(parcel.vx, parcel.vy),
      age: 0,
      diving: parcel.diving,
    });
    parcel.lastTrailX = parcel.x;
    parcel.lastTrailY = parcel.y;
    if (parcel.trail.length > 42) parcel.trail.shift();
  }
}

function handleAwningBounce(parcel, awning, stats, events) {
  const impactSpeed = Math.max(0, parcel.vy);
  const superBounce = parcel.diving || impactSpeed > 330;

  parcel.y = awning.y - PHYSICS.PARCEL_RADIUS - 1;
  parcel.combo += 1;
  parcel.comboTimer = PHYSICS.COMBO_DURATION;
  parcel.awningBounces += 1;
  parcel.lastAwningId = awning.id;
  parcel.awningCooldown = 0.14;
  parcel.diving = false;

  const baseUp = superBounce ? 515 : 425;
  const bounceUp = Math.min(760, (baseUp + impactSpeed * 0.38) * stats.awningElasticity);
  parcel.vy = -bounceUp;
  parcel.vx = Math.min(1340, Math.max(390, parcel.vx + stats.awningSpeedBoost + (superBounce ? 68 : 0)));
  parcel.diveEnergy = Math.min(stats.maxDiveEnergy, parcel.diveEnergy + (superBounce ? 110 : 60));

  // Juice: 40ms hit-stop & awning spring squash!
  parcel.hitStopTimer = superBounce ? PHYSICS.HIT_STOP_AWNING : PHYSICS.HIT_STOP_AWNING * 0.72;
  awning.compression = superBounce ? 1.15 : 0.85;
  awning.compVel = 14;
  awning.hitFlash = 1.0;
  awning.bounceCount += 1;

  const stampGain = Math.round((superBounce ? 10 : 6) * stats.coinMultiplier * (1 + Math.min(parcel.combo - 1, 8) * 0.15));
  parcel.bonusStamps += stampGain;

  events.push({
    type: 'awning',
    x: parcel.x,
    y: awning.y,
    combo: parcel.combo,
    superBounce,
    stamps: stampGain,
  });
}

function stepGroundedSlide(parcel, dt, events) {
  const b = parcel.groundBuilding;
  if (!b || parcel.x > b.x + b.w + 8 || parcel.x < b.x - 10) {
    // Dropped off the rooftop edge — back in the air!
    parcel.grounded = false;
    parcel.groundBuilding = null;
    parcel.airborne = true;
    parcel.vy = Math.min(parcel.vy, -30);
    return;
  }

  const roofY = getRoofY(b, parcel.x);
  const slope = getRoofSlope(b, parcel.x);
  parcel.y = roofY - PHYSICS.PARCEL_RADIUS;
  parcel.angle = Math.atan(slope) * 0.8;

  // Slope accelerates or decelerates gently
  parcel.vx += slope * 380 * dt;
  const friction = parcel.vx > 0 ? 185 : -185;
  if (Math.abs(parcel.vx) > Math.abs(friction * dt)) {
    parcel.vx -= friction * dt;
  } else {
    parcel.vx = 0;
  }

  parcel.x += parcel.vx * dt;

  if (Math.abs(parcel.vx) > 25) {
    events.push({ type: 'slide', x: parcel.x, y: roofY, speed: Math.abs(parcel.vx) });
    parcel.groundStopTimer = 0;
  } else {
    parcel.groundStopTimer += dt;
    if (parcel.groundStopTimer >= 0.42) {
      parcel.delivered = true;
      events.push({ type: 'delivered', x: parcel.x, y: roofY });
    }
  }
}

function updateInteractiveSprings(world, dt) {
  for (let i = 0; i < world.awnings.length; i++) {
    const a = world.awnings[i];
    if (a.compression !== 0 || a.compVel !== 0) {
      const k = 190;
      const damp = 10.5;
      const force = -k * a.compression - damp * a.compVel;
      a.compVel += force * dt;
      a.compression += a.compVel * dt;
      if (Math.abs(a.compression) < 0.005 && Math.abs(a.compVel) < 0.02) {
        a.compression = 0;
        a.compVel = 0;
      }
    }
    if (a.hitFlash > 0) a.hitFlash = Math.max(0, a.hitFlash - dt * 3.5);
  }

  for (let i = 0; i < world.lines.length; i++) {
    const line = world.lines[i];
    for (let j = 0; j < line.items.length; j++) {
      const item = line.items[j];
      if (item.kind === 'bell') {
        const force = -36 * item.angle - 2.6 * item.angVel;
        item.angVel += force * dt;
        item.angle += item.angVel * dt;
        if (item.ringFlash > 0) item.ringFlash = Math.max(0, item.ringFlash - dt * 2.2);
      } else if (item.sway !== 0) {
        item.sway *= Math.exp(-3.2 * dt);
        if (Math.abs(item.sway) < 0.01) item.sway = 0;
      }
    }
  }

  for (let i = 0; i < world.mailboxes.length; i++) {
    const mb = world.mailboxes[i];
    if (mb.captured) {
      const target = 1.0;
      const force = -75 * (mb.flagAngle - target) - 7.5 * mb.flagVel;
      mb.flagVel += force * dt;
      mb.flagAngle += mb.flagVel * dt;
      if (mb.captureFlash > 0) mb.captureFlash = Math.max(0, mb.captureFlash - dt * 1.8);
    }
  }
}

export function calculateRunReward(parcel, stats) {
  const distanceMeters = Math.floor(parcel.maxDistancePx / WORLD.PIXELS_PER_METER);
  const distanceStamps = Math.round(distanceMeters * 0.22 * stats.coinMultiplier);
  const bonusStamps = parcel.bonusStamps;
  const totalStamps = Math.max(5, distanceStamps + bonusStamps);
  return {
    distanceMeters,
    distanceStamps,
    bonusStamps,
    totalStamps,
    awningBounces: parcel.awningBounces,
    bellsRung: parcel.bellsRung,
    checkpointsHit: parcel.checkpointsHit,
  };
}
