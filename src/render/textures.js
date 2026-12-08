import * as THREE from 'three';

function createRng(seed = 9001) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function hash2D(x, y, seed = 17) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

function valueNoise2D(x, y, seed = 17, periodX = 0, periodY = 0) {
  const xi0 = Math.floor(x);
  const yi0 = Math.floor(y);
  const xf = x - xi0;
  const yf = y - yi0;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const wrapX = (ix) => (periodX > 0 ? ((ix % periodX) + periodX) % periodX : ix);
  const wrapY = (iy) => (periodY > 0 ? ((iy % periodY) + periodY) % periodY : iy);
  const xi = wrapX(xi0);
  const xi1 = wrapX(xi0 + 1);
  const yi = wrapY(yi0);
  const yi1 = wrapY(yi0 + 1);
  const a = hash2D(xi, yi, seed);
  const b = hash2D(xi1, yi, seed);
  const c = hash2D(xi, yi1, seed);
  const d = hash2D(xi1, yi1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm2D(x, y, octaves = 4, seed = 17, periodX = 0, periodY = 0) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    const px = periodX > 0 ? periodX * freq : 0;
    const py = periodY > 0 ? periodY * freq : 0;
    sum += amp * valueNoise2D(x * freq, y * freq, seed + o * 31, px, py);
    norm += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return sum / norm;
}

/**
 * Generates a tangent-space normal map from a scalar height Float32Array (0..1).
 */
function heightToNormalTexture(height, width, heightPx, strength = 3.0) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = heightPx;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(width, heightPx);
  const d = img.data;

  for (let y = 0; y < heightPx; y++) {
    const ym = (y - 1 + heightPx) % heightPx;
    const yp = (y + 1) % heightPx;
    for (let x = 0; x < width; x++) {
      const xm = (x - 1 + width) % width;
      const xp = (x + 1) % width;
      const dx = (height[y * width + xp] - height[y * width + xm]) * strength;
      const dy = (height[yp * width + x] - height[ym * width + x]) * strength;
      const invLen = 1 / Math.hypot(dx, dy, 1);
      const nx = -dx * invLen;
      const ny = -dy * invLen;
      const nz = invLen;
      const p = (y * width + x) * 4;
      d[p] = Math.round((nx * 0.5 + 0.5) * 255);
      d[p + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      d[p + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      d[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function makeCanvasTexture(width, height, drawFn, colorSpace = THREE.SRGBColorSpace) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  drawFn(ctx, width, height);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

export function createProceduralTextures() {
  // 1. Dark Walnut Tabletop (Seamless 2D periodic woodgrain + normal)
  const walnutH = new Float32Array(512 * 512);
  const walnutMap = makeCanvasTexture(512, 512, (ctx, w, h) => {
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const nx = x / w;
        const ny = y / h;
        const grain = fbm2D(nx * 4, ny * 24, 5, 101, 4, 24);
        const rings = 0.5 + 0.5 * Math.sin((ny * 12 + grain * 2.4) * Math.PI * 2);
        const fine = fbm2D(nx * 32, ny * 128, 2, 202, 32, 128);
        const tone = 0.42 * rings + 0.38 * grain + 0.2 * fine;
        walnutH[y * w + x] = tone;
        const p = (y * w + x) * 4;
        img.data[p] = Math.round(32 + tone * 34);
        img.data[p + 1] = Math.round(20 + tone * 21);
        img.data[p + 2] = Math.round(13 + tone * 14);
        img.data[p + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  });
  walnutMap.repeat.set(3, 3);
  const walnutNormal = heightToNormalTexture(walnutH, 512, 512, 1.3);
  walnutNormal.repeat.set(3, 3);

  // 2. High-Res Fine Domain-Warped Agglomerated Cork Granules (512x512 seamless periodic)
  const corkH = new Float32Array(512 * 512);
  const corkMap = makeCanvasTexture(512, 512, (ctx, w, h) => {
    const img = ctx.createImageData(w, h);
    const grid = 46;
    for (let y = 0; y < h; y++) {
      const ny = y / h;
      for (let x = 0; x < w; x++) {
        const nx = x / w;
        const wx = (fbm2D(nx * 16, ny * 16, 2, 341, 16, 16) - 0.5) * 0.72;
        const wy = (fbm2D(nx * 16, ny * 16, 2, 347, 16, 16) - 0.5) * 0.72;
        const px = nx * grid + wx;
        const py = ny * grid + wy;
        const ix = Math.floor(px);
        const iy = Math.floor(py);

        let d1 = 999.0;
        let d2 = 999.0;
        let bestGx = 0;
        let bestGy = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const cy = iy + dy;
          const gy = ((cy % grid) + grid) % grid;
          for (let dx = -1; dx <= 1; dx++) {
            const cx = ix + dx;
            const gx = ((cx % grid) + grid) % grid;
            const hx = hash2D(gx, gy, 311);
            const hy = hash2D(gx, gy, 313);
            const fx = cx + 0.15 + 0.70 * hx;
            const fy = cy + 0.15 + 0.70 * hy;
            const dist = Math.hypot(px - fx, py - fy);
            if (dist < d1) {
              d2 = d1;
              d1 = dist;
              bestGx = gx;
              bestGy = gy;
            } else if (dist < d2) {
              d2 = dist;
            }
          }
        }

        const edgeLin = Math.min(1, Math.max(0, (d2 - d1) * 5.2));
        const edge = edgeLin * edgeLin * (3 - 2 * edgeLin);
        const seam = 0.86 + 0.14 * edge;
        const cellTone = hash2D(bestGx, bestGy, 317);
        const cellShade = cellTone < 0.14 ? 0.18 + cellTone * 1.4 : 0.42 + ((cellTone - 0.14) / 0.86) * 0.40;
        const cellWarmth = hash2D(bestGx, bestGy, 331) - 0.5;
        const micro = fbm2D(nx * 64, ny * 64, 3, 309, 64, 64);
        const pit = fbm2D(nx * 80, ny * 80, 2, 323, 80, 80);
        const poreFactor = pit < 0.21 ? 0.52 + 0.48 * Math.max(0, pit / 0.21) : 1.0;

        corkH[y * w + x] = Math.min(1, Math.max(0, seam * poreFactor * (0.68 + 0.32 * micro)));
        const base = (0.34 + 0.66 * cellShade) * seam * poreFactor * (0.86 + 0.26 * micro);
        const p = (y * w + x) * 4;
        img.data[p] = Math.min(255, Math.max(0, Math.round(96 + base * 94 + cellWarmth * 14)));
        img.data[p + 1] = Math.min(255, Math.max(0, Math.round(68 + base * 66 + cellWarmth * 7)));
        img.data[p + 2] = Math.min(255, Math.max(0, Math.round(42 + base * 42)));
        img.data[p + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  });
  const corkNormal = heightToNormalTexture(corkH, 512, 512, 1.5);

  // 3. High-Res Isotropic Seamless Stratified Soil Cross-Section (768x384)
  // Top (v=1) = rich crumbly dark humus with branching white rootlets; mid-low = black charcoal; bottom = rounded LECA pebbles
  const sW = 1024;
  const sH = 512;
  const strataH = new Float32Array(sW * sH);
  const strataMap = makeCanvasTexture(sW, sH, (ctx, w, h) => {
    const img = ctx.createImageData(w, h);
    // Circumference ~ 6.7 units, height ~ 0.785 units -> aspect ~ 8.5 : 1
    // Integer horizontal periods keep 100% seamless wraparound AND isotropic round crumbs/pebbles!
    for (let y = 0; y < h; y++) {
      const v = 1 - y / (h - 1); // 0 bottom .. 1 top
      for (let x = 0; x < w; x++) {
        const u = x / w;
        const wobble = (fbm2D(u * 10, v * 1.2, 3, 411, 10) - 0.5) * 0.042;
        const vw = v + wobble;
        const gran = fbm2D(u * 64, v * 8.0, 4, 422, 64);
        const crumb = fbm2D(u * 144, v * 18.0, 3, 433, 144);
        const micro = fbm2D(u * 256, v * 32.0, 2, 439, 256);
        let r, g, b, ht;

        if (vw < 0.16) {
          // Activated horticultural charcoal layer at base of upper strata cylinder (y = 0.29..0.38)
          ht = 0.22 + crumb * 0.75;
          const glint = micro > 0.78 ? 36 : 0;
          r = 12 + gran * 16 + glint;
          g = 13 + gran * 16 + glint;
          b = 15 + gran * 18 + glint;
        } else {
          // Crumbly organic humus / peat / bark chips / perlite with crisp dark crevices
          const micro2 = fbm2D(u * 384, v * 48.0, 2, 461, 384);
          ht = 0.16 + gran * 0.36 + crumb * 0.30 + micro2 * 0.18;
          const isPerlite = micro > 0.91 && gran > 0.56;
          const isBark = crumb > 0.73 && gran < 0.46;
          const moistSeam = v < 0.36 ? 0.76 + ((v - 0.16) / 0.20) * 0.24 : 1.0;

          if (isPerlite) {
            r = 176; g = 170; b = 154;
          } else if (isBark) {
            r = (60 + crumb * 22) * moistSeam;
            g = (41 + crumb * 15) * moistSeam;
            b = (25 + crumb * 10) * moistSeam;
          } else {
            const darkCrevice = crumb < 0.36 ? 0.48 : 0.85 + micro2 * 0.24;
            r = (24 + gran * 24 + micro2 * 8) * darkCrevice * moistSeam;
            g = (17 + gran * 18 + micro2 * 6) * darkCrevice * moistSeam;
            b = (11 + gran * 12 + micro2 * 4) * darkCrevice * moistSeam;
          }
        }
        strataH[y * w + x] = ht;
        const p = (y * w + x) * 4;
        img.data[p] = Math.min(255, Math.round(r));
        img.data[p + 1] = Math.min(255, Math.round(g));
        img.data[p + 2] = Math.min(255, Math.round(b));
        img.data[p + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);

    // Paint smooth anti-aliased continuous branching roots + micro-specks onto soil strata
    const rootRng = createRng(7411);
    const drawWrappedStroke = (pts, width, color) => {
      for (const xOff of [0, -w, w]) {
        ctx.beginPath();
        ctx.moveTo(pts[0].x + xOff, pts[0].y);
        for (let k = 1; k < pts.length - 1; k++) {
          const xc = (pts[k].x + pts[k + 1].x) * 0.5 + xOff;
          const yc = (pts[k].y + pts[k + 1].y) * 0.5;
          ctx.quadraticCurveTo(pts[k].x + xOff, pts[k].y, xc, yc);
        }
        const last = pts[pts.length - 1];
        ctx.lineTo(last.x + xOff, last.y);
        ctx.lineWidth = width;
        ctx.strokeStyle = color;
        ctx.stroke();
      }
    };

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // Scatter 300 subtle fine organic specks in the upper humus horizon
    for (let s = 0; s < 300; s++) {
      const sx = rootRng() * w;
      const sy = rootRng() * (h * 0.78);
      const sr = 0.6 + rootRng() * 1.4;
      ctx.fillStyle =
        rootRng() > 0.72
          ? 'rgba(135, 118, 92, 0.35)'
          : rootRng() > 0.38
          ? 'rgba(72, 48, 28, 0.42)'
          : 'rgba(12, 9, 7, 0.48)';
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();
    }

    // 34 continuous tapering branching root networks
    for (let rIdx = 0; rIdx < 34; rIdx++) {
      const startX = rootRng() * w;
      const startY = h * (0.04 + rootRng() * 0.34);
      const segs = 7;
      const mainPts = [{ x: startX, y: startY }];
      let cx = startX;
      let cy = startY;
      let dirX = (rootRng() - 0.5) * 34;
      let dirY = 18 + rootRng() * 24;
      for (let k = 0; k < segs; k++) {
        dirX += (rootRng() - 0.5) * 36;
        dirY = Math.max(8, dirY + (rootRng() - 0.45) * 14);
        cx += dirX;
        cy = Math.min(h * 0.80, cy + dirY);
        mainPts.push({ x: cx, y: cy });
      }
      const baseW = 1.4 + rootRng() * 1.0;
      drawWrappedStroke(mainPts, baseW + 2.2, 'rgba(8, 5, 3, 0.48)');
      drawWrappedStroke(mainPts, baseW, 'rgba(166, 146, 106, 0.82)');

      // 2-3 fine hair-thin rootlets branching off each main root
      const branches = 2 + Math.floor(rootRng() * 2);
      for (let b = 0; b < branches; b++) {
        const anchor = mainPts[1 + Math.floor(rootRng() * (mainPts.length - 3))];
        const bPts = [{ x: anchor.x, y: anchor.y }];
        let bx = anchor.x;
        let by = anchor.y;
        const side = rootRng() > 0.5 ? 1 : -1;
        for (let s = 0; s < 4; s++) {
          bx += side * (12 + rootRng() * 24);
          by = Math.min(h * 0.81, by + 10 + rootRng() * 18);
          bPts.push({ x: bx, y: by });
        }
        drawWrappedStroke(bPts, 1.5, 'rgba(8, 5, 3, 0.35)');
        drawWrappedStroke(bPts, 0.65, 'rgba(148, 128, 92, 0.70)');
      }
    }
  });
  const strataNormal = heightToNormalTexture(strataH, sW, sH, 4.4);

  // 4. Granular Crumbly Forest Floor Top Soil (512x512 dark peat/humus + micro-crumbs)
  const floorH = new Float32Array(512 * 512);
  const floorMap = makeCanvasTexture(512, 512, (ctx, w, h) => {
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const n1 = fbm2D((x / w) * 24, (y / h) * 24, 4, 511);
        const n2 = fbm2D((x / w) * 72, (y / h) * 72, 3, 521);
        const crumb = fbm2D((x / w) * 140, (y / h) * 140, 2, 533);
        const t = 0.5 * n1 + 0.32 * n2 + 0.18 * crumb;
        floorH[y * w + x] = t;
        const shade = crumb < 0.34 ? 0.55 : 1.0;
        const p = (y * w + x) * 4;
        img.data[p] = Math.round((22 + t * 32) * shade);
        img.data[p + 1] = Math.round((16 + t * 23) * shade);
        img.data[p + 2] = Math.round((10 + t * 15) * shade);
        img.data[p + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  });
  const floorNormal = heightToNormalTexture(floorH, 512, 512, 3.8);

  // 5. Slate / River Stone
  const stoneH = new Float32Array(256 * 256);
  const stoneMap = makeCanvasTexture(256, 256, (ctx, w, h) => {
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const n = fbm2D((x / w) * 10, (y / h) * 22, 4, 601);
        const strata = 0.5 + 0.5 * Math.sin(((y / h) * 9 + n * 2.2) * Math.PI);
        const mossTint = fbm2D((x / w) * 7, (y / h) * 7, 3, 619);
        const t = 0.6 * n + 0.4 * strata;
        stoneH[y * w + x] = t;
        const p = (y * w + x) * 4;
        const gBoost = mossTint > 0.62 ? (mossTint - 0.62) * 55 : 0;
        img.data[p] = Math.round(48 + t * 44);
        img.data[p + 1] = Math.round(52 + t * 44 + gBoost);
        img.data[p + 2] = Math.round(54 + t * 42);
        img.data[p + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  });
  const stoneNormal = heightToNormalTexture(stoneH, 256, 256, 2.8);

  // 6. Gnarled Driftwood Bark
  const woodH = new Float32Array(256 * 256);
  const woodMap = makeCanvasTexture(256, 256, (ctx, w, h) => {
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const ridge = fbm2D((x / w) * 22, (y / h) * 5.5, 4, 701);
        const fine = fbm2D((x / w) * 64, (y / h) * 18, 2, 709);
        const t = 0.72 * ridge + 0.28 * fine;
        woodH[y * w + x] = t;
        const p = (y * w + x) * 4;
        img.data[p] = Math.round(52 + t * 56);
        img.data[p + 1] = Math.round(38 + t * 42);
        img.data[p + 2] = Math.round(26 + t * 28);
        img.data[p + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  });
  const woodNormal = heightToNormalTexture(woodH, 256, 256, 3.5);

  // 7. Fittonia albivenis (Nerve Plant) Leaf Texture — deep forest green with crisp silver-rose mosaic veins
  const fittoniaH = new Float32Array(512 * 512);
  const fittoniaMap = makeCanvasTexture(512, 512, (ctx, w, h) => {
    // Base rich velvety chlorophyll green gradient
    const bg = ctx.createRadialGradient(w * 0.5, h * 0.48, w * 0.05, w * 0.5, h * 0.5, w * 0.55);
    bg.addColorStop(0, '#1e5c26');
    bg.addColorStop(0.65, '#15471c');
    bg.addColorStop(1, '#0e3313');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Subtle organic cell mottling
    const rng = createRng(881);
    for (let i = 0; i < 650; i++) {
      ctx.fillStyle = rng() > 0.5 ? 'rgba(52, 128, 56, 0.08)' : 'rgba(10, 38, 15, 0.09)';
      ctx.beginPath();
      ctx.arc(rng() * w, rng() * h, 4 + rng() * 14, 0, Math.PI * 2);
      ctx.fill();
    }

    // Crisp central midrib & branching arcuate veins (characteristic Fittonia blush-ivory rose venation)
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(244, 214, 218, 0.94)';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(w * 0.5, h * 0.96);
    ctx.quadraticCurveTo(w * 0.505, h * 0.5, w * 0.5, h * 0.06);
    ctx.stroke();

    // Secondary lateral veins + tertiary reticulate net
    for (let i = 0; i < 7; i++) {
      const yStart = h * (0.86 - i * 0.105);
      const yEnd = h * (0.68 - i * 0.095);
      for (const side of [-1, 1]) {
        ctx.strokeStyle = 'rgba(238, 206, 212, 0.88)';
        ctx.lineWidth = Math.max(2.0, 4.6 - i * 0.42);
        ctx.beginPath();
        ctx.moveTo(w * 0.5, yStart);
        ctx.bezierCurveTo(
          w * (0.5 + side * 0.16),
          yStart - h * 0.03,
          w * (0.5 + side * 0.34),
          yEnd + h * 0.06,
          w * (0.5 + side * 0.40),
          yEnd
        );
        ctx.stroke();

        // Fine tertiary sub-veins
        ctx.strokeStyle = 'rgba(226, 194, 202, 0.52)';
        ctx.lineWidth = 1.4;
        for (let t = 0.28; t <= 0.82; t += 0.26) {
          const vx = w * (0.5 + side * 0.36 * t);
          const vy = yStart + (yEnd - yStart) * t;
          ctx.beginPath();
          ctx.moveTo(vx, vy);
          ctx.lineTo(vx + side * w * 0.07, vy - h * 0.055);
          ctx.stroke();
        }
      }
    }

    // Populate height buffer for quilted leaf normal map (veins slightly recessed, mesophyll slightly puffy)
    const imgData = ctx.getImageData(0, 0, w, h).data;
    for (let idx = 0; idx < w * h; idx++) {
      const lum = (imgData[idx * 4] + imgData[idx * 4 + 1] + imgData[idx * 4 + 2]) / (3 * 255);
      fittoniaH[idx] = 0.7 - lum * 0.5;
    }
  });
  fittoniaMap.wrapS = THREE.ClampToEdgeWrapping;
  fittoniaMap.wrapT = THREE.ClampToEdgeWrapping;
  const fittoniaNormal = heightToNormalTexture(fittoniaH, 512, 512, 1.8);
  fittoniaNormal.wrapS = THREE.ClampToEdgeWrapping;
  fittoniaNormal.wrapT = THREE.ClampToEdgeWrapping;

  // Soft radial particle sprite for mist motes, spray droplets & caustic glow (ClampToEdge prevents box border)
  const particleSprite = makeCanvasTexture(32, 32, (ctx, w, h) => {
    const grad = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.4, 'rgba(255,255,255,0.55)');
    grad.addColorStop(0.82, 'rgba(255,255,255,0)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
  });
  particleSprite.wrapS = THREE.ClampToEdgeWrapping;
  particleSprite.wrapT = THREE.ClampToEdgeWrapping;

  return {
    walnutMap,
    walnutNormal,
    corkMap,
    corkNormal,
    strataMap,
    strataNormal,
    floorMap,
    floorNormal,
    stoneMap,
    stoneNormal,
    woodMap,
    woodNormal,
    fittoniaMap,
    fittoniaNormal,
    particleSprite,
  };
}
