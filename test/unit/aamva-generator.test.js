// AAMVA payload builder.
//
// The failure this guards against is not a crash: it is a payload that renders,
// scans, and parses into the wrong record because the header offset is off by
// one byte. Every assertion below is about geometry or about the identity
// staying reproducible.

import test from "node:test";
import assert from "node:assert/strict";

import {
  HEADER_LENGTH,
  buildPayload,
  describePayload,
  sampleRecord
} from "../../src/generators/id/aamva.js";
import { findJurisdiction } from "../../src/generators/id/jurisdictions.js";
import { hashSeed, makeRng } from "../../src/generators/shared/rng.js";

const NOW = new Date("2026-12-08T00:00:00Z");

function recordFor(seed, jurisdiction = "CA", cardType = "DL") {
  return sampleRecord(makeRng(hashSeed(seed)), jurisdiction, cardType, NOW);
}

test("the jurisdiction table resolves codes case-insensitively", () => {
  const california = findJurisdiction("ca");
  assert.equal(california.code, "CA");
  assert.equal(california.iin, "636014");
  assert.equal(findJurisdiction("ZZ"), null);
});

test("an unknown jurisdiction fails instead of falling back", () => {
  assert.throws(() => recordFor("x", "ZZ"), /Unknown jurisdiction/);
});

test("the header is 21 bytes and carries the issuer identification number", () => {
  const built = buildPayload(recordFor("header"));
  assert.equal(built.header.length, HEADER_LENGTH);
  assert.equal(built.payload.slice(0, 4), "@\n\x1e\r");
  assert.equal(built.payload.slice(4, 9), "ANSI ");

  const { header } = describePayload(built.payload);
  assert.equal(header.iin, "636014");
  assert.equal(header.aamvaVersion, "10");
  assert.equal(header.jurisdictionVersion, "10");
  assert.equal(header.subfileCount, 1);
});

test("the subfile designator points past itself", () => {
  const built = buildPayload(recordFor("designator"));
  const { subfiles } = describePayload(built.payload);

  assert.equal(subfiles.length, 1);
  assert.equal(subfiles[0].type, "DL");
  // header + one 10-byte designator: the subfile may not start under it.
  assert.equal(subfiles[0].offset, HEADER_LENGTH + 10);
  assert.equal(subfiles[0].length, built.subfile.length);
  assert.equal(built.payload.length, subfiles[0].offset + subfiles[0].length);
});

test("every element sits at the offset listed for it", () => {
  const built = buildPayload(recordFor("elements"));
  const { elements } = describePayload(built.payload);

  assert.ok(elements.length > 20);
  assert.equal(elements[0].code, "DAQ");

  for (const element of elements) {
    const at = built.payload.slice(element.offset, element.offset + 3 + element.value.length);
    assert.equal(at, element.code + element.value, `${element.code} shifted`);
  }
});

test("an ID card uses the ID subfile type", () => {
  const built = buildPayload(recordFor("idcard", "CA", "ID"));
  assert.equal(describePayload(built.payload).subfiles[0].type, "ID");
  assert.equal(built.payload.slice(21, 23), "ID");
});

test("the same seed reproduces the same identity", () => {
  const first = buildPayload(recordFor("repeat"));
  const second = buildPayload(recordFor("repeat"));
  assert.equal(first.payload, second.payload);
});

test("a different seed produces a different record", () => {
  const first = buildPayload(recordFor("alpha"));
  const second = buildPayload(recordFor("beta"));
  assert.notEqual(first.payload, second.payload);
});

test("the document fields are the ones inside the payload", () => {
  const record = recordFor("fields", "TX");
  const built = buildPayload(record);

  assert.ok(built.payload.includes("DAQ" + record.licenseNumber));
  assert.ok(built.payload.includes("DCS" + record.lastName));
  assert.ok(built.payload.includes("DAJTX"));
  assert.ok(built.payload.includes("DCGUSA"));
  assert.equal(describePayload(built.payload).header.iin, findJurisdiction("TX").iin);
});

test("the payload ends with the segment terminator", () => {
  const built = buildPayload(recordFor("terminator"));
  assert.equal(built.payload.slice(-1), "\r");
  assert.ok(built.payload.endsWith("DAW" + built.elements.at(-1)[1] + "\r"));
});
