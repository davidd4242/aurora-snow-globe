'use strict';
(async () => {
  const canvas = document.getElementById('c');
  const ctx = canvas.getContext('2d');
  const bg = document.getElementById('bg');
  const tip = document.getElementById('tip');
  const gyroBtn = document.getElementById('gyro');

  const manifest = await (await fetch('assets/manifest.json')).json();
  const img = {};
  await Promise.all(Object.keys(manifest.layers).map(async name => {
    const im = new Image();
    im.src = `assets/${name}.webp`;
    await im.decode();
    img[name] = im;
  }));
  const G = manifest.globe;
  const L = manifest.layers;

  // 深度：负数在球心后方，正数靠近观者
  const DEPTH = { interior: -1, tree_big: -0.5, tree_small: -0.4,  girl: 0.12, snowman: 0.65 };
  const PARALLAX = 100;         // 深度为 1 时的最大错位（场景像素）
  const INTERIOR_ZOOM = 1.15;   // 背景放大，错位时不露边

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + Math.random() * (b - a);

  // ---------- 布局 ----------
  let W = 0, H = 0, dpr = 1, scale = 1, ox = 0, oy = 0;
  const sceneTop = G.cy - G.rOuter;
  const sceneBottom = L.base.y + L.base.h;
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
  addEventListener('resize', resize);
  resize();

  // ---------- 输入状态 ----------
  const look = { x: 0, y: 0, tx: 0, ty: 0 };                  // 视角 -1..1
  const globe = { x: 0, y: 0, vx: 0, vy: 0, tx: 0, ty: 0 };   // 被拖动时的位移（场景像素）
  const gravity = { x: 0, y: 1 };
  let energy = 1.2;              // 水流扰动强度
  let spin = 1;                  // 漩涡方向
  let drag = null;
  let gyroOn = false;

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

  canvas.addEventListener('pointerdown', e => {
    drag = { x: e.clientX, y: e.clientY, id: e.pointerId };
    canvas.setPointerCapture(e.pointerId);
    canvas.classList.add('drag');
  });
  canvas.addEventListener('pointermove', e => {
    if (drag && e.pointerId === drag.id) {
      globe.tx = clamp((e.clientX - drag.x) / scale, -260, 260);
      globe.ty = clamp((e.clientY - drag.y) / scale, -200, 200);
    }
    if (!gyroOn) {
      look.tx = clamp((e.clientX / W - 0.5) * 2.2, -1, 1);
      look.ty = clamp((e.clientY / H - 0.5) * 2.2, -1, 1);
    }
  });
  const release = () => { drag = null; globe.tx = globe.ty = 0; canvas.classList.remove('drag'); };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);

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
    base.roll += wrap(roll - base.roll) * 0.004;
    base.pitch += wrap(pitch - base.pitch) * 0.004;
    look.tx = clamp(wrap(roll - base.roll) / (22 * rad), -1, 1);
    look.ty = clamp(wrap(pitch - base.pitch) / (22 * rad), -1, 1);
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
    const mag = Math.hypot(a.x, a.y, a.z || 0);
    const now = performance.now();
    if (mag > 5 && now - lastShake > 90) {
      lastShake = now;
      agitate(clamp(a.x / 18, -1, 1), clamp(-a.y / 18, -1, 1), Math.min(0.8, mag / 28));
      globe.vx -= clamp(a.x, -20, 20) * 14;
      globe.vy += clamp(a.y, -20, 20) * 10;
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
    };
  });

  function stepSnow(dt, t) {
    const R = 0.96;
    const down = Math.max(0.35, gravity.y);   // 手机放平时也缓慢下沉
    const side = clamp(gravity.x, -1, 1);
    const e = energy;
    for (const f of flakes) {
      if (f.rest) {
        if (Math.abs(side) > 0.45) f.rest = false;
        else if (f.ambient && Math.random() < dt * 0.25) {
          f.y = rand(-0.85, -0.45); f.x = rand(-0.5, 0.5); f.z = rand(-0.5, 0.5);
          f.rest = false;
        } else continue;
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
        f.y = floor; f.vx = f.vy = f.vz = 0; f.rest = true;
      }
    }
    energy *= Math.exp(-0.55 * dt);
    if (energy < 0.01) energy = 0;
  }

  // ---------- 绘制 ----------
  function drawSnow(zMin, zMax) {
    for (const f of flakes) {
      if (f.z < zMin || f.z >= zMax) continue;
      const persp = 1 + f.z * 0.28;
      const x = G.cx + f.x * G.r * (1 + f.z * 0.03) + look.x * PARALLAX * f.z;
      const y = G.cy + f.y * G.r + look.y * PARALLAX * 0.6 * f.z;
      const s = f.size * persp * persp;
      ctx.globalAlpha = 0.55 + 0.42 * (f.z + 1) / 2;
      ctx.drawImage(sprite, x - s, y - s, s * 2, s * 2);
    }
    ctx.globalAlpha = 1;
  }

  function offset(name) {
    const d = DEPTH[name] || 0;
    return [look.x * PARALLAX * d, look.y * PARALLAX * 0.6 * d];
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
    ctx.translate(globe.x, globe.y);
    // 摇动时整个球绕底部轻微摆动
    ctx.translate(G.cx, sceneBottom);
    ctx.rotate(clamp(globe.x / 2600, -0.09, 0.09));
    ctx.translate(-G.cx, -sceneBottom);

    drawLayer('base');

    ctx.save();
    ctx.beginPath();
    ctx.arc(G.cx, G.cy, G.r + 2, 0, Math.PI * 2);
    ctx.clip();
    {
      const l = L.interior, [dx, dy] = offset('interior'), z = INTERIOR_ZOOM;
      ctx.drawImage(img.interior,
        G.cx + (l.x - G.cx) * z + dx, G.cy + (l.y - G.cy) * z + dy, l.w * z, l.h * z);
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

    // 随视角移动的反光
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255,255,255,.16)';
    ctx.lineWidth = 16;
    ctx.beginPath();
    const a0 = 0.12 * Math.PI - look.x * 0.22;
    ctx.arc(G.cx, G.cy, G.r * 0.92, a0, a0 + 0.2 * Math.PI);
    ctx.stroke();
    ctx.restore();
  }

  // ---------- 主循环 ----------
  let prev = performance.now();
  function frame(now) {
    const dt = clamp((now - prev) / 1000, 0, 1 / 30);
    prev = now;

    if (now < shakeUntil) globe.tx = Math.sin(now / 38) * 130;
    else if (!drag) globe.tx = 0;

    // 弹簧跟随；球自身的加速度反向作用在雪上
    const ax = (globe.tx - globe.x) * 220 - globe.vx * 18;
    const ay = (globe.ty - globe.y) * 220 - globe.vy * 18;
    globe.vx += ax * dt; globe.vy += ay * dt;
    globe.x += globe.vx * dt; globe.y += globe.vy * dt;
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

    const s = 1 - Math.exp(-8 * dt);
    look.x += (look.tx - look.x) * s;
    look.y += (look.ty - look.y) * s;

    stepSnow(dt, now / 1000);
    draw();
    canvas.style.transform = `perspective(1400px) rotateY(${look.x * 5}deg) rotateX(${-look.y * 3}deg)`;
    bg.style.transform = `translate3d(${-look.x * 16}px,${-look.y * 10}px,0)`;
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  window.__globe = { look, agitate, flakes, get energy() { return energy; } };
})().catch(err => {
  document.getElementById('tip').textContent = '加载失败：' + err.message;
  console.error(err);
});
