import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

import { trialLicenseHint } from "../../src/server/tools/register-quickstart-tools.js";

const projectRoot = resolve(import.meta.dirname, "..", "..");

// A DLS2 envelope, or the legacy `t0…` form Dynamic Web TWAIN uses.
const LICENSE_KEY_PATTERN = /DLS2[A-Za-z0-9+/=]{8,}|\bt0[A-Za-z0-9]{16,}\b/;

function collectFiles(directory, files = []) {
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) {
      collectFiles(path, files);
      continue;
    }
    if (/\.(js|mjs|json|md)$/.test(entry)) files.push(path);
  }
  return files;
}

test("the SDK metadata carries no trial license key", () => {
  const metadata = JSON.parse(readFileSync(join(projectRoot, "data", "metadata", "dynamsoft_sdks.json"), "utf8"));
  assert.equal("trial_license" in metadata, false, "a key must never be shipped in the metadata");
  assert.equal(LICENSE_KEY_PATTERN.test(JSON.stringify(metadata)), false);
});

test("no source file hardcodes a license key", () => {
  const files = collectFiles(join(projectRoot, "src"));
  assert.ok(files.length > 20, "the scan should cover the whole source tree");
  for (const file of files) {
    const content = readFileSync(file, "utf8");
    assert.doesNotMatch(content, LICENSE_KEY_PATTERN, `${file} contains a license key`);
  }
});

test("the quickstart hint points at authorized provisioning and carries no key", () => {
  const hint = trialLicenseHint();
  assert.equal(LICENSE_KEY_PATTERN.test(hint), false);
  assert.match(hint, /never bundled/);
  assert.match(hint, /https:\/\/www\.dynamsoft\.com\/customer\/license\/trialLicense\//);

  const previous = process.env.MCP_LICENSE_TOOLS;
  process.env.MCP_LICENSE_TOOLS = "off";
  try {
    const withoutTools = trialLicenseHint();
    assert.equal(/prepare_trial_license/.test(withoutTools), false, "must not advertise tools that are switched off");
    assert.match(withoutTools, /apply at https:\/\/www\.dynamsoft\.com/);
  } finally {
    if (previous === undefined) delete process.env.MCP_LICENSE_TOOLS;
    else process.env.MCP_LICENSE_TOOLS = previous;
  }
});

test("the quickstart source no longer reads a bundled key", () => {
  const source = readFileSync(join(projectRoot, "src", "server", "tools", "register-quickstart-tools.js"), "utf8");
  assert.doesNotMatch(source, /registry\.trial_license/);
  assert.match(source, /trialLicenseHint\(\)/);
});
