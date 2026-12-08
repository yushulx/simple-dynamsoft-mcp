// Capture degradations shared by the barcode and MRZ engines.
//
// Each primitive does one thing to a canvas, so a preset can describe exactly
// what it applied and an annotation can report it. Nothing here depends on a
// browser: `ctx.filter` is not portable and a silently ignored filter would
// make a preset lie about what it did.

import { applyH } from "./geometry.js";
import { createCanvas, loadImage } from "./canvas.js";

export function applyContrast(canvas, factor) {
  if (factor >= 0.999) return;
  const ctx = canvas.getContext("2d");
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const v = 128 + (data[i + c] - 128) * factor;
      data[i + c] = v < 0 ? 0 : v > 255 ? 255 : v;
    }
  }
  ctx.putImageData(image, 0, 0);
}

export function applyInvert(canvas) {
  const ctx = canvas.getContext("2d");
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 255 - data[i];
    data[i + 1] = 255 - data[i + 1];
    data[i + 2] = 255 - data[i + 2];
  }
  ctx.putImageData(image, 0, 0);
}

/* Linear illumination falloff: a gradient from full white to grey, multiplied
   over the frame at a seeded angle. */
export function applyLighting(canvas, strength, rng) {
  if (strength <= 0) return;
  const ctx = canvas.getContext("2d");
  const angle = rng() * Math.PI * 2;
  const w = canvas.width;
  const h = canvas.height;
  const cx = w / 2;
  const cy = h / 2;
  const reach = (Math.abs(w * Math.cos(angle)) / 2) + (Math.abs(h * Math.sin(angle)) / 2);
  const floor = Math.round(255 * (1 - strength));
  const gradient = ctx.createLinearGradient(
    cx - Math.cos(angle) * reach, cy - Math.sin(angle) * reach,
    cx + Math.cos(angle) * reach, cy + Math.sin(angle) * reach
  );
  gradient.addColorStop(0, "rgb(255,255,255)");
  gradient.addColorStop(1, `rgb(${floor},${floor},${floor})`);
  ctx.save();
  ctx.globalCompositeOperation = "multiply";
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

/* A specular highlight that washes out part of the frame without hiding it. */
export function applyGlare(canvas, strength, rng) {
  if (strength <= 0) return;
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  const cx = rng() * w;
  const cy = rng() * h;
  const radius = (0.25 + rng() * 0.35) * Math.max(w, h);
  const gradient = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
  gradient.addColorStop(0, `rgba(255,255,255,${strength.toFixed(3)})`);
  gradient.addColorStop(0.55, `rgba(255,255,255,${(strength * 0.45).toFixed(3)})`);
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

/* Separable box blur, run three times — a cheap stand-in for a Gaussian, done
   in JS so the result is the same on every platform. */
export function applyBlur(canvas, radius) {
  if (radius < 0.4) return;
  const r = Math.max(1, Math.round(radius));
  const ctx = canvas.getContext("2d");
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let pass = 0; pass < 3; pass++) {
    boxBlur(image, r);
  }
  ctx.putImageData(image, 0, 0);
}

function boxBlur(image, r) {
  const w = image.width;
  const h = image.height;
  const data = image.data;
  const windowSize = r * 2 + 1;
  const copy = new Uint8ClampedArray(data);
  /* horizontal */
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    let s0 = 0;
    let s1 = 0;
    let s2 = 0;
    for (let k = -r; k <= r; k++) {
      const sx = Math.min(w - 1, Math.max(0, k));
      s0 += copy[row + sx * 4];
      s1 += copy[row + sx * 4 + 1];
      s2 += copy[row + sx * 4 + 2];
    }
    for (let x = 0; x < w; x++) {
      const o = row + x * 4;
      data[o] = s0 / windowSize;
      data[o + 1] = s1 / windowSize;
      data[o + 2] = s2 / windowSize;
      const add = Math.min(w - 1, x + r + 1);
      const sub = Math.max(0, x - r);
      s0 += copy[row + add * 4] - copy[row + sub * 4];
      s1 += copy[row + add * 4 + 1] - copy[row + sub * 4 + 1];
      s2 += copy[row + add * 4 + 2] - copy[row + sub * 4 + 2];
    }
  }
  copy.set(data);
  /* vertical */
  for (let x2 = 0; x2 < w; x2++) {
    const col = x2 * 4;
    let s0 = 0;
    let s1 = 0;
    let s2 = 0;
    for (let k2 = -r; k2 <= r; k2++) {
      const sy = Math.min(h - 1, Math.max(0, k2));
      s0 += copy[col + sy * w * 4];
      s1 += copy[col + sy * w * 4 + 1];
      s2 += copy[col + sy * w * 4 + 2];
    }
    for (let y2 = 0; y2 < h; y2++) {
      const o2 = col + y2 * w * 4;
      data[o2] = s0 / windowSize;
      data[o2 + 1] = s1 / windowSize;
      data[o2 + 2] = s2 / windowSize;
      const add2 = Math.min(h - 1, y2 + r + 1);
      const sub2 = Math.max(0, y2 - r);
      s0 += copy[col + add2 * w * 4] - copy[col + sub2 * w * 4];
      s1 += copy[col + add2 * w * 4 + 1] - copy[col + sub2 * w * 4 + 1];
      s2 += copy[col + add2 * w * 4 + 2] - copy[col + sub2 * w * 4 + 2];
    }
  }
}

/* Average `length` one-pixel shifts along `angle`. `lighter` accumulates
   premultiplied colour, so N layers at alpha 1/N sum to the mean and the frame
   stays opaque — drawing them with source-over would not. */
export async function applyMotionBlur(canvas, length, angle) {
  if (length < 1) return canvas;
  const steps = Math.min(40, Math.round(length));
  const out = await createCanvas(canvas.width, canvas.height);
  const ctx = out.getContext("2d");
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = 1 / (steps + 1);
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  for (let i = 0; i <= steps; i++) {
    ctx.drawImage(canvas, dx * i, dy * i, out.width, out.height);
  }
  return out;
}

export function applyNoise(canvas, sigma, rng) {
  if (sigma <= 0) return;
  const ctx = canvas.getContext("2d");
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = image.data;
  for (let i = 0; i < data.length; i += 4) {
    const n = (rng() * 2 - 1) * sigma;
    data[i] += n;
    data[i + 1] += n;
    data[i + 2] += n;
  }
  ctx.putImageData(image, 0, 0);
}

/* Re-encode through a real JPEG codec and decode again, so the block artifacts
   are in the pixels rather than only in the exported file. */
export async function applyJpeg(canvas, quality) {
  if (quality >= 0.999) return canvas;
  const encoded = canvas.toBuffer("image/jpeg", Math.max(1, Math.min(100, Math.round(quality * 100))));
  const decoded = await loadImage(encoded);
  canvas.getContext("2d").drawImage(decoded, 0, 0);
  return canvas;
}

export async function applyScale(canvas, factor) {
  if (factor >= 0.999) return canvas;
  const out = await createCanvas(canvas.width * factor, canvas.height * factor);
  const ctx = out.getContext("2d");
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(canvas, 0, 0, out.width, out.height);
  return out;
}

/* Bilinear inverse warp.
   `fill: "extend"` clamps to the source edges, so a barcode scene keeps its own
   border colour outside the warped page. `fill: "background"` paints the
   source's top-left pixel instead, which is what a document on a desk needs —
   extending the page would smear the document edge into the margin. */
export async function warpPerspective(source, outW, outH, inverse, { fill = "extend" } = {}) {
  const out = await createCanvas(outW, outH);
  const octx = out.getContext("2d");
  const sctx = source.getContext("2d");
  const src = sctx.getImageData(0, 0, source.width, source.height);
  const sd = src.data;
  const sw = source.width;
  const sh = source.height;
  const od = octx.createImageData(out.width, out.height);
  const dd = od.data;

  if (fill === "background") {
    for (let i = 0; i < dd.length; i += 4) {
      dd[i] = sd[0];
      dd[i + 1] = sd[1];
      dd[i + 2] = sd[2];
      dd[i + 3] = 255;
    }
  }

  for (let y = 0; y < out.height; y++) {
    const yy = y + 0.5;
    for (let x = 0; x < out.width; x++) {
      const p = applyH(inverse, x + 0.5, yy);
      let u = p[0] - 0.5;
      let v = p[1] - 0.5;
      if (fill === "background" && (u < 0 || v < 0 || u > sw - 1 || v > sh - 1)) continue;
      u = Math.max(0, Math.min(sw - 1, u));
      v = Math.max(0, Math.min(sh - 1, v));
      const x0 = u | 0;
      const y0 = v | 0;
      const x1 = Math.min(sw - 1, x0 + 1);
      const y1 = Math.min(sh - 1, y0 + 1);
      const fx = u - x0;
      const fy = v - y0;
      const i00 = (y0 * sw + x0) * 4;
      const i10 = (y0 * sw + x1) * 4;
      const i01 = (y1 * sw + x0) * 4;
      const i11 = (y1 * sw + x1) * 4;
      const o = (y * out.width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const top = sd[i00 + c] + (sd[i10 + c] - sd[i00 + c]) * fx;
        const bottom = sd[i01 + c] + (sd[i11 + c] - sd[i01 + c]) * fx;
        dd[o + c] = top + (bottom - top) * fy;
      }
      dd[o + 3] = 255;
    }
  }
  octx.putImageData(od, 0, 0);
  return out;
}
