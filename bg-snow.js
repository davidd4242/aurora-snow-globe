'use strict';
// 背景雪：只往下慢慢飘，不受摇晃影响。独立于水晶球运行，降级模式下也保留。
(() => {
  const cv = document.getElementById('bgSnow');
  if (!cv) return;
  const ctx = cv.getContext('2d');
  const rand = (a, b) => a + Math.random() * (b - a);

  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 32;
  {
    const s = sprite.getContext('2d');
    const g = s.createRadialGradient(16, 16, 0, 16, 16, 16);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.4, 'rgba(255,255,255,.85)');
    g.addColorStop(1, 'rgba(230,240,255,0)');
    s.fillStyle = g;
    s.fillRect(0, 0, 32, 32);
  }

  let W = 0, H = 0, dpr = 1, flakes = [];
  const make = top => {
    const near = Math.random();          // 越近越大、越亮、落得越快
    return {
      x: rand(0, W), y: top ? rand(-H * 0.2, -10) : rand(0, H),
      r: 1.2 + near * near * 3.2,
      vy: 14 + near * 30,
      sway: rand(6, 18), freq: rand(0.25, 0.7), phase: rand(0, 6.28),
      alpha: 0.35 + near * 0.55,
    };
  };
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    W = innerWidth; H = innerHeight;
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    const n = Math.round(Math.max(40, Math.min(130, W * H / 8000)));
    while (flakes.length < n) flakes.push(make(false));
    flakes.length = n;
  }
  addEventListener('resize', resize);
  resize();

  // 限制在每秒 45 帧
  const FRAME = 1000 / 45;
  let prev = performance.now(), next = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    if (now < next - 2) return;
    next = now - next > FRAME ? now + FRAME : next + FRAME;
    const dt = Math.min((now - prev) / 1000, 0.1);
    prev = now;
    const t = now / 1000;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    for (const f of flakes) {
      f.y += f.vy * dt;
      if (f.y > H + 10) Object.assign(f, make(true));
      const x = f.x + Math.sin(t * f.freq + f.phase) * f.sway;
      ctx.globalAlpha = f.alpha;
      ctx.drawImage(sprite, x - f.r * 2, f.y - f.r * 2, f.r * 4, f.r * 4);
    }
  }
  requestAnimationFrame(frame);
})();
