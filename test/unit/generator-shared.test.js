import assert from "node:assert/strict";
import test from "node:test";

import {
  affineInverse, applyH, boundingBox, clipToRect, multiplyH, polygonArea,
  preservesShape, rectangle, rotatedExtent, rotationAbout, solveQuad
} from "../../src/generators/shared/geometry.js";
import { hashSeed, makeRng, pad, randInt, sampleSeed } from "../../src/generators/shared/rng.js";
import { describeApplied, drawValues, neutralValue, severityOf, spanFor } from "../../src/generators/shared/values.js";

test("hashSeed is stable and differs per seed text", () => {
  assert.equal(hashSeed("codepool"), hashSeed("codepool"));
  assert.notEqual(hashSeed("codepool"), hashSeed("codepool2"));
  assert.equal(typeof hashSeed("codepool"), "number");
});

test("makeRng reproduces the same stream for the same seed", () => {
  const a = makeRng(12345);
  const b = makeRng(12345);
  const first = Array.from({ length: 8 }, () => a());
  const second = Array.from({ length: 8 }, () => b());
  assert.deepEqual(first, second);
  assert.ok(first.every((value) => value >= 0 && value < 1));
  assert.notDeepEqual(first, Array.from({ length: 8 }, () => makeRng(54321)()));
});

test("sampleSeed keeps sample 0 stable when the sample count changes", () => {
  /* Growing a dataset must not renumber the cases already in it, otherwise a
     regression baseline cannot be extended. */
  assert.equal(sampleSeed(999, 0), sampleSeed(999, 0));
  assert.notEqual(sampleSeed(999, 0), sampleSeed(999, 1));
});

test("pad left-fills with zeros and keeps longer values intact", () => {
  assert.equal(pad(7, 3), "007");
  assert.equal(pad(1234, 3), "1234");
});

test("randInt stays inside its inclusive bounds", () => {
  const rng = makeRng(7);
  for (let i = 0; i < 200; i++) {
    const value = randInt(rng, 3, 6);
    assert.ok(value >= 3 && value <= 6, `out of range: ${value}`);
    assert.equal(Number.isInteger(value), true);
  }
});

test("solveQuad maps four source corners onto four destination corners", () => {
  const src = rectangle(0, 0, 100, 50);
  const dst = [[10, 5], [110, 20], [95, 70], [5, 55]];
  const h = solveQuad(src, dst);
  for (let i = 0; i < 4; i++) {
    const [x, y] = applyH(h, src[i][0], src[i][1]);
    assert.ok(Math.abs(x - dst[i][0]) < 1e-6, `corner ${i} x: ${x}`);
    assert.ok(Math.abs(y - dst[i][1]) < 1e-6, `corner ${i} y: ${y}`);
  }
});

test("affineInverse inverts an affine matrix", () => {
  const matrix = [1.2, 0.1, 30, 0.05, 0.9, 12, 0, 0, 1];
  const inverse = affineInverse(matrix);
  const [px, py] = applyH(matrix, 120, 80);
  const [bx, by] = applyH(inverse, px, py);
  assert.ok(Math.abs(bx - 120) < 1e-6, `x round-trip: ${bx}`);
  assert.ok(Math.abs(by - 80) < 1e-6, `y round-trip: ${by}`);
});

test("rotationAbout rotates a point around the centre", () => {
  const matrix = rotationAbout(Math.PI / 2, 100, 100, 100, 100);
  const [x, y] = applyH(matrix, 200, 100);
  assert.ok(Math.abs(x - 100) < 1e-6, `x: ${x}`);
  assert.ok(Math.abs(y - 200) < 1e-6, `y: ${y}`);
});

test("multiplyH composes in the expected order", () => {
  const translate = [1, 0, 10, 0, 1, 0, 0, 0, 1];
  const scale = [2, 0, 0, 0, 2, 0, 0, 0, 1];
  // translate ∘ scale: scale first, then translate.
  const composed = multiplyH(translate, scale);
  const [x, y] = applyH(composed, 5, 5);
  assert.deepEqual([x, y], [20, 10]);
});

test("polygonArea is orientation independent", () => {
  const square = rectangle(0, 0, 10, 10);
  assert.equal(polygonArea(square), 100);
  assert.equal(polygonArea([...square].reverse()), 100);
  assert.equal(polygonArea([[0, 0], [1, 1]]), 0);
});

test("clipToRect trims a polygon to the frame", () => {
  const clipped = clipToRect(rectangle(-10, -10, 40, 40), 20, 20);
  assert.equal(clipped.length, 4);
  assert.ok(clipped.every(([x, y]) => x >= -1e-9 && x <= 20 + 1e-9 && y >= -1e-9 && y <= 20 + 1e-9));
  assert.equal(Math.round(polygonArea(clipped)), 400);
});

test("clipToRect drops a polygon entirely outside the frame", () => {
  const clipped = clipToRect(rectangle(100, 100, 20, 20), 50, 50);
  assert.deepEqual(clipped, []);
});

test("boundingBox covers every corner", () => {
  const box = boundingBox([[5, 9], [-3, 2], [11, 40]]);
  assert.deepEqual(box, { x: -3, y: 2, w: 14, h: 38 });
});

test("rotatedExtent grows a box by its rotation", () => {
  assert.deepEqual(rotatedExtent(100, 50, 0), { w: 100, h: 50 });
  const rotated = rotatedExtent(100, 50, 90);
  assert.ok(Math.abs(rotated.w - 50) < 1e-9);
  assert.ok(Math.abs(rotated.h - 100) < 1e-9);
});

test("preservesShape rejects a corner too sharp or opposite edges too uneven", () => {
  assert.equal(preservesShape(rectangle(0, 0, 100, 50)), true);
  // A concave quad: the corner at (50,10) folds back, so the sine drops below 0.6.
  assert.equal(preservesShape([[0, 0], [100, 0], [50, 10], [50, -10]]), false);
  // Opposite edges of very different length: 50 against 5.
  assert.equal(preservesShape([[0, 0], [100, 0], [100, 50], [0, 5]]), false);
});

test("neutralValue reads the undamaged end of a range", () => {
  assert.equal(neutralValue({ worse: "high" }, [0, 2]), 2);
  assert.equal(neutralValue({}, [0.5, 3]), 0.5);
  /* A symmetric row is undamaged at 0, clamped into the range. */
  assert.equal(neutralValue({ worse: "symmetric" }, [-4, 4]), 0);
  assert.equal(neutralValue({ worse: "symmetric" }, [2, 6]), 2);
});

test("severityOf measures distance from the undamaged end", () => {
  const row = { worse: "low" };
  assert.equal(severityOf(row, [0, 2], 0), 0);
  assert.equal(severityOf(row, [0, 2], 2), 1);
  assert.ok(Math.abs(severityOf(row, [0, 2], 1) - 0.5) < 1e-9);
  /* A two-sided row measures against its longest arm, not the range width. */
  assert.equal(severityOf({ worse: "symmetric" }, [-4, 4], 4), 1);
  assert.equal(severityOf(row, null, 5), 0);
});

test("drawValues skips symbol-scoped rows and clamps to the row limits", () => {
  const degradations = [
    { id: "blur", min: 0, max: 2 },
    { id: "module", min: 1, max: 4, scope: "symbol" }
  ];
  const applied = drawValues(degradations, { blur: [0, 2], module: [1, 4] }, makeRng(1), {
    randRange: (rng, min, max) => min + rng() * (max - min)
  });
  assert.equal(applied.module, null, "symbol-scoped rows are drawn by the caller");
  assert.ok(applied.blur >= 0 && applied.blur <= 2);
  assert.equal(applied.difficulty, 1);
  assert.equal(spanFor(applied, "module", 3), 3, "a skipped row falls back");
});

test("describeApplied omits undamaged rows and orders by severity", () => {
  const degradations = [
    { id: "blur", worse: "low" },
    { id: "jpeg", worse: "low" }
  ];
  const ranges = { blur: [0, 2], jpeg: [0.5, 1] };
  const sample = { applied: { blur: 0, jpeg: 0.9 } };
  const described = describeApplied(sample, degradations, ranges, { neutralValues: { jpeg: 1 } });
  assert.deepEqual(Object.keys(described), ["jpeg"], "an undamaged row is not a condition");
  assert.equal(described.jpeg, 0.9);

  const both = describeApplied({ applied: { blur: 1.5, jpeg: 0.75 } }, degradations, ranges, {
    neutralValues: { jpeg: 1 }
  });
  assert.deepEqual(Object.keys(both), ["blur", "jpeg"], "most severe first");
});
