'use strict';
// 低配版晃动：只移动预烘焙图这一个元素（GPU 合成），不逐帧重画画面。
// 摇手机、按住拖动或点一下，整个水晶球连底座平移并绕底部摆动，松开后弹回。
(() => {
  const el = document.getElementById('baked');
  const tip = document.getElementById('tip');
  if (!el) return;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  // 物理量都用 2048 场景坐标，与动态版手感一致；画的时候再换算成屏幕像素
  const g = { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0 };
  const phone = { x: 0, y: 0 };
  const px = () => el.getBoundingClientRect().width / 1536 || 0.2;

  // ---- 摇手机 ----
  let lastG = null, listening = false;
  function onMotion(e) {
    let a = e.acceleration;
    if (!a || a.x == null) {              // 没有线性加速度的机型：高通滤掉重力
      const gr = e.accelerationIncludingGravity;
      if (!gr || gr.x == null) return;
      if (!lastG) lastG = { x: gr.x, y: gr.y };
      a = { x: gr.x - lastG.x, y: gr.y - lastG.y };
      lastG.x += a.x * 0.2; lastG.y += a.y * 0.2;
    }
    const live = v => Math.abs(v) < 1 ? 0 : clamp(v, -30, 30);
    phone.x = live(a.x); phone.y = live(a.y);
    wake();
  }
  function listen() {
    if (listening) return;
    listening = true;
    addEventListener('devicemotion', onMotion);
  }
  const needsAsk = window.DeviceMotionEvent && typeof DeviceMotionEvent.requestPermission === 'function';
  if (!needsAsk) listen();
  else if (tip) tip.textContent = '点一下水晶球，然后摇动手机';
  async function ask() {
    if (!needsAsk || listening) return;
    try {
      if (await DeviceMotionEvent.requestPermission() === 'granted') {
        listen();
        if (tip) tip.textContent = '摇动手机或按住水晶球甩动';
      }
    } catch (_) { /* 用户拒绝时仍可拖动 */ }
  }

  // ---- 按住拖动 / 点一下 ----
  let drag = null;
  el.addEventListener('pointerdown', e => {
    drag = { x: e.clientX, y: e.clientY, id: e.pointerId, moved: false };
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    const s = px();
    g.tx = clamp((e.clientX - drag.x) / s, -260, 260);
    g.ty = clamp((e.clientY - drag.y) / s, -200, 200);
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 6) drag.moved = true;
    wake();
  });
  const release = () => {
    if (drag && !drag.moved) g.vx += (Math.random() < 0.5 ? -1 : 1) * 1400;   // 点一下：轻轻晃一下
    drag = null;
    g.tx = g.ty = 0;
    wake();
  };
  el.addEventListener('pointerup', release);
  el.addEventListener('pointercancel', release);
  el.addEventListener('click', ask);      // iOS 只允许在点按里申请传感器权限

  // ---- 弹簧，只在动的时候跑 ----
  let raf = 0, prev = 0;
  function wake() { if (!raf) { prev = performance.now(); raf = requestAnimationFrame(step); } }
  function step(now) {
    raf = 0;
    const dt = clamp((now - prev) / 1000, 0, 1 / 30);
    prev = now;
    const ax = (g.tx - g.x) * 220 - g.vx * 16 - phone.x * 3200;
    const ay = (g.ty - g.y) * 220 - g.vy * 16 + phone.y * 1900;
    const fade = Math.exp(-14 * dt);
    phone.x *= fade; phone.y *= fade;
    g.vx += ax * dt; g.vy += ay * dt;
    g.x = clamp(g.x + g.vx * dt, -260, 260);
    g.y = clamp(g.y + g.vy * dt, -180, 180);
    const s = px();
    const rot = clamp(g.x / 2600, -0.09, 0.09);
    const tf = `translate3d(${g.x * s}px,${g.y * s}px,0) rotate(${rot}rad)`;
    el.style.transform = tf;
    snow.follow(tf);
    // 球自身的加速度反向作用在雪上
    const amag = Math.hypot(ax, ay);
    if (amag > 5000) snow.stir(ax / 20000, ay / 20000, Math.min(1.4, amag / 20000) * dt * 4.8);
    const still = Math.abs(g.x - g.tx) < 0.5 && Math.abs(g.y - g.ty) < 0.5 &&
      Math.abs(g.vx) < 2 && Math.abs(g.vy) < 2 && Math.abs(phone.x) < 0.1 && Math.abs(phone.y) < 0.1;
    if (!still || drag) wake();
  }

  // ---- 球内雪花：只在球的范围内一张小画布，几十片雪，跟着图一起动 ----
  const snow = (() => {
    const BAKED = { x: 263, y: 69, w: 1536, h: 1959 }, G = { cx: 1031.95, cy: 833.57, r: 750.53 };
    const cv = document.createElement('canvas');
    cv.setAttribute('aria-hidden', 'true');
    cv.style.cssText = 'position:fixed;pointer-events:none;will-change:transform';
    el.after(cv);
    const c = cv.getContext('2d');
    const rand = (a, b) => a + Math.random() * (b - a);
    const sprite = document.createElement('canvas');
    sprite.width = sprite.height = 32;
    {
      const sc = sprite.getContext('2d');
      const gr = sc.createRadialGradient(16, 16, 0, 16, 16, 16);
      gr.addColorStop(0, 'rgba(255,255,255,1)');
      gr.addColorStop(0.45, 'rgba(255,255,255,.9)');
      gr.addColorStop(1, 'rgba(225,238,255,0)');
      sc.fillStyle = gr;
      sc.fillRect(0, 0, 32, 32);
    }
    // 位置用单位圆坐标：(0,0) 球心，半径 1
    const flakes = Array.from({ length: 70 }, (_, i) => {
      let x, y;
      do { x = rand(-1, 1); y = rand(-1, 1); } while (x * x + y * y > 0.85);
      return { x, y, vx: 0, vy: 0, size: rand(1.2, 3.2) * (i % 13 === 0 ? 1.6 : 1), fall: rand(0.06, 0.16),
        phase: rand(0, 6.28), pile: Math.random(), ground: rand(0.32, 0.78), alpha: rand(0.6, 1), rest: false, ambient: i < 12, a: 1, leaving: false };
    });
    let energy = 1, spin = 1, R = 100, dpr = 1;

    function layout() {
      const r = el.getBoundingClientRect(), k = parseFloat(el.style.width) / BAKED.w || r.width / BAKED.w;
      const left = parseFloat(el.style.left), top = parseFloat(el.style.top);
      R = G.r * k;
      const cx = left + (G.cx - BAKED.x) * k, cy = top + (G.cy - BAKED.y) * k;
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      cv.width = cv.height = Math.round(R * 2 * dpr);
      cv.style.left = cx - R + 'px';
      cv.style.top = cy - R + 'px';
      cv.style.width = cv.style.height = R * 2 + 'px';
      // 和图片同一个旋转中心（图片底边中点）
      const ox = left + BAKED.w * k / 2, oy = top + BAKED.h * k;
      cv.style.transformOrigin = `${ox - (cx - R)}px ${oy - (cy - R)}px`;
    }
    addEventListener('resize', layout);
    layout();

    let prev = performance.now(), acc = 0;
    function frame(now) {
      const dt = Math.min((now - prev) / 1000, 0.1);
      prev = now;
      acc += dt;
      // 静下来以后降到 30 帧，省电
      if (energy < 0.05 && acc < 1 / 30) return requestAnimationFrame(frame);
      const step = acc; acc = 0;
      const t = now / 1000;
      const k = 1 - Math.exp(-2.2 * step);
      for (const f of flakes) {
        if (f.leaving) {
          f.a -= step * 1.6;
          if (f.a <= 0) { f.a = 0; f.leaving = false; f.rest = false; f.x = rand(-0.5, 0.5); f.y = rand(-0.75, -0.4); f.vx = f.vy = 0; }
          if (f.rest) continue;
        } else if (f.a < 1) f.a = Math.min(1, f.a + step * 1.2);
        if (f.rest) {
          if (f.ambient && Math.random() < step * 0.25) f.leaving = true;
          continue;
        }
        const r2 = f.x * f.x + f.y * f.y;
        // 漩涡在球心最强、到玻璃边减到 0，雪不会被甩到边上；另加一点向内的回流
        const swirl = energy * 1.6 * Math.max(0, 1 - r2);
        const ux = spin * -f.y * swirl - f.x * energy * 0.6 * r2
          + energy * 0.35 * Math.sin(4 * f.y + 1.7 * t + f.phase);
        const uy = spin * f.x * swirl - f.y * energy * 0.6 * r2
          + energy * 0.3 * Math.sin(3.5 * f.x - 1.3 * t + f.phase * 2) + f.fall;
        f.vx += (ux - f.vx) * k;
        f.vy += (uy - f.vy) * k;
        f.x += f.vx * step; f.y += f.vy * step;
        const d = Math.hypot(f.x, f.y);
        if (d > 0.92) {                     // 碰到玻璃：去掉朝外的速度，推回里面一点
          const nx = f.x / d, ny = f.y / d, vn = f.vx * nx + f.vy * ny;
          if (vn > 0) { f.vx -= vn * nx * 1.5; f.vy -= vn * ny * 1.5; }
          f.x = nx * 0.92; f.y = ny * 0.92;
        }
        // 快静下来时，靠边的雪往中间滑，最后落在雪地上，而不是沿着圆边停住
        if (energy < 0.6 && Math.abs(f.x) > 0.62) f.vx -= Math.sign(f.x) * 0.4 * step * 4;
        // 停在雪地上：高度不超过各自的地面线，也不贴到圆的下沿
        const rest = Math.min(f.ground, Math.sqrt(Math.max(0, 0.74 - f.x * f.x)));
        if (f.y > rest && energy < 0.25 && Math.abs(f.x) < 0.75) { f.y = Math.min(f.y, rest + 0.02); f.vx = f.vy = 0; f.rest = true; }
      }
      energy *= Math.exp(-0.55 * step);
      if (energy < 0.01) energy = 0;

      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, R * 2, R * 2);
      const scale = R / 150;   // 雪花大小随球的大小缩放
      for (const f of flakes) {
        if (f.a < 0.01) continue;
        const sz = f.size * scale * 2;
        c.globalAlpha = f.alpha * f.a;
        c.drawImage(sprite, R + f.x * R - sz, R + f.y * R - sz, sz * 2, sz * 2);
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);

    return {
      follow(tf) { cv.style.transform = tf; },
      stir(nx, ny, amount) {
        energy = Math.min(2.6, energy + amount);
        if (Math.abs(nx) > 0.2) spin = nx > 0 ? -1 : 1;
        for (const f of flakes) {
          f.vx -= nx * amount * (0.5 + f.pile);
          f.vy -= ny * amount + Math.abs(nx) * amount * f.pile;
          f.rest = false; f.leaving = false;
        }
      },
      get energy() { return energy; },
      flakes,
    };
  })();
  window.__liteSnow = snow;
})();
