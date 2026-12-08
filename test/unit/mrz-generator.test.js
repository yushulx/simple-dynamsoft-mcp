import assert from "node:assert/strict";
import test from "node:test";

import { buildMrz, generateDataset } from "../../src/generators/mrz/engine.js";
import { MRZGenerator, TD1CodeGenerator, TD2CodeGenerator, TD3CodeGenerator } from "../../src/generators/mrz/model.js";
import { DEGRADATIONS, DOC_KINDS, PRESET_IDS, normalizeSpec } from "../../src/generators/mrz/spec.js";
import { CanvasUnavailableError } from "../../src/generators/shared/canvas.js";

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

test("calculateCheckDigit uses the ICAO 7-3-1 weighting", () => {
  // The worked example from ICAO 9303: 740812 -> 2
  assert.equal(MRZGenerator.calculateCheckDigit("740812"), "2");
  assert.equal(MRZGenerator.calculateCheckDigit(""), "0");
  // '<' counts as 0, letters as 10..35.
  assert.equal(MRZGenerator.calculateCheckDigit("<<<<<<<<"), "0");
  assert.equal(MRZGenerator.calculateCheckDigit("A"), "0");
  assert.equal(MRZGenerator.calculateCheckDigit("Z"), String((35 * 7) % 10));
});

test("normalizeCountryCode keeps the German exception", () => {
  assert.equal(MRZGenerator.normalizeCountryCode("DEU"), "D");
  assert.equal(MRZGenerator.normalizeCountryCode("can"), "CAN");
  assert.equal(MRZGenerator.normalizeCountryCode(""), "");
});

test("pad and formatNames follow the MRZ alphabet", () => {
  assert.equal(MRZGenerator.pad("AB", 5), "AB<<<");
  assert.equal(MRZGenerator.pad("ABCDEF", 3), "ABC");
  assert.equal(MRZGenerator.formatNames("Anna Maria"), "ANNA<MARIA");
});

test("TD3 builds two lines of 44 characters with a composite check digit", () => {
  const mrz = new TD3CodeGenerator(
    "P", "UTO", "Eriksson", "Anna Maria", "L898902C3",
    "UTO", "740812", "F", "120415", "ZE184226B"
  ).generate().split("\n");

  assert.equal(mrz.length, 2);
  assert.equal(mrz[0].length, 44);
  assert.equal(mrz[1].length, 44);
  assert.equal(mrz[0], "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<");
  // The ICAO 9303 specimen line, check digits included.
  assert.equal(mrz[1], "L898902C36UTO7408122F1204159ZE184226B<<<<<10");
  assert.equal(mrz[1][9], MRZGenerator.calculateCheckDigit("L898902C3"));
  assert.equal(mrz[1][19], MRZGenerator.calculateCheckDigit("740812"));
  assert.equal(mrz[1][27], MRZGenerator.calculateCheckDigit("120415"));
});

test("TD2 builds two lines of 36 characters", () => {
  const mrz = new TD2CodeGenerator(
    "ID", "FRA", "Dupont", "Jean", "123456789",
    "FRA", "800101", "M", "300101", ""
  ).generate().split("\n");
  assert.equal(mrz.length, 2);
  assert.equal(mrz[0].length, 36);
  assert.equal(mrz[1].length, 36);
});

test("TD1 builds three lines of 30 characters", () => {
  const mrz = new TD1CodeGenerator(
    "ID", "CHE", "Muster", "Hans", "C12345678",
    "CHE", "700101", "M", "250101", ""
  ).generate().split("\n");
  assert.equal(mrz.length, 3);
  for (const line of mrz) assert.equal(line.length, 30);
});

test("normalizeSpec defaults to a mixed preset with one sample", () => {
  const spec = normalizeSpec({});
  assert.equal(spec.preset, "mixed");
  assert.equal(spec.seed, "codepool");
  assert.equal(spec.samples, 1);
  assert.equal(spec.docType, "mixed");
  assert.deepEqual(DOC_KINDS, ["passport", "idcard", "visa"]);
});

test("normalizeSpec clamps samples and rejects a malformed range", () => {
  assert.equal(normalizeSpec({ samples: 5000 }).samples, 100);
  assert.equal(normalizeSpec({ samples: -3 }).samples, 1);
  assert.equal(normalizeSpec({ docType: "ticket" }).docType, "mixed");
  assert.throws(() => normalizeSpec({ degradations: { blur: [1] } }), /needs a \[min, max\] range/);
});

test("every degradation row is documented and every preset value is a valid range", () => {
  for (const degradation of DEGRADATIONS) {
    assert.equal(typeof degradation.id, "string");
    assert.equal(typeof degradation.hint, "string");
    assert.ok(degradation.min <= degradation.max, `${degradation.id} range is inverted`);
  }
  for (const id of PRESET_IDS) {
    const values = normalizeSpec({ preset: id }).degradations;
    for (const [rowId, range] of Object.entries(values)) {
      const row = DEGRADATIONS.find((entry) => entry.id === rowId);
      assert.ok(row, `${id} preset sets unknown row ${rowId}`);
      assert.ok(range[0] <= range[1], `${id}.${rowId} range is inverted`);
      assert.ok(range[0] >= row.min && range[1] <= row.max, `${id}.${rowId} exceeds the row limits`);
    }
  }
});

test("a generated dataset carries mrz-benchmark/1.0 ground truth", async (t) => {
  const dataset = await withDataset(t, { preset: "easy", samples: 3, docType: "passport", seed: "unit-test" });
  if (!dataset) return;

  const { annotation, samples } = dataset;
  assert.equal(annotation.format, "mrz-benchmark/1.0");
  assert.equal(annotation.generator.tool, "simple-dynamsoft-mcp");
  assert.equal(annotation.generator.doc_type, "passport");
  assert.equal(annotation.total_images, 3);
  assert.equal(samples.length, 3);

  for (const image of annotation.images) {
    assert.equal(image.mrz.format, "TD3");
    const lines = image.mrz.text.split("\n");
    assert.equal(lines.length, 2);
    for (const line of lines) assert.equal(line.length, 44);

    const { fields, checkDigits } = image.mrz;
    assert.equal(typeof fields.documentNumber, "string");
    assert.equal(fields.documentNumber.length, 9);
    assert.match(fields.birthDate, /^\d{6}$/);
    assert.match(fields.expiryDate, /^\d{6}$/);
    assert.ok(["M", "F"].includes(fields.sex));
    assert.equal(typeof fields.surname, "string");
    assert.equal(typeof fields.givenNames, "string");

    // The recorded check digits must be the ones the MRZ line carries.
    assert.equal(checkDigits.documentNumber, lines[1][9]);
    assert.equal(checkDigits.birthDate, lines[1][19]);
    assert.equal(checkDigits.expiryDate, lines[1][27]);
    assert.equal(checkDigits.composite, lines[1][43]);
    // And those digits must be the ICAO ones for the fields they cover.
    assert.equal(checkDigits.documentNumber, MRZGenerator.calculateCheckDigit(lines[1].slice(0, 9)));
    assert.equal(checkDigits.birthDate, MRZGenerator.calculateCheckDigit(lines[1].slice(13, 19)));
    assert.equal(checkDigits.expiryDate, MRZGenerator.calculateCheckDigit(lines[1].slice(21, 27)));

    // Quads are four corners in image pixels. The MRZ band must lie inside the
    // frame; the document quad may not, because rotation and crop push parts of
    // the page out of the picture.
    assert.equal(image.mrz.points.length, 4);
    assert.equal(image.document.points.length, 4);
    for (const point of image.mrz.points) {
      assert.equal(point.length, 2);
      assert.ok(Number.isFinite(point[0]) && Number.isFinite(point[1]));
      assert.ok(point[0] >= 0 && point[0] <= image.width, `MRZ x outside the image: ${point[0]}`);
      assert.ok(point[1] >= 0 && point[1] <= image.height, `MRZ y outside the image: ${point[1]}`);
    }
    for (const point of image.document.points) {
      assert.equal(point.length, 2);
      assert.ok(Number.isFinite(point[0]) && Number.isFinite(point[1]));
    }
  }
});

test("document numbers are unique across a dataset", async (t) => {
  const dataset = await withDataset(t, { preset: "clean", samples: 5, docType: "passport", seed: "unique" });
  if (!dataset) return;
  const numbers = dataset.annotation.images.map((image) => image.mrz.fields.documentNumber);
  assert.equal(new Set(numbers).size, numbers.length, "a miss must point at one document");
});

test("the MRZ band survives the crop in every preset", async (t) => {
  for (const preset of PRESET_IDS) {
    const dataset = await withDataset(t, { preset, samples: 2, seed: `crop-${preset}` });
    if (!dataset) return;
    for (const image of dataset.annotation.images) {
      const xs = image.mrz.points.map((point) => point[0]);
      const ys = image.mrz.points.map((point) => point[1]);
      assert.ok(Math.min(...xs) >= 0, `${preset}: MRZ band leaves the frame on the left`);
      assert.ok(Math.max(...xs) <= image.width, `${preset}: MRZ band leaves the frame on the right`);
      assert.ok(Math.min(...ys) >= 0, `${preset}: MRZ band leaves the frame at the top`);
      assert.ok(Math.max(...ys) <= image.height, `${preset}: MRZ band leaves the frame at the bottom`);
      // A band that was cut down to a sliver would be unparseable, not hard.
      assert.ok(Math.max(...xs) - Math.min(...xs) > 50, `${preset}: MRZ band is too narrow to read`);
      assert.ok(Math.max(...ys) - Math.min(...ys) > 5, `${preset}: MRZ band is too short to read`);
    }
  }
});

test("the same seed reproduces the same identities and conditions", async (t) => {
  const first = await withDataset(t, { preset: "hard", samples: 2, seed: "replay" });
  const second = await withDataset(t, { preset: "hard", samples: 2, seed: "replay" });
  if (!first || !second) return;

  assert.deepEqual(
    first.annotation.images.map((image) => [image.mrz.text, image.mrz.fields, image.mrz.points]),
    second.annotation.images.map((image) => [image.mrz.text, image.mrz.fields, image.mrz.points])
  );
  assert.deepEqual(
    first.annotation.images.map((image) => image.degradations),
    second.annotation.images.map((image) => image.degradations)
  );

  const other = await withDataset(t, { preset: "hard", samples: 2, seed: "replay-2" });
  if (!other) return;
  assert.notDeepEqual(
    first.annotation.images.map((image) => image.mrz.text),
    other.annotation.images.map((image) => image.mrz.text)
  );
});

test("identities do not depend on the clock", async (t) => {
  /* The birth and expiry window is anchored to a fixed year, so a baseline
     generated today still matches next year. */
  const dataset = await withDataset(t, { preset: "clean", samples: 4, docType: "passport", seed: "clock" });
  if (!dataset) return;
  for (const image of dataset.annotation.images) {
    const yy = Number(image.mrz.fields.birthDate.slice(0, 2));
    // 1946..2008: a two-digit year at or above 46 belongs to the 1900s.
    const birthYear = yy >= 46 ? 1900 + yy : 2000 + yy;
    assert.ok(birthYear >= 1946 && birthYear <= 2008, `birth year out of the fixed window: ${birthYear}`);

    const expiryYear = 2000 + Number(image.mrz.fields.expiryDate.slice(0, 2));
    assert.ok(expiryYear >= 2025 && expiryYear <= 2036, `expiry year out of the fixed window: ${expiryYear}`);
  }
});

test("visa images use MRVA or MRVB", async (t) => {
  const dataset = await withDataset(t, { preset: "clean", samples: 4, docType: "visa", seed: "visa" });
  if (!dataset) return;
  const formats = new Set(dataset.annotation.images.map((image) => image.mrz.format));
  for (const format of formats) assert.ok(["MRVA", "MRVB"].includes(format), `unexpected visa format ${format}`);

  for (const image of dataset.annotation.images) {
    const lines = image.mrz.text.split("\n");
    const width = image.mrz.format === "MRVA" ? 44 : 36;
    assert.equal(lines.length, 2);
    assert.equal(lines[0].length, width);
    assert.equal(lines[1].length, width);
    assert.equal(image.mrz.checkDigits.composite, null, "visa formats carry no composite digit");
  }
});

test("buildMrz reads its check digits from the printed line", () => {
  const record = {
    docKind: "passport",
    documentType: "P",
    countryCode: "DEU",
    surname: "Muster",
    givenNames: "Hans",
    documentNumber: "C12345678",
    nationality: "DEU",
    birthDate: "700101",
    sex: "M",
    expiryDate: "300101",
    optionalData: "ZE184226B"
  };
  const mrz = buildMrz(record);
  assert.equal(mrz.issuingState, "D");
  assert.equal(mrz.fields.nationality, "D");
  assert.equal(mrz.formatName, "TD3");
  assert.equal(mrz.lines.length, 2);
  // The annotation must carry the digits the line prints, not a second opinion.
  assert.equal(mrz.checkDigits.documentNumber, mrz.lines[1][9]);
  assert.equal(mrz.checkDigits.birthDate, mrz.lines[1][19]);
  assert.equal(mrz.checkDigits.expiryDate, mrz.lines[1][27]);
  assert.equal(mrz.checkDigits.composite, mrz.lines[1][43]);

  const idcard = buildMrz({ ...record, docKind: "idcard", documentType: "ID", optionalData: "" });
  assert.equal(idcard.formatName, "TD2");
  assert.equal(idcard.lines[1].length, 36);
  assert.equal(idcard.checkDigits.composite, idcard.lines[1][35]);

  const visa = buildMrz({ ...record, docKind: "visa", documentType: "V", visaFormat: "MRVB", optionalData: "" });
  assert.equal(visa.formatName, "MRVB");
  assert.equal(visa.lines[1].length, 36);
  assert.equal(visa.checkDigits.composite, null, "visa formats carry no composite digit");
});
