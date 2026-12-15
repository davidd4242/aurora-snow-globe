'use strict';
(async () => {
  const canvas = document.getElementById('c');
  const ctx = canvas.getContext('2d');
  const bg = document.getElementById('bg');
  const tip = document.getElementById('tip');
  const stage = document.getElementById('stage');
  const gyroBtn = document.getElementById('gyro');
  const probe = window.GLOBE_PROBE || { ready: false, failed: false, fallback() {}, note() {} };
  let framesDrawn = 0;

  probe.note('开始加载动态版');
  const manifest = await (await fetch('assets/manifest.json?v=13')).json();
  const img = {};
  const load = async (name, file) => {
    const im = new Image();
    im.src = `assets/${file}?v=10`;
    await im.decode();
    img[name] = im;
  };
  await Promise.all([
    ...Object.keys(manifest.layers).map(name => load(name, `${name}.webp`)),
    load('bellLeft', 'bell_left.png'),
    load('bellRight', 'bell_right.png'),
  ]);
  probe.note('图层解码完成');
  if (probe.failed) return;          // 已经降级到静态图，不再继续
  const G = manifest.globe;
  const L = manifest.layers;

  // 锚点：人物脚下这条地面线深度为 0，永远不动；
  // 越靠远处（画面越高）深度越负，越靠近观者越正。物体深度取它脚下地面的深度，脚才不会打滑。
  const ANCHOR_Y = 1420;        // 人物脚底（场景坐标）
  const DEPTH_SPAN = 330;       // 离锚点线这么远，深度变化 1
  const DEPTH = { interior: -1, tree_big: -0.38, tree_small: -0.2, girl: 0, snowman: 0.24 };
  const PARALLAX = 175;         // 深度为 1 时的最大水平错位（场景像素）
  const PITCH = 0.25;           // 俯仰方向错位比例，小一些避免物体离地
  const INTERIOR_ZOOM = 1.25;   // 背景放大，错位时不露边

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + Math.random() * (b - a);

  // ---------- 布局 ----------
  let W = 0, H = 0, dpr = 1, scale = 1, ox = 0, oy = 0;
  const sceneTop = G.cy - G.rOuter;
  const sceneBottom = 2027;   // 底座底边
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = innerWidth; H = innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    const availH = H - 120;
    scale = Math.min(W * 0.94 / (G.rOuter * 2), availH * 0.94 / (sceneBottom - sceneTop));
    ox = W / 2 - G.cx * scale;
    oy = availH / 2 - (sceneTop + sceneBottom) / 2 * scale + 8;
  }
  addEventListener('resize', () => { resize(); if (lens) lens.resize(); });
  resize();

  // ---------- 输入状态 ----------
  const look = { x: 0, y: 0, tx: 0, ty: 0 };                  // 视角 -1..1
  const globe = { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0 };   // 被拖动时的位移（场景像素）
  const gravity = { x: 0, y: 1 };
  let energy = 1.2;              // 水流扰动强度
  let spin = 1;                  // 漩涡方向
  let drag = null;
  let gyroOn = false;
  let quake = 0;                 // 手机正在被摇的程度 0..1
  const phone = { x: 0, y: 0 };  // 手机当前的线性加速度（m/s²），持续推动水晶球

  function agitate(ax, ay, strength) {
    energy = Math.min(2.6, energy + strength);
    if (Math.abs(ax) > 0.05) spin = ax > 0 ? -1 : 1;
    for (const f of flakes) {
      const k = rand(0.3, 1);
      f.vx -= ax * k + rand(-0.4, 0.4) * strength;
      f.vy -= ay * k + rand(0.2, 1.1) * strength;   // 沉底的雪被掀起来
      f.vz += rand(-0.6, 0.6) * strength;
      f.rest = false;
    }
  }

  stage.addEventListener('pointerdown', e => {
    drag = { x: e.clientX, y: e.clientY, id: e.pointerId };
    stage.setPointerCapture(e.pointerId);
    stage.classList.add('drag');
  });
  stage.addEventListener('pointermove', e => {
    if (drag && e.pointerId === drag.id) {
      globe.tx = clamp((e.clientX - drag.x) / scale, -260, 260);
      globe.ty = clamp((e.clientY - drag.y) / scale, -200, 200);
    }
    if (!gyroOn && !drag) {
      look.tx = clamp((e.clientX / W - 0.5) * 2.2, -1, 1);
      look.ty = clamp((e.clientY / H - 0.5) * 2.2, -1, 1);
    }
  });
  const release = () => { drag = null; globe.tx = globe.ty = 0; stage.classList.remove('drag'); };
  stage.addEventListener('pointerup', release);
  stage.addEventListener('pointercancel', release);

  let shakeUntil = 0;
  document.getElementById('shake').addEventListener('click', () => {
    shakeUntil = performance.now() + 700;
    agitate(0, 0.3, 1.1);
  });

  // ---------- 陀螺仪与摇动 ----------
  let base = null;
  function onOrientation(e) {
    if (e.beta == null || e.gamma == null) return;
    if (!gyroOn) { gyroOn = true; tip.textContent = '倾斜手机看纵深 · 用力摇一摇'; gyroBtn.hidden = true; }
    const rad = Math.PI / 180;
    const angle = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
    // 设备坐标系 -> 屏幕坐标系
    const rot = (x, y) => {
      const a = angle * rad;
      return [x * Math.cos(a) + y * Math.sin(a), -x * Math.sin(a) + y * Math.cos(a)];
    };
    // 屏幕坐标下的重力方向（y 向下）
    const [gx, gy] = rot(Math.cos(e.beta * rad) * Math.sin(e.gamma * rad), Math.sin(e.beta * rad));
    gravity.x = gx; gravity.y = gy;
    const gz = Math.cos(e.beta * rad) * Math.cos(e.gamma * rad);
    const roll = Math.atan2(gx, Math.hypot(gy, gz)), pitch = Math.atan2(gy, gz);
    if (!base || base.angle !== angle) base = { roll, pitch, angle };
    const wrap = d => Math.atan2(Math.sin(d), Math.cos(d));
    // 中立位置缓慢跟随握持姿势
    base.roll += wrap(roll - base.roll) * 0.0007;   // 回中放慢，倾斜着停住时景深不会很快消失
    base.pitch += wrap(pitch - base.pitch) * 0.0007;
    look.tx = clamp(wrap(roll - base.roll) / (15 * rad), -1, 1);
    look.ty = clamp(wrap(pitch - base.pitch) / (15 * rad), -1, 1);
  }

  let lastG = null, lastShake = 0;
  function onMotion(e) {
    let a = e.acceleration;
    if (!a || a.x == null) {   // 部分安卓机没有线性加速度，做高通滤波
      const g = e.accelerationIncludingGravity;
      if (!g || g.x == null) return;
      if (!lastG) lastG = { x: g.x, y: g.y, z: g.z };
      a = { x: g.x - lastG.x, y: g.y - lastG.y, z: g.z - lastG.z };
      lastG.x += a.x * 0.2; lastG.y += a.y * 0.2; lastG.z += a.z * 0.2;
    }
    // 小于 1 的是握持时的手抖，忽略
    const live = v => Math.abs(v) < 1 ? 0 : clamp(v, -30, 30);
    phone.x = live(a.x); phone.y = live(a.y);
    const mag = Math.hypot(a.x, a.y, a.z || 0);
    const now = performance.now();
    if (mag > 3) quake = Math.max(quake, clamp((mag - 3) / 6, 0, 1));
    if (mag > 5 && now - lastShake > 90) {
      lastShake = now;
      agitate(clamp(a.x / 18, -1, 1), clamp(-a.y / 18, -1, 1), Math.min(0.8, mag / 28));
    }
  }

  function listenSensors() {
    addEventListener('deviceorientation', onOrientation);
    addEventListener('devicemotion', onMotion);
  }
  const isTouch = matchMedia('(pointer: coarse)').matches;
  if (isTouch) {
    tip.textContent = '按住水晶球左右甩动';
    if (!window.isSecureContext) {
      tip.textContent = '陀螺仪需要用 https 打开 · 现在可按住水晶球甩动';
    } else if (window.DeviceOrientationEvent) {
      gyroBtn.hidden = false;
      const needsAsk = typeof DeviceOrientationEvent.requestPermission === 'function';
      if (!needsAsk) listenSensors();
      gyroBtn.addEventListener('click', async () => {
        try {
          if (needsAsk) {
            const asks = [DeviceOrientationEvent.requestPermission()];
            if (window.DeviceMotionEvent?.requestPermission) asks.push(DeviceMotionEvent.requestPermission());
            if ((await Promise.all(asks)).some(r => r !== 'granted')) {
              tip.textContent = '没有拿到传感器权限，请在浏览器设置里允许后刷新';
              return;
            }
            listenSensors();
          }
          gyroBtn.hidden = true;
        } catch (err) {
          tip.textContent = '无法开启陀螺仪：' + err.message;
        }
      });
    }
  }

  // ---------- 雪花（单位球内的三维粒子） ----------
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 64;
  {
    const s = sprite.getContext('2d');
    const g = s.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.45, 'rgba(255,255,255,.95)');
    g.addColorStop(1, 'rgba(220,235,255,0)');
    s.fillStyle = g;
    s.fillRect(0, 0, 64, 64);
  }
  const flakes = Array.from({ length: 750 }, (_, i) => {
    let x, y, z;
    do { x = rand(-1, 1); y = rand(-1, 1); z = rand(-1, 1); } while (x * x + y * y + z * z > 0.9);
    return {
      x, y, z, vx: 0, vy: 0, vz: 0, rest: false,
      size: rand(5, 13) * (i % 17 === 0 ? 1.7 : 1),
      fall: rand(0.09, 0.22),
      phase: rand(0, 6.28),
      pile: Math.random(),
      ambient: i < 90,       // 少量雪花持续飘落
      a: 1, leaving: false,  // 透明度：循环飘落时淡出再淡入
    };
  });

  function stepSnow(dt, t) {
    const R = 0.96;
    const down = Math.max(0.35, gravity.y);   // 手机放平时也缓慢下沉
    const side = clamp(gravity.x, -1, 1);
    const e = energy;
    for (const f of flakes) {
      if (f.leaving) {          // 先淡出，看不见时才换位置
        f.a -= dt * 1.6;
        if (f.a <= 0) {
          f.a = 0; f.leaving = false; f.rest = false;
          f.y = rand(-0.85, -0.45); f.x = rand(-0.5, 0.5); f.z = rand(-0.5, 0.5);
          f.vx = f.vy = f.vz = 0;
        }
        if (f.rest) continue;
      } else if (f.a < 1) f.a = Math.min(1, f.a + dt * 1.2);
      if (f.rest) {
        if (Math.abs(side) > 0.45) { f.rest = false; f.leaving = false; }
        else {
          if (f.ambient && Math.random() < dt * 0.25) f.leaving = true;
          continue;
        }
      }
      // 水流 = 整体漩涡 + 局部湍流
      const ux = e * (spin * -f.y * 0.9 + 0.5 * Math.sin(4 * f.y + 1.7 * t + f.phase))
        + 0.04 * Math.sin(t * 0.9 + f.phase);
      const uy = e * (spin * f.x * 0.9 + 0.4 * Math.sin(3.5 * f.x - 1.3 * t + f.phase * 2))
        + f.fall * down;
      const uz = e * 0.6 * Math.sin(3 * f.x + 2.5 * f.y + t + f.phase)
        + 0.03 * Math.cos(t * 0.7 + f.phase);
      const k = 1 - Math.exp(-2.2 * dt);
      f.vx += (ux + side * f.fall - f.vx) * k;
      f.vy += (uy - f.vy) * k;
      f.vz += (uz - f.vz) * k;
      f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt;

      const d = Math.hypot(f.x, f.y, f.z);
      if (d > R) {             // 贴着玻璃内壁滑动
        const nx = f.x / d, ny = f.y / d, nz = f.z / d;
        f.x = nx * R; f.y = ny * R; f.z = nz * R;
        const vn = f.vx * nx + f.vy * ny + f.vz * nz;
        if (vn > 0) { f.vx -= vn * nx * 1.3; f.vy -= vn * ny * 1.3; f.vz -= vn * nz * 1.3; }
      }
      // 雪地：越靠前，在画面上越低
      const floor = 0.55 + f.z * 0.25 + f.pile * 0.16;
      if (f.y > floor && e < 0.25 && Math.abs(side) < 0.45) {
        f.vx = f.vy = f.vz = 0; f.rest = true;   // 原地停下，不再吸附到雪地高度
      }
    }
    energy *= Math.exp(-0.55 * dt);
    if (energy < 0.01) energy = 0;
  }

  // ---------- 铃铛：两个单摆 + 合成铃声 ----------
  const SOUND = false;              // 铃声开关：改成 true 即可恢复
  let audio = null;
  function unlockAudio() {          // 浏览器要求先有一次点按才能出声
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!SOUND || !AC) return;
    if (!audio) audio = new AC();
    if (audio.state !== 'running') audio.resume().catch(() => {});
  }
  for (const t of ['pointerdown', 'touchend', 'click']) addEventListener(t, unlockAudio, { capture: true, passive: true });

  function jingle(pitch, volume) {
    if (!audio || audio.state !== 'running') return;
    const out = audio.createGain();
    out.gain.value = volume * 0.22;
    out.connect(audio.destination);
    // 铃铛里的小珠子连碰两三下，每下是一组不成整数倍的高频泛音
    for (let hit = 0; hit < 3; hit++) {
      const at = audio.currentTime + hit * rand(0.022, 0.04);
      [2093, 2815, 3729, 4690, 6010].forEach((freq, i) => {
        const osc = audio.createOscillator(), g = audio.createGain();
        osc.frequency.value = freq * pitch * rand(0.995, 1.005);
        g.gain.setValueAtTime(0.0001, at);
        g.gain.exponentialRampToValueAtTime(0.3 / (1 + i * 0.6) / (1 + hit), at + 0.003);
        g.gain.exponentialRampToValueAtTime(0.0001, at + 0.42 - i * 0.055);
        osc.connect(g).connect(out);
        osc.start(at);
        osc.stop(at + 0.45);
      });
    }
  }

  const bells = [
    { img: 'bellLeft', x: 953, y: 1763, size: 166, px: 984, py: 1699, pitch: 0.94, a: 0, v: 0, last: 0 },
    { img: 'bellRight', x: 1100, y: 1769, size: 159, px: 1062, py: 1702, pitch: 1.06, a: 0, v: 0, last: 0 },
  ];
  function ring(b, speed) {
    const now = performance.now();
    if (speed < 0.85 || now - b.last < 110) return;
    b.last = now;
    jingle(b.pitch, clamp(speed / 7, 0.08, 1));
  }
  function stepBells(dt, ax, ay) {
    const rest = -clamp(gravity.x, -1, 1) * 0.5;
    for (const b of bells) {
      const before = b.v;
      b.v += (-90 * (b.a - rest) - 1.5 * b.v + clamp(ax / 130, -170, 170) + clamp(ay / 900, -20, 20) * Math.sign(b.x - b.px)) * dt;
      b.a += b.v * dt;
      if (Math.abs(b.a) > 1.15) { b.a = Math.sign(b.a) * 1.15; ring(b, Math.abs(b.v)); b.v *= -0.4; }
      if (before * b.v < 0) ring(b, Math.abs(b.a - rest) * 9);   // 摆到头换向时响
    }
    // 两个铃铛相撞
    const [l, r] = bells;
    const bob = b => b.px + (b.x - b.px) * Math.cos(b.a) - (b.y - b.py) * Math.sin(b.a);
    if (bob(r) - bob(l) < 128 && l.v < r.v) {
      ring(l, Math.abs(l.v - r.v));
      [l.v, r.v] = [r.v * 0.8, l.v * 0.8];
    }
  }
  function drawBells() {
    for (const b of bells) {
      ctx.save();
      ctx.translate(b.px, b.py);
      ctx.rotate(b.a);
      ctx.drawImage(img[b.img], b.x - b.px - b.size / 2, b.y - b.py - b.size / 2, b.size, b.size);
      ctx.restore();
    }
    // 果实挂在铃铛前面：从底座上把这三颗再画一遍
    ctx.save();
    ctx.beginPath();
    for (const [x, y, r] of [[1010, 1678, 27], [1050, 1690, 23], [1028, 1724, 23]]) {
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, Math.PI * 2);
    }
    ctx.clip();
    drawLayer('base');
    ctx.restore();
  }

  // ---------- 绘制 ----------
  const BLEND = 0.09;   // 雪花跨过图层时的过渡宽度
  const ramp = (z, edge) => {
    const t = clamp((z - edge + BLEND) / (BLEND * 2), 0, 1);
    return t * t * (3 - 2 * t);
  };
  function drawSnow(zMin, zMax) {
    for (const f of flakes) {
      const w = ramp(f.z, zMin) * (1 - ramp(f.z, zMax));
      if (w < 0.01 || f.a < 0.01) continue;
      const persp = 1 + f.z * 0.28;
      const x = G.cx + f.x * G.r * (1 + f.z * 0.03) + look.x * PARALLAX * f.z;
      const y = G.cy + f.y * G.r + look.y * PARALLAX * PITCH * f.z;
      const s = f.size * persp * persp;
      ctx.globalAlpha = (0.55 + 0.42 * (f.z + 1) / 2) * w * f.a;
      ctx.drawImage(sprite, x - s, y - s, s * 2, s * 2);
    }
    ctx.globalAlpha = 1;
  }

  function offset(name) {
    const d = DEPTH[name] || 0;
    return [look.x * PARALLAX * d, look.y * PARALLAX * PITCH * d];
  }
  // 雪地单独按透视剪切：远端跟着天空走，锚点线不动，近端反向移动
  const HORIZON = [[0, 1014], [200, 1017], [400, 1004], [600, 984], [800, 966], [1000, 957], [1200, 957], [1500, 965]];
  function drawGround(l, z) {
    const kx = look.x * PARALLAX / DEPTH_SPAN, ky = look.y * PARALLAX * PITCH / DEPTH_SPAN;
    const X = px => G.cx + (l.x + px / 1500 * l.w - G.cx) * z;
    const Y = py => G.cy + (l.y + py / 1495 * l.h - G.cy) * z;
    ctx.save();
    ctx.transform(1, 0, kx, 1 + ky, -kx * ANCHOR_Y, -ky * ANCHOR_Y);
    ctx.beginPath();
    HORIZON.forEach(([px, py], i) => ctx[i ? 'lineTo' : 'moveTo'](X(px), Y(py)));
    ctx.lineTo(X(1500), Y(1495));
    ctx.lineTo(X(0), Y(1495));
    ctx.closePath();
    ctx.clip();
    ctx.drawImage(img.interior, X(0), Y(0), l.w * z, l.h * z);
    ctx.restore();
  }
  function drawLayer(name) {
    const l = L[name], [dx, dy] = offset(name);
    ctx.drawImage(img[name], l.x + dx, l.y + dy, l.w, l.h);
  }
  function shadow(name, widthRatio, lift) {
    const l = L[name], [dx, dy] = offset(name);
    ctx.save();
    ctx.translate(l.x + l.w / 2 + dx, l.y + l.h - lift + dy);
    ctx.scale(l.w * widthRatio, l.w * widthRatio * 0.18);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, 'rgba(40,70,130,.42)');
    g.addColorStop(1, 'rgba(40,70,130,0)');
    ctx.fillStyle = g;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }

  function draw() {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, ox * dpr, oy * dpr);
    // 整个球跟着手和摇动平移，并绕底部轻微摆动
    ctx.translate(globe.x, globe.y);
    ctx.translate(G.cx, sceneBottom);
    ctx.rotate(clamp(globe.x / 2600, -0.09, 0.09));
    ctx.translate(-G.cx, -sceneBottom);

    drawLayer('base');
    drawBells();

    ctx.save();
    ctx.beginPath();
    ctx.arc(G.cx, G.cy, G.r + 2, 0, Math.PI * 2);
    ctx.clip();
    {
      const l = L.interior, [dx, dy] = offset('interior'), z = INTERIOR_ZOOM;
      ctx.drawImage(img.interior,
        G.cx + (l.x - G.cx) * z + dx, G.cy + (l.y - G.cy) * z + dy, l.w * z, l.h * z);
      drawGround(l, z);
    }
    drawSnow(-2, -0.45);
    shadow('tree_big', 0.36, 14);
    drawLayer('tree_big');
    shadow('tree_small', 0.55, 8);
    drawLayer('tree_small');
    drawSnow(-0.45, 0.05);
    shadow('girl', 0.3, 12);
    drawLayer('girl');
    drawSnow(0.05, 0.45);
    shadow('snowman', 0.46, 24);
    drawLayer('snowman');
    drawSnow(0.45, 2);
    // 球面内侧暗角，强化球体感
    const v = ctx.createRadialGradient(G.cx, G.cy, G.r * 0.68, G.cx, G.cy, G.r);
    v.addColorStop(0, 'rgba(5,15,50,0)');
    v.addColorStop(1, 'rgba(5,15,50,.34)');
    ctx.fillStyle = v;
    ctx.fillRect(G.cx - G.r - 2, G.cy - G.r - 2, G.r * 2 + 4, G.r * 2 + 4);
    ctx.restore();

    drawLayer('glass');

    drawReflections();
  }

  // ---------- 球面反光：随视角和晃动反向移动 ----------
  const env = document.createElement('canvas');
  env.width = env.height = 512;
  {
    const e = env.getContext('2d');
    const im = new Image();
    im.src = 'assets/page_bg.webp';
    im.onload = () => {   // 把页面极光压扁、翻转成环境倒影，边缘柔化
      e.filter = 'saturate(1.6) brightness(1.25)';
      e.save(); e.translate(0, 512); e.scale(1, -1);
      e.drawImage(im, 0, im.height * 0.12, im.width, im.height * 0.34, 0, 40, 512, 230);
      e.restore();
      e.filter = 'none';
      e.globalCompositeOperation = 'destination-in';
      const g = e.createRadialGradient(256, 390, 20, 256, 390, 250);
      g.addColorStop(0, '#000'); g.addColorStop(1, 'transparent');
      e.fillStyle = g; e.fillRect(0, 0, 512, 512);
    };
  }
  function blob(x, y, rx, ry, rot, alpha) {
    ctx.save();
    ctx.translate(x, y); ctx.rotate(rot); ctx.scale(rx, ry);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `rgba(255,255,255,${alpha})`);
    g.addColorStop(0.55, `rgba(225,240,255,${alpha * 0.55})`);
    g.addColorStop(1, 'rgba(225,240,255,0)');
    ctx.fillStyle = g;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  function drawReflections() {
    const R = G.r;
    const mx = -look.x - globe.x / 220, my = -look.y - globe.y / 220;
    const swing = clamp(globe.vx / 2500, -0.35, 0.35);
    ctx.save();
    ctx.beginPath();
    ctx.arc(G.cx, G.cy, R, 0, Math.PI * 2);
    ctx.clip();
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = 0.34;
    ctx.drawImage(env, G.cx - R + mx * R * 0.28, G.cy - R * 0.75 + my * R * 0.14, R * 2, R * 2);
    ctx.globalAlpha = 1;
    // 主高光、伴随光点、底部反射光
    blob(G.cx + R * (-0.5 + mx * 0.17), G.cy + R * (-0.58 + my * 0.13), R * 0.3, R * 0.1, -0.7 + swing + mx * 0.2, 0.5);
    blob(G.cx + R * (-0.72 + mx * 0.12), G.cy + R * (-0.3 + my * 0.1), R * 0.055, R * 0.04, -0.9, 0.75);
    blob(G.cx + R * (0.45 + mx * 0.24), G.cy + R * (0.68 + my * 0.1), R * 0.34, R * 0.07, -0.55 - swing, 0.3);
    // 一道扫过球面的弧形反光
    ctx.lineCap = 'round';
    for (const [w, al] of [[46, 0.05], [20, 0.09], [6, 0.22]]) {
      ctx.strokeStyle = `rgba(255,255,255,${al})`;
      ctx.lineWidth = w;
      ctx.beginPath();
      const a0 = 0.08 * Math.PI + mx * 0.55 + swing;
      ctx.arc(G.cx, G.cy, R * (0.9 + my * 0.02), a0, a0 + 0.22 * Math.PI);
      ctx.stroke();
    }
    ctx.restore();
  }

  // ---------- 液态玻璃（bilalgursen/liquid-glass 渲染引擎） ----------
  const lens = setupLiquidGlass();

  function setupLiquidGlass() {
    const engine = window.LiquidGlass && window.LiquidGlass.getGlassEngine();
    if (!engine) return null;
    const stage = document.getElementById('stage');
    const views = [];

    function makeView(host, opts) {
      const cv = document.createElement('canvas');
      cv.className = 'lg';
      cv.setAttribute('aria-hidden', 'true');
      host.prepend(cv);
      const view = {
        canvas: cv, ctx: cv.getContext('2d'), dirty: true, visible: true,
        button: !!opts.button, pull: !!opts.button, grow: 1,
        step: opts.step || (() => false),
        lens: () => opts.lens(),
        drawn: () => { host.dataset.glassReady = ''; },
        lost: () => { delete host.dataset.glassReady; view.grow = 1; },
      };
      engine.add(view);
      views.push(view);
      return view;
    }
    const common = {
      bodyX: 0, color: [1, 1, 1], surface: [0.05, 0.1, 0.26], edgeClear: 0.2,
      cursorLight: true,
    };

    // 水晶球：圆形透镜，边缘折射球内画面
    const geom = () => {
      const a = clamp(globe.x / 2600, -0.09, 0.09), dy = G.cy - sceneBottom;
      const cx = ox + (globe.x + G.cx - Math.sin(a) * dy) * scale;
      const cy = oy + (globe.y + sceneBottom + Math.cos(a) * dy) * scale;
      const r = G.r * scale;
      return { left: cx - r - 2, top: cy - r - 2, size: r * 2 + 4, r, cx, cy };
    };
    let now = geom();
    makeView(document.getElementById('globeGlass'), {
      lens: () => {
        const g = now = geom();
        return {
          ...common,
          left: g.left, top: g.top, width: g.size, height: g.size,
          unit: g.r / 60, cx: g.r + 2, cy: g.r + 2, hx: g.r, hy: g.r, radius: g.r,
          bevel: 14, strength: 0.55, shadow: 0, shadowSoftness: 1, shadowOffset: 0,
          borderAlpha: 0.35, borderWidth: 1,
          tune: { rim: 0.8, inner: 0.4, reflection: 0.7, caustic: 0.5 },
          refraction: {
            paint: back => {
              back.drawImage(canvas, g.left * dpr, g.top * dpr, g.size * dpr, g.size * dpr, 0, 0, g.size, g.size);
            },
            refract: 0, magnify: 0, dispersion: 0.1, blurCenter: 0, blurEdge: 0, frost: 0,
            bezel: { depth: g.r * 0.13, bend: g.r * 0.045, split: 0.12, shine: 0.45 },
          },
          screenX: g.cx, screenY: g.cy,
        };
      },
    });

    // 按钮
    const pageBg = new Image();
    pageBg.src = 'assets/page_bg.webp';
    pageBg.onload = () => { for (const v of views) v.dirty = true; engine.wake(); };
    for (const host of document.querySelectorAll('button.glass')) {
      const spring = { x: 1, v: 0 };
      let down = false;
      host.addEventListener('pointerdown', () => { down = true; engine.wake(); });
      for (const t of ['pointerup', 'pointercancel', 'pointerleave']) {
        host.addEventListener(t, () => { down = false; engine.wake(); });
      }
      const PX = 28, PT = 20, PB = 32;
      const view = makeView(host, {
        button: true,
        step: dt => {
          const moving = window.LiquidGlass.stepSpring(spring, down ? 1.08 : 1, { omega: 20, zeta: 0.5 }, dt);
          view.grow = spring.x;
          return moving;
        },
        lens: () => {
          if (host.hidden) return null;
          const rect = host.getBoundingClientRect();
          const w = host.offsetWidth, h = host.offsetHeight;
          return {
            ...common,
            left: -PX, top: -PT, width: w + PX * 2, height: h + PT + PB,
            unit: h / 120, cx: PX + w / 2, cy: PT + h / 2, hx: w / 2, hy: h / 2, radius: h / 2,
            color: [0.09, 0.15, 0.38], bevel: 50, strength: 1, shadow: 0.14, shadowSoftness: 30, shadowOffset: 18,
            refraction: {
              paint: back => {
                const left = rect.left + rect.width / 2 - w / 2 - PX;
                const top = rect.top + rect.height / 2 - h / 2 - PT;
                if (pageBg.width) {   // 与页面背景相同的 cover 布局
                  const bw = W * 1.08, bh = H * 1.08;
                  const k = Math.max(bw / pageBg.width, bh / pageBg.height);
                  const iw = pageBg.width * k, ih = pageBg.height * k;
                  back.drawImage(pageBg,
                    -W * 0.04 + (bw - iw) / 2 - look.x * 16 - left,
                    -H * 0.04 + (bh - ih) / 2 - look.y * 10 - top, iw, ih);
                }
                back.drawImage(canvas, -left, -top, W, H);
              },
              refract: 40, magnify: 0.06, dispersion: 0.18, blurCenter: 0.35, blurEdge: 2, frost: 0.5,
            },
            screenX: rect.left + rect.width / 2, screenY: rect.top + rect.height / 2,
          };
        },
      });
    }

    let last = '';
    return {
      // 画面变化时让玻璃重画
      update() {
        const g = geom();
        const moved = `${g.left.toFixed(1)},${g.top.toFixed(1)},${g.size.toFixed(1)}` !== last;
        last = `${g.left.toFixed(1)},${g.top.toFixed(1)},${g.size.toFixed(1)}`;
        views[0].repaint = true;
        if (moved) views[0].dirty = true;
        for (let i = 1; i < views.length; i++) views[i].repaint = true;
        engine.wake();
      },
      resize() { for (const v of views) v.dirty = true; engine.wake(); },
      drive: step => engine.drive(step),
    };
  }

  // ---------- 主循环 ----------
  let prev = performance.now();
  function tick() {
    if (probe.failed) return false;
    const now = performance.now();
    const dt = clamp((now - prev) / 1000, 0, 1 / 30);
    prev = now;

    if (now < shakeUntil) globe.tx = Math.sin(now / 38) * 130;
    else if (!drag) globe.tx = 0;

    // 弹簧跟随；球自身的加速度反向作用在雪上
    // 弹簧回中 + 手机摇动的惯性力
    const ax = (globe.tx - globe.x) * 220 - globe.vx * 16 - phone.x * 3200;
    const ay = (globe.ty - globe.y) * 220 - globe.vy * 16 + phone.y * 1900;
    const fade = Math.exp(-14 * dt);   // 传感器停止上报时自动归零
    phone.x *= fade; phone.y *= fade;
    globe.vx += ax * dt; globe.vy += ay * dt;
    globe.x += globe.vx * dt; globe.y += globe.vy * dt;
    globe.x = clamp(globe.x, -260, 260); globe.y = clamp(globe.y, -180, 180);
    const amag = Math.hypot(ax, ay);
    if (amag > 5000) {
      const k = dt * 2.4;
      const nx = clamp(ax / 20000, -1, 1), ny = clamp(ay / 20000, -1, 1);
      energy = Math.min(2.6, energy + Math.min(1.4, amag / 20000) * k * 2);
      if (Math.abs(nx) > 0.2) spin = nx > 0 ? -1 : 1;
      for (const f of flakes) {
        f.vx -= nx * k * (0.5 + f.pile);
        f.vy -= (ny * k + Math.abs(nx) * k * f.pile);
        f.rest = false;
      }
    }

    stepBells(dt, ax, ay);

    // 摇晃时稳住视角，避免背景跟着手抖来回甩
    quake *= Math.exp(-2.5 * dt);
    const s = (1 - Math.exp(-8 * dt)) * (1 - quake) * (1 - quake);
    look.x += (look.tx - look.x) * s;
    look.y += (look.ty - look.y) * s;

    stepSnow(dt, now / 1000);
    draw();
    if (lens) lens.update();
    // 连续画出 10 帧才算加载成功
    if (!probe.ready && ++framesDrawn >= 10) { probe.ready = true; probe.note('动态版就绪'); }
    bg.style.transform = `translate3d(${-look.x * 16}px,${-look.y * 10}px,0)`;
  }
  // 画面和玻璃透镜必须在同一帧里画，否则透镜慢一帧，边缘会闪
  if (lens) lens.drive(() => tick() !== false);
  else requestAnimationFrame(function loop() { if (tick() !== false) requestAnimationFrame(loop); });

  window.__globe = { globe, look, agitate, flakes, bells, get audio() { return audio; }, get energy() { return energy; } };
})().catch(err => {
  if (window.GLOBE_PROBE) { window.GLOBE_PROBE.note('动态版出错：' + err.message); window.GLOBE_PROBE.fallback('动态版出错'); }
  document.getElementById('tip').textContent = '加载失败：' + err.message;
  console.error(err);
});
