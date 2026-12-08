// Barcode stress-test image engine.
//
// Turns bwip-js output into test images that carry their own ground truth: a
// scene of barcode symbols is composed on a real-world background, a
// configurable set of capture degradations is applied, and for every symbol the
// engine keeps the payload, the symbology and the four corner points as they
// land in the *final* image.
//
// Two rules shape the code:
//
//   1. The ground truth must survive the pipeline. Degradations that move
//      pixels (perspective, rotation, crop, downscale) are composed into one
//      homography, and the same matrix transforms the symbol corners — the
//      points are computed, never estimated.
//   2. Every random choice comes from a seeded stream, so a seed reproduces the
//      same payloads, symbologies, placements and degradation values.
//
// The oracle is what the value actually decodes to, not what was typed in.

import bwipjs from "bwip-js/node";

import {
  applyH, affineInverse, boundingBox, clipToRect, multiplyH, perspectiveCorners,
  polygonArea, preservesShape, rectangle, rotatedExtent, rotationAbout, solveQuad
} from "../shared/geometry.js";
import { createCanvas, loadImage, BACKGROUNDS_DIR } from "../shared/canvas.js";
import {
  applyBlur, applyContrast, applyGlare, applyJpeg, applyLighting, applyMotionBlur,
  applyNoise, applyScale, warpPerspective
} from "../shared/degradations.js";
import { hashSeed, makeRng, pad, randRange, sampleSeed } from "../shared/rng.js";
import { describeApplied, drawValues, spanFor } from "../shared/values.js";
import {
  BAR_HEIGHT_MM, FACTS, expectedValue, isMatrixCode, makePayload
} from "./symbologies.js";
import {
  DEGRADATIONS, MAX_PAGE_SIDE, MAX_SYMBOLS, MIN_FRAME, NEUTRAL_VALUES,
  PAGE_MARGIN_MODULES, PRESETS, QUIET_ZONE_MODULES, normalizeSpec
} from "./spec.js";

const BACKGROUND_NAMES = [
  "amber-poly-bag", "blue-plastic-wrap", "blue-tray-zip-pouch", "bottle-on-stone",
  "brushed-metal", "clear-clamshell", "concrete", "coral-carton",
  "corrugated-carton", "crumpled-receipt", "glossy-package", "gray-rubber-bin",
  "green-bag-terrazzo", "kraft-mailing-tube", "laptop-and-walnut", "luggage-fabric",
  "luggage-zipper", "maroon-cardboard", "mint-dispatch-tray", "mustard-envelope",
  "olive-canvas", "open-paper-bag", "overlapping-paper", "paper-on-ceramic",
  "parcel-conveyor", "parcel-on-blue-steel", "pharmacy-blister-packs", "pink-bubble-mailer",
  "polyethylene-film", "red-retail-box", "sage-tissue", "silver-mailer",
  "taped-carton", "teal-plastic-tub", "warehouse-shelf", "white-storage-tote"
];

const PAPER_COLORS = ["ffffff", "f3ebdb", "efeee8", "e6eced", "f5edd5"];

const backgroundCache = new Map();

async function loadBackground(name) {
  if (!backgroundCache.has(name)) {
    backgroundCache.set(name, loadImage(`${BACKGROUNDS_DIR}/${name}.webp`));
  }
  return backgroundCache.get(name);
}

async function paintBackground(canvas, rng) {
  const name = BACKGROUND_NAMES[Math.floor(rng() * BACKGROUND_NAMES.length)];
  const image = await loadBackground(name);
  const scale = Math.max(canvas.width / image.width, canvas.height / image.height) * randRange(rng, 1, 1.3);
  const width = image.width * scale;
  const height = image.height * scale;
  const x = -(width - canvas.width) * rng();
  const y = -(height - canvas.height) * rng();
  const ctx = canvas.getContext("2d");
  ctx.save();
  if (rng() < 0.5) {
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(image, x, y, width, height);
  ctx.restore();
  return name;
}

async function encodeSymbol(bcid, text, scale, paper) {
  const options = {
    bcid,
    text,
    scale,
    /* Exactly the quiet zone the standards require — no more, so the expected
       box is the symbol, not the symbol on a wide margin. */
    paddingwidth: QUIET_ZONE_MODULES,
    paddingheight: QUIET_ZONE_MODULES,
    backgroundcolor: paper || "ffffff"
  };
  if (!isMatrixCode(bcid)) options.height = BAR_HEIGHT_MM;
  if (bcid === "msi") options.includecheck = true;

  const buffer = await bwipjs.toBuffer(options);
  const image = await loadImage(buffer);
  const canvas = await createCanvas(image.width, image.height);
  canvas.getContext("2d").drawImage(image, 0, 0);
  return canvas;
}

/* The ink bounding box, the module pitch and the transition edges used later to
   prove the symbol survived the pipeline. */
function symbolReference(symbol, moduleSize) {
  const width = symbol.width;
  const height = symbol.height;
  const image = symbol.canvas.getContext("2d").getImageData(0, 0, width, height).data;
  let xMin = width;
  let yMin = height;
  let xMax = 0;
  let yMax = 0;
  const dark = (x, y) => image[(y * width + x) * 4] < 128;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!dark(x, y)) continue;
      if (x < xMin) xMin = x;
      if (y < yMin) yMin = y;
      if (x > xMax) xMax = x;
      if (y > yMax) yMax = y;
    }
  }
  const quad = rectangle(xMin, yMin, xMax - xMin + 1, yMax - yMin + 1);
  const matrixCode = isMatrixCode(symbol.bcid);
  const pitch = symbol.bcid === "maxicode" ? (xMax - xMin + 1) / 30 : moduleSize;

  function transitions(dx, dy) {
    const edges = [];
    const stride = Math.max(1, Math.floor(pitch));
    for (let row = yMin; row <= yMax; row += dx ? stride : 1) {
      for (let col = xMin; col <= xMax; col += dy ? stride : 1) {
        if (col + dx > xMax || row + dy > yMax) continue;
        const a = dark(col, row);
        const b = dark(col + dx, row + dy);
        if (a === b) continue;
        const centerX = col + 0.5 + dx / 2;
        const centerY = row + 0.5 + dy / 2;
        const radius = Math.max(0.5, pitch * 0.4);
        const first = [centerX - dx * radius, centerY - dy * radius];
        const second = [centerX + dx * radius, centerY + dy * radius];
        edges.push(a ? [first, second] : [second, first]);
      }
    }
    const step = Math.max(1, Math.ceil(edges.length / 500));
    return edges.filter((_, index) => index % step === 0);
  }

  const axes = [transitions(1, 0)];
  if (matrixCode) axes.push(transitions(0, 1));
  return { quad, pitch, matrixCode, axes };
}

function occludeSymbol(ctx, symbol, reference, fraction, rng) {
  if (fraction < 0.01) return null;
  const x = reference.quad[0][0];
  const y = reference.quad[0][1];
  const w = reference.quad[2][0] - x;
  const h = reference.quad[2][1] - y;
  // Use the middle strip of a QR symbol, between its finder patterns.
  const inset = symbol.bcid === "qrcode" ? reference.pitch * 8 : h * 0.16;
  const patchH = Math.max(0, Math.min(h * Math.sqrt(fraction), h - 2 * inset));
  if (patchH < 1) return null;
  const patchW = w * Math.sqrt(fraction);
  const left = x + randRange(rng, 0.1, 0.9) * (w - patchW);
  const top = y + inset + rng() * (h - 2 * inset - patchH);
  ctx.fillStyle = rng() < 0.5 ? "#d5d0c3" : "#939798";
  ctx.fillRect(left - symbol.width / 2, top - symbol.height / 2, patchW, patchH);
  return { x: left, y: top, width: patchW, height: patchH };
}

function projectedPitch(reference, project) {
  let minimum = Infinity;
  for (const point of reference.quad) {
    const start = project(point);
    const right = project([point[0] + reference.pitch, point[1]]);
    minimum = Math.min(minimum, Math.hypot(right[0] - start[0], right[1] - start[1]));
    if (reference.matrixCode) {
      const down = project([point[0], point[1] + reference.pitch]);
      minimum = Math.min(minimum, Math.hypot(down[0] - start[0], down[1] - start[1]));
    }
  }
  return minimum;
}

/* The symbol is still readable only if its module transitions survived the
   degradations: the median edge contrast has to stay above a floor. */
function hasVisibleEdges(reference, image, project) {
  function luminanceAt(x, y) {
    const offset = (y * image.width + x) * 4;
    return 0.2126 * image.data[offset] + 0.7152 * image.data[offset + 1] + 0.0722 * image.data[offset + 2];
  }
  function luminance(point) {
    const pixel = project(point);
    const x = Math.max(0, Math.min(image.width - 1, pixel[0] - 0.5));
    const y = Math.max(0, Math.min(image.height - 1, pixel[1] - 0.5));
    const x0 = Math.floor(x);
    const x1 = Math.ceil(x);
    const y0 = Math.floor(y);
    const y1 = Math.ceil(y);
    const top = luminanceAt(x0, y0) + (luminanceAt(x1, y0) - luminanceAt(x0, y0)) * (x - x0);
    const bottom = luminanceAt(x0, y1) + (luminanceAt(x1, y1) - luminanceAt(x0, y1)) * (x - x0);
    return top + (bottom - top) * (y - y0);
  }
  function isCovered(point) {
    const patch = reference.occlusion;
    return patch && point[0] >= patch.x && point[0] <= patch.x + patch.width
      && point[1] >= patch.y && point[1] <= patch.y + patch.height;
  }
  return reference.axes.every((edges) => {
    const visible = edges.filter((edge) => !edge.some(isCovered));
    if (visible.length < 4) return false;
    const contrasts = visible.map((edge) => luminance(edge[1]) - luminance(edge[0]));
    contrasts.sort((a, b) => a - b);
    return contrasts[Math.floor(contrasts.length / 2)] >= 12
      && contrasts[Math.floor(contrasts.length * 0.42)] >= 6;
  });
}

async function renderSampleCandidate(options, strength) {
  const { spec, index, baseSeed } = options;
  const used = { ...options.used };
  const rng = makeRng(sampleSeed(baseSeed, index));

  const values = drawValues(DEGRADATIONS, spec.degradations, rng, {
    useDifficulty: !!spec.difficulty,
    strength,
    randRange
  });

  /* ---- choose the symbols ------------------------------------ */
  const pool = spec.pool;
  const symbols = [];
  for (let k = 0; k < spec.symbols; k++) {
    const bcid = pool.length === 1 ? pool[0] : pool[Math.floor(rng() * pool.length)];
    symbols.push({ bcid, serial: index * MAX_SYMBOLS + k + 1 });
  }
  for (const symbol of symbols) {
    /* A pinned payload is the same text in every symbol, so the set differs
       only in conditions — makePayload() and its uniqueness bookkeeping do not
       apply. */
    symbol.payload = spec.payload || makePayload(symbol.bcid, rng, symbol.serial, used);
    used[symbol.payload] = true;
    symbol.expected = expectedValue(symbol.bcid, symbol.payload);
  }

  /* Each symbol gets its own tilt, drawn in its own slot of the stream so the
     sequence stays reproducible. Drawn before the layout solve because a
     rotated symbol needs a bigger cell. */
  const tiltRange = spec.degradations.tilt;
  let widestTilt = 0;
  for (const symbol of symbols) {
    if (!tiltRange) {
      symbol.tilt = 0;
      continue;
    }
    const drawn = randRange(rng, tiltRange[0], tiltRange[1]) * values.difficulty;
    /* A tilt past 180 is the same tilt, and the factor can push the drawn value
       outside the range the caller asked for. */
    symbol.tilt = Math.round(Math.max(-180, Math.min(180, drawn)) * 10) / 10;
    widestTilt = Math.max(widestTilt, Math.abs(symbol.tilt));
  }
  /* One number per image in the annotations: the widest tilt actually applied.
     The per-symbol angles are recoverable from the point quads. */
  if (tiltRange) values.tilt = widestTilt;

  const moduleSize = Math.max(2, spanFor(values, "module", 3));
  const frame = spanFor(values, "frame", 1.6);

  /* Measure every symbol at scale 1 first. Both the symbol and the page margin
     are proportional to the module size, so the page is linear in it and the
     largest module that fits can be solved for rather than guessed. */
  const measured = [];
  for (const symbol of symbols) {
    const paper = PAPER_COLORS[Math.floor(rng() * PAPER_COLORS.length)];
    const probe = await encodeSymbol(symbol.bcid, symbol.payload, 1);
    measured.push({
      bcid: symbol.bcid,
      payload: symbol.payload,
      expected: symbol.expected,
      tilt: symbol.tilt,
      paper,
      /* The bounding box the symbol occupies once it is turned: the layout must
         fit that, not the upright symbol. */
      unitWidth: rotatedExtent(probe.width, probe.height, symbol.tilt).w,
      unitHeight: rotatedExtent(probe.width, probe.height, symbol.tilt).h
    });
  }

  const unitW = Math.max(...measured.map((m) => m.unitWidth));
  const unitH = Math.max(...measured.map((m) => m.unitHeight));
  let cols = 1;
  for (let candidateCols = 2; candidateCols <= measured.length; candidateCols++) {
    const candidateSide = Math.max(candidateCols * unitW, Math.ceil(measured.length / candidateCols) * unitH);
    const currentSide = Math.max(cols * unitW, Math.ceil(measured.length / cols) * unitH);
    if (candidateSide < currentSide) cols = candidateCols;
  }
  const rows = Math.ceil(measured.length / cols);

  function extent(m, f) {
    return {
      cellW: unitW * m * f,
      cellH: unitH * m * f,
      margin: m * PAGE_MARGIN_MODULES,
      w: cols * unitW * m * f + m * PAGE_MARGIN_MODULES * 2,
      h: rows * unitH * m * f + m * PAGE_MARGIN_MODULES * 2
    };
  }
  const overCap = (m, f) => {
    const e = extent(m, f);
    return Math.max(e.w, e.h) > MAX_PAGE_SIDE;
  };
  /* The largest padding that fits at this module size. */
  function maxFrameFor(m) {
    const widest = Math.max(cols * unitW * m, rows * unitH * m);
    if (widest <= 0) return Infinity;
    return (MAX_PAGE_SIDE - m * PAGE_MARGIN_MODULES * 2) / widest;
  }

  let usedModule = moduleSize;
  let usedFrame = frame;
  let moduleReduced = false;
  let frameClamped = false;

  /* Give up the padding before the module size, in that order. The frame only
     decides how much of the image is white; the module decides whether there is
     a readable symbol in it. */
  if (overCap(usedModule, usedFrame)) {
    const maxFrame = maxFrameFor(usedModule);
    if (maxFrame < usedFrame) {
      /* Never below MIN_FRAME: at 1.0 the cells exactly touch, and a reported
         frame smaller than that describes an image with symbols on top of each
         other, which is not a hard test case — it is an invalid one. */
      usedFrame = Math.max(MIN_FRAME, maxFrame);
      frameClamped = true;
    }
  }

  if (overCap(usedModule, usedFrame)) {
    const perModule = Math.max(
      cols * unitW * usedFrame + PAGE_MARGIN_MODULES * 2,
      rows * unitH * usedFrame + PAGE_MARGIN_MODULES * 2
    );
    usedModule = Math.max(2, Math.min(moduleSize, Math.floor(MAX_PAGE_SIDE / perModule)));
    moduleReduced = usedModule < moduleSize;
    if (moduleReduced) {
      /* A smaller symbol leaves room for the padding the caller asked for, so
         take it back where it fits. */
      usedFrame = Math.max(MIN_FRAME, Math.min(frame, maxFrameFor(usedModule)));
      frameClamped = usedFrame < frame;
    }
  }

  if (overCap(usedModule, usedFrame)) return null;
  const layout = extent(usedModule, usedFrame);

  const drawn = [];
  for (const m of measured) {
    const canvas = await encodeSymbol(m.bcid, m.payload, usedModule, m.paper);
    drawn.push({
      bcid: m.bcid,
      payload: m.payload,
      expected: m.expected,
      tilt: m.tilt,
      width: canvas.width,
      height: canvas.height,
      canvas
    });
  }

  const cellW = layout.cellW;
  const cellH = layout.cellH;
  const margin = layout.margin;
  const pageW = Math.round(layout.w);
  const pageH = Math.round(layout.h);

  /* Record what the image actually got. A condition list that reports the
     request instead of the result is a lie about the test case. */
  values.module = usedModule;
  values.frame = usedFrame;

  const scene = await createCanvas(pageW, pageH);
  const sctx = scene.getContext("2d");
  const background = await paintBackground(scene, rng);

  const placed = [];
  const occlusion = spanFor(values, "occlusion", 0) * strength;
  const occludedIndex = Math.floor(rng() * drawn.length);
  let appliedOcclusion = 0;
  drawn.forEach((symbol, i) => {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const cellX = margin + col * cellW;
    const cellY = margin + row * cellH;
    // Place the rotated label inside its cell and share the transform with its annotation.
    const box = rotatedExtent(symbol.width, symbol.height, symbol.tilt);
    const jitterX = (rng() * 2 - 1) * Math.min(cellW * 0.11, (cellW - box.w) / 2);
    const jitterY = (rng() * 2 - 1) * Math.min(cellH * 0.11, (cellH - box.h) / 2);
    let x = Math.round(cellX + (cellW - box.w) / 2 + jitterX);
    let y = Math.round(cellY + (cellH - box.h) / 2 + jitterY);
    x = Math.max(0, Math.min(Math.max(0, pageW - box.w), x));
    y = Math.max(0, Math.min(Math.max(0, pageH - box.h), y));
    const cx = x + box.w / 2;
    const cy = y + box.h / 2;
    const rad = (symbol.tilt * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);

    const reference = symbolReference(symbol, usedModule);
    sctx.save();
    sctx.translate(cx, cy);
    sctx.rotate(rad);
    sctx.drawImage(symbol.canvas, -symbol.width / 2, -symbol.height / 2);
    let occludedFraction = 0;
    if (i === occludedIndex) {
      reference.occlusion = occludeSymbol(sctx, symbol, reference, occlusion, rng);
      if (reference.occlusion) {
        const inkWidth = reference.quad[2][0] - reference.quad[0][0];
        const inkHeight = reference.quad[2][1] - reference.quad[0][1];
        occludedFraction = (reference.occlusion.width * reference.occlusion.height) / (inkWidth * inkHeight);
        appliedOcclusion = occludedFraction;
      }
    }
    sctx.restore();

    const halfW = symbol.width / 2;
    const halfH = symbol.height / 2;
    function onScene(point) {
      const u = point[0] - halfW;
      const v = point[1] - halfH;
      return [u * cos - v * sin + cx, u * sin + v * cos + cy];
    }
    placed.push({
      bcid: symbol.bcid,
      payload: symbol.payload,
      expected: symbol.expected,
      reference,
      occludedFraction,
      onScene,
      label: rectangle(0, 0, symbol.width, symbol.height).map(onScene)
    });
  });

  // Soften even fixed, non-neutral ranges when a candidate loses its edges.
  for (const id of ["rotate", "persp", "blur", "motion", "noise", "light", "glare"]) {
    if (values[id] !== null) values[id] *= strength;
  }
  for (const id of ["crop", "contrast", "jpeg", "scale"]) {
    if (values[id] !== null) values[id] = 1 - (1 - values[id]) * strength;
  }
  if (values.occlusion !== null) values.occlusion = appliedOcclusion;
  applyLighting(scene, spanFor(values, "light", 0), rng);
  applyGlare(scene, spanFor(values, "glare", 0), rng);
  applyContrast(scene, spanFor(values, "contrast", 1));

  /* ---- geometry --------------------------------------------- */
  const rotateDeg = spanFor(values, "rotate", 0);
  const persp = spanFor(values, "persp", 0);
  const crop = spanFor(values, "crop", 1);
  const radians = (rotateDeg * Math.PI) / 180;

  const corners = rectangle(0, 0, pageW, pageH);
  const distortion = perspectiveCorners(corners, persp, rng, randRange);
  const distorted = distortion.quad;
  if (values.persp !== null) values.persp = distortion.amount;
  const perspective = solveQuad(corners, distorted);
  const turn = rotationAbout(radians, pageW / 2, pageH / 2, pageW / 2, pageH / 2);
  const spun = multiplyH(turn, perspective);
  const frameBounds = boundingBox(corners.map((point) => applyH(spun, point[0], point[1])));
  const content = boundingBox(placed.flatMap((symbol) => symbol.label.map((point) => applyH(spun, point[0], point[1]))));
  const cropW = Math.max(64, Math.ceil(frameBounds.w * crop), Math.ceil(content.w) + 16);
  const cropH = Math.max(64, Math.ceil(frameBounds.h * crop), Math.ceil(content.h) + 16);
  if (values.crop !== null) values.crop = Math.min(1, Math.max(cropW / frameBounds.w, cropH / frameBounds.h));
  const offsetX = (rng() * 2 - 1) * Math.max(0, Math.min((frameBounds.w - cropW) / 2, (cropW - content.w) / 2 - 8));
  const offsetY = (rng() * 2 - 1) * Math.max(0, Math.min((frameBounds.h - cropH) / 2, (cropH - content.h) / 2 - 8));
  const shift = [
    1, 0, (cropW - content.w) / 2 - content.x + offsetX,
    0, 1, (cropH - content.h) / 2 - content.y + offsetY,
    0, 0, 1
  ];
  const affine = multiplyH(shift, turn);
  const matrix = multiplyH(affine, perspective);
  const inverse = multiplyH(solveQuad(distorted, corners), affineInverse(affine));

  function project(symbol, local) {
    const scenePoint = symbol.onScene(local);
    return applyH(matrix, scenePoint[0], scenePoint[1]);
  }
  let pitch = Infinity;
  for (const symbol of placed) {
    const projectSymbol = (point) => project(symbol, point);
    if (!preservesShape(symbol.reference.quad.map(projectSymbol))) return null;
    pitch = Math.min(pitch, projectedPitch(symbol.reference, projectSymbol));
  }
  if (!(pitch >= 1.25)) return null;

  const warped = await warpPerspective(scene, cropW, cropH, inverse, { fill: "extend" });
  if (values.blur !== null) values.blur = Math.min(values.blur, pitch * 0.48);
  if (values.motion !== null) values.motion = Math.min(values.motion, pitch * 2);
  if (values.scale !== null) values.scale = Math.min(1, Math.max(values.scale, 1.25 / pitch));
  applyBlur(warped, spanFor(values, "blur", 0));
  const motion = spanFor(values, "motion", 0);
  const output = motion >= 1 ? await applyMotionBlur(warped, motion, rng() * Math.PI * 2) : warped;
  applyNoise(output, spanFor(values, "noise", 0), rng);

  const jpegged = await applyJpeg(output, spanFor(values, "jpeg", 1));
  const finalCanvas = await applyScale(jpegged, spanFor(values, "scale", 1));
  const scaleX = finalCanvas.width / jpegged.width;
  const scaleY = finalCanvas.height / jpegged.height;
  function finalPoint(symbol, point) {
    const projected = project(symbol, point);
    return [projected[0] * scaleX, projected[1] * scaleY];
  }
  const pixels = finalCanvas.getContext("2d").getImageData(0, 0, finalCanvas.width, finalCanvas.height);
  if (!placed.every((symbol) => hasVisibleEdges(symbol.reference, pixels, (point) => finalPoint(symbol, point)))) {
    return null;
  }

  return {
    index,
    canvas: finalCanvas,
    background,
    barcodes: placed.map((symbol) => ({
      text: symbol.expected,
      payload: symbol.payload,
      format: FACTS[symbol.bcid].format,
      bcid: symbol.bcid,
      visible: 1 - symbol.occludedFraction,
      points: symbol.reference.quad.map((point) => finalPoint(symbol, point).map((value) => Math.round(value * 10) / 10))
    })),
    applied: values,
    cropRequested: crop,
    frameClamped,
    frameRequested: frame,
    moduleReduced,
    moduleRequested: moduleSize,
    moduleSize: usedModule,
    pixelsPerModule: pitch * Math.min(scaleX, scaleY)
  };
}

/* Retry with the original seed and gentler effects, keeping symbol identities
   fixed: an unreadable image is not a hard test case, it is a broken one. */
async function renderSample(options) {
  for (const strength of [1, 0.7, 0.45, 0.2, 0]) {
    const sample = await renderSampleCandidate(options, strength);
    if (sample) {
      for (const barcode of sample.barcodes) options.used[barcode.payload] = true;
      return sample;
    }
  }
  throw new Error(`Could not fit readable symbols in image ${options.index + 1}`);
}

function fileName(baseSeed, index) {
  return `barcode-stress-${baseSeed.toString(16)}-${pad(index + 1, 3)}.png`;
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

/* Report applied conditions, with the strongest effects first. */
function describeSample(sample, ranges) {
  const out = describeApplied(sample, DEGRADATIONS, ranges, { neutralValues: NEUTRAL_VALUES });
  if (sample.cropRequested !== undefined && sample.cropRequested < sample.applied.crop) {
    out.crop_requested = round2(sample.cropRequested);
  }
  if (sample.frameClamped) out.frame_requested = round2(sample.frameRequested);
  if (sample.moduleReduced) out.module_requested = round2(sample.moduleRequested);
  if (sample.applied.difficulty !== undefined && sample.applied.difficulty < 0.999) {
    out.difficulty = round2(sample.applied.difficulty);
  }
  return out;
}

function buildAnnotation(spec, baseSeed, samples) {
  let totalBarcodes = 0;
  const images = samples.map((sample) => {
    totalBarcodes += sample.barcodes.length;
    return {
      file: sample.name,
      width: sample.width,
      height: sample.height,
      background: sample.background,
      degradations: describeSample(sample, spec.degradations),
      barcodes: sample.barcodes.map((barcode) => ({
        text: barcode.text,
        format: barcode.format,
        occluded_fraction: round2(1 - barcode.visible),
        points: barcode.points
      }))
    };
  });
  return {
    format: "barcode-benchmark/1.0",
    dataset: "Dynamsoft barcode stress test",
    generated: new Date().toISOString(),
    total_images: images.length,
    total_barcodes: totalBarcodes,
    generator: {
      tool: "simple-dynamsoft-mcp",
      seed: spec.seed,
      seed_hash: baseSeed,
      samples_requested: spec.samples,
      symbols_per_image: spec.symbols,
      symbology: spec.symbology,
      preset: spec.preset,
      /* Non-null when every symbol carries the same text. The expected value of
         each symbol is still in its own entry — EAN-13 and MSI add a check
         digit, Codabar loses its start and stop characters — so this only
         records how it was built. */
      payload: spec.payload || null,
      difficulty_factor: spec.difficulty,
      notes: "The seed and settings reproduce the payloads, backgrounds, placements and effects. "
        + "Degradation values describe the exported image. Symbol corners are in image pixels."
    },
    images
  };
}

/* Render `samples` images and keep the ground truth for each. Payloads are
   unique across the whole dataset, so every expected value appears exactly once
   and a miss can only mean one symbol. A pinned payload is the deliberate
   exception: the same text repeats, and the set compares conditions rather than
   strings. */
export async function generateDataset(input, { onProgress } = {}) {
  const spec = normalizeSpec(input);
  const baseSeed = hashSeed(spec.seed);
  const used = {};
  const samples = [];

  for (let index = 0; index < spec.samples; index++) {
    if (onProgress) onProgress(index, spec.samples);
    const sample = await renderSample({ spec, index, baseSeed, used });
    sample.name = fileName(baseSeed, index);
    sample.png = sample.canvas.toBuffer("image/png");
    sample.width = sample.canvas.width;
    sample.height = sample.canvas.height;
    samples.push(sample);
  }

  return {
    spec,
    seedHash: baseSeed,
    samples,
    annotation: buildAnnotation(spec, baseSeed, samples)
  };
}

export async function renderSingle(input) {
  return generateDataset({ ...input, samples: 1 });
}

export { DEGRADATIONS, PRESETS, normalizeSpec, clipToRect, polygonArea };
