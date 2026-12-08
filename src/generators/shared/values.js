// Degradation value drawing, shared by both engines.
//
// A degradation table row describes a [min, max] range and which end of it is
// the undamaged one. Every sample draws one value per row, in table order, so
// the draw sequence — and therefore the reproduction — is stable. Adding a row
// changes the stream: bump the seed rather than expecting the old set back.

export function neutralValue(degradation, range) {
  if (degradation.worse === "high") return range[1];
  if (degradation.worse === "symmetric") return Math.max(range[0], Math.min(range[1], 0));
  return range[0];
}

/* How far a value moved from undamaged, 0..1, measured against the longest arm
   of its range rather than the range width — a two-sided range has no "width"
   the value can be read against, and dividing by it would halve every symmetric
   severity. */
export function severityOf(degradation, range, value) {
  if (!range) return 0;
  const neutral = neutralValue(degradation, range);
  const denominator = Math.max(Math.abs(range[0] - neutral), Math.abs(range[1] - neutral));
  if (denominator <= 0) return 0;
  return Math.abs(value - neutral) / denominator;
}

/* Draws the degradation values for one sample.

   With a difficulty factor, one value is drawn for the whole image and every
   range is interpolated from its undamaged end by that fraction. That is what
   makes a mixed set varied: instead of stacking every degradation at full
   strength (which no real capture does, and which produces images nothing can
   read), each image gets a coherent amount of damage.

   Rows flagged `scope: "symbol"` are skipped here: their range applies to each
   symbol separately, so they are drawn per symbol by the caller. */
export function drawValues(degradations, ranges, rng, { useDifficulty = false, strength = 1, randRange }) {
  const applied = {};
  const difficulty = (useDifficulty ? rng() : 1) * strength;
  for (const degradation of degradations) {
    const range = ranges[degradation.id];
    if (!range || degradation.scope === "symbol") {
      applied[degradation.id] = null;
      continue;
    }
    const draw = randRange(rng, range[0], range[1]);
    const neutral = neutralValue(degradation, range);
    let value = neutral + (draw - neutral) * difficulty;
    if (degradation.integer) value = Math.round(value);
    applied[degradation.id] = Math.max(degradation.min, Math.min(degradation.max, value));
  }
  applied.difficulty = difficulty;
  return applied;
}

export function spanFor(values, id, fallback) {
  const v = values[id];
  return v === null || v === undefined ? fallback : v;
}

/* Values sitting at the undamaged end of their range are not conditions — they
   are the absence of one — and listing them spends a table row saying nothing.
   What survives is ordered by how far it moved from undamaged, so a reader that
   truncates the line keeps the part that can explain a miss. */
export function describeApplied(sample, degradations, ranges, { neutralTolerance = 0, neutralValues = {} } = {}) {
  const out = {};
  const entries = [];

  for (const degradation of degradations) {
    const value = sample.applied[degradation.id];
    if (value === null || value === undefined) continue;
    const range = ranges && ranges[degradation.id];
    const neutral = Object.hasOwn(neutralValues, degradation.id) ? neutralValues[degradation.id] : 0;
    if (Math.round(value * 100) / 100 === neutral) continue;
    const severity = severityOf(degradation, range, value);
    if (neutralTolerance && range && severity <= neutralTolerance) continue;
    entries.push({ id: degradation.id, value: Math.round(value * 100) / 100, severity });
  }

  entries.sort((a, b) => b.severity - a.severity);
  for (const entry of entries) out[entry.id] = entry.value;
  return out;
}
