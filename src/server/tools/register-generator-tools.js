// Test-image generation tools.
//
// Developers use these to produce reproducible capture-condition images with
// their own ground truth, so an SDK's read rate and speed can be measured
// against a known answer instead of a handful of hand-picked photos.
//
// Both engines are imported lazily: the native canvas backend is optional, and
// a machine without it must still start the server and get an actionable
// message from these tools.

import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";

import { z } from "zod";

import { CanvasUnavailableError } from "../../generators/shared/canvas.js";

const MAX_INLINE_IMAGES = 2;
const MAX_INLINE_BYTES = 1_500_000;

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false
};

const WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false
};

function textResult(value) {
  return { content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] };
}

function errorResult(error) {
  if (error instanceof CanvasUnavailableError) {
    return { isError: true, content: [{ type: "text", text: error.message }] };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { isError: true, content: [{ type: "text", text: message }] };
}

/* Generated images are written under one root so a remote caller on the shared
   HTTP deployment cannot use output_dir to write anywhere else on the host.
   MCP_TEST_IMAGE_DIR moves the root; it never widens it. */
function outputRoot() {
  const configured = String(process.env.MCP_TEST_IMAGE_DIR || "").trim();
  return resolve(configured || join(tmpdir(), "dynamsoft-test-images"));
}

function resolveOutputDir(requested) {
  const root = outputRoot();
  if (!requested) return join(root, `run-${Date.now()}`);
  const target = isAbsolute(requested) ? resolve(requested) : resolve(root, requested);
  const rel = relative(root, target);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(
      `output_dir must stay inside ${root}. Set MCP_TEST_IMAGE_DIR to move the allowed root.`
    );
  }
  return target;
}

function writeDataset(directory, dataset) {
  mkdirSync(directory, { recursive: true });
  const files = [];
  for (const sample of dataset.samples) {
    const path = join(directory, sample.name);
    writeFileSync(path, sample.png);
    files.push({ file: sample.name, path, width: sample.width, height: sample.height, bytes: sample.png.length });
  }
  const annotationPath = join(directory, "annotations.json");
  writeFileSync(annotationPath, `${JSON.stringify(dataset.annotation, null, 2)}\n`);
  return { files, annotationPath };
}

function inlineImages(samples) {
  const content = [];
  for (const sample of samples.slice(0, MAX_INLINE_IMAGES)) {
    if (sample.png.length > MAX_INLINE_BYTES) continue;
    content.push({
      type: "image",
      data: sample.png.toString("base64"),
      mimeType: "image/png"
    });
  }
  return content;
}

function summarizeBarcode(dataset, written) {
  const { annotation, spec } = dataset;
  return {
    kind: "barcode",
    format: annotation.format,
    preset: spec.preset,
    seed: spec.seed,
    seedHash: dataset.seedHash,
    symbology: spec.symbology,
    symbolsPerImage: spec.symbols,
    pinnedPayload: spec.payload || null,
    images: annotation.total_images,
    barcodes: annotation.total_barcodes,
    directory: written.directory,
    annotationPath: written.annotationPath,
    files: written.files,
    expected: annotation.images.map((image) => ({
      file: image.file,
      background: image.background,
      degradations: image.degradations,
      barcodes: image.barcodes.map((barcode) => ({ text: barcode.text, format: barcode.format }))
    }))
  };
}

function summarizeMrz(dataset, written) {
  const { annotation, spec } = dataset;
  return {
    kind: "mrz",
    format: annotation.format,
    preset: spec.preset,
    seed: spec.seed,
    seedHash: dataset.seedHash,
    docType: spec.docType,
    images: annotation.total_images,
    directory: written.directory,
    annotationPath: written.annotationPath,
    files: written.files,
    expected: annotation.images.map((image) => ({
      file: image.file,
      degradations: image.degradations,
      mrzFormat: image.mrz.format,
      issuingState: image.mrz.issuingState,
      text: image.mrz.text,
      fields: image.mrz.fields,
      checkDigits: image.mrz.checkDigits,
      mrzPoints: image.mrz.points
    }))
  };
}

function summarizeIdCard(result, written) {
  const { dataset, record, built, layout } = result;
  const { annotation, spec } = dataset;
  return {
    kind: "id-card",
    standard: "aamva",
    format: annotation.format,
    preset: spec.preset,
    seed: spec.seed,
    seedHash: dataset.seedHash,
    jurisdiction: {
      code: record.jurisdiction.code,
      name: record.jurisdiction.name,
      iin: record.jurisdiction.iin,
      country: record.jurisdiction.country
    },
    cardType: record.cardType,
    aamvaVersion: layout.header.aamvaVersion,
    jurisdictionVersion: layout.header.jurisdictionVersion,
    payloadBytes: built.payload.length,
    header: layout.header,
    subfiles: layout.subfiles,
    images: annotation.total_images,
    directory: written.directory,
    annotationPath: written.annotationPath,
    files: written.files,
    /* Every element with the byte offset a decoder should find it at, plus the
       value the generator wrote. That is the whole point: a field that decodes
       one character off is not a formatting complaint, it is a wrong record. */
    elements: layout.elements,
    document: {
      licenseNumber: record.licenseNumber,
      familyName: record.lastName,
      givenName: record.firstName,
      middleName: record.middleName,
      birthDate: built.elements.find(([code]) => code === "DBB")[1],
      issueDate: built.elements.find(([code]) => code === "DBD")[1],
      expiryDate: built.elements.find(([code]) => code === "DBA")[1],
      sex: record.sexCode,
      height: record.height,
      weight: record.weight,
      eyeColor: record.eyeColor,
      hairColor: record.hairColor,
      street: record.street,
      city: record.city,
      jurisdiction: record.jurisdiction.code,
      postal: record.postal,
      documentDiscriminator: record.documentDiscriminator,
      country: record.jurisdiction.country
    },
    expected: annotation.images.map((image) => ({
      file: image.file,
      degradations: image.degradations,
      barcodes: image.barcodes.map((barcode) => ({ text: barcode.text, format: barcode.format }))
    }))
  };
}

const BARCODE_SYMBOLOGIES = [
  "qrcode", "pdf417", "datamatrix", "azteccode", "maxicode", "dotcode",
  "ean13", "code128", "code39", "interleaved2of5", "msi", "pharmacode", "rationalizedCodabar"
];

const DEGRADATION_RANGES = z.record(z.string(), z.tuple([z.number(), z.number()]))
  .optional()
  .describe("Per-degradation [min, max] overrides, e.g. {\"blur\":[0,1],\"jpeg\":[0.5,0.9]}. Rows not listed keep the preset value.");

/* Set MCP_TEST_IMAGE_TOOLS=off to leave the generators out — useful for the
   shared HTTP deployment, where writing files on the server host is not
   something a remote caller should be able to trigger. */
export function generatorToolsEnabled(env = process.env) {
  const value = String(env.MCP_TEST_IMAGE_TOOLS ?? "").trim().toLowerCase();
  return !(value === "off" || value === "false" || value === "0" || value === "no");
}

export function registerGeneratorTools({ server }) {
  server.registerTool(
    "generate_test_images",
    {
      title: "Generate barcode test images with ground truth",
      description: [
        "Render a seeded, reproducible set of barcode test images plus an annotations.json with the expected decode results.",
        "",
        "WHEN TO USE:",
        "- The user wants to measure a barcode SDK's read rate, accuracy or speed on realistic capture conditions.",
        "- The user needs test images with known expected values, corner quads and applied degradations.",
        "- The user wants to compare SDK versions or settings on the same test cases (same seed = same cases).",
        "",
        "WHEN NOT TO USE:",
        "- For passports, ID cards and visas — use generate_mrz_test_images.",
        "- For documentation or sample code — use search, get_quickstart or list_samples.",
        "",
        "PARAMETERS:",
        "- preset: clean, easy, medium, hard, mixed. Default mixed. clean is the control group with no degradation.",
        "- seed: any text; the same seed and settings reproduce the same payloads, placements and effects. Default 'codepool'.",
        "- samples: 1-60 images. Default 1.",
        `- symbology: one of ${BARCODE_SYMBOLOGIES.join(", ")}, or 'mixed' for a random draw per symbol. Default mixed.`,
        "- symbols: 1-16 symbols per image. Defaults to the preset's own count (clean 1, easy 2, medium 4, hard 6, mixed 4).",
        "- payload: pin one text into every symbol, so the set differs only in conditions. The symbology pool narrows to what can encode it.",
        "- degradations: per-row [min, max] overrides on top of the preset. Rows: module, frame, rotate, tilt, persp, crop, blur, motion, contrast, jpeg, noise, light, glare, occlusion, scale.",
        "- difficulty: scale every range from its undamaged end by one per-image factor. Defaults to the preset's setting.",
        "- output_dir: directory for the PNGs and annotations.json. Defaults to a new run directory under the allowed root.",
        "- inline: also return up to 2 images as image content. Default false.",
        "",
        "RETURNS: the output directory, the annotations.json path, a file list, and per image the background name, the degradations actually applied, and every symbol's expected text and format. Expected text is what a decoder returns, not what was typed — EAN-13 and MSI gain a check digit, an odd-length ITF gains a leading zero, Codabar loses its start/stop characters. annotations.json follows the barcode-benchmark/1.0 schema, so it can be fed straight into a benchmark runner.",
        "",
        "RELATED TOOLS: generate_mrz_test_images (document images), get_quickstart (SDK starter code), search (documentation)."
      ].join("\n"),
      inputSchema: {
        preset: z.enum(["clean", "easy", "medium", "hard", "mixed"]).optional().describe("Degradation preset. Default mixed."),
        seed: z.string().optional().describe("Seed text; the same seed reproduces the same test cases."),
        samples: z.number().int().min(1).max(60).optional().describe("Number of images, 1-60. Default 1."),
        symbology: z.enum([...BARCODE_SYMBOLOGIES, "mixed"]).optional().describe("Symbology, or 'mixed'. Default mixed."),
        symbols: z.number().int().min(1).max(16).optional().describe("Symbols per image, 1-16."),
        payload: z.string().optional().describe("Pin this text into every symbol."),
        degradations: DEGRADATION_RANGES,
        difficulty: z.boolean().optional().describe("Scale all ranges by a per-image difficulty factor."),
        output_dir: z.string().optional().describe("Output directory, relative to the allowed root."),
        inline: z.boolean().optional().describe("Also return up to 2 images as image content.")
      },
      annotations: WRITE_ANNOTATIONS
    },
    async ({ preset, seed, samples, symbology, symbols, payload, degradations, difficulty, output_dir: outputDir, inline }) => {
      try {
        const directory = resolveOutputDir(outputDir);
        const { generateDataset } = await import("../../generators/barcode/engine.js");
        const dataset = await generateDataset({
          preset, seed, samples, symbology, symbols, payload, degradations, difficulty
        });
        const written = { ...writeDataset(directory, dataset), directory };
        const summary = summarizeBarcode(dataset, written);
        const content = [{ type: "text", text: JSON.stringify(summary, null, 2) }];
        if (inline) content.push(...inlineImages(dataset.samples));
        return { content };
      } catch (error) {
        return errorResult(error);
      }
    }
  );

  server.registerTool(
    "generate_id_card_test_images",
    {
      title: "Generate AAMVA driver licence and ID test images with ground truth",
      description: [
        "Render a seeded, reproducible set of AAMVA-compliant driver licence (DL) or ID card images plus an annotations.json holding the expected PDF417 payload.",
        "",
        "WHEN TO USE:",
        "- The user wants to test an AAMVA DL/ID parser, or a barcode scanner reading a driver licence.",
        "- The user needs a known identity behind the barcode: field values, element offsets and the subfile geometry.",
        "- The user wants a regression baseline for licence parsing (same seed = same person and same degradations).",
        "",
        "WHEN NOT TO USE:",
        "- For passports, ID cards with an MRZ band and visas — use generate_mrz_test_images.",
        "- For plain barcodes and QR codes — use generate_test_images.",
        "- For documentation or sample code — use search, get_quickstart or list_samples.",
        "",
        "PARAMETERS:",
        "- jurisdiction: two-letter code from the AAMVA jurisdiction table (US states, Canadian provinces, Mexican states). Default CA. An unknown code is an error, not a fallback.",
        "- card_type: DL or ID. Default DL. It also becomes the subfile type in the header.",
        "- aamva_version: 2-digit standard version, e.g. 10. Default 10.",
        "- jurisdiction_version: 2-digit jurisdiction extension version. Default 10.",
        "- preset: clean, easy, medium, hard, mixed. Default mixed.",
        "- seed: any text; the same seed reproduces the same identity, licence number and degradation values. Default 'codepool'.",
        "- samples: 1-60 images of the same document. Default 1.",
        "- degradations: per-row [min, max] overrides on top of the preset. Rows: module, frame, rotate, tilt, persp, crop, blur, motion, contrast, jpeg, noise, light, glare, occlusion, scale.",
        "- difficulty: scale every range from its undamaged end by one per-image factor.",
        "- output_dir: directory for the PNGs and annotations.json. Defaults to a new run directory under the allowed root.",
        "- inline: also return up to 2 images as image content. Default false.",
        "",
        "RETURNS: the output directory, the annotations.json path, a file list, the parsed header (IIN, AAMVA version, jurisdiction version, subfile count), the subfile designators with their byte offsets, every data element with its offset, the decoded document fields, and per image the applied degradations plus the expected barcode text. annotations.json follows the barcode-benchmark/1.0 schema.",
        "",
        "RELATED TOOLS: generate_mrz_test_images (passport and ID documents), generate_test_images (barcode images), get_quickstart (SDK starter code)."
      ].join("\n"),
      inputSchema: {
        jurisdiction: z.string().min(2).max(2).optional().describe("Two-letter AAMVA jurisdiction code. Default CA."),
        card_type: z.enum(["DL", "ID"]).optional().describe("Driver licence or ID card. Default DL."),
        aamva_version: z.string().regex(/^\d{2}$/).optional().describe("2-digit AAMVA version, e.g. 10. Default 10."),
        jurisdiction_version: z.string().regex(/^\d{2}$/).optional().describe("2-digit jurisdiction version. Default 10."),
        preset: z.enum(["clean", "easy", "medium", "hard", "mixed"]).optional().describe("Degradation preset. Default mixed."),
        seed: z.string().optional().describe("Seed text; the same seed reproduces the same identity and test cases."),
        samples: z.number().int().min(1).max(60).optional().describe("Number of images, 1-60. Default 1."),
        degradations: DEGRADATION_RANGES,
        difficulty: z.boolean().optional().describe("Scale all ranges by a per-image difficulty factor."),
        output_dir: z.string().optional().describe("Output directory, relative to the allowed root."),
        inline: z.boolean().optional().describe("Also return up to 2 images as image content.")
      },
      annotations: WRITE_ANNOTATIONS
    },
    async ({ jurisdiction, card_type: cardType, aamva_version: aamvaVersion, jurisdiction_version: jurisdictionVersion, preset, seed, samples, degradations, difficulty, output_dir: outputDir, inline }) => {
      try {
        const directory = resolveOutputDir(outputDir);
        const { generateIdCardDataset } = await import("../../generators/id/aamva.js");
        const result = await generateIdCardDataset({
          jurisdiction, cardType, aamvaVersion, jurisdictionVersion,
          preset, seed, samples, degradations, difficulty
        });
        const written = { ...writeDataset(directory, result.dataset), directory };
        const summary = summarizeIdCard(result, written);
        const content = [{ type: "text", text: JSON.stringify(summary, null, 2) }];
        if (inline) content.push(...inlineImages(result.dataset.samples));
        return { content };
      } catch (error) {
        return errorResult(error);
      }
    }
  );

  server.registerTool(
    "generate_mrz_test_images",
    {
      title: "Generate MRZ document test images with ground truth",
      description: [
        "Render a seeded, reproducible set of passport, ID-card and visa images plus an annotations.json with the expected MRZ fields.",
        "",
        "WHEN TO USE:",
        "- The user wants to measure an MRZ scanner's field accuracy or speed on realistic capture conditions.",
        "- The user needs document images whose MRZ band position and parsed fields are known.",
        "- The user wants a regression baseline for MRZ recognition (same seed = same identities and degradations).",
        "",
        "WHEN NOT TO USE:",
        "- For barcodes and QR codes — use generate_test_images.",
        "- For documentation or sample code — use search, get_quickstart or list_samples.",
        "",
        "PARAMETERS:",
        "- preset: clean, easy, hard, mixed. Default mixed. clean is the undamaged baseline.",
        "- seed: any text; the same seed and settings reproduce the same identities, document types and degradation values. Default 'codepool'.",
        "- samples: 1-100 images. Default 1.",
        "- doc_type: passport (TD3), idcard (TD2), visa (MRVA/MRVB), or mixed. Default mixed.",
        "- degradations: per-row [min, max] overrides on top of the preset. Rows: rotate, persp, crop, blur, motion, contrast, jpeg, noise, light, glare, invert, scale.",
        "- difficulty: scale every range from its undamaged end by one per-image factor. Defaults to the preset's setting.",
        "- output_dir: directory for the PNGs and annotations.json. Defaults to a new run directory under the allowed root.",
        "- inline: also return up to 2 images as image content. Default false.",
        "",
        "RETURNS: the output directory, the annotations.json path, a file list, and per image the MRZ text, its ICAO format, the parsed fields (document number, surname, given names, nationality, birth date, sex, expiry date), the check digits, and the MRZ band quad in image pixels. The crop never cuts the MRZ band, so a miss is always a real miss. annotations.json follows the mrz-benchmark/1.0 schema.",
        "",
        "RELATED TOOLS: generate_test_images (barcode images), get_quickstart (SDK starter code), search (documentation)."
      ].join("\n"),
      inputSchema: {
        preset: z.enum(["clean", "easy", "hard", "mixed"]).optional().describe("Degradation preset. Default mixed."),
        seed: z.string().optional().describe("Seed text; the same seed reproduces the same test cases."),
        samples: z.number().int().min(1).max(100).optional().describe("Number of images, 1-100. Default 1."),
        doc_type: z.enum(["passport", "idcard", "visa", "mixed"]).optional().describe("Document kind, or 'mixed'. Default mixed."),
        degradations: DEGRADATION_RANGES,
        difficulty: z.boolean().optional().describe("Scale all ranges by a per-image difficulty factor."),
        output_dir: z.string().optional().describe("Output directory, relative to the allowed root."),
        inline: z.boolean().optional().describe("Also return up to 2 images as image content.")
      },
      annotations: WRITE_ANNOTATIONS
    },
    async ({ preset, seed, samples, doc_type: docType, degradations, difficulty, output_dir: outputDir, inline }) => {
      try {
        const directory = resolveOutputDir(outputDir);
        const { generateDataset } = await import("../../generators/mrz/engine.js");
        const dataset = await generateDataset({
          preset, seed, samples, docType, degradations, difficulty
        });
        const written = { ...writeDataset(directory, dataset), directory };
        const summary = summarizeMrz(dataset, written);
        const content = [{ type: "text", text: JSON.stringify(summary, null, 2) }];
        if (inline) content.push(...inlineImages(dataset.samples));
        return { content };
      } catch (error) {
        return errorResult(error);
      }
    }
  );

  server.registerTool(
    "describe_test_image_generators",
    {
      title: "Test image generator capabilities",
      description: [
        "List what the test-image generators can produce: symbologies, presets, degradation rows and annotation schemas.",
        "",
        "WHEN TO USE:",
        "- Before calling generate_test_images or generate_mrz_test_images, to pick valid parameter values.",
        "- When the user asks what kinds of test images this server can make.",
        "",
        "WHEN NOT TO USE:",
        "- To actually produce images — call the generate_* tools instead.",
        "",
        "PARAMETERS: none.",
        "",
        "RETURNS: the supported symbologies with the payload each accepts, the degradation presets with their notes, every degradation row with its range and meaning, the annotation schema each generator writes, and the allowed output root.",
        "",
        "RELATED TOOLS: generate_test_images, generate_mrz_test_images."
      ].join("\n"),
      inputSchema: {},
      annotations: READ_ONLY_ANNOTATIONS
    },
    async () => {
      try {
        const [barcodeSpec, { FACTS, SYMBOLOGY_IDS }, mrzSpec] = await Promise.all([
          import("../../generators/barcode/spec.js"),
          import("../../generators/barcode/symbologies.js"),
          import("../../generators/mrz/spec.js")
        ]);
        const { DEGRADATIONS: barcodeDegradations, PRESETS: barcodePresets, PRESET_IDS: barcodePresetIds } = barcodeSpec;
        const { DEGRADATIONS: mrzDegradations, PRESETS: mrzPresets, PRESET_IDS: mrzPresetIds } = mrzSpec;

        return textResult({
          outputRoot: outputRoot(),
          barcode: {
            tool: "generate_test_images",
            annotationSchema: "barcode-benchmark/1.0",
            symbologies: SYMBOLOGY_IDS.map((id) => ({
              id,
              format: FACTS[id].format,
              accepts: FACTS[id].hint
            })),
            presets: barcodePresetIds.map((id) => ({
              id,
              label: barcodePresets[id].label,
              note: barcodePresets[id].note,
              symbols: barcodePresets[id].symbols ?? 1
            })),
            degradations: barcodeDegradations.map((d) => ({
              id: d.id, label: d.label, unit: d.unit, min: d.min, max: d.max, hint: d.hint
            })),
            limits: { maxSamples: barcodeSpec.MAX_SAMPLES, maxSymbols: barcodeSpec.MAX_SYMBOLS }
          },
          mrz: {
            tool: "generate_mrz_test_images",
            annotationSchema: "mrz-benchmark/1.0",
            documentKinds: mrzSpec.DOC_KINDS,
            presets: mrzPresetIds.map((id) => ({
              id, label: mrzPresets[id].label, note: mrzPresets[id].note
            })),
            degradations: mrzDegradations.map((d) => ({
              id: d.id, label: d.label, unit: d.unit, min: d.min, max: d.max, hint: d.hint
            })),
            limits: { maxSamples: mrzSpec.MAX_SAMPLES }
          }
        });
      } catch (error) {
        return errorResult(error);
      }
    }
  );
}

export { outputRoot, resolveOutputDir };
