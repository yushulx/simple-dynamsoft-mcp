// Projective geometry shared by the barcode and MRZ engines.
//
// Every degradation that moves pixels (perspective, rotation, crop, downscale)
// is composed into ONE homography, and the same matrix transforms the ground
// truth corners. The points are computed, never estimated — that is what makes
// an annotation trustworthy.

/* Solve the 3x3 matrix that maps the four `src` points onto the four `dst`
   points (projective, h33 = 1). Eight unknowns, eight equations, solved by
   Gauss-Jordan with partial pivoting. */
export function solveQuad(src, dst) {
  const a = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const x = src[i][0];
    const y = src[i][1];
    const X = dst[i][0];
    const Y = dst[i][1];
    a.push([x, y, 1, 0, 0, 0, -x * X, -y * X]);
    b.push(X);
    a.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]);
    b.push(Y);
  }
  for (let col = 0; col < 8; col++) {
    let pivot = col;
    for (let r = col + 1; r < 8; r++) {
      if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
    }
    if (Math.abs(a[pivot][col]) < 1e-12) continue;
    const tmp = a[col];
    a[col] = a[pivot];
    a[pivot] = tmp;
    const tb = b[col];
    b[col] = b[pivot];
    b[pivot] = tb;
    for (let r2 = 0; r2 < 8; r2++) {
      if (r2 === col) continue;
      const f = a[r2][col] / a[col][col];
      if (!f) continue;
      for (let c2 = 0; c2 < 8; c2++) a[r2][c2] -= f * a[col][c2];
      b[r2] -= f * b[col];
    }
  }
  const h = new Array(9);
  for (let k = 0; k < 8; k++) h[k] = Math.abs(a[k][k]) < 1e-12 ? 0 : b[k] / a[k][k];
  h[8] = 1;
  return h;
}

export function multiplyH(m1, m2) {
  const out = new Array(9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[r * 3 + c] = m1[r * 3] * m2[c] + m1[r * 3 + 1] * m2[3 + c] + m1[r * 3 + 2] * m2[6 + c];
    }
  }
  return out;
}

export function applyH(h, x, y) {
  let d = h[6] * x + h[7] * y + h[8];
  if (Math.abs(d) < 1e-12) d = 1e-12;
  return [(h[0] * x + h[1] * y + h[2]) / d, (h[3] * x + h[4] * y + h[5]) / d];
}

/* Rotate `radians` about (cx, cy), then move that point to (tx, ty). Built as a
   3x3 so it composes with the perspective matrix. */
export function rotationAbout(radians, cx, cy, tx, ty) {
  const c = Math.cos(radians);
  const s = Math.sin(radians);
  return [
    c, -s, tx - (c * cx - s * cy),
    s, c, ty - (s * cx + c * cy),
    0, 0, 1
  ];
}

export function affineInverse(h) {
  const a = h[0];
  const b = h[1];
  const c = h[2];
  const d = h[3];
  const e = h[4];
  const f = h[5];
  const det = a * e - b * d;
  if (Math.abs(det) < 1e-12) return [1, 0, 0, 0, 1, 0, 0, 0, 1];
  return [
    e / det, -b / det, (b * f - e * c) / det,
    -d / det, a / det, (d * c - a * f) / det,
    0, 0, 1
  ];
}

export function rectangle(x, y, width, height) {
  return [[x, y], [x + width, y], [x + width, y + height], [x, y + height]];
}

export function polygonArea(poly) {
  if (!poly || poly.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) / 2;
}

/* Sutherland-Hodgman against an axis-aligned box: how much of a symbol is
   still inside the frame. The input quad is in order, so a simple inside test
   per edge is enough here. */
export function clipToRect(points, w, h) {
  function along(a, b, t) {
    if (!Number.isFinite(t)) t = 0;
    t = Math.max(0, Math.min(1, t));
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }
  const edges = [
    { inside: (p) => p[0] >= 0, cut: (a, b) => along(a, b, a[0] / (a[0] - b[0])) },
    { inside: (p) => p[0] <= w, cut: (a, b) => along(a, b, (a[0] - w) / (a[0] - b[0])) },
    { inside: (p) => p[1] >= 0, cut: (a, b) => along(a, b, a[1] / (a[1] - b[1])) },
    { inside: (p) => p[1] <= h, cut: (a, b) => along(a, b, (a[1] - h) / (a[1] - b[1])) }
  ];
  let poly = points.slice();
  for (const edge of edges) {
    const input = poly;
    poly = [];
    for (let i = 0; i < input.length; i++) {
      const cur = input[i];
      const prev = input[(i + input.length - 1) % input.length];
      const curIn = edge.inside(cur);
      const prevIn = edge.inside(prev);
      if (curIn) {
        if (!prevIn) poly.push(edge.cut(prev, cur));
        poly.push(cur);
      } else if (prevIn) {
        poly.push(edge.cut(prev, cur));
      }
    }
    if (poly.length === 0) return [];
  }
  return poly;
}

/* The axis-aligned box around a set of points. */
export function boundingBox(points) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p[0] < minX) minX = p[0];
    if (p[1] < minY) minY = p[1];
    if (p[0] > maxX) maxX = p[0];
    if (p[1] > maxY) maxY = p[1];
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/* The axis-aligned box a rectangle occupies once rotated. */
export function rotatedExtent(w, h, degrees) {
  if (!degrees) return { w, h };
  const rad = (degrees * Math.PI) / 180;
  const c = Math.abs(Math.cos(rad));
  const s = Math.abs(Math.sin(rad));
  return { w: w * c + h * s, h: w * s + h * c };
}

/* A perspective quad is only usable when it still reads as a rectangle seen at
   an angle: corners stay convex enough and opposite edges stay comparable. */
export function preservesShape(quad) {
  const edges = quad.map((point, index) => {
    const next = quad[(index + 1) % 4];
    return [next[0] - point[0], next[1] - point[1]];
  });
  const lengths = edges.map((edge) => Math.hypot(edge[0], edge[1]));
  return edges.every((edge, index) => {
    const next = (index + 1) % 4;
    const sine = (edge[0] * edges[next][1] - edge[1] * edges[next][0]) / (lengths[index] * lengths[next]);
    const ratio = lengths[index] / lengths[(index + 2) % 4];
    return sine >= 0.6 && ratio >= 0.5 && ratio <= 2;
  });
}

/* Push the four corners around by up to `strength` of the frame, backing off
   until the quad still preserves its shape. Returns the quad and the amount
   actually used, so the annotations report the result rather than the request. */
export function perspectiveCorners(corners, strength, rng, randRange) {
  const bounds = boundingBox(corners);
  const offsets = corners.map(() => [
    randRange(rng, -bounds.w, bounds.w),
    randRange(rng, -bounds.h, bounds.h)
  ]);
  for (let amount = strength; amount > 0.005; amount *= 0.65) {
    const quad = corners.map((point, index) => [
      point[0] + offsets[index][0] * amount,
      point[1] + offsets[index][1] * amount
    ]);
    if (preservesShape(quad)) return { quad, amount };
  }
  return { quad: corners, amount: 0 };
}
