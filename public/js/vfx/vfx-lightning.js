/* NEXUS MAHJONG — RON LIGHTNING VFX prototype
 * Dependency-free Canvas 2D renderer. Scoped to the win overlay only.
 */
(function () {
  'use strict';

  const EFFECT_ID = 'ron_lightning';
  const DEFAULT_DURATION = 4500;
  const MAX_DPR = 1.5;

  let state = null;

  function hashSeed(value) {
    const text = String(value || EFFECT_ID);
    let h = 216, i = 0;
    for (; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return h >>> 0 || 1;
  }

  function makeRandom(seed) {
    let value = seed >>> 0 || 1;
    return function () {
      value += 0x6D2B79F5;
      let t = value;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function createBolt(random, x, targetY, spread, branches) {
    const points = [];
    const count = 13;
    let px = x;
    for (let i = 0; i <= count; i++) {
      const y = -30 + (targetY + 30) * (i / count);
      px += (random() - 0.5) * spread;
      points.push({ x: px, y });
    }
    const limbs = [];
    for (let i = 0; i < branches; i++) {
      const start = Math.floor(2 + random() * (count - 4));
      const origin = points[start];
      const direction = random() > 0.5 ? 1 : -1;
      const length = 2 + Math.floor(random() * 4);
      const limb = [{ x: origin.x, y: origin.y }];
      for (let j = 1; j <= length; j++) {
        limb.push({
          x: origin.x + direction * (j * (8 + random() * 11)),
          y: origin.y + j * (7 + random() * 9)
        });
      }
      limbs.push(limb);
    }
    return { points, limbs, x, targetY };
  }

  function createSparks(random, width, height) {
    const sparks = [];
    for (let i = 0; i < 180; i++) {
      const angle = random() * Math.PI * 2;
      const speed = 35 + random() * 230;
      sparks.push({
        angle,
        speed,
        life: 420 + random() * 1000,
        size: 1 + random() * 3.2,
        delay: 980 + random() * 170,
        hue: random() > 0.18 ? 48 + random() * 16 : 190 + random() * 35,
        drift: (random() - 0.5) * 36,
        originX: width * (0.48 + (random() - 0.5) * 0.1),
        originY: height * (0.54 + (random() - 0.5) * 0.07)
      });
    }
    return sparks;
  }

  function createCanvas(overlay) {
    const canvas = document.createElement('canvas');
    canvas.className = 'nexusLightningCanvas';
    canvas.setAttribute('aria-hidden', 'true');
    overlay.insertBefore(canvas, overlay.firstChild);
    const context = canvas.getContext('2d', { alpha: true, desynchronized: true });
    if (!context) {
      canvas.remove();
      return null;
    }
    return { canvas, context };
  }

  function resize(current) {
    const width = Math.max(1, window.innerWidth || document.documentElement.clientWidth);
    const height = Math.max(1, window.innerHeight || document.documentElement.clientHeight);
    const dpr = Math.min(MAX_DPR, (window.devicePixelRatio || 1), Math.sqrt(1200000 / Math.max(1, width * height)));
    current.width = width;
    current.height = height;
    current.dpr = dpr;
    current.canvas.width = Math.round(width * dpr);
    current.canvas.height = Math.round(height * dpr);
    current.canvas.style.width = width + 'px';
    current.canvas.style.height = height + 'px';
    current.context.setTransform(dpr, 0, 0, dpr, 0, 0);
    current.sparks = createSparks(current.random, width, height);
    current.bolts = [
      createBolt(current.random, width * 0.50, height * 0.57, width * 0.12, 5),
      createBolt(current.random, width * 0.24, height * 0.42, width * 0.10, 3),
      createBolt(current.random, width * 0.77, height * 0.47, width * 0.11, 4)
    ];
  }

  let glowSpriteCache = null;
  function glowSprite() {
    if (glowSpriteCache) return glowSpriteCache;
    const sp = document.createElement('canvas'); sp.width = sp.height = 256;
    const g = sp.getContext('2d');
    const grad = g.createRadialGradient(128, 128, 4, 128, 128, 128);
    grad.addColorStop(0, 'rgba(255,229,105,1)');
    grad.addColorStop(0.42, 'rgba(255,190,48,0.34)');
    grad.addColorStop(1, 'rgba(255,210,80,0)');
    g.fillStyle = grad; g.fillRect(0, 0, 256, 256);
    glowSpriteCache = sp;
    return sp;
  }
  const dotSprites = {};
  function dotSprite(color) {
    let sp = dotSprites[color];
    if (!sp) {
      sp = document.createElement('canvas'); sp.width = sp.height = 64;
      const g = sp.getContext('2d');
      const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
      grad.addColorStop(0, '#ffffff'); grad.addColorStop(0.25, color); grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
      dotSprites[color] = sp;
    }
    return sp;
  }

  function drawBolt(ctx, bolt, alpha, width, reducedMotion) {
    if (alpha <= 0.005) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    bolt.points.forEach((point, index) => {
      if (index === 0) ctx.moveTo(point.x, point.y);
      else ctx.lineTo(point.x, point.y);
    });
    // Layered strokes fake the glow; shadowBlur on long paths is the costly part.
    if (!reducedMotion) {
      ctx.globalAlpha = alpha * 0.30;
      ctx.strokeStyle = '#ffdf4e';
      ctx.lineWidth = width * 3.4;
      ctx.stroke();
      ctx.globalAlpha = alpha * 0.45;
      ctx.lineWidth = width * 1.9;
      ctx.stroke();
    }
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = '#ffdf4e';
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.strokeStyle = '#fffde5';
    ctx.lineWidth = Math.max(1, width * 0.28);
    ctx.stroke();
    ctx.strokeStyle = '#fff2a6';
    ctx.lineWidth = Math.max(1, width * 0.16);
    bolt.limbs.forEach(limb => {
      ctx.beginPath();
      limb.forEach((point, index) => {
        if (index === 0) ctx.moveTo(point.x, point.y);
        else ctx.lineTo(point.x, point.y);
      });
      ctx.stroke();
    });
    ctx.restore();
  }

  function draw(current, elapsed) {
    const ctx = current.context;
    const w = current.width;
    const h = current.height;
    const reduced = current.reducedMotion;
    const impactAt = 1080;
    const impactAge = elapsed - impactAt;
    const strikePulse = (start, length) => {
      const age = elapsed - start;
      if (age < 0 || age > length) return 0;
      return Math.sin(Math.PI * age / length) * (1 - age / length) * 1.35;
    };

    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // Reduced-motion mode is a static composition: no pulsing glow,
    // moving sparks, expanding rings, or screen flashes.
    if (reduced) {
      const gr = Math.min(Math.max(w, h) * 0.48, 420);
      ctx.globalAlpha = 0.13;
      ctx.drawImage(glowSprite(), w * 0.5 - gr, h * 0.53 - gr, gr * 2, gr * 2);
      ctx.globalAlpha = 1;
      drawBolt(ctx, current.bolts[0], 0.78, 6, true);
      drawBolt(ctx, current.bolts[1], 0.34, 3.5, true);
      ctx.restore();
      return;
    }

    const charge = Math.max(0, Math.min(1, (elapsed - 280) / 760));
    const fade = Math.max(0, 1 - Math.max(0, elapsed - 3300) / 1150);
    const glow = charge * fade * (0.10 + 0.12 * Math.sin(elapsed * 0.012));
    if (glow > 0.005) {
      const gr = Math.min(Math.max(w, h) * 0.66, 460);
      ctx.globalAlpha = Math.min(1, glow);
      ctx.drawImage(glowSprite(), w * 0.5 - gr, h * 0.53 - gr, gr * 2, gr * 2);
      ctx.globalAlpha = 1;
    }

    const primary = strikePulse(880, 520);
    const secondary = strikePulse(1510, 410);
    const tertiary = strikePulse(2210, 360);
    current.bolts.forEach((bolt, index) => {
      const strength = index === 0 ? primary : index === 1 ? secondary * 0.78 : tertiary * 0.88;
      drawBolt(ctx, bolt, strength * fade, index === 0 ? 7 : 4.2, reduced);
    });

    if (!reduced && impactAge > 0 && impactAge < 1050) {
      const ringProgress = impactAge / 1050;
      [0, 0.28, 0.56].forEach(offset => {
        const p = Math.max(0, Math.min(1, ringProgress - offset));
        if (p <= 0 || p >= 1) return;
        ctx.beginPath();
        ctx.arc(w * 0.5, h * 0.55, 18 + p * Math.min(w, h) * 0.42, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,225,112,' + ((1 - p) * 0.16) + ')';
        ctx.lineWidth = 2.5 * (1 - p) + 7;
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255,225,112,' + ((1 - p) * 0.48) + ')';
        ctx.lineWidth = 2.5 * (1 - p) + 0.5;
        ctx.stroke();
      });
    }

    const limit = current.quality === 'high' ? 180 : current.quality === 'medium' ? 105 : 48;
    for (let i = 0; i < limit; i++) {
      const spark = current.sparks[i];
      const age = elapsed - spark.delay;
      if (age < 0 || age > spark.life) continue;
      const t = age / 1000;
      const distance = spark.speed * t;
      const x = spark.originX + Math.cos(spark.angle) * distance + spark.drift * t;
      const y = spark.originY + Math.sin(spark.angle) * distance + 150 * t * t;
      if (x < -10 || x > w + 10 || y < -10 || y > h + 10) continue;
      const alpha = Math.max(0, 1 - age / spark.life) * fade;
      const sz = (spark.size * (1 - age / spark.life * 0.45) + (reduced ? 2 : 9)) * 2;
      ctx.globalAlpha = alpha;
      ctx.drawImage(dotSprite(spark.hue > 100 ? '#b8f5ff' : '#fff0a1'), x - sz / 2, y - sz / 2, sz, sz);
    }
    ctx.restore();

    if (!reduced) {
      const flash = Math.max(primary, secondary * 0.7, tertiary * 0.65) * 0.13;
      if (flash > 0.008) {
        ctx.fillStyle = 'rgba(255,248,205,' + flash + ')';
        ctx.fillRect(0, 0, w, h);
      }
    }
  }

  function stop(reason) {
    if (!state) return;
    const current = state;
    state = null;
    if (current.raf) cancelAnimationFrame(current.raf);
    if (current.completionTimer) clearTimeout(current.completionTimer);
    if (current.resizeHandler) window.removeEventListener('resize', current.resizeHandler);
    if (current.visibilityHandler) document.removeEventListener('visibilitychange', current.visibilityHandler);
    const overlay = document.getElementById('winOverlay');
    if (overlay) overlay.classList.remove('hasNexusVFX');
    if (current.canvas) {
      current.canvas.width = 0;
      current.canvas.height = 0;
      if (current.canvas.parentNode) current.canvas.remove();
    }
  }

  function frame(now) {
    if (!state) return;
    const current = state;
    if (document.hidden) {
      current.hiddenAt = current.hiddenAt || performance.now();
      current.raf = 0;
      return;
    }
    const elapsed = Math.max(0, now - current.startedAt);
    draw(current, elapsed);
    current.frameCount++;
    if (now - current.fpsWindowAt >= 600) {
      const fps = current.frameCount * 1000 / (now - current.fpsWindowAt);
      current.quality = fps < 38 ? 'low' : fps < 52 ? 'medium' : 'high';
      current.frameCount = 0;
      current.fpsWindowAt = now;
    }
    if (elapsed >= current.duration) {
      stop('completed');
      return;
    }
    current.raf = requestAnimationFrame(frame);
  }

  function play(options) {
    stop('replaced');
    const settings = options || {};
    const overlay = document.getElementById('winOverlay');
    if (!overlay || overlay.classList.contains('woHidden')) return false;
    const created = createCanvas(overlay);
    if (!created) return false;

    const reducedMotion = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const seed = Number.isFinite(settings.seed) ? settings.seed >>> 0 : hashSeed(settings.eventId || EFFECT_ID);
    const current = {
      canvas: created.canvas,
      context: created.context,
      duration: Math.max(1000, Math.min(7000, Number(settings.duration) || DEFAULT_DURATION)),
      startedAt: performance.now(),
      random: makeRandom(seed),
      reducedMotion,
      quality: 'medium',
      frameCount: 0,
      fpsWindowAt: performance.now(),
      raf: 0
    };
    resize(current);
    current.visibilityHandler = () => {
      if (state !== current) return;
      if (document.hidden) {
        if (current.raf) cancelAnimationFrame(current.raf);
        current.raf = 0;
        current.hiddenAt = current.hiddenAt || performance.now();
      } else {
        if (current.hiddenAt != null) {
          const pausedFor = Math.max(0, performance.now() - current.hiddenAt);
          current.startedAt += pausedFor;
          current.hiddenAt = null;
          current.fpsWindowAt = performance.now();
          current.frameCount = 0;
        }
        if (!current.reducedMotion && !current.raf) {
          current.raf = requestAnimationFrame(frame);
        }
      }
    };
    current.resizeHandler = () => {
      resize(current);
      if (current.reducedMotion && state === current) draw(current, 0);
    };
    window.addEventListener('resize', current.resizeHandler, { passive: true });
    document.addEventListener('visibilitychange', current.visibilityHandler);
    state = current;
    overlay.classList.add('hasNexusVFX');
    if (reducedMotion) {
      draw(current, 0);
      current.completionTimer = setTimeout(() => stop('completed'), current.duration);
    } else {
      current.raf = requestAnimationFrame(frame);
    }
    return true;
  }

  function skip() {
    stop('skipped');
  }

  function getState() {
    return state ? {
      effectId: EFFECT_ID,
      elapsed: Math.max(0, performance.now() - state.startedAt),
      duration: state.duration,
      quality: state.quality,
      reducedMotion: state.reducedMotion
    } : { effectId: null, elapsed: 0, duration: 0, quality: 'off', reducedMotion: false };
  }

  try { glowSprite(); dotSprite('#fff0a1'); dotSprite('#b8f5ff'); } catch (e) { /* pre-warm is optional */ }
  window.NexusVFX = Object.freeze({ play, skip, stop, getState });
})();
