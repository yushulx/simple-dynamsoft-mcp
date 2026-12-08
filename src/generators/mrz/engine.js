// MRZ stress-test image engine.
//
// Turns the mock documents the renderer draws into test images that carry their
// own ground truth: a synthetic identity is drawn from a seeded stream, its
// ICAO 9303 MRZ is built with valid check digits, the document is rendered, and
// a configurable set of capture degradations is applied.
//
// The rules this engine keeps are the ones the barcode stress test set, narrowed
// to a single document per image:
//
//   1. The ground truth must survive the pipeline. Rotation, perspective, crop
//      and downscale are composed into one homography, and the same matrix
//      transforms the MRZ band corners — the quad is computed, never estimated.
//   2. The MRZ is never cut. A partial MRZ cannot be parsed by any reader, so
//      the crop trims the border around the document and stops before the edge
//      would reach the band. What the crop actually kept is recorded.
//   3. The oracle is the parsed field, not the MRZ line.

import { createCanvas } from "../shared/canvas.js";
import {
  applyBlur, applyContrast, applyGlare, applyInvert, applyJpeg, applyLighting,
  applyMotionBlur, applyNoise, applyScale, warpPerspective
} from "../shared/degradations.js";
import {
  affineInverse, applyH, boundingBox, multiplyH, rotationAbout, solveQuad
} from "../shared/geometry.js";
import { hashSeed, makeRng, pad, pick, randInt, randRange, sampleSeed } from "../shared/rng.js";
import { describeApplied, drawValues, spanFor } from "../shared/values.js";
import {
  MRVBCodeGenerator, MRVACodeGenerator, MRZGenerator, TD1CodeGenerator,
  TD2CodeGenerator, TD3CodeGenerator
} from "./model.js";
import { renderDocument } from "./renderer.js";
import { DEGRADATIONS, DOC_KINDS, NEUTRAL_TOLERANCE, normalizeSpec } from "./spec.js";

/* Names and countries are small fixed lists on purpose: a benchmark does not
   need believable diversity, it needs values inside the MRZ alphabet
   (A-Z, 0-9, '<') that a reader can only get right by reading them. */

/* The year the synthetic identities are anchored to. Fixed on purpose — see
   randomRecord. Expiry dates run to REFERENCE_YEAR + 10, so the documents stay
   plausible for a decade without the clock leaking into the ground truth. */
const REFERENCE_YEAR = 2026;

const COUNTRIES = ["USA", "CAN", "GBR", "AUS", "FRA", "CHN", "IND", "BRA", "JPN",
  "ZAF", "RUS", "MEX", "ITA", "ESP", "NLD", "SWE", "ARG", "BEL", "CHE",
  "DEU", "NOR", "FIN", "POL", "KOR"];

const SURNAMES = ["SMITH", "JOHNSON", "BROWN", "MILLER", "DAVIS", "GARCIA",
  "WILSON", "ANDERSON", "THOMAS", "TAYLOR", "MOORE", "MARTIN", "LEE",
  "WALKER", "HALL", "YOUNG", "KING", "WRIGHT", "SCOTT", "GREEN",
  "BAKER", "ADAMS", "NELSON", "CARTER", "MITCHELL", "PEREZ", "ROBERTS",
  "TURNER", "PHILLIPS", "CAMPBELL", "PARKER", "EVANS", "EDWARDS",
  "COLLINS", "STEWART", "MORRIS", "MURPHY", "RIVERA", "COOK", "ROGERS"];

const GIVEN_M = ["JAMES", "JOHN", "ROBERT", "MICHAEL", "WILLIAM", "DAVID",
  "RICHARD", "JOSEPH", "THOMAS", "CHARLES", "DANIEL", "MATTHEW",
  "ANTHONY", "MARK", "DONALD", "STEVEN", "PAUL", "ANDREW", "KEVIN",
  "BRIAN", "GEORGE", "TIMOTHY", "EDWARD", "JASON", "ERIC"];

const GIVEN_F = ["MARY", "PATRICIA", "JENNIFER", "LINDA", "ELIZABETH",
  "BARBARA", "SUSAN", "JESSICA", "SARAH", "KAREN", "NANCY", "LISA",
  "MARGARET", "BETTY", "SANDRA", "ASHLEY", "DOROTHY", "KIMBERLY",
  "MICHELLE", "EMILY", "AMANDA", "MELISSA", "DEBORAH", "LAURA", "ANNA"];

/* A valid YYMMDD inside [minYear, maxYear] — full years, so the date exists by
   construction. */
function randomDate(rng, minYear, maxYear) {  const year = randInt(rng, minYear, maxYear);
  const month = randInt(rng, 1, 12);
  const days = [4, 6, 9, 11].includes(month) ? 30
    : (month === 2 ? (((year % 4 === 0 && year % 100 !== 0) || year % 400 === 0) ? 29 : 28) : 31);
  return pad(year % 100, 2) + pad(month, 2) + pad(randInt(rng, 1, days), 2);
}

/* Document numbers mix letters and digits, and are unique across the whole
   dataset, so a miss can only mean one document. */
function randomDocumentNumber(rng, used) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let number;
  do {
    number = "";
    for (let i = 0; i < 9; i++) number += chars.charAt(Math.floor(rng() * chars.length));
  } while (used && used[number]);
  if (used) used[number] = true;
  return number;
}

/* One random identity. The draws happen in a fixed order so the stream — and
   therefore the dataset — is reproducible. */
function randomRecord(rng, docKind, used) {
  const sex = rng() < 0.5 ? "M" : "F";
  /* Birth and expiry years come from a fixed anchor, not the clock: a dataset
     is a regression baseline, and reading the current year would silently
     change every identity the moment the calendar rolls over. */
  const now = REFERENCE_YEAR;
  /* A second given name roughly one time in four — the '<<'/'<' name split is
     part of what the benchmark checks. */
  const given = pick(rng, sex === "M" ? GIVEN_M : GIVEN_F)
    + (rng() < 0.25 ? ` ${pick(rng, sex === "M" ? GIVEN_M : GIVEN_F)}` : "");
  return {
    docKind,
    documentType: docKind === "visa" ? "V" : (docKind === "passport" ? "P" : "ID"),
    countryCode: pick(rng, COUNTRIES),
    surname: pick(rng, SURNAMES),
    givenNames: given,
    documentNumber: randomDocumentNumber(rng, used),
    nationality: pick(rng, COUNTRIES),
    birthDate: randomDate(rng, now - 80, now - 18),
    sex,
    expiryDate: randomDate(rng, now - 1, now + 10),
    optionalData: "",
    visaFormat: null
  };
}

/* Where each format prints its check digits on the data line. Every format this
   engine emits puts the document-number, birth-date and expiry-date digits at
   the same offsets; only the composite digit moves, and the visa formats have
   none. Reading the positions instead of recomputing them keeps the annotation
   tied to the pixels: a digit that disagrees with the printed line would score
   a correct read as a miss. */
const CHECK_DIGIT_POSITIONS = {
  documentNumber: 9,
  birthDate: 19,
  expiryDate: 27
};
const COMPOSITE_POSITION = { TD3: 43, TD2: 35 };

function buildMrz(record) {
  const Ctor = record.docKind === "passport" ? TD3CodeGenerator
    : record.docKind === "idcard" ? TD2CodeGenerator
      : record.visaFormat === "MRVA" ? MRVACodeGenerator
        : MRVBCodeGenerator;
  const lines = new Ctor(record.documentType, record.countryCode,
    record.surname, record.givenNames, record.documentNumber,
    record.nationality, record.birthDate, record.sex,
    record.expiryDate, record.optionalData).generate().split("\n");

  const formatName = record.docKind === "passport" ? "TD3"
    : record.docKind === "idcard" ? "TD2"
      : record.visaFormat;

  const dataLine = lines[1] || "";
  const digits = {
    documentNumber: dataLine[CHECK_DIGIT_POSITIONS.documentNumber] ?? null,
    birthDate: dataLine[CHECK_DIGIT_POSITIONS.birthDate] ?? null,
    expiryDate: dataLine[CHECK_DIGIT_POSITIONS.expiryDate] ?? null,
    composite: COMPOSITE_POSITION[formatName] === undefined
      ? null
      : (dataLine[COMPOSITE_POSITION[formatName]] ?? null)
  };

  /* What the benchmark compares against — the values a correct parse must
     produce. Dates are YYMMDD exactly as encoded; the century guess is the
     parser's own convention and is not scored. */
  const fields = {
    documentNumber: record.documentNumber,
    surname: record.surname,
    givenNames: record.givenNames,
    nationality: MRZGenerator.normalizeCountryCode(record.nationality),
    birthDate: record.birthDate,
    sex: record.sex,
    expiryDate: record.expiryDate
  };

  return {
    lines,
    formatName,
    mrzText: lines.join("\n"),
    fields,
    checkDigits: digits,
    issuingState: MRZGenerator.normalizeCountryCode(record.countryCode)
  };
}

/* Scene composition: the document renderer fills the whole canvas — the "page"
   IS the document image. */
const PAGE_W = 900;
/* Passports render taller than ID cards and visas. */
const PAGE_H = { passport: 640, idcard: 580, visa: 580 };
/* px of frame left around the MRZ band when the crop comes in close. */
const MRZ_MARGIN = 8;

/* The band the MRZ occupies on the rendered page. The renderer decides the zone
   — it has to, because the character pitch is the font's and only the renderer
   knows it — and reports the glyph extent back. */
function mrzRegion(docKind, lineCount, drawn) {
  const pageH = PAGE_H[docKind] || PAGE_H.idcard;
  if (drawn) {
    return { x: drawn.textX, y: drawn.textY, w: drawn.textW, h: drawn.textH, pageH };
  }
  const margin = 40;
  const x = margin + 50;
  const h = lineCount * 30 + 50;
  const y = pageH - margin - h;
  return { x, y: y + 5, w: PAGE_W - x * 2, h: h - 15, pageH };
}

function regionCorners(region) {
  return [
    [region.x, region.y],
    [region.x + region.w, region.y],
    [region.x + region.w, region.y + region.h],
    [region.x, region.y + region.h]
  ];
}

/* The left edge of a `window`-sized crop that must contain [contentMin,
   contentMin+contentLen] grown by the margin, and should stay inside
   [frameMin, frameMin+frameLen]. Containing the content wins. */
function pickWindowOrigin(rng, contentMin, contentLen, frameMin, frameLen, windowSize) {
  let lo = Math.max(frameMin, contentMin + contentLen + MRZ_MARGIN - windowSize);
  let hi = Math.min(frameMin + frameLen - windowSize, contentMin - MRZ_MARGIN);
  if (lo > hi) {
    /* The window cannot both stay in the frame and keep the margin — the margin
       loses, the content does not. */
    lo = contentMin + contentLen + MRZ_MARGIN - windowSize;
    hi = contentMin - MRZ_MARGIN;
    if (lo > hi) return contentMin + contentLen / 2 - windowSize / 2;
  }
  return lo + rng() * (hi - lo);
}

async function renderPage(record, mrz) {
  const canvas = await createCanvas(PAGE_W, PAGE_H[record.docKind] || PAGE_H.idcard);
  const layout = renderDocument(canvas, {
    docType: record.docKind === "passport" ? "Passport(TD3)"
      : record.docKind === "idcard" ? "ID Card(TD2)" : "Visa(A)",
    countryCode: record.countryCode,
    surname: record.surname,
    givenNames: record.givenNames,
    docNumber: record.documentNumber,
    birthDate: record.birthDate,
    expiryDate: record.expiryDate,
    sex: record.sex,
    nationality: record.nationality,
    mrzText: mrz.mrzText
  });
  canvas.mrz = layout && layout.mrz;
  return canvas;
}

/* One sample: identity -> document -> degradations -> ground truth. */
async function renderSample(options) {
  const { spec, index, baseSeed, used } = options;
  const rng = makeRng(sampleSeed(baseSeed, index));

  const values = drawValues(DEGRADATIONS, spec.degradations, rng, {
    useDifficulty: !!spec.difficulty,
    randRange
  });

  /* ---- the document -------------------------------------------- */
  const docKind = spec.docType === "mixed" ? pick(rng, DOC_KINDS) : spec.docType;
  const record = randomRecord(rng, docKind, used);
  if (docKind === "visa") record.visaFormat = rng() < 0.5 ? "MRVA" : "MRVB";
  const mrz = buildMrz(record);
  const scene = await renderPage(record, mrz);
  const region = mrzRegion(record.docKind, mrz.lines.length, scene.mrz);
  const pageH = region.pageH;

  /* ---- optical ------------------------------------------------- */
  let inverted = false;
  if (values.invert !== null && rng() < values.invert) {
    applyInvert(scene);
    inverted = true;
  }
  applyLighting(scene, spanFor(values, "light", 0), rng);
  applyGlare(scene, spanFor(values, "glare", 0), rng);
  applyContrast(scene, spanFor(values, "contrast", 1));

  /* ---- geometry ------------------------------------------------ */
  const rotateDeg = spanFor(values, "rotate", 0);
  const persp = spanFor(values, "persp", 0);
  const crop = spanFor(values, "crop", 1);
  const cropRequested = crop;
  const radians = (rotateDeg * Math.PI) / 180;

  const amp = persp * 0.15 * Math.min(PAGE_W, pageH);
  const corners = [[0, 0], [PAGE_W, 0], [PAGE_W, pageH], [0, pageH]];
  const distorted = corners.map((corner) => [
    corner[0] + (rng() * 2 - 1) * amp,
    corner[1] + (rng() * 2 - 1) * amp
  ]);
  const perspective = persp > 0 ? solveQuad(corners, distorted) : [1, 0, 0, 0, 1, 0, 0, 0, 1];

  const rotatedW = Math.abs(PAGE_W * Math.cos(radians)) + Math.abs(pageH * Math.sin(radians));
  const rotatedH = Math.abs(PAGE_W * Math.sin(radians)) + Math.abs(pageH * Math.cos(radians));
  let cropW = Math.max(64, Math.round(rotatedW * crop));
  let cropH = Math.max(64, Math.round(rotatedH * crop));

  /* page -> perspective -> rotation about the page centre. */
  const pivot = [PAGE_W / 2, pageH / 2];
  const spun = multiplyH(rotationAbout(radians, pivot[0], pivot[1], 0, 0), perspective);

  /* Where the MRZ band lands in the final frame, perspective included. The crop
     must keep all of it: a cut MRZ is undecodable by any reader, so counting one
     as a miss measures nothing. */
  const mrzBox = boundingBox(regionCorners(region).map((p) => applyH(spun, p[0], p[1])));

  if (cropW < mrzBox.w + MRZ_MARGIN * 2 || cropH < mrzBox.h + MRZ_MARGIN * 2) {
    cropW = Math.min(Math.max(cropW, Math.ceil(mrzBox.w) + MRZ_MARGIN * 2), Math.round(rotatedW));
    cropH = Math.min(Math.max(cropH, Math.ceil(mrzBox.h) + MRZ_MARGIN * 2), Math.round(rotatedH));
    values.crop = Math.round(Math.min(cropW / rotatedW, cropH / rotatedH) * 1000) / 1000;
  }

  /* The crop window, in turned-page coordinates. It must contain the whole MRZ
     band plus its margin, and it should stay inside the turned frame — in that
     order. The origin is drawn from the feasible range, so placement is
     reproducible. */
  const frameBox = boundingBox(corners.map((p) => applyH(spun, p[0], p[1])));
  const originX = pickWindowOrigin(rng, mrzBox.x, mrzBox.w, frameBox.x, frameBox.w, cropW);
  const originY = pickWindowOrigin(rng, mrzBox.y, mrzBox.h, frameBox.y, frameBox.h, cropH);

  /* page -> perspective -> rotation -> shift the window to the origin */
  const affine = multiplyH([1, 0, -originX, 0, 1, -originY, 0, 0, 1], spun);
  const matrix = multiplyH(affine, perspective);

  /* The warp samples backwards: destination -> affine -> perspective. */
  const inverse = multiplyH(solveQuad(distorted, corners), affineInverse(affine));

  const docQuad = corners.map((p) => applyH(matrix, p[0], p[1]));
  const mrzQuad = regionCorners(region).map((p) => applyH(matrix, p[0], p[1]));

  const warped = await warpPerspective(scene, cropW, cropH, inverse, { fill: "background" });

  /* ---- sensor -------------------------------------------------- */
  applyBlur(warped, spanFor(values, "blur", 0));
  const motion = spanFor(values, "motion", 0);
  const output = motion >= 1 ? await applyMotionBlur(warped, motion, rng() * Math.PI * 2) : warped;
  applyNoise(output, spanFor(values, "noise", 0), rng);

  const jpegged = await applyJpeg(output, spanFor(values, "jpeg", 1));
  const finalCanvas = await applyScale(jpegged, spanFor(values, "scale", 1));
  /* Crop and perspective do not resample, so the output scale is the only thing
     that changes what a pixel is worth in the exported image — and the points
     travel with it. */
  const pointsScale = finalCanvas.width / jpegged.width;
  const scaled = (quad) => quad.map((p) => [
    Math.round(p[0] * pointsScale * 10) / 10,
    Math.round(p[1] * pointsScale * 10) / 10
  ]);

  return {
    index,
    canvas: finalCanvas,
    record,
    mrz,
    applied: values,
    cropRequested,
    inverted,
    docQuad: scaled(docQuad),
    mrzQuad: scaled(mrzQuad)
  };
}

function fileName(baseSeed, index) {
  return `mrz-stress-${baseSeed.toString(16)}-${pad(index + 1, 3)}.png`;
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

/* The conditions that actually shaped one image. Values sitting at the undamaged
   end of their range are not conditions — they are the absence of one. */
function describeSample(sample, ranges) {
  const out = describeApplied(sample, DEGRADATIONS, ranges, { neutralTolerance: NEUTRAL_TOLERANCE });
  const ordered = { inverted: !!sample.inverted };
  for (const [key, value] of Object.entries(out)) ordered[key] = value;
  if (sample.cropRequested !== undefined && sample.cropRequested < sample.applied.crop) {
    ordered.crop_requested = round2(sample.cropRequested);
  }
  if (sample.applied.difficulty !== undefined && sample.applied.difficulty < 0.999) {
    ordered.difficulty = round2(sample.applied.difficulty);
  }
  return ordered;
}

function buildAnnotation(spec, baseSeed, samples) {
  const images = samples.map((sample) => ({
    file: sample.name,
    width: sample.width,
    height: sample.height,
    degradations: describeSample(sample, spec.degradations),
    mrz: {
      format: sample.mrz.formatName,
      issuingState: sample.mrz.issuingState,
      text: sample.mrz.mrzText,
      fields: sample.mrz.fields,
      checkDigits: sample.mrz.checkDigits,
      points: sample.mrzQuad
    },
    document: { points: sample.docQuad }
  }));
  return {
    format: "mrz-benchmark/1.0",
    dataset: "Dynamsoft MRZ stress test",
    generated: new Date().toISOString(),
    total_images: images.length,
    generator: {
      tool: "simple-dynamsoft-mcp",
      seed: spec.seed,
      seed_hash: baseSeed,
      samples_requested: spec.samples,
      doc_type: spec.docType,
      preset: spec.preset,
      difficulty_factor: spec.difficulty,
      notes: "Deterministic: the same seed reproduces the same identities, document types and "
        + "degradation values. Degradation values are per image and list only what was actually "
        + "applied, most severe first — a value at the undamaged end of its range is omitted rather "
        + "than written as a zero. mrz.points and document.points are the quads in the exported "
        + "image, in pixels. Dates are YYMMDD as encoded in the MRZ."
        + (spec.difficulty ? " A difficulty factor scales every range from its undamaged end once "
          + "per image, so the set spans easy to hard." : "")
    },
    images
  };
}

/* Render `samples` images and keep the ground truth for each. Document numbers
   are unique across the whole dataset, so every expected value appears exactly
   once and a miss can only mean one document. */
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

export { DEGRADATIONS, normalizeSpec, buildMrz, randomRecord };
