// Canvas backend for the test-image generators.
//
// @napi-rs/canvas is a prebuilt native module, so it is imported lazily: a
// machine without a matching binary must still be able to start the MCP server
// and get an actionable message from the generator tools instead of a crash at
// import time.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

export const ASSETS_DIR = join(here, "..", "assets");
export const FONTS_DIR = join(ASSETS_DIR, "fonts");
export const BACKGROUNDS_DIR = join(ASSETS_DIR, "backgrounds");

export const OCR_B_FONT = "OCR-B";

let backendPromise = null;
let fontRegistered = false;

export class CanvasUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = "CanvasUnavailableError";
  }
}

async function loadBackend() {
  try {
    return await import("@napi-rs/canvas");
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new CanvasUnavailableError(
      "The test-image generators need the optional native module @napi-rs/canvas, "
      + `which could not be loaded on this platform (${detail}). `
      + "Reinstall dependencies on a supported platform (win32/darwin/linux, x64 or arm64), "
      + "or use the documentation tools only."
    );
  }
}

export function getBackend() {
  if (!backendPromise) backendPromise = loadBackend();
  return backendPromise;
}

/* Registers the OCR-B face once per process. MRZ readers are trained on OCR-B
   glyph shapes, so substituting a generic monospace font would quietly turn a
   recognition benchmark into a font-mismatch test. */
export async function ensureFonts() {
  const backend = await getBackend();
  if (fontRegistered) return backend;
  const fontPath = join(FONTS_DIR, "ocrbfont.ttf");
  if (!existsSync(fontPath)) {
    throw new CanvasUnavailableError(`Missing bundled font: ${fontPath}`);
  }
  backend.GlobalFonts.registerFromPath(fontPath, OCR_B_FONT);
  fontRegistered = true;
  return backend;
}

export async function createCanvas(width, height) {
  const backend = await ensureFonts();
  return backend.createCanvas(Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
}

export async function loadImage(source) {
  const backend = await ensureFonts();
  return backend.loadImage(source);
}

export function readAsset(path) {
  return readFileSync(path);
}
