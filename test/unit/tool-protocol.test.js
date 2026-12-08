import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createMcpServerInstance } from "../../src/server/create-server.js";
import { expectedToolNames } from "../fixtures/expected-tools.js";

/* A server instance over stub index APIs: the license and generator tools are
   the ones under test, and neither needs indexed documents. */
function createServer() {
  return createMcpServerInstance({
    pkgVersion: "0.0.0-test",
    resourceIndexApi: {
      getPinnedResources: () => [],
      parseResourceUri: () => null,
      ensureLatestMajor: () => ({ ok: true }),
      readResourceContent: async () => null
    },
    ragApi: {}
  });
}

async function connectClient(t) {
  const server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "protocol-test", version: "1.0.0" });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  t.after(async () => {
    await client.close().catch(() => {});
    await server.close().catch(() => {});
  });
  return { client, server };
}

function textOf(result) {
  return result.content.filter((item) => item.type === "text").map((item) => item.text).join("\n");
}

/* Keeps the license tools away from the developer's real portal session and
   cache while the tests run. */
function withIsolatedLicenseHome(t) {
  const home = mkdtempSync(join(tmpdir(), "dynamsoft-license-home-"));
  const previous = process.env.DYNAMSOFT_LICENSE_HOME;
  process.env.DYNAMSOFT_LICENSE_HOME = home;
  t.after(() => {
    if (previous === undefined) delete process.env.DYNAMSOFT_LICENSE_HOME;
    else process.env.DYNAMSOFT_LICENSE_HOME = previous;
    rmSync(home, { recursive: true, force: true });
  });
  return home;
}

test("every tool converts to a JSON Schema object over the protocol", async (t) => {
  const { client } = await connectClient(t);
  const { tools } = await client.listTools();

  assert.deepEqual(tools.map((tool) => tool.name).sort(), [...expectedToolNames()].sort());
  for (const tool of tools) {
    assert.equal(tool.inputSchema.type, "object", `${tool.name} should expose an object schema`);
    assert.equal(typeof tool.description, "string");
    assert.ok(tool.description.length > 0, `${tool.name} needs a description`);
    assert.ok(tool.annotations, `${tool.name} needs annotations`);
  }

  // The license tools' enum parameters must survive conversion.
  const prepare = tools.find((tool) => tool.name === "prepare_trial_license");
  assert.deepEqual(prepare.inputSchema.properties.product.enum, [
    "dcv", "dbr", "dwt", "ddv", "mrz", "mds", "mwc", "dwt-ddv"
  ]);
  const guide = tools.find((tool) => tool.name === "get_license_guide");
  assert.deepEqual(guide.inputSchema.required.sort(), ["platform", "product"]);
  // The generator degradation override is a record of [min, max] pairs.
  const generate = tools.find((tool) => tool.name === "generate_test_images");
  assert.equal(generate.inputSchema.properties.degradations.type, "object");
  assert.equal(generate.inputSchema.properties.symbology.enum.includes("mixed"), true);
});

test("the server instructions name the optional tool groups only when registered", async (t) => {
  const { server } = await connectClient(t);
  const instructions = server.server._instructions ?? "";
  assert.match(instructions, /prepare_trial_license/);
  assert.match(instructions, /generate_test_images/);
  assert.match(instructions, /generate_mrz_test_images/);
  // The skills are the implementation layer; this server supplies the facts.
  assert.match(instructions, /Companion skills/);
  assert.match(instructions, /dynamsoft-sdk-skill/);
});

test("get_trial_page_url and get_license_guide answer without a portal session", async (t) => {
  withIsolatedLicenseHome(t);
  const { client } = await connectClient(t);

  const url = await client.callTool({
    name: "get_trial_page_url",
    arguments: { product: "dbr", package: "web" }
  });
  assert.equal(url.isError, undefined, textOf(url));
  const payload = JSON.parse(textOf(url));
  assert.equal(payload.product, "dbr");
  assert.equal(payload.package, "web");
  assert.match(payload.url, /^https:\/\/www\.dynamsoft\.com\/customer\/license\/trialLicense\//);

  const guide = await client.callTool({
    name: "get_license_guide",
    arguments: { product: "dbr", platform: "web", framework: "react" }
  });
  const text = textOf(guide);
  assert.match(text, /DYNAMSOFT_LICENSE_KEY/);
  assert.match(text, /Framework hint: react/);
  assert.match(text, /Suggested edition for this platform: \*\*web\*\*/);
  // A guide must never carry a real key.
  assert.doesNotMatch(text, /DLS2[A-Za-z0-9+/=]{8,}/);
});

test("describe_license reports an empty cache instead of failing", async (t) => {
  withIsolatedLicenseHome(t);
  const { client } = await connectClient(t);
  const result = await client.callTool({ name: "describe_license", arguments: {} });
  assert.equal(result.isError, undefined);
  assert.match(textOf(result), /No license has been cached yet/);
});

test("prepare_trial_license turns invalid input into a sentinel, never an echo", async (t) => {
  withIsolatedLicenseHome(t);
  const { client } = await connectClient(t);

  const result = await client.callTool({
    name: "prepare_trial_license",
    arguments: { product: "not-a-product" }
  });
  assert.equal(result.isError, true);
  const text = textOf(result);
  assert.deepEqual(JSON.parse(text), { status: "error" });
  // The rejected value must not come back in the transcript.
  assert.equal(text.includes("not-a-product"), false);
});

test("describe_test_image_generators answers over the protocol", async (t) => {
  const { client } = await connectClient(t);
  const result = await client.callTool({ name: "describe_test_image_generators", arguments: {} });
  assert.equal(result.isError, undefined, textOf(result));
  const payload = JSON.parse(textOf(result));
  assert.equal(payload.barcode.annotationSchema, "barcode-benchmark/1.0");
  assert.equal(payload.mrz.annotationSchema, "mrz-benchmark/1.0");
  assert.ok(payload.barcode.symbologies.some((entry) => entry.id === "qrcode"));
});
