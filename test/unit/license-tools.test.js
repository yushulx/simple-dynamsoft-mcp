import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  PACKAGE_NAMES, PRODUCT_NAMES, licenseTarget, loginUrl, normalizePackage,
  normalizeProduct, trialPageUrl
} from "../../src/license/catalog.js";
import { PLATFORMS, buildLicenseGuide, normalizePlatform, packageForPlatform } from "../../src/license/guides.js";
import { daysUntil, decodeKey, isExpired, maskKey, parsePortalDate } from "../../src/license/license.js";
import { LICENSE_FILE, filePath, readJson, writeJson } from "../../src/license/store.js";
import { licenseToolsEnabled } from "../../src/server/tools/register-license-tools.js";

test("the catalog keeps the portal's product and edition set", () => {
  assert.deepEqual(PRODUCT_NAMES, ["dcv", "dbr", "dwt", "ddv", "mrz", "mds", "mwc", "dwt-ddv"]);
  assert.deepEqual(PACKAGE_NAMES, ["cross-platform", "web", "mobile", "desktop"]);
});

test("normalizeProduct resolves aliases and rejects unknown names", () => {
  assert.equal(normalizeProduct("dcv"), "dcv");
  assert.equal(normalizeProduct("Capture Vision"), "dcv");
  assert.equal(normalizeProduct("barcode-reader"), "dbr");
  assert.equal(normalizeProduct("  MRZ-Scanner "), "mrz");
  assert.equal(normalizeProduct(), "dcv");
  assert.throws(() => normalizeProduct("nope"), /Unknown product/);
});

test("normalizePackage resolves aliases and infers web for web-only products", () => {
  assert.equal(normalizePackage("web"), "web");
  assert.equal(normalizePackage("javascript"), "web");
  assert.equal(normalizePackage("android"), "mobile");
  assert.equal(normalizePackage("python"), "desktop");
  assert.equal(normalizePackage("cross-platform"), "cross-platform");
  // Omitted means the portal's default edition.
  assert.equal(normalizePackage(undefined, "dbr"), "cross-platform");
  // An explicitly blank value on a web-only product means the web edition,
  // which is the only one the portal form offers for it.
  assert.equal(normalizePackage("", "dwt"), "web");
  assert.equal(normalizePackage("", "mrz"), "web");
  // A blank value on a multi-edition product is ambiguous, so it is rejected.
  assert.throws(() => normalizePackage("", "dbr"), /Unknown package/);
  assert.throws(() => normalizePackage("nope"), /Unknown package/);
});

test("licenseTarget sends either a productId or a solutionId, never both", () => {
  const dbr = licenseTarget("dbr", "web");
  assert.equal(dbr.productId, 1000003);
  assert.equal(dbr.solutionId, null);

  const dcv = licenseTarget("dcv", "cross-platform");
  assert.equal(dcv.productId, null);
  assert.equal(dcv.solutionId, 2);
  assert.equal(dcv.packageId, 13);

  for (const product of PRODUCT_NAMES) {
    const target = licenseTarget(product, "web");
    assert.equal(
      target.productId === null || target.solutionId === null,
      true,
      `${product} must not send both ids`
    );
  }
});

test("trialPageUrl and loginUrl stay on the official portal", () => {
  const url = new URL(trialPageUrl("dbr", "web"));
  assert.equal(url.origin, "https://www.dynamsoft.com");
  assert.equal(url.pathname, "/customer/license/trialLicense/");
  assert.equal(url.searchParams.get("product"), "dbr");
  assert.equal(url.searchParams.get("package"), "web");

  const login = new URL(loginUrl(trialPageUrl("dbr", "web")));
  assert.equal(login.origin, "https://www.dynamsoft.com");
  assert.equal(login.pathname, "/api-common/Api/User/Login/Google");
  assert.match(login.searchParams.get("callback"), /^https:\/\/www\.dynamsoft\.com\/customer\/license\/trialLicense\//);
});

test("normalizePlatform maps frameworks onto the SDK platform", () => {
  assert.equal(normalizePlatform("React"), "web");
  assert.equal(normalizePlatform("typescript"), "web");
  assert.equal(normalizePlatform("kotlin"), "android");
  assert.equal(normalizePlatform("objc"), "ios");
  assert.equal(normalizePlatform("expo"), "react-native");
  assert.equal(normalizePlatform("c#"), "dotnet");
  assert.equal(normalizePlatform("c++"), "cpp");
  assert.throws(() => normalizePlatform("cobol"), /Unknown platform/);
  assert.ok(PLATFORMS.includes("nodejs"));
});

test("packageForPlatform suggests the edition that matches the platform", () => {
  assert.equal(packageForPlatform("web"), "web");
  assert.equal(packageForPlatform("android"), "mobile");
  assert.equal(packageForPlatform("ios"), "mobile");
  assert.equal(packageForPlatform("flutter"), "mobile");
  assert.equal(packageForPlatform("python"), "desktop");
  assert.equal(packageForPlatform("cpp"), "desktop");
});

test("every guide keeps the key out of the snippet", () => {
  for (const product of PRODUCT_NAMES) {
    for (const platform of PLATFORMS) {
      const guide = buildLicenseGuide({ product, platform });
      assert.equal(typeof guide, "string");
      assert.ok(guide.length > 0, `${product}/${platform} produced an empty guide`);
      // A real key must never be baked into a guide.
      assert.doesNotMatch(guide, /DLS2[A-Za-z0-9+/=]{8,}/, `${product}/${platform} leaks a key`);
      assert.match(guide, /DYNAMSOFT_LICENSE_KEY/, `${product}/${platform} should name the env var`);
    }
  }
});

test("maskKey never returns the whole key", () => {
  const key = "DLS2eyJvcmdhbml6YXRpb25JRCI6IjEyMyJ9";
  const masked = maskKey(key);
  assert.ok(masked);
  assert.equal(masked.includes(key), false);
  assert.match(masked, /chars\)$/);
  assert.equal(maskKey(""), null);
  assert.equal(maskKey(null), null);
  assert.equal(maskKey("short").includes("short"), false);
});

test("decodeKey reads a DLS2 envelope and refuses to guess for other formats", () => {
  const payload = {
    organizationID: "org-1",
    handshakeCode: "0123456789abcdef",
    mainServerURL: "https://license.example.com:8443/path",
    standbyServerURL: "https://standby.example.com"
  };
  const key = `DLS2${Buffer.from(JSON.stringify(payload), "utf8").toString("base64")}`;
  const decoded = decodeKey(key);
  assert.equal(decoded.format, "dls2");
  assert.equal(decoded.valid, true);
  assert.equal(decoded.organizationId, "org-1");
  assert.equal(decoded.licenseServer, "license.example.com:8443");
  assert.equal(decoded.standbyServer, "standby.example.com");
  // The handshake code is masked, not echoed.
  assert.notEqual(decoded.handshakeCode, payload.handshakeCode);

  const legacy = decodeKey("t0088QAAAf8O1c9Zk3TaP3Z3wL5kB1s3");
  assert.equal(legacy.format, "compact");
  assert.equal(legacy.valid, true);
  assert.equal(legacy.organizationId, undefined);

  assert.equal(decodeKey("DLS2not-base64-json").valid, false);
  assert.equal(decodeKey("").valid, false);
});

test("parsePortalDate handles the portal's .NET timestamps", () => {
  const parsed = parsePortalDate("2027-03-04T05:06:07.1234567Z");
  assert.ok(parsed instanceof Date);
  assert.equal(parsed.toISOString(), "2027-03-04T05:06:07.123Z");
  assert.equal(parsePortalDate("not a date"), null);
  assert.equal(parsePortalDate(null), null);
});

test("expiry helpers agree on the boundary", () => {
  const future = new Date(Date.now() + 5 * 86400000);
  assert.equal(isExpired(future), false);
  assert.equal(daysUntil(future) >= 4, true);
  assert.equal(isExpired(future, 10), true, "a skew window can expire a key early");
  assert.equal(isExpired(null), false);
  assert.equal(daysUntil(null), null);
});

test("the store reads what it writes and tolerates a hand-edited BOM file", () => {
  const home = mkdtempSync(join(tmpdir(), "dynamsoft-license-home-"));
  const previous = process.env.DYNAMSOFT_LICENSE_HOME;
  process.env.DYNAMSOFT_LICENSE_HOME = home;
  try {
    // A missing file returns the fallback rather than throwing.
    assert.deepEqual(readJson(LICENSE_FILE, {}), {});
    writeJson(LICENSE_FILE, { "dcv:cross-platform": { licenseKey: "abc" } });
    assert.deepEqual(readJson(LICENSE_FILE, {}), { "dcv:cross-platform": { licenseKey: "abc" } });
    assert.equal(filePath(LICENSE_FILE), join(home, LICENSE_FILE));

    // Files edited by hand on Windows often carry a UTF-8 BOM.
    writeFileSync(join(home, LICENSE_FILE), `\uFEFF${JSON.stringify({ ok: true })}`, "utf8");
    assert.deepEqual(readJson(LICENSE_FILE, null), { ok: true });

    // Unreadable JSON falls back instead of throwing.
    writeFileSync(join(home, LICENSE_FILE), "{ not json", "utf8");
    assert.equal(readJson(LICENSE_FILE, "fallback"), "fallback");
  } finally {
    if (previous === undefined) delete process.env.DYNAMSOFT_LICENSE_HOME;
    else process.env.DYNAMSOFT_LICENSE_HOME = previous;
    rmSync(home, { recursive: true, force: true });
  }
});

test("license tools can be switched off for a shared deployment", () => {
  assert.equal(licenseToolsEnabled({}), true);
  assert.equal(licenseToolsEnabled({ MCP_LICENSE_TOOLS: "on" }), true);
  assert.equal(licenseToolsEnabled({ MCP_LICENSE_TOOLS: "" }), true);
  for (const value of ["off", "OFF", "false", "0", "no", " off "]) {
    assert.equal(licenseToolsEnabled({ MCP_LICENSE_TOOLS: value }), false, `${value} should disable`);
  }
});
