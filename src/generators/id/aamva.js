// AAMVA DL/ID payload builder.
//
// Why this lives here and not in the barcode generator: an AAMVA payload is not
// "some text in a PDF417". It has a fixed header (compliance indicator, IIN,
// AAMVA version, jurisdiction version, subfile count), a designator table with
// byte offsets, and a subfile whose elements are `CODE + value` joined by LF and
// terminated by CR. The PDF417 encoder only needs the finished string, and the
// barcode generator already accepts a pinned payload - so this module produces
// the string and its expected ground truth, and the existing engine draws it.
//
// The layout mirrors the published Codepool generator
// (demos/driver-license-generator/aamva-generator.js) so the two cannot disagree
// about what a valid payload looks like.

import { findJurisdiction } from "./jurisdictions.js";

const LF = "\n";
const RS = "\x1e";
const CR = "\r";

/* Header layout, byte offsets from 0:
     @            compliance indicator      1
     \n           data element separator    1
     \x1e         record separator          1
     \r           segment terminator        1
     ANSI␠        file type                 5
     IIN          issuer identification     6
     AAMVA ver    2-digit standard version  2
     Juris. ver   2-digit jurisdiction ver  2
     Entries      2-digit subfile count     2
   Total 21 bytes, then one 10-byte designator per subfile. */
export const HEADER_LENGTH = 21;
export const DESIGNATOR_LENGTH = 10;

const FIRST_NAMES = ["ALEX", "JORDAN", "RILEY", "CASEY", "MORGAN", "TAYLOR", "AVERY", "QUINN", "ROWAN", "SKYLER"];
const LAST_NAMES = ["MARTINEZ", "NGUYEN", "OKAFOR", "SCHMIDT", "ROSSI", "KOWALSKI", "HERNANDEZ", "LARSEN", "PATEL", "BROOKS"];
const MIDDLE_NAMES = ["LEE", "RAY", "JANE", "ALEX", "KIM", "LOU", "MAE", "JEAN"];
const STREETS = ["1200 MARKET ST", "48 OAK AVE", "915 CEDAR LN", "77 HARBOR BLVD", "2301 SUNSET DR", "6 WILLOW CT"];
const EYE_COLORS = ["BRN", "BLU", "GRN", "HAZ", "GRY"];
const HAIR_COLORS = ["BRN", "BLK", "BLN", "RED", "GRY"];

function pad(value, width) {
  return String(value).padStart(width, "0");
}

function pick(rng, list) {
  return list[Math.floor(rng() * list.length) % list.length];
}

function fromPattern(rng, pattern) {
  let out = "";
  for (const char of pattern) {
    if (char === "#") out += Math.floor(rng() * 10);
    else if (char === "A") out += String.fromCharCode(65 + Math.floor(rng() * 26));
    else out += String.fromCharCode(48 + Math.floor(rng() * 36) > 57
      ? 65 + (Math.floor(rng() * 36) - 10)
      : 48 + Math.floor(rng() * 10));
  }
  return out;
}

/* MM/DD/YYYY with no separators, which is what every date element uses. */
export function aamvaDate(date) {
  return pad(date.getUTCMonth() + 1, 2) + pad(date.getUTCDate(), 2) + date.getUTCFullYear();
}

/* One deterministic identity per seed. `now` is passed in so a test can pin the
   issue and expiry dates instead of depending on the day it runs. */
export function sampleRecord(rng, jurisdictionCode, cardType = "DL", now = new Date()) {
  const jurisdiction = findJurisdiction(jurisdictionCode);
  if (!jurisdiction) {
    throw new Error(`Unknown jurisdiction "${jurisdictionCode}".`);
  }

  const birthYear = now.getUTCFullYear() - (21 + Math.floor(rng() * 40));
  const birthDate = new Date(Date.UTC(birthYear, Math.floor(rng() * 12), 1 + Math.floor(rng() * 28)));
  const issueDate = new Date(Date.UTC(now.getUTCFullYear(), Math.floor(rng() * 12), 1 + Math.floor(rng() * 28)));
  const expiryDate = new Date(Date.UTC(issueDate.getUTCFullYear() + 4 + Math.floor(rng() * 5),
    issueDate.getUTCMonth(), issueDate.getUTCDate()));

  let postal = jurisdiction.postal;
  if (jurisdiction.country === "USA") {
    // A real US payload carries ZIP+4 and two trailing spaces.
    postal = postal.replace(/\D/g, "") + pad(Math.floor(rng() * 10000), 4) + "  ";
  }

  return {
    jurisdiction,
    cardType: cardType === "ID" ? "ID" : "DL",
    licenseNumber: fromPattern(rng, jurisdiction.licensePattern),
    firstName: pick(rng, FIRST_NAMES),
    lastName: pick(rng, LAST_NAMES),
    middleName: pick(rng, MIDDLE_NAMES),
    suffix: "",
    issueDate,
    birthDate,
    expiryDate,
    sexCode: rng() < 0.5 ? "1" : "2",
    height: `${pad(60 + Math.floor(rng() * 16), 3)} in`,
    weight: String(110 + Math.floor(rng() * 130)),
    eyeColor: pick(rng, EYE_COLORS),
    hairColor: pick(rng, HAIR_COLORS),
    street: pick(rng, STREETS),
    city: jurisdiction.city,
    postal,
    vehicleClass: "C",
    restrictions: "B",
    endorsements: "",
    documentDiscriminator: Array.from({ length: 20 }, () => Math.floor(rng() * 10)).join(""),
    complianceType: "F"
  };
}

/* Element order is the one the Codepool generator emits and the order Dynamsoft's
   AAMVA parser expects to find in the subfile. */
export function payloadElements(record) {
  const elements = [];
  const add = (code, value) => {
    if (value === undefined || value === null || value === "") return;
    elements.push([code, String(value)]);
  };

  add("DAQ", record.licenseNumber);
  add("DCS", record.lastName);
  add("DDE", "N");
  add("DAC", record.firstName);
  add("DDF", "N");
  add("DAD", record.middleName);
  add("DDG", "N");
  add("DCU", record.suffix);
  add("DCA", record.vehicleClass);
  add("DCB", record.restrictions);
  add("DCD", record.endorsements);
  add("DBD", aamvaDate(record.issueDate));
  add("DBB", aamvaDate(record.birthDate));
  add("DBA", aamvaDate(record.expiryDate));
  add("DBC", record.sexCode);
  add("DAU", record.height);
  add("DAY", record.eyeColor);
  add("DAZ", record.hairColor);
  add("DAG", record.street);
  add("DAI", record.city);
  add("DAJ", record.jurisdiction.code);
  add("DAK", record.postal);
  add("DCF", record.documentDiscriminator);
  add("DCG", record.jurisdiction.country);
  add("DDA", record.complianceType);
  add("DDB", aamvaDate(record.issueDate));
  add("DDD", "1");
  add("DAW", record.weight);
  return elements;
}

/* Build the raw barcode string: header, designator, subfile. Control characters
   included - this is what goes into the PDF417, not a printable rendering. */
export function buildPayload(record, { aamvaVersion = "10", jurisdictionVersion = "10" } = {}) {
  const elements = payloadElements(record);
  const subfile = record.cardType + elements.map(([code, value]) => code + value).join(LF) + CR;

  const entries = 1;
  const header = "@" + LF + RS + CR + "ANSI "
    + record.jurisdiction.iin
    + String(aamvaVersion).padStart(2, "0")
    + String(jurisdictionVersion).padStart(2, "0")
    + pad(entries, 2);

  // The designator sits between the header and the subfile, so the subfile
  // starts at header + 10 bytes per subfile. Getting this wrong produces a
  // payload that looks fine until a parser refuses it.
  const offset = header.length + DESIGNATOR_LENGTH * entries;
  const designator = record.cardType + pad(offset, 4) + pad(subfile.length, 4);

  return { payload: header + designator + subfile, header, designator, subfile, elements, offset };
}

/* Everything a caller needs to check a decode against: the header fields, the
   subfile geometry, and each element's offset inside the payload. */
export function describePayload(payload) {
  const header = {
    complianceIndicator: payload.slice(0, 4),
    fileType: payload.slice(4, 9),
    iin: payload.slice(9, 15),
    aamvaVersion: payload.slice(15, 17),
    jurisdictionVersion: payload.slice(17, 19),
    subfileCount: Number(payload.slice(19, 21))
  };

  const subfiles = [];
  const start = HEADER_LENGTH;
  for (let index = 0; index < header.subfileCount; index++) {
    const base = start + index * DESIGNATOR_LENGTH;
    subfiles.push({
      type: payload.slice(base, base + 2),
      offset: Number(payload.slice(base + 2, base + 6)),
      length: Number(payload.slice(base + 6, base + 10))
    });
  }

  const elements = [];
  let cursor = subfiles.length ? subfiles[0].offset + 2 : 0;
  for (const chunk of payload.slice(cursor).split(LF)) {
    const code = chunk.slice(0, 3);
    if (code.trim()) {
      elements.push({ code, value: chunk.slice(3), offset: cursor });
    }
    cursor += chunk.length + 1;
  }

  return { header, subfiles, elements };
}

/* Render the set through the barcode engine: one pinned payload, N capture
   conditions, ground truth attached. */
export async function generateIdCardDataset(spec = {}) {
  const { makeRng, hashSeed } = await import("../shared/rng.js");
  const { generateDataset } = await import("../barcode/engine.js");

  const seedText = spec.seed === undefined || spec.seed === null ? "codepool" : String(spec.seed);
  const rng = makeRng(hashSeed(seedText));
  const record = sampleRecord(rng, spec.jurisdiction || "CA", spec.cardType || "DL",
    spec.now ? new Date(spec.now) : new Date());

  const built = buildPayload(record, {
    aamvaVersion: spec.aamvaVersion || "10",
    jurisdictionVersion: spec.jurisdictionVersion || "10"
  });

  const dataset = await generateDataset({
    preset: spec.preset,
    seed: seedText,
    samples: spec.samples,
    symbology: "pdf417",
    symbols: 1,
    payload: built.payload,
    degradations: spec.degradations,
    difficulty: spec.difficulty
  });

  return { dataset, record, built, layout: describePayload(built.payload) };
}
