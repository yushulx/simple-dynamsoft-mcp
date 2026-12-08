// Degradation table, presets and spec normalisation for the barcode engine.

import { SYMBOLOGY_IDS, symbologiesAccepting } from "./symbologies.js";

export const MAX_SAMPLES = 60;
export const MAX_SYMBOLS = 16;
export const MAX_PAGE_SIDE = 2200; // the pre-crop frame is capped here
export const MIN_FRAME = 1.05; // below this the cells stop containing their symbol
export const QUIET_ZONE_MODULES = 4; // bwip-js padding, per the standards
export const PAGE_MARGIN_MODULES = 8;

/* Every entry draws one value per sample from its [min, max] range, in table
   order, so the draw sequence — and therefore the reproduction — is stable.
   Adding an entry changes the stream: bump a seed, don't expect the old dataset
   back. */
export const DEGRADATIONS = [
  {
    id: "module", label: "Module size", unit: "px/module", min: 2, max: 6, step: 1,
    worse: "high", integer: true,
    hint: "Encoder scale in pixels per module, before the capture effects."
  },
  {
    id: "frame", label: "Frame padding", unit: "× symbol", min: 1.2, max: 4, step: 0.1,
    worse: "low",
    hint: "The symbol occupies 1/frame of its cell, so a larger value puts a smaller barcode "
      + "in a larger frame — the harder end is the larger one."
  },
  {
    id: "rotate", label: "Rotation", unit: "°", min: -25, max: 25, step: 1,
    worse: "symmetric",
    hint: "Clockwise rotation of the whole frame — the camera was tilted."
  },
  {
    id: "tilt", label: "Symbol tilt", unit: "°", min: -180, max: 180, step: 1,
    worse: "symmetric", scope: "symbol",
    hint: "How far each symbol is rotated on its own, independently of the others and of the "
      + "frame. Separate from Frame rotation on purpose: a tilted camera turns everything "
      + "together, while codes affixed to a sheet by hand sit at their own angles."
  },
  {
    id: "persp", label: "Perspective", unit: "strength", min: 0, max: 0.18, step: 0.01,
    worse: "low",
    hint: "Corner displacement as a fraction of the frame, i.e. photographing a label at an angle."
  },
  {
    id: "crop", label: "Frame kept", unit: "× frame", min: 0.4, max: 1, step: 0.01,
    worse: "high",
    hint: "How much of the frame survives — it trims the empty border the scene leaves around "
      + "its symbols. The frame never cuts into a symbol: a cut barcode cannot be read by "
      + "anything, so it could only ever be a guaranteed miss."
  },
  {
    id: "blur", label: "Blur", unit: "px", min: 0, max: 3, step: 0.1,
    worse: "low",
    hint: "Gaussian-ish blur radius (three box passes)."
  },
  {
    id: "motion", label: "Motion blur", unit: "px", min: 0, max: 12, step: 1,
    worse: "low",
    hint: "Streak length; the direction is drawn from the seed."
  },
  {
    id: "contrast", label: "Contrast", unit: "factor", min: 0.48, max: 1, step: 0.01,
    worse: "high",
    hint: "Contrast multiplier around mid grey. 1 leaves the image alone; a low value lifts the "
      + "black level (a faded print or a low-contrast capture)."
  },
  {
    id: "jpeg", label: "JPEG quality", unit: "quality", min: 0.38, max: 1, step: 0.05,
    worse: "high",
    hint: "The image is re-encoded as JPEG at this quality and decoded again, so the block "
      + "artifacts are in the pixels, not just in the file."
  },
  {
    id: "noise", label: "Noise", unit: "σ", min: 0, max: 30, step: 1,
    worse: "low",
    hint: "Uniform sensor noise added to every channel."
  },
  {
    id: "light", label: "Uneven lighting", unit: "strength", min: 0, max: 0.7, step: 0.01,
    worse: "low",
    hint: "Linear illumination falloff across the frame, at a random angle."
  },
  {
    id: "glare", label: "Glare", unit: "strength", min: 0, max: 0.6, step: 0.01,
    worse: "low",
    hint: "A specular highlight that washes out part of the frame."
  },
  {
    id: "occlusion", label: "Partial occlusion", unit: "fraction", min: 0, max: 0.16, step: 0.01,
    worse: "low",
    hint: "Maximum fraction of the symbol covered by a small patch. QR finder patterns and the "
      + "quiet zone are preserved."
  },
  {
    id: "scale", label: "Output scale", unit: "factor", min: 0.5, max: 1, step: 0.05,
    worse: "high",
    hint: "Final resampling of the whole frame. This is the only step that reduces resolution "
      + "globally. Fine symbol detail limits the amount of downscaling."
  }
];

/* The value at which a row leaves the image untouched, used to decide whether a
   condition is worth reporting. */
export const NEUTRAL_VALUES = { crop: 1, contrast: 1, jpeg: 1, scale: 1 };

/* Presets fill the range table. A row absent from `values` is turned off. */
export const PRESETS = {
  clean: {
    label: "Clean",
    note: "No degradation — the control group. Everything here should decode, and every symbol "
      + "sits upright, so this is also the reference for what a clean read looks like.",
    symbols: 1,
    values: {
      module: [3, 3], frame: [1.6, 1.6], contrast: [1, 1], crop: [1, 1], scale: [1, 1]
    }
  },
  easy: {
    label: "Easy",
    note: "A well-lit handheld shot: a little blur, a little rotation, mild JPEG.",
    symbols: 2,
    difficulty: true,
    values: {
      module: [3, 4], frame: [1.4, 2.2], rotate: [-6, 6], tilt: [-10, 10], persp: [0, 0.06],
      crop: [0.9, 1], blur: [0, 0.8], motion: [0, 6], contrast: [0.8, 1],
      jpeg: [0.8, 1], noise: [0, 6], light: [0, 0.15], scale: [1, 1]
    }
  },
  medium: {
    label: "Medium",
    note: "A phone photo of a label in a room: rotation, some glare, visible noise, and codes "
      + "that are not all parallel.",
    symbols: 4,
    difficulty: true,
    values: {
      module: [2, 3], frame: [1.4, 2.8], rotate: [-14, 14], tilt: [-35, 35], persp: [0, 0.16],
      crop: [0.8, 1], blur: [0, 1.6], motion: [0, 12], contrast: [0.6, 0.9],
      jpeg: [0.5, 0.85], noise: [0, 14], light: [0, 0.3], glare: [0, 0.15], occlusion: [0, 0.06],
      scale: [0.6, 1]
    }
  },
  hard: {
    label: "Hard",
    note: "Small symbols, motion blur and JPEG artifacts in an angled capture, with independently "
      + "rotated labels.",
    symbols: 6,
    difficulty: true,
    values: {
      module: [2, 3], frame: [1.3, 3.5], rotate: [-25, 25], tilt: [-90, 90], persp: [0.04, 0.18],
      crop: [0.6, 0.95], blur: [0.4, 2.6], motion: [2, 10], contrast: [0.48, 0.8],
      jpeg: [0.38, 0.72], noise: [6, 26], light: [0.1, 0.6], glare: [0, 0.35], occlusion: [0, 0.14],
      scale: [0.55, 0.95]
    }
  },
  mixed: {
    label: "Mixed",
    note: "A varied set: every degradation is available, each symbol is tilted on its own, and a "
      + "per-image difficulty factor scales them, so the set runs from nearly clean to "
      + "thoroughly degraded.",
    symbols: 4,
    difficulty: true,
    values: {
      module: [2, 5], frame: [1.2, 4], rotate: [-25, 25], tilt: [-90, 90], persp: [0, 0.18],
      crop: [0.5, 1], blur: [0, 2.6], motion: [0, 10], contrast: [0.48, 1],
      jpeg: [0.38, 1], noise: [0, 26], light: [0, 0.6], glare: [0, 0.35], occlusion: [0, 0.14],
      scale: [0.55, 1]
    }
  }
};

export const PRESET_IDS = Object.keys(PRESETS);

function clampInt(value, min, max, fallback) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

/* Resolve a caller request into the shape the renderer consumes.

   `degradations` may be a preset id, or an explicit range table that overrides
   the preset row by row. A pinned payload narrows the symbology pool to the
   symbologies that can actually carry it. */
export function normalizeSpec(input = {}) {
  const payload = input.payload === undefined || input.payload === null ? "" : String(input.payload).trim();
  const presetId = PRESETS[input.preset] ? input.preset : "mixed";
  const preset = PRESETS[presetId];

  const requested = Array.isArray(input.symbologies) && input.symbologies.length
    ? input.symbologies.filter((id) => SYMBOLOGY_IDS.includes(id))
    : null;
  const symbology = input.symbology && input.symbology !== "mixed" && SYMBOLOGY_IDS.includes(input.symbology)
    ? input.symbology
    : "mixed";

  let pool = symbology === "mixed" ? SYMBOLOGY_IDS.slice() : [symbology];
  if (requested) {
    const narrowed = pool.filter((id) => requested.includes(id));
    if (narrowed.length) pool = narrowed;
  }
  if (payload) {
    const acceptable = symbologiesAccepting(payload);
    const narrowed = pool.filter((id) => acceptable.includes(id));
    if (!narrowed.length) {
      throw new Error(
        `Payload "${payload}" cannot be encoded as ${pool.join(", ")}. `
        + `Symbologies that accept it: ${acceptable.join(", ") || "none"}.`
      );
    }
    pool = narrowed;
  }

  const degradations = { ...preset.values, ...(input.degradations || {}) };
  for (const degradation of DEGRADATIONS) {
    const range = degradations[degradation.id];
    if (!range) continue;
    if (!Array.isArray(range) || range.length !== 2 || !range.every((v) => Number.isFinite(v))) {
      throw new Error(`Degradation "${degradation.id}" needs a [min, max] range.`);
    }
  }

  return {
    seed: input.seed === undefined || input.seed === null ? "codepool" : String(input.seed),
    samples: clampInt(input.samples, 1, MAX_SAMPLES, 1),
    symbols: clampInt(input.symbols, 1, MAX_SYMBOLS, preset.symbols ?? 1),
    symbology,
    payload,
    pool,
    preset: presetId,
    difficulty: input.difficulty === undefined ? !!preset.difficulty : !!input.difficulty,
    degradations
  };
}
