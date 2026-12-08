import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import {
  generatorToolsEnabled, outputRoot, registerGeneratorTools, resolveOutputDir
} from "../../src/server/tools/register-generator-tools.js";
import { CanvasUnavailableError } from "../../src/generators/shared/canvas.js";

/* Registers the generator tools on a throwaway server and returns their
   definitions and handlers, so the tool layer can be exercised without a
   transport or a running server. */
function withGeneratorTools(t) {
  const registered = new Map();
  const original = McpServer.prototype.registerTool;
  McpServer.prototype.registerTool = function spy(name, def, handler) {
    registered.set(name, { def, handler });
    return original.call(this, name, def, handler);
  };
  t.after(() => {
    McpServer.prototype.registerTool = original;
  });

  registerGeneratorTools({ server: new McpServer({ name: "test", version: "0.0.0" }) });
  return registered;
}

/* Runs a tool handler inside an isolated output root, and skips the test when
   the optional native canvas backend is missing on this platform. */
async function withOutputRoot(t, run) {
  const root = mkdtempSync(join(tmpdir(), "mcp-test-images-"));
  const previous = process.env.MCP_TEST_IMAGE_DIR;
  process.env.MCP_TEST_IMAGE_DIR = root;
  t.after(() => {
    if (previous === undefined) delete process.env.MCP_TEST_IMAGE_DIR;
    else process.env.MCP_TEST_IMAGE_DIR = previous;
    rmSync(root, { recursive: true, force: true });
  });
  try {
    return await run(root);
  } catch (error) {
    if (error instanceof CanvasUnavailableError) {
      t.skip("native canvas backend unavailable on this platform");
      return null;
    }
    throw error;
  }
}

function textOf(result) {
  return result.content.filter((item) => item.type === "text").map((item) => item.text).join("\n");
}

test("generator tools can be switched off for a shared deployment", () => {
  assert.equal(generatorToolsEnabled({}), true);
  assert.equal(generatorToolsEnabled({ MCP_TEST_IMAGE_TOOLS: "on" }), true);
  for (const value of ["off", "OFF", "false", "0", "no", " off "]) {
    assert.equal(generatorToolsEnabled({ MCP_TEST_IMAGE_TOOLS: value }), false, `${value} should disable`);
  }
});

test("output_dir cannot escape the allowed root", () => {
  const root = mkdtempSync(join(tmpdir(), "mcp-test-images-"));
  const previous = process.env.MCP_TEST_IMAGE_DIR;
  process.env.MCP_TEST_IMAGE_DIR = root;
  try {
    assert.equal(outputRoot(), resolve(root));
    // A relative name lands inside the root.
    assert.equal(resolveOutputDir("run-1"), join(resolve(root), "run-1"));
    // An absolute path inside the root is allowed.
    assert.equal(resolveOutputDir(join(root, "nested", "run-2")), join(resolve(root), "nested", "run-2"));
    // Anything outside it is refused, including traversal.
    assert.throws(() => resolveOutputDir("../escape"), /must stay inside/);
    assert.throws(() => resolveOutputDir(join(root, "..", "escape")), /must stay inside/);
    assert.throws(() => resolveOutputDir(tmpdir()), /must stay inside/);
    // No value means a fresh run directory under the root.
    const generated = resolveOutputDir(undefined);
    assert.equal(generated.startsWith(resolve(root)), true);
  } finally {
    if (previous === undefined) delete process.env.MCP_TEST_IMAGE_DIR;
    else process.env.MCP_TEST_IMAGE_DIR = previous;
    rmSync(root, { recursive: true, force: true });
  }
});

test("the four generator tools are registered with write-aware annotations", (t) => {
  const registered = withGeneratorTools(t);
  assert.deepEqual([...registered.keys()].sort(), [
    "describe_test_image_generators",
    "generate_id_card_test_images",
    "generate_mrz_test_images",
    "generate_test_images"
  ]);

  for (const name of ["generate_test_images", "generate_mrz_test_images", "generate_id_card_test_images"]) {
    const annotations = registered.get(name).def.annotations;
    assert.equal(annotations.readOnlyHint, false, `${name} writes files`);
    assert.equal(annotations.destructiveHint, false);
    assert.equal(annotations.idempotentHint, true, `${name} is seeded`);
    assert.equal(annotations.openWorldHint, false);
  }
  assert.equal(registered.get("describe_test_image_generators").def.annotations.readOnlyHint, true);
});

test("describe_test_image_generators lists symbologies, presets and rows", async (t) => {
  const registered = withGeneratorTools(t);
  const result = await registered.get("describe_test_image_generators").handler({});
  const payload = JSON.parse(textOf(result));

  assert.equal(payload.barcode.annotationSchema, "barcode-benchmark/1.0");
  assert.equal(payload.mrz.annotationSchema, "mrz-benchmark/1.0");
  assert.equal(payload.barcode.limits.maxSamples, 60);
  assert.equal(payload.barcode.limits.maxSymbols, 16);
  assert.equal(payload.mrz.limits.maxSamples, 100);

  const qr = payload.barcode.symbologies.find((entry) => entry.id === "qrcode");
  assert.equal(qr.format, "QR_CODE");
  assert.equal(typeof qr.accepts, "string", "the payload rule is readable, not source code");
  assert.equal(qr.accepts.includes("=>"), false);

  for (const entry of [...payload.barcode.degradations, ...payload.mrz.degradations]) {
    assert.equal(typeof entry.id, "string");
    assert.equal(typeof entry.hint, "string");
    assert.ok(entry.min <= entry.max);
  }
  assert.ok(payload.barcode.presets.some((preset) => preset.id === "clean"));
  assert.ok(payload.mrz.presets.some((preset) => preset.id === "clean"));
  assert.deepEqual(payload.mrz.documentKinds, ["passport", "idcard", "visa"]);
});

test("generate_test_images writes PNGs and annotations.json and reports the paths", async (t) => {
  const registered = withGeneratorTools(t);
  const summary = await withOutputRoot(t, async (root) => {
    const result = await registered.get("generate_test_images").handler({
      preset: "easy",
      seed: "tool-test",
      samples: 2,
      symbols: 1,
      output_dir: "run-tool",
      inline: true
    });
    assert.equal(result.isError, undefined, textOf(result));
    const parsed = JSON.parse(textOf(result));
    assert.equal(parsed.directory, join(resolve(root), "run-tool"));
    assert.equal(parsed.images, 2);
    assert.equal(parsed.barcodes, 2);
    assert.equal(parsed.files.length, 2);
    assert.equal(parsed.annotationPath, join(resolve(root), "run-tool", "annotations.json"));
    for (const file of parsed.files) {
      assert.equal(existsSync(file.path), true, `${file.path} should exist`);
      assert.ok(file.bytes > 0);
      assert.ok(file.width > 0 && file.height > 0);
    }
    // annotations.json is the machine-readable ground truth.
    const annotation = JSON.parse(readFileSync(parsed.annotationPath, "utf8"));
    assert.equal(annotation.format, "barcode-benchmark/1.0");
    assert.equal(annotation.total_images, 2);
    assert.equal(annotation.images.length, 2);
    // At most two images come back inline.
    const images = result.content.filter((item) => item.type === "image");
    assert.ok(images.length > 0 && images.length <= 2);
    assert.equal(images[0].mimeType, "image/png");
    return parsed;
  });
  if (!summary) return;
  assert.equal(summary.preset, "easy");
  assert.equal(summary.seed, "tool-test");
  assert.equal(summary.expected.length, 2);
});

test("generate_test_images refuses an output_dir outside the allowed root", async (t) => {
  const registered = withGeneratorTools(t);
  await withOutputRoot(t, async () => {
    const result = await registered.get("generate_test_images").handler({
      preset: "clean",
      samples: 1,
      output_dir: "../escape"
    });
    assert.equal(result.isError, true);
    assert.match(textOf(result), /must stay inside/);
  });
});

test("generate_mrz_test_images writes documents with parsed fields and a band quad", async (t) => {
  const registered = withGeneratorTools(t);
  const summary = await withOutputRoot(t, async (root) => {
    const result = await registered.get("generate_mrz_test_images").handler({
      preset: "clean",
      seed: "tool-mrz",
      samples: 2,
      doc_type: "passport",
      output_dir: "run-mrz"
    });
    assert.equal(result.isError, undefined, textOf(result));
    const parsed = JSON.parse(textOf(result));
    assert.equal(parsed.directory, join(resolve(root), "run-mrz"));
    assert.equal(parsed.images, 2);
    assert.equal(parsed.docType, "passport");

    const annotation = JSON.parse(readFileSync(parsed.annotationPath, "utf8"));
    assert.equal(annotation.format, "mrz-benchmark/1.0");
    for (const image of annotation.images) {
      assert.equal(image.mrz.format, "TD3");
      assert.equal(image.mrz.text.split("\n").length, 2);
      assert.equal(image.mrz.points.length, 4);
      assert.equal(typeof image.mrz.fields.documentNumber, "string");
      assert.equal(typeof image.mrz.checkDigits.composite, "string");
    }
    return parsed;
  });
  if (!summary) return;
  assert.equal(summary.expected.length, 2);
  assert.equal(summary.expected[0].mrzFormat, "TD3");
});

test("an invalid degradation range is reported as a tool error, not a crash", async (t) => {
  const registered = withGeneratorTools(t);
  await withOutputRoot(t, async () => {
    const result = await registered.get("generate_test_images").handler({
      preset: "easy",
      samples: 1,
      degradations: { blur: [0] },
      output_dir: "run-bad"
    });
    assert.equal(result.isError, true);
    assert.match(textOf(result), /needs a \[min, max\] range/);
  });
});
