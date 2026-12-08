// ICAO 9303 MRZ construction.
//
// Ported from the MRZ generator demo so the strings here are the same ones the
// interactive page produces — a second implementation would drift, and the one
// a benchmark scores against would be the wrong one.
//
// Supports TD1, TD2, TD3, MRVA and MRVB, with valid check digits including the
// composite digit.

const WEIGHTS = [7, 3, 1];
const CHAR_VALUES = {
  "<": 0, 0: 0, 1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7, 8: 8, 9: 9,
  A: 10, B: 11, C: 12, D: 13, E: 14, F: 15, G: 16, H: 17, I: 18,
  J: 19, K: 20, L: 21, M: 22, N: 23, O: 24, P: 25, Q: 26, R: 27,
  S: 28, T: 29, U: 30, V: 31, W: 32, X: 33, Y: 34, Z: 35
};

export class MRZGenerator {
  static calculateCheckDigit(data) {
    let total = 0;
    for (let i = 0; i < data.length; i++) {
      const char = data[i].toUpperCase();
      const value = CHAR_VALUES[char] !== undefined ? CHAR_VALUES[char] : 0;
      total += value * WEIGHTS[i % 3];
    }
    return (total % 10).toString();
  }

  static pad(str, length) {
    const value = str || "";
    return (value + "<".repeat(length)).substring(0, length);
  }

  static formatNames(names) {
    return String(names || "").toUpperCase().replace(/ /g, "<");
  }

  /* ICAO Doc 9303 uses a few codes that differ from ISO 3166-1 alpha-3, e.g.
     Germany is encoded as 'D' instead of 'DEU'. */
  static normalizeCountryCode(code) {
    const overrides = { DEU: "D" };
    const upper = String(code || "").toUpperCase();
    return overrides[upper] || upper;
  }
}

/* TD3 — passport, 2 lines of 44 characters. */
export class TD3CodeGenerator extends MRZGenerator {
  constructor(documentType, countryCode, surname, givenNames, documentNumber, nationality, birthDate, sex, expiryDate, optionalData) {
    super();
    this.documentType = String(documentType || "").toUpperCase() || "P";
    this.countryCode = MRZGenerator.normalizeCountryCode(countryCode);
    this.surname = String(surname || "").toUpperCase();
    this.givenNames = String(givenNames || "").toUpperCase();
    this.documentNumber = String(documentNumber || "").toUpperCase();
    this.nationality = MRZGenerator.normalizeCountryCode(nationality);
    this.birthDate = birthDate || "";
    this.sex = String(sex || "").toUpperCase();
    this.expiryDate = expiryDate || "";
    this.optionalData = optionalData ? String(optionalData).toUpperCase() : "";
  }

  generate() {
    const docType = MRZGenerator.pad(this.documentType, 2);
    const country = MRZGenerator.pad(this.countryCode, 3);
    const namesField = MRZGenerator.pad(`${this.surname}<<${MRZGenerator.formatNames(this.givenNames)}`, 39);
    const line1 = docType + country + namesField;

    const docNum = MRZGenerator.pad(this.documentNumber, 9);
    const docNumCheck = MRZGenerator.calculateCheckDigit(docNum);
    const nat = MRZGenerator.pad(this.nationality, 3);
    const birth = MRZGenerator.pad(this.birthDate, 6);
    const birthCheck = MRZGenerator.calculateCheckDigit(birth);
    const sexField = MRZGenerator.pad(this.sex, 1);
    const expiry = MRZGenerator.pad(this.expiryDate, 6);
    const expiryCheck = MRZGenerator.calculateCheckDigit(expiry);
    const optional = MRZGenerator.pad(this.optionalData, 14);
    const optionalCheck = MRZGenerator.calculateCheckDigit(optional);

    /* Composite check digit: document number, birth date, expiry date and
       optional data, each followed by its own check digit (ICAO Doc 9303-4). */
    const compositeData = docNum + docNumCheck + birth + birthCheck + expiry + expiryCheck + optional + optionalCheck;
    const compositeCheck = MRZGenerator.calculateCheckDigit(compositeData);

    const line2 = docNum + docNumCheck + nat + birth + birthCheck + sexField
      + expiry + expiryCheck + optional + optionalCheck + compositeCheck;
    return `${line1}\n${line2}`;
  }

  toString() {
    return this.generate();
  }
}

/* TD2 — ID card, 2 lines of 36 characters. */
export class TD2CodeGenerator extends MRZGenerator {
  constructor(documentType, countryCode, surname, givenNames, documentNumber, nationality, birthDate, sex, expiryDate, optionalData) {
    super();
    this.documentType = String(documentType || "").toUpperCase() || "I";
    this.countryCode = MRZGenerator.normalizeCountryCode(countryCode);
    this.surname = String(surname || "").toUpperCase();
    this.givenNames = String(givenNames || "").toUpperCase();
    this.documentNumber = String(documentNumber || "").toUpperCase();
    this.nationality = MRZGenerator.normalizeCountryCode(nationality);
    this.birthDate = birthDate || "";
    this.sex = String(sex || "").toUpperCase();
    this.expiryDate = expiryDate || "";
    this.optionalData = optionalData ? String(optionalData).toUpperCase() : "";
  }

  generate() {
    const docType = MRZGenerator.pad(this.documentType, 2);
    const country = MRZGenerator.pad(this.countryCode, 3);
    const namesField = MRZGenerator.pad(`${this.surname}<<${MRZGenerator.formatNames(this.givenNames)}`, 31);
    const line1 = docType + country + namesField;

    const docNum = MRZGenerator.pad(this.documentNumber, 9);
    const docNumCheck = MRZGenerator.calculateCheckDigit(docNum);
    const nat = MRZGenerator.pad(this.nationality, 3);
    const birth = MRZGenerator.pad(this.birthDate, 6);
    const birthCheck = MRZGenerator.calculateCheckDigit(birth);
    const sexField = MRZGenerator.pad(this.sex, 1);
    const expiry = MRZGenerator.pad(this.expiryDate, 6);
    const expiryCheck = MRZGenerator.calculateCheckDigit(expiry);
    const optional = MRZGenerator.pad(this.optionalData, 7);

    /* TD2 has no optional-data check digit: position 36 is the composite digit,
       covering the document number, birth date, expiry date and optional data,
       each with its own check digit, and not the nationality or the sex. */
    const compositeData = docNum + docNumCheck + birth + birthCheck + expiry + expiryCheck + optional;
    const compositeCheck = MRZGenerator.calculateCheckDigit(compositeData);

    const line2 = docNum + docNumCheck + nat + birth + birthCheck + sexField
      + expiry + expiryCheck + optional + compositeCheck;
    return `${line1}\n${line2}`;
  }

  toString() {
    return this.generate();
  }
}

/* TD1 — ID card, 3 lines of 30 characters. */
export class TD1CodeGenerator extends MRZGenerator {
  constructor(documentType, countryCode, documentNumber, birthDate, sex, expiryDate, nationality, surname, givenNames, optionalData1, optionalData2) {
    super();
    this.documentType = String(documentType || "").toUpperCase() || "I";
    this.countryCode = MRZGenerator.normalizeCountryCode(countryCode);
    this.documentNumber = String(documentNumber || "").toUpperCase();
    this.birthDate = birthDate || "";
    this.sex = String(sex || "").toUpperCase();
    this.expiryDate = expiryDate || "";
    this.nationality = MRZGenerator.normalizeCountryCode(nationality);
    this.surname = String(surname || "").toUpperCase();
    this.givenNames = String(givenNames || "").toUpperCase();
    this.optionalData1 = optionalData1 ? String(optionalData1).toUpperCase() : "";
    this.optionalData2 = optionalData2 ? String(optionalData2).toUpperCase() : "";
  }

  generate() {
    const docType = MRZGenerator.pad(this.documentType, 2);
    const country = MRZGenerator.pad(this.countryCode, 3);
    const docNum = MRZGenerator.pad(this.documentNumber, 9);
    const docNumCheck = MRZGenerator.calculateCheckDigit(docNum);
    const optional1 = MRZGenerator.pad(this.optionalData1, 15);
    const line1 = docType + country + docNum + docNumCheck + optional1;

    const birth = MRZGenerator.pad(this.birthDate, 6);
    const birthCheck = MRZGenerator.calculateCheckDigit(birth);
    const sexField = MRZGenerator.pad(this.sex, 1);
    const expiry = MRZGenerator.pad(this.expiryDate, 6);
    const expiryCheck = MRZGenerator.calculateCheckDigit(expiry);
    const nat = MRZGenerator.pad(this.nationality, 3);
    const optional2 = MRZGenerator.pad(this.optionalData2, 11);

    const compositeData = docNum + docNumCheck + optional1 + birth + birthCheck + expiry + expiryCheck + optional2;
    const compositeCheck = MRZGenerator.calculateCheckDigit(compositeData);

    const line2 = birth + birthCheck + sexField + expiry + expiryCheck + nat + optional2 + compositeCheck;
    const line3 = MRZGenerator.pad(`${this.surname}<<${MRZGenerator.formatNames(this.givenNames)}`, 30);
    return `${line1}\n${line2}\n${line3}`;
  }

  toString() {
    return this.generate();
  }
}

/* MRVA — visa type A, 2 lines of 44 characters. */
export class MRVACodeGenerator extends MRZGenerator {
  constructor(documentType, countryCode, surname, givenNames, documentNumber, nationality, birthDate, sex, expiryDate, optionalData) {
    super();
    this.documentType = String(documentType || "").toUpperCase() || "V";
    this.countryCode = MRZGenerator.normalizeCountryCode(countryCode);
    this.surname = String(surname || "").toUpperCase();
    this.givenNames = String(givenNames || "").toUpperCase();
    this.documentNumber = String(documentNumber || "").toUpperCase();
    this.nationality = MRZGenerator.normalizeCountryCode(nationality);
    this.birthDate = birthDate || "";
    this.sex = String(sex || "").toUpperCase();
    this.expiryDate = expiryDate || "";
    this.optionalData = optionalData ? String(optionalData).toUpperCase() : "";
  }

  generate() {
    const docType = MRZGenerator.pad(this.documentType, 2);
    const country = MRZGenerator.pad(this.countryCode, 3);
    const namesField = MRZGenerator.pad(`${this.surname}<<${MRZGenerator.formatNames(this.givenNames)}`, 39);
    const line1 = docType + country + namesField;

    const docNum = MRZGenerator.pad(this.documentNumber, 9);
    const docNumCheck = MRZGenerator.calculateCheckDigit(docNum);
    const nat = MRZGenerator.pad(this.nationality, 3);
    const birth = MRZGenerator.pad(this.birthDate, 6);
    const birthCheck = MRZGenerator.calculateCheckDigit(birth);
    const sexField = MRZGenerator.pad(this.sex, 1);
    const expiry = MRZGenerator.pad(this.expiryDate, 6);
    const expiryCheck = MRZGenerator.calculateCheckDigit(expiry);
    const optional = MRZGenerator.pad(this.optionalData, 16);

    const line2 = docNum + docNumCheck + nat + birth + birthCheck + sexField
      + expiry + expiryCheck + optional;
    return `${line1}\n${line2}`;
  }

  toString() {
    return this.generate();
  }
}

/* MRVB — visa type B, 2 lines of 36 characters. */
export class MRVBCodeGenerator extends MRZGenerator {
  constructor(documentType, countryCode, surname, givenNames, documentNumber, nationality, birthDate, sex, expiryDate, optionalData) {
    super();
    this.documentType = String(documentType || "").toUpperCase() || "V";
    this.countryCode = MRZGenerator.normalizeCountryCode(countryCode);
    this.surname = String(surname || "").toUpperCase();
    this.givenNames = String(givenNames || "").toUpperCase();
    this.documentNumber = String(documentNumber || "").toUpperCase();
    this.nationality = MRZGenerator.normalizeCountryCode(nationality);
    this.birthDate = birthDate || "";
    this.sex = String(sex || "").toUpperCase();
    this.expiryDate = expiryDate || "";
    this.optionalData = optionalData ? String(optionalData).toUpperCase() : "";
  }

  generate() {
    const docType = MRZGenerator.pad(this.documentType, 2);
    const country = MRZGenerator.pad(this.countryCode, 3);
    const namesField = MRZGenerator.pad(`${this.surname}<<${MRZGenerator.formatNames(this.givenNames)}`, 31);
    const line1 = docType + country + namesField;

    const docNum = MRZGenerator.pad(this.documentNumber, 9);
    const docNumCheck = MRZGenerator.calculateCheckDigit(docNum);
    const nat = MRZGenerator.pad(this.nationality, 3);
    const birth = MRZGenerator.pad(this.birthDate, 6);
    const birthCheck = MRZGenerator.calculateCheckDigit(birth);
    const sexField = MRZGenerator.pad(this.sex, 1);
    const expiry = MRZGenerator.pad(this.expiryDate, 6);
    const expiryCheck = MRZGenerator.calculateCheckDigit(expiry);
    const optional = MRZGenerator.pad(this.optionalData, 8);

    const line2 = docNum + docNumCheck + nat + birth + birthCheck + sexField
      + expiry + expiryCheck + optional;
    return `${line1}\n${line2}`;
  }

  toString() {
    return this.generate();
  }
}
