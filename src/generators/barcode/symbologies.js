// Symbology facts for the barcode test-image engine.
//
// `format` is the Dynamsoft enum spelling a reader reports, `bcid` is bwip-js.
// `expected` corrects the typed value to the value a decoder actually returns —
// the oracle is what the barcode decodes to, not what was typed in: EAN-13
// gains a check digit, MSI gains a Mod-10 digit, an odd-length ITF gains a
// leading zero, and a Codabar decoder strips the start/stop characters.

import { digits, pad } from "../shared/rng.js";

export const BAR_HEIGHT_MODULES = 40;
/* bwip-js `height` is in millimetres and is multiplied by `scale`, so a
   constant in mm is exactly proportional to the module size. */
export const BAR_HEIGHT_MM = (BAR_HEIGHT_MODULES * 25.4) / 72;

export function ean13CheckDigit(twelve) {
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += Number(twelve.charAt(i)) * (i % 2 === 0 ? 1 : 3);
  }
  return String((10 - (sum % 10)) % 10);
}

/* MSI's `includecheck` appends one Mod-10 (Luhn) digit over the payload. */
export function msiCheckDigit(text) {
  let sum = 0;
  let double = true; // rightmost payload digit is doubled
  for (let i = text.length - 1; i >= 0; i--) {
    let d = Number(text.charAt(i));
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return String((10 - (sum % 10)) % 10);
}

const CODE39_CHARS = /^[0-9A-Z \-.$/+%]+$/;
const CODABAR_BODY = /^[0-9\-$:/.+]+$/;

// `hint` is the human-readable form of `accepts`, shown by
// describe_test_image_generators so a caller can pick a valid pinned payload
// without reading validator source.
export const FACTS = {
  qrcode: { format: "QR_CODE", payload: "serial", accepts: (text) => text.length > 0 && text.length <= 2000, hint: "1-2000 characters" },
  pdf417: { format: "PDF417", payload: "serial", accepts: (text) => text.length > 0 && text.length <= 1800, hint: "1-1800 characters" },
  datamatrix: { format: "DATAMATRIX", payload: "serial", accepts: (text) => text.length > 0 && text.length <= 2000, hint: "1-2000 characters" },
  azteccode: { format: "AZTEC", payload: "serial", accepts: (text) => text.length > 0 && text.length <= 2000, hint: "1-2000 characters" },
  maxicode: { format: "MAXICODE", payload: "serial", accepts: (text) => text.length > 0 && text.length <= 93, hint: "1-93 characters" },
  dotcode: { format: "DOTCODE", payload: "serial", accepts: (text) => text.length > 0 && text.length <= 2000, hint: "1-2000 characters" },
  ean13: {
    format: "EAN_13",
    payload: (rng) => digits(rng, 12),
    accepts: (text) => {
      if (!/^\d{12,13}$/.test(text)) return false;
      /* A pinned 13-digit payload already carries its check digit; appending a
         second one would make the ground truth 14 characters and mark a correct
         read as a miss. bwip-js rejects a wrong digit, so it is checked here. */
      return text.length === 12 || ean13CheckDigit(text.slice(0, 12)) === text[12];
    },
    expected: (payload) => (payload.length === 13 ? payload : payload + ean13CheckDigit(payload)),
    hint: "12 digits, or 13 with a correct check digit"
  },
  code128: { format: "CODE_128", payload: "serial", accepts: (text) => /^[\x20-\x7e]+$/.test(text), hint: "printable ASCII" },
  code39: {
    format: "CODE_39",
    payload: (rng, serial) => `DS-${pad(serial, 4)}${digits(rng, 3)}`,
    accepts: (text) => CODE39_CHARS.test(text),
    hint: "0-9, A-Z, space and - . $ / + %"
  },
  interleaved2of5: {
    /* An even digit count needs no padding, which keeps the payload and the
       decoded value identical. A pinned payload can be odd, and then bwip-js
       pads a leading zero that the decoder returns. */
    format: "ITF",
    payload: (rng) => digits(rng, 14),
    accepts: (text) => /^\d+$/.test(text),
    expected: (payload) => (payload.length % 2 ? `0${payload}` : payload),
    hint: "digits only; an odd count decodes with a leading zero"
  },
  msi: {
    format: "MSI_CODE",
    payload: (rng) => digits(rng, 10),
    accepts: (text) => /^\d+$/.test(text),
    expected: (payload) => payload + msiCheckDigit(payload),
    hint: "digits only; a Mod-10 check digit is appended"
  },
  pharmacode: {
    format: "PHARMACODE_ONE_TRACK",
    payload: (rng) => String(3 + Math.floor(rng() * 131068)),
    accepts: (text) => /^\d+$/.test(text) && Number(text) >= 3 && Number(text) <= 131070,
    hint: "a number from 3 to 131070"
  },
  rationalizedCodabar: {
    /* The decoder strips the start/stop characters, so the oracle holds the
       inner characters only. */
    format: "CODABAR",
    payload: (rng) => `A${digits(rng, 10)}B`,
    accepts: (text) => /^[A-Da-d]/.test(text) && /[A-Da-d]$/.test(text) && CODABAR_BODY.test(text.slice(1, -1)),
    expected: (payload) => payload.slice(1, -1),
    hint: "A-D start and stop around 0-9 - $ : / . +; the decoder drops the start/stop"
  }
};

/* Matrix codes first: the reference implementation treats the first six ids as
   2D symbols (two transition axes), the rest as linear (one axis). */
export const SYMBOLOGY_IDS = [
  "qrcode", "pdf417", "datamatrix", "azteccode", "maxicode",
  "dotcode", "ean13", "code128", "code39", "interleaved2of5", "msi",
  "pharmacode", "rationalizedCodabar"
];

export const MATRIX_CODE_COUNT = 6;

export function isMatrixCode(bcid) {
  return SYMBOLOGY_IDS.indexOf(bcid) < MATRIX_CODE_COUNT;
}

/* The payload a symbology is encoded with. Payloads are unique across a whole
   dataset, so every expected value appears exactly once and a miss can only
   mean one symbol. A pinned payload is the deliberate exception. */
export function makePayload(bcid, rng, serial, used) {
  const fact = FACTS[bcid];
  let attempt = 0;
  while (attempt < 30) {
    const payload = fact.payload === "serial"
      ? `DS-${pad(serial, 4)}-${digits(rng, 4)}`
      : fact.payload(rng, serial);
    attempt++;
    if (!used || !used[payload]) return payload;
  }
  return `DS-${pad(serial, 4)}-${attempt}X`;
}

export function expectedValue(bcid, payload) {
  const fact = FACTS[bcid];
  if (!fact || !fact.expected) return payload;
  return fact.expected(payload);
}

/* The symbologies that can carry a pinned payload. A payload a QR code accepts
   is not necessarily encodable as EAN-13 or Code 39, so a mixed set narrows to
   the intersection rather than throwing mid-build. */
export function symbologiesAccepting(payload) {
  const text = String(payload ?? "");
  if (!text) return SYMBOLOGY_IDS.slice();
  return SYMBOLOGY_IDS.filter((id) => FACTS[id].accepts(text));
}
