import assert from "node:assert/strict";
import test from "node:test";
import {
  LATEST_MAJOR,
  ensureLatestMajor,
  normalizeApiLevel,
  normalizeEdition,
  normalizePlatform,
  normalizeProduct,
  registry
} from "../../src/server/resource-index.js";
import { registerQuickstartTools, resolvePublicSdkVersion } from "../../src/server/tools/register-quickstart-tools.js";

function registerQuickstart() {
  const handlers = new Map();
  const hydrated = [];
  registerQuickstartTools({
    server: { registerTool: (name, _definition, handler) => handlers.set(name, handler) },
    ensureScopeHydrated: async (scope) => {
      hydrated.push(scope);
      throw new Error("lazy download failed");
    },
    ensureLatestMajor,
    normalizeProduct,
    normalizePlatform,
    normalizeEdition,
    normalizeApiLevel,
    registry
  });
  return { quickstart: handlers.get("get_quickstart"), hydrated };
}

test("MDS quickstart returns reference links without waiting on a lazy download", async () => {
  const { quickstart, hydrated } = registerQuickstart();

  const result = await quickstart({ product: "mds", platform: "js" });
  const text = result.content[0].text;
  assert.equal(result.isError, undefined, text);
  assert.ok(text.includes("https://www.dynamsoft.com/mobile-document-scanner/docs/web/"), text);
  assert.ok(text.includes("https://github.com/Dynamsoft/document-scanner-javascript-samples"), text);
  assert.deepEqual(hydrated, []);
});

test("MDS quickstart still enforces the latest-major version policy", async () => {
  const { quickstart } = registerQuickstart();

  const result = await quickstart({ product: "mds", version: String(LATEST_MAJOR.mds - 1) });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /MDS/);
});

test("MRZ quickstart still hydrates its inline samples", async () => {
  const { quickstart, hydrated } = registerQuickstart();

  await assert.rejects(quickstart({ product: "mrz", platform: "js" }), /lazy download failed/);
  assert.equal(hydrated[0].product, "mrz");
});

test("a public product reports its own SDK version, not the DCV bundle version", () => {
  const fakeRegistry = {
    sdks: {
      "dcv-web": { version: "3.6.6000" },
      "mrz-web": { version: "4.1.0" },
      "mds-web": { version: "2.0.0" }
    }
  };
  const dcvWeb = fakeRegistry.sdks["dcv-web"];

  assert.equal(resolvePublicSdkVersion(fakeRegistry, "mrz", dcvWeb), "4.1.0");
  assert.equal(resolvePublicSdkVersion(fakeRegistry, "mds", dcvWeb), "2.0.0");
  // A plain DCV request has no public product to prefer.
  assert.equal(resolvePublicSdkVersion(fakeRegistry, "", dcvWeb), "3.6.6000");
  // No entry for the public product, or no registry at all: fall back.
  assert.equal(resolvePublicSdkVersion({ sdks: { "dcv-web": dcvWeb } }, "mrz", dcvWeb), "3.6.6000");
  assert.equal(resolvePublicSdkVersion(undefined, "mrz", undefined), "");
});

test("the real registry keeps the MRZ SDK version apart from the DCV bundle", () => {
  const dcvWeb = registry.sdks["dcv-web"];
  const mrzWeb = registry.sdks["mrz-web"];
  assert.ok(dcvWeb?.version, "dcv-web version should be present");
  assert.ok(mrzWeb?.version, "mrz-web version should be present");
  assert.equal(resolvePublicSdkVersion(registry, "mrz", dcvWeb), mrzWeb.version);
});
