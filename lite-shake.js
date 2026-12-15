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
    el.style.transform = `translate3d(${g.x * s}px,${g.y * s}px,0) rotate(${rot}rad)`;
    const still = Math.abs(g.x - g.tx) < 0.5 && Math.abs(g.y - g.ty) < 0.5 &&
      Math.abs(g.vx) < 2 && Math.abs(g.vy) < 2 && Math.abs(phone.x) < 0.1 && Math.abs(phone.y) < 0.1;
    if (!still || drag) wake();
  }
})();
