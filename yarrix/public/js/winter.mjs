// The winter backdrop: a small pixel canvas scaled up by the browser. The
// landscape is painted once; only snow and the chimney smoke move, at 12 fps,
// and nothing runs while the tab is hidden or another theme is on.

const PIXEL = 4;
const FRAME_MS = 83;
const HORIZON = 92; // height of the landscape in canvas pixels

/** Same landscape on every visit. */
function seeded(seed) {
  let value = seed;
  return () => {
    value = (value * 1103515245 + 12345) & 0x7fffffff;
    return value / 0x7fffffff;
  };
}

function paintRidge(ctx, width, base, peaks, color, snow) {
  const top = new Array(width).fill(base);
  for (const [center, height, slope] of peaks) {
    for (let x = 0; x < width; x += 1) {
      const y = base - height + Math.floor((Math.abs(x - center) * slope) / 2) * 2;
      if (y < top[x]) top[x] = y;
    }
  }
  ctx.fillStyle = color;
  for (let x = 0; x < width; x += 1) ctx.fillRect(x, top[x], 1, base - top[x]);
  ctx.fillStyle = snow;
  for (const [center, height] of peaks) {
    const peak = base - height;
    for (let x = Math.max(0, center - 14); x < Math.min(width, center + 15); x += 1) {
      const depth = 7 + ((x * 7) % 5) - Math.floor(Math.abs(x - center) / 2);
      if (depth > 0 && top[x] < peak + 12) ctx.fillRect(x, top[x], 1, depth);
    }
  }
}

function paintPine(ctx, x, ground, size) {
  ctx.fillStyle = '#0a1636';
  ctx.fillRect(x, ground - 3, 1, 3);
  for (let row = 0; row < size; row += 1) {
    const half = Math.floor((row % 5) / 2 + row / 4);
    ctx.fillStyle = '#0d1d47';
    ctx.fillRect(x - half, ground - 3 - size + row, half * 2 + 1, 1);
    if (row % 5 === 4) {
      ctx.fillStyle = '#9db8ea';
      ctx.fillRect(x - half, ground - 3 - size + row, Math.max(1, half), 1);
    }
  }
}

function paintIgloo(ctx, x, ground) {
  for (let row = 0; row < 11; row += 1) {
    const half = Math.round(Math.sqrt(1 - ((row - 10) / 11) ** 2) * 12);
    ctx.fillStyle = '#c9dbfa';
    ctx.fillRect(x - half, ground - 11 + row, half * 2, 1);
    if (row % 4 === 3) {
      ctx.fillStyle = '#93afe2';
      ctx.fillRect(x - half, ground - 11 + row, half * 2, 1);
    }
  }
  ctx.fillStyle = '#93afe2';
  ctx.fillRect(x + 7, ground - 7, 9, 7);
  ctx.fillStyle = '#e6effd';
  ctx.fillRect(x + 7, ground - 8, 8, 1);
  ctx.fillStyle = '#ffc56b';
  ctx.fillRect(x + 9, ground - 5, 5, 5);
  ctx.fillStyle = '#ffe2a6';
  ctx.fillRect(x + 10, ground - 4, 3, 4);
}

function paintLandscape(width, height, left) {
  const layer = document.createElement('canvas');
  layer.width = width;
  layer.height = height;
  const ctx = layer.getContext('2d');
  const random = seeded(29);
  const ground = height - 5;
  const span = width - left;
  const at = (part) => Math.round(left + span * part);

  for (let index = 0; index < span * 0.28; index += 1) {
    ctx.fillStyle = random() > 0.8 ? '#dfe9ff' : '#5f78b8';
    ctx.fillRect(left + Math.floor(random() * span), Math.floor(random() * Math.max(10, height - HORIZON)), 1, 1);
  }
  if (left) { // on phones the title sits where the moon would be
    const moonX = at(0.52);
    ctx.fillStyle = '#eef4ff';
    for (let y = -6; y <= 6; y += 1) {
      const half = Math.floor(Math.sqrt(40 - y * y));
      ctx.fillRect(moonX - half, 12 + y, half * 2, 1);
    }
    ctx.fillStyle = '#cfdcf5';
    ctx.fillRect(moonX - 3, 9, 2, 2);
    ctx.fillRect(moonX + 1, 13, 2, 2);
  }

  paintRidge(ctx, width, ground, [[at(0.12), 58, 1.0], [at(0.38), 46, 0.9], [at(0.63), 70, 1.05], [at(0.95), 52, 0.95]], '#152556', '#48619f');
  paintRidge(ctx, width, ground, [[at(-0.02), 34, 0.8], [at(0.26), 30, 0.75], [at(0.5), 38, 0.8], [at(0.8), 33, 0.7]], '#1b3070', '#7f9ad6');
  for (let x = left + 4; x < width; x += 5 + Math.floor(random() * 14)) paintPine(ctx, x, ground, 9 + Math.floor(random() * 13));
  ctx.fillStyle = '#dce8fd';
  ctx.fillRect(0, ground, width, 5);
  ctx.fillStyle = '#b5caf0';
  for (let x = 0; x < width; x += 9) ctx.fillRect(x, ground + 2 + (x % 2), 4, 1);
  paintIgloo(ctx, at(0.84), ground);
  return { layer, smoke: { x: at(0.84) - 4, y: ground - 12 } };
}

export function initWinter() {
  const canvas = document.getElementById('winterScene');
  if (!canvas) return { refresh() {} };
  const ctx = canvas.getContext('2d');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  let scene = null;
  let flakes = [];
  let timer = null;
  let frame = 0;

  function resize() {
    const width = Math.ceil(innerWidth / PIXEL);
    const height = Math.ceil(innerHeight / PIXEL);
    canvas.width = width;
    canvas.height = height;
    const left = innerWidth >= 1000 ? Math.round(232 / PIXEL) : 0;
    scene = paintLandscape(width, height, left);
    const random = seeded(7);
    flakes = Array.from({ length: Math.round((width * height) / 900) }, () => ({
      x: random() * width, y: random() * height, speed: 0.25 + random() * 0.6, sway: random() * 6,
    }));
    draw();
  }

  function draw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(scene.layer, 0, 0);
    for (let puff = 0; puff < 4; puff += 1) {
      const rise = (frame / 5 + puff * 5) % 20;
      ctx.fillStyle = `rgba(190, 208, 242, ${0.5 - rise / 44})`;
      ctx.fillRect(Math.round(scene.smoke.x + Math.sin(rise / 4) * 2), Math.round(scene.smoke.y - rise), 2, 2);
    }
    ctx.fillStyle = 'rgba(232, 240, 255, 0.75)';
    for (const flake of flakes) ctx.fillRect(Math.round(flake.x), Math.round(flake.y), 1, 1);
  }

  function step() {
    frame += 1;
    for (const flake of flakes) {
      flake.y += flake.speed;
      flake.x += Math.sin(frame / 18 + flake.sway) * 0.2;
      if (flake.y > canvas.height) { flake.y = -1; flake.x = Math.random() * canvas.width; }
    }
    draw();
  }

  function refresh() {
    clearInterval(timer);
    timer = null;
    const on = document.documentElement.dataset.theme === 'winter';
    canvas.hidden = !on;
    if (!on || document.hidden) return;
    resize();
    if (!calm.matches) timer = setInterval(step, FRAME_MS);
  }

  let resizeTimer = null;
  addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(refresh, 150); });
  document.addEventListener('visibilitychange', refresh);
  calm.addEventListener('change', refresh);
  refresh();
  return { refresh };
}
