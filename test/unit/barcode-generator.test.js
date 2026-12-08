import assert from "node:assert/strict";
import test from "node:test";

import { generateDataset } from "../../src/generators/barcode/engine.js";
import {
  FACTS, SYMBOLOGY_IDS, ean13CheckDigit, expectedValue, isMatrixCode,
  makePayload, msiCheckDigit, symbologiesAccepting
} from "../../src/generators/barcode/symbologies.js";
import { DEGRADATIONS, PRESET_IDS, normalizeSpec } from "../../src/generators/barcode/spec.js";
import { makeRng } from "../../src/generators/shared/rng.js";
import { CanvasUnavailableError } from "../../src/generators/shared/canvas.js";

/* Rendering needs the optional native canvas backend. On a platform without a
   prebuilt binary these tests skip instead of failing the suite: the engine is
   still covered by the spec and oracle tests below. */
async function withDataset(t, input) {
  try {
    return await generateDataset(input);
  } catch (error) {
    if (error instanceof CanvasUnavailableError) {
      t.skip("native canvas backend unavailable on this platform");
      return null;
    }
    throw error;
  }
}

test("every symbology declares a format, a payload rule and a readable hint", () => {
  for (const id of SYMBOLOGY_IDS) {
    const fact = FACTS[id];
    assert.ok(fact, `missing facts for ${id}`);
    assert.equal(typeof fact.format, "string");
    assert.equal(typeof fact.accepts, "function");
    assert.equal(typeof fact.hint, "string", `${id} needs a hint for describe_test_image_generators`);
    assert.ok(fact.hint.length > 0);
  }
});

test("the first six symbologies are the matrix codes", () => {
  assert.equal(isMatrixCode("qrcode"), true);
  assert.equal(isMatrixCode("dotcode"), true);
  assert.equal(isMatrixCode("ean13"), false);
  assert.equal(isMatrixCode("rationalizedCodabar"), false);
});

test("ean13CheckDigit follows the 1-3 weighting", () => {
  assert.equal(ean13CheckDigit("400638133393"), "1");
  assert.equal(ean13CheckDigit("000000000000"), "0");
  // A payload that already carries its check digit must not gain a second one.
  assert.equal(expectedValue("ean13", "4006381333931"), "4006381333931");
  assert.equal(expectedValue("ean13", "400638133393"), "4006381333931");
});

test("msiCheckDigit is Mod-10 over the payload", () => {
  // Rightmost payload digit is doubled: 4*2 + 3 + 2*2 + 1 = 16 -> check digit 4.
  assert.equal(msiCheckDigit("1234"), "4");
  assert.equal(expectedValue("msi", "1234"), "12344");
});

test("the oracle returns what a decoder returns, not what was typed", () => {
  // Odd-length ITF gains a leading zero.
  assert.equal(expectedValue("interleaved2of5", "12345"), "012345");
  assert.equal(expectedValue("interleaved2of5", "123456"), "123456");
  // Codabar loses its start and stop characters.
  assert.equal(expectedValue("rationalizedCodabar", "A1234567890B"), "1234567890");
  // Symbologies with no correction return the payload unchanged.
  assert.equal(expectedValue("qrcode", "DS-0001-1234"), "DS-0001-1234");
  assert.equal(expectedValue("nope", "x"), "x");
});

test("payload validators accept and reject the documented shapes", () => {
  assert.equal(FACTS.maxicode.accepts("a".repeat(93)), true);
  assert.equal(FACTS.maxicode.accepts("a".repeat(94)), false);
  assert.equal(FACTS.ean13.accepts("400638133393"), true);
  assert.equal(FACTS.ean13.accepts("4006381333931"), true);
  assert.equal(FACTS.ean13.accepts("4006381333932"), false, "wrong check digit");
  assert.equal(FACTS.code39.accepts("DS-0001"), true);
  assert.equal(FACTS.code39.accepts("ds-0001"), false, "Code 39 is uppercase only");
  assert.equal(FACTS.pharmacode.accepts("2"), false);
  assert.equal(FACTS.pharmacode.accepts("3"), true);
  assert.equal(FACTS.rationalizedCodabar.accepts("A123B"), true);
  assert.equal(FACTS.rationalizedCodabar.accepts("123"), false, "Codabar needs start/stop");
});

test("symbologiesAccepting narrows a pinned payload to what can carry it", () => {
  assert.deepEqual(symbologiesAccepting(""), SYMBOLOGY_IDS);
  const numeric = symbologiesAccepting("123456789012");
  assert.ok(numeric.includes("ean13"));
  assert.ok(numeric.includes("code128"));
  assert.ok(numeric.includes("code39"), "Code 39 carries digits");
  assert.equal(numeric.includes("pharmacode"), false, "123456789012 is above the Pharmacode range");
  assert.equal(numeric.includes("rationalizedCodabar"), false, "no start/stop characters");

  const mixedCase = symbologiesAccepting("lower case");
  assert.ok(mixedCase.includes("qrcode"));
  assert.ok(mixedCase.includes("code128"));
  assert.equal(mixedCase.includes("code39"), false, "Code 39 has no lowercase");
  assert.equal(mixedCase.includes("ean13"), false);
  assert.equal(mixedCase.includes("interleaved2of5"), false);
});

test("makePayload produces payloads each symbology accepts", () => {
  const rng = makeRng(42);
  const used = {};
  for (const id of SYMBOLOGY_IDS) {
    const payload = makePayload(id, rng, 1, used);
    assert.ok(FACTS[id].accepts(payload), `${id} cannot encode its own payload: ${payload}`);
    assert.equal(used[payload], undefined, "payloads are unique per dataset");
    used[payload] = true;
  }
});

test("normalizeSpec defaults to a mixed preset with one sample", () => {
  const spec = normalizeSpec({});
  assert.equal(spec.preset, "mixed");
  assert.equal(spec.seed, "codepool");
  assert.equal(spec.samples, 1);
  assert.equal(spec.symbology, "mixed");
  assert.deepEqual(spec.pool, SYMBOLOGY_IDS);
  assert.equal(spec.payload, "");
});

test("normalizeSpec clamps samples and symbols to the engine limits", () => {
  assert.equal(normalizeSpec({ samples: 9999 }).samples, 60);
  assert.equal(normalizeSpec({ samples: 0 }).samples, 1);
  assert.equal(normalizeSpec({ samples: "abc" }).samples, 1);
  assert.equal(normalizeSpec({ symbols: 99 }).symbols, 16);
  assert.equal(normalizeSpec({ preset: "clean" }).symbols, 1, "the clean preset is one symbol per image");
  assert.equal(normalizeSpec({ preset: "hard" }).symbols > 1, true);
});

test("normalizeSpec narrows the pool for a pinned payload and throws when nothing can carry it", () => {
  const spec = normalizeSpec({ payload: "400638133393" });
  assert.ok(spec.pool.includes("ean13"));
  assert.equal(spec.pool.includes("rationalizedCodabar"), false);
  assert.throws(() => normalizeSpec({ symbology: "ean13", payload: "abc" }), /cannot be encoded/);
  assert.throws(() => normalizeSpec({ symbology: "code39", payload: "lower case" }), /cannot be encoded/);
});

test("normalizeSpec rejects a malformed degradation range", () => {
  assert.throws(() => normalizeSpec({ degradations: { blur: [0] } }), /needs a \[min, max\] range/);
  assert.throws(() => normalizeSpec({ degradations: { blur: [0, "x"] } }), /needs a \[min, max\] range/);
  const overridden = normalizeSpec({ degradations: { blur: [0, 1] } });
  assert.deepEqual(overridden.degradations.blur, [0, 1]);
});

test("every degradation row is documented and every preset value is a valid range", () => {
  const rowIds = new Set();
  for (const degradation of DEGRADATIONS) {
    assert.equal(typeof degradation.id, "string");
    assert.equal(typeof degradation.label, "string");
    assert.equal(typeof degradation.hint, "string");
    assert.ok(degradation.min <= degradation.max, `${degradation.id} range is inverted`);
    rowIds.add(degradation.id);
  }

  /* A preset may leave a row out — that turns the row off — but a row it does
     set has to be a real row with a range inside the row's own limits. */
  for (const id of PRESET_IDS) {
    const values = normalizeSpec({ preset: id }).degradations;
    for (const [rowId, range] of Object.entries(values)) {
      const row = DEGRADATIONS.find((entry) => entry.id === rowId);
      assert.ok(row, `${id} preset sets unknown row ${rowId}`);
      assert.equal(range.length, 2, `${id}.${rowId} needs [min, max]`);
      assert.ok(range[0] <= range[1], `${id}.${rowId} range is inverted`);
      assert.ok(range[0] >= row.min && range[1] <= row.max, `${id}.${rowId} exceeds the row limits`);
    }
  }
  assert.ok(rowIds.has("blur") && rowIds.has("occlusion"));
});

test("the clean preset applies no capture degradation", async (t) => {
  const dataset = await withDataset(t, { preset: "clean", samples: 1, symbology: "qrcode" });
  if (!dataset) return;
  const [image] = dataset.annotation.images;
  /* module and frame are render settings, not damage: they describe the symbol
     size and padding, so they are always reported. Everything else must be
     absent — this is the control group every other preset is read against. */
  assert.deepEqual(Object.keys(image.degradations).sort(), ["frame", "module"]);
  assert.equal(image.degradations.difficulty, undefined);
});

test("a generated dataset carries barcode-benchmark/1.0 ground truth", async (t) => {
  const dataset = await withDataset(t, { preset: "easy", samples: 2, symbols: 2, seed: "unit-test" });
  if (!dataset) return;

  const { annotation, samples } = dataset;
  assert.equal(annotation.format, "barcode-benchmark/1.0");
  assert.equal(annotation.generator.tool, "simple-dynamsoft-mcp");
  assert.equal(annotation.generator.seed, "unit-test");
  assert.equal(annotation.total_images, 2);
  assert.equal(annotation.total_barcodes, 4);
  assert.equal(samples.length, 2);
  assert.equal(samples[0].png.length > 0, true);

  for (const image of annotation.images) {
    assert.equal(image.barcodes.length, 2);
    for (const barcode of image.barcodes) {
      assert.equal(typeof barcode.text, "string");
      assert.ok(barcode.text.length > 0);
      assert.equal(typeof barcode.format, "string");
      assert.equal(barcode.points.length, 4, "four corners in image pixels");
      for (const point of barcode.points) {
        assert.equal(point.length, 2);
        assert.ok(Number.isFinite(point[0]) && Number.isFinite(point[1]));
      }
      assert.ok(barcode.occluded_fraction >= 0 && barcode.occluded_fraction <= 1);
    }
  }
});

test("the same seed reproduces the same test cases", async (t) => {
  const first = await withDataset(t, { preset: "medium", samples: 2, seed: "replay" });
  const second = await withDataset(t, { preset: "medium", samples: 2, seed: "replay" });
  if (!first || !second) return;

  assert.deepEqual(
    first.annotation.images.map((image) => image.barcodes.map((barcode) => [barcode.text, barcode.format, barcode.points])),
    second.annotation.images.map((image) => image.barcodes.map((barcode) => [barcode.text, barcode.format, barcode.points]))
  );
  assert.deepEqual(
    first.annotation.images.map((image) => image.degradations),
    second.annotation.images.map((image) => image.degradations)
  );

  const other = await withDataset(t, { preset: "medium", samples: 2, seed: "replay-2" });
  if (!other) return;
  assert.notDeepEqual(
    first.annotation.images.map((image) => image.barcodes.map((barcode) => barcode.text)),
    other.annotation.images.map((image) => image.barcodes.map((barcode) => barcode.text))
  );
});

test("adding samples keeps the first case unchanged", async (t) => {
  const one = await withDataset(t, { preset: "easy", samples: 1, seed: "grow" });
  const three = await withDataset(t, { preset: "easy", samples: 3, seed: "grow" });
  if (!one || !three) return;
  assert.deepEqual(
    one.annotation.images[0].barcodes.map((barcode) => barcode.text),
    three.annotation.images[0].barcodes.map((barcode) => barcode.text)
  );
});

test("a pinned payload repeats in every symbol and narrows the formats", async (t) => {
  const dataset = await withDataset(t, {
    preset: "clean", samples: 2, symbols: 2, symbology: "ean13", payload: "400638133393", seed: "pinned"
  });
  if (!dataset) return;
  for (const image of dataset.annotation.images) {
    for (const barcode of image.barcodes) {
      assert.equal(barcode.text, "4006381333931", "EAN-13 adds its check digit to the oracle");
      assert.equal(barcode.format, "EAN_13");
    }
  }
});
