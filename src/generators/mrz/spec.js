// Degradation table, presets and spec normalisation for the MRZ engine.

export const MAX_SAMPLES = 100;
export const NEUTRAL_TOLERANCE = 0.02; // below 2% of a range, a degradation is absent

export const DOC_KINDS = ["passport", "idcard", "visa"];

/* `invert` is a *rate* (the sample is inverted with that chance); the rest are
   values. Every entry draws one value per sample from its [min, max] range, in
   table order, so the draw sequence — and therefore the reproduction — is
   stable. */
export const DEGRADATIONS = [
  {
    id: "rotate", label: "Rotation", unit: "°", min: -15, max: 15, step: 1,
    worse: "symmetric",
    hint: "Clockwise rotation of the whole frame — the camera was tilted."
  },
  {
    id: "persp", label: "Perspective", unit: "strength", min: 0, max: 0.3, step: 0.01,
    worse: "low",
    hint: "Corner displacement as a fraction of the frame, i.e. photographing a document at an angle."
  },
  {
    id: "crop", label: "Frame kept", unit: "× frame", min: 0.4, max: 1, step: 0.01,
    worse: "high",
    hint: "How much of the frame survives. The crop trims the border the scene leaves around the "
      + "document and always stops before the MRZ band — a cut MRZ cannot be parsed by anything, "
      + "so it would only ever be a guaranteed miss."
  },
  {
    id: "blur", label: "Blur", unit: "px", min: 0, max: 3, step: 0.1,
    worse: "low",
    hint: "Gaussian-ish blur radius (three box passes)."
  },
  {
    id: "motion", label: "Motion blur", unit: "px", min: 0, max: 20, step: 1,
    worse: "low",
    hint: "Streak length; the direction is drawn from the seed."
  },
  {
    id: "contrast", label: "Contrast", unit: "factor", min: 0.3, max: 1, step: 0.01,
    worse: "high",
    hint: "Linear contrast around mid grey. 1 leaves the image untouched, the lower end is a "
      + "washed-out capture."
  },
  {
    id: "jpeg", label: "JPEG quality", unit: "0-1", min: 0.15, max: 1, step: 0.01,
    worse: "high",
    hint: "Re-encoded through a JPEG codec at this quality."
  },
  {
    id: "noise", label: "Noise", unit: "± level", min: 0, max: 28, step: 1,
    worse: "low",
    hint: "Uniform per-pixel noise added to every channel."
  },
  {
    id: "light", label: "Uneven lighting", unit: "0-1", min: 0, max: 0.6, step: 0.01,
    worse: "low",
    hint: "Linear illumination falloff multiplied over the frame; the direction is drawn from the seed."
  },
  {
    id: "glare", label: "Glare", unit: "0-1", min: 0, max: 0.4, step: 0.01,
    worse: "low",
    hint: "A soft specular blob added over a random spot — it can wash out part of a line without "
      + "hiding the whole document."
  },
  {
    id: "invert", label: "Inversion", unit: "chance", min: 0, max: 0.5, step: 0.01,
    worse: "low", rate: true,
    hint: "Probability that the image is inverted (light text on dark). Everything else about the "
      + "image stays the same."
  },
  {
    id: "scale", label: "Output scale", unit: "×", min: 0.4, max: 1, step: 0.01,
    worse: "high",
    hint: "The final resample. Small values shrink the MRZ characters towards the resolution floor "
      + "of the recognizer."
  }
];

export const PRESETS = {
  clean: {
    label: "Clean",
    note: "No degradations at all — the reader sees exactly what the generator drew. A baseline "
      + "for regression runs.",
    difficulty: false,
    values: {}
  },
  easy: {
    label: "Easy",
    note: "Light capture noise: a little rotation, mild blur and JPEG, no glare. A competent reader "
      + "should get everything.",
    difficulty: true,
    values: {
      rotate: [-4, 4], persp: [0, 0.05], crop: [0.8, 1],
      blur: [0, 0.6], motion: [0, 3], contrast: [0.8, 1],
      jpeg: [0.7, 1], noise: [0, 5], light: [0, 0.1],
      glare: [0, 0.05], invert: [0, 0], scale: [0.85, 1]
    }
  },
  hard: {
    label: "Hard",
    note: "The far end: strong perspective, heavy motion blur, aggressive JPEG and uneven lighting "
      + "at once.",
    difficulty: true,
    values: {
      rotate: [-15, 15], persp: [0.05, 0.3], crop: [0.55, 0.9],
      blur: [0.4, 2.4], motion: [4, 20], contrast: [0.35, 0.7],
      jpeg: [0.15, 0.55], noise: [6, 28], light: [0.1, 0.6],
      glare: [0, 0.4], invert: [0, 0.2], scale: [0.4, 0.8]
    }
  },
  mixed: {
    label: "Mixed",
    note: "A varied set: every degradation is available and a per-image difficulty factor scales "
      + "them, so the set runs from nearly clean to thoroughly degraded.",
    difficulty: true,
    values: {
      rotate: [-15, 15], persp: [0, 0.3], crop: [0.5, 1],
      blur: [0, 2.4], motion: [0, 20], contrast: [0.35, 1],
      jpeg: [0.15, 1], noise: [0, 28], light: [0, 0.6],
      glare: [0, 0.4], invert: [0, 0.2], scale: [0.4, 1]
    }
  }
};

export const PRESET_IDS = Object.keys(PRESETS);

function clampInt(value, min, max, fallback) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

export function normalizeSpec(input = {}) {
  const presetId = PRESETS[input.preset] ? input.preset : "mixed";
  const preset = PRESETS[presetId];
  const docType = input.docType && DOC_KINDS.includes(input.docType) ? input.docType : "mixed";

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
    docType,
    preset: presetId,
    difficulty: input.difficulty === undefined ? !!preset.difficulty : !!input.difficulty,
    degradations
  };
}
