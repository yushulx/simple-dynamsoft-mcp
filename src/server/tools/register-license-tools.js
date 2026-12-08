// License provisioning tools, merged from dynamsoft-license-mcp.
//
// The provisioning policy lives in src/license/acquire.js: prefer what we
// already have, then what the account already holds, and only then spend one of
// the portal's limited trial requests.
//
// Two tools, two audiences. `prepare_trial_license` returns a status and a
// target and never the key, so a chat transcript can show it safely.
// `get_trial_license` returns the full key and is meant for application
// processes outside a model conversation.

import { z } from "zod";

import { acquireLicense } from "../../license/acquire.js";
import { PACKAGE_NAMES, PRODUCT_NAMES, normalizePackage, normalizeProduct, trialPageUrl } from "../../license/catalog.js";
import { buildLicenseGuide, normalizePlatform, packageForPlatform, PLATFORMS } from "../../license/guides.js";
import { decodeKey, maskKey, parsePortalDate } from "../../license/license.js";
import { LICENSE_FILE, readJson } from "../../license/store.js";

function textResult(value) {
  return { content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] };
}

function errorResult(error) {
  const message = error instanceof Error ? error.message : String(error);
  return { isError: true, content: [{ type: "text", text: message }] };
}

const trialInputs = {
  product: z.enum(PRODUCT_NAMES).optional().describe("Product. Default dcv."),
  package: z.enum(PACKAGE_NAMES).optional().describe("Edition. Default cross-platform; pick web/mobile/desktop to match the app."),
  wait_ms: z.number().int().min(0).max(240000).optional().describe("Sign-in wait in milliseconds. Default 45000.")
};

const preparationStatuses = new Set(["ok", "login_required", "email_sent", "unavailable"]);

/* Invalid fields collapse to a sentinel so an SDK validation error can never
   echo the caller's input back into the conversation. */
function preparationError() {
  return { ...textResult({ status: "error" }), isError: true };
}

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false
};

const PROVISIONING_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true
};

/* Set MCP_LICENSE_TOOLS=off to leave the tools out entirely — useful for the
   shared HTTP deployment, where opening a browser on the server host is not
   something a remote caller should be able to trigger. */
export function licenseToolsEnabled(env = process.env) {
  const value = String(env.MCP_LICENSE_TOOLS ?? "").trim().toLowerCase();
  return !(value === "off" || value === "false" || value === "0" || value === "no");
}

export function registerLicenseTools({ server }) {
  server.registerTool(
    "prepare_trial_license",
    {
      title: "Prepare a Dynamsoft trial license",
      description: [
        "Prepare a trial license in the local server cache.",
        "",
        "WHEN TO USE:",
        "- The user is about to write or run Dynamsoft SDK code and needs a license key.",
        "- Call it before handing out setup code, so the key exists when the app runs.",
        "",
        "WHEN NOT TO USE:",
        "- If the user only wants to know how to wire a key in, use get_license_guide — it needs no portal session.",
        "- If the user prefers to apply by hand, use get_trial_page_url.",
        "",
        "PARAMETERS:",
        "- product: dcv, dbr, dwt, ddv, mrz, mds, mwc, dwt-ddv. Default dcv.",
        "- package: cross-platform, web, mobile, desktop. Default cross-platform; match the app's platform.",
        "- wait_ms: how long to wait for the browser sign-in, 0-240000. Default 45000.",
        "",
        "RETURNS: status, product and package ONLY — never the key. On status=login_required a browser window was opened on the Dynamsoft Google sign-in page; let the user finish signing in, then call again. May open a browser and may consume one of the account's trial requests when no valid key is available.",
        "",
        "RELATED TOOLS: get_trial_license (returns the key itself), get_license_guide (wiring code), describe_license (inspect a cached key), get_trial_page_url (manual application)."
      ].join("\n"),
      // Convert invalid fields to a sentinel so SDK validation errors cannot echo input in chat.
      inputSchema: {
        product: trialInputs.product.catch(null),
        package: trialInputs.package.catch(null),
        wait_ms: trialInputs.wait_ms.catch(null)
      },
      annotations: PROVISIONING_ANNOTATIONS
    },
    async ({ product = "dcv", package: packageName = "cross-platform", wait_ms: waitMs = 45000 }) => {
      if (product === null || packageName === null || waitMs === null) return preparationError();
      try {
        const { status } = await acquireLicense({ product, package: packageName, waitMs });
        if (!preparationStatuses.has(status)) return preparationError();
        return textResult({ status, product, package: packageName });
      } catch {
        return preparationError();
      }
    }
  );

  server.registerTool(
    "get_trial_license",
    {
      title: "Get Dynamsoft trial license key",
      description: [
        "Return a full Dynamsoft trial license key to the caller.",
        "",
        "WHEN TO USE:",
        "- A programmatic client needs the key itself (to write into .env, CI secrets or a build config).",
        "",
        "WHEN NOT TO USE:",
        "- Inside a model conversation where the key would land in a transcript — use prepare_trial_license instead, which returns only a status.",
        "",
        "PARAMETERS:",
        "- product: dcv, dbr, dwt, ddv, mrz, mds, mwc, dwt-ddv.",
        "- package: cross-platform, web, mobile, desktop.",
        "- wait_ms: how long to wait for the browser sign-in, 0-240000. Default 45000.",
        "- force_refresh: ignore caches and ask the portal again. Consumes a trial request.",
        "",
        "RETURNS: a JSON object with status, the full licenseKey, a masked form, the expiry date and the source (cache, portal-list or portal-request). Reuses a cached key first, then any key already on the account, and only then spends a new trial request. With no saved portal session it opens the Dynamsoft Google sign-in in the browser and returns status=login_required until the user finishes; call it again afterwards — the session is reused, no second sign-in.",
        "",
        "RELATED TOOLS: prepare_trial_license (status only), describe_license (masked inspection), get_license_guide (wiring code)."
      ].join("\n"),
      inputSchema: {
        ...trialInputs,
        force_refresh: z.boolean().optional().describe("Ignore caches and ask the portal again. Consumes a trial request.")
      },
      annotations: PROVISIONING_ANNOTATIONS
    },
    async ({ product, package: packageName, wait_ms: waitMs, force_refresh: forceRefresh }) => {
      try {
        return textResult(await acquireLicense({
          product,
          package: packageName,
          waitMs: waitMs ?? 45000,
          forceRefresh: forceRefresh ?? false
        }));
      } catch (error) {
        return errorResult(error);
      }
    }
  );

  server.registerTool(
    "get_license_guide",
    {
      title: "License key wiring guide",
      description: [
        "How to wire a Dynamsoft license key into an app for a platform.",
        "",
        "WHEN TO USE:",
        "- Before writing any license setup code, so the initialization call matches the SDK.",
        "- When the user asks where to put the key or how to load it at startup.",
        "",
        "WHEN NOT TO USE:",
        "- If the user does not have a key yet — use prepare_trial_license or get_trial_page_url first.",
        "",
        "PARAMETERS:",
        "- product (required): dcv, dbr, dwt, ddv, mrz, mds, mwc, dwt-ddv.",
        "- platform (required): web, android, ios, flutter, react-native, maui, python, dotnet, java, cpp, nodejs.",
        "- framework: optional hint, e.g. react, vue, next, expo.",
        "",
        "RETURNS: markdown with the environment-variable convention, the exact initialization call for that product and platform, the edition to request for that platform, and the manual trial page URL. The key itself is always a placeholder or an environment variable, never a real value.",
        "",
        "RELATED TOOLS: prepare_trial_license (obtain a key), get_trial_page_url (manual application), describe_license (inspect a cached key)."
      ].join("\n"),
      inputSchema: {
        product: z.enum(PRODUCT_NAMES).describe("Product the key is for."),
        platform: z.enum(PLATFORMS).describe("Target platform."),
        framework: z.string().optional().describe("Optional framework hint, e.g. react, vue, next, expo.")
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async ({ product, platform, framework }) => {
      try {
        const resolved = normalizePlatform(platform);
        const productKey = normalizeProduct(product);
        const suggestedPackage = packageForPlatform(resolved);
        const guide = buildLicenseGuide({ product: productKey, platform: resolved });
        return textResult([
          guide,
          "",
          `Suggested edition for this platform: **${suggestedPackage}**.`,
          framework ? `Framework hint: ${framework} — initialize once at module load, before creating any capture component.` : "",
          "",
          `Trial page (manual): ${trialPageUrl(productKey, suggestedPackage)}`
        ].filter(Boolean).join("\n"));
      } catch (error) {
        return errorResult(error);
      }
    }
  );

  server.registerTool(
    "describe_license",
    {
      title: "Describe a license key",
      description: [
        "Inspect a license key without revealing it.",
        "",
        "WHEN TO USE:",
        "- The user asks whether a cached key is still valid, what it covers, or when it expires.",
        "- To confirm which product and edition the last acquired key belongs to.",
        "",
        "WHEN NOT TO USE:",
        "- If the caller needs the key value itself — use get_trial_license.",
        "",
        "PARAMETERS:",
        "- license_key: key to inspect. Omit to use the most recently acquired key.",
        "",
        "RETURNS: a masked preview, key length and format, organization id, handshake code, license server host, expiry date, product, edition and where it came from. Never returns the full key.",
        "",
        "RELATED TOOLS: get_trial_license (obtain a key), get_license_guide (wiring code)."
      ].join("\n"),
      inputSchema: {
        license_key: z.string().optional().describe("Key to inspect. Omit to use the last acquired key.")
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async ({ license_key: licenseKey }) => {
      try {
        let entry = null;
        if (licenseKey) {
          entry = { licenseKey };
        } else {
          const cache = readJson(LICENSE_FILE, {});
          const entries = Object.values(cache).filter((value) => value?.licenseKey);
          entries.sort((a, b) => new Date(b.obtainedAt ?? 0).getTime() - new Date(a.obtainedAt ?? 0).getTime());
          const latest = entries[0];
          if (!latest) {
            return textResult("No license has been cached yet.");
          }
          entry = latest;
        }
        const decoded = decodeKey(entry.licenseKey);
        const expiry = parsePortalDate(entry.expirationDate);
        return textResult({
          licenseKeyMasked: maskKey(entry.licenseKey),
          keyLength: entry.licenseKey.length,
          keyFormat: decoded.format,
          organizationId: decoded.organizationId ?? null,
          handshakeCode: decoded.handshakeCode ?? null,
          licenseServer: decoded.licenseServer ?? null,
          expirationDate: expiry ? expiry.toISOString() : null,
          product: entry.product ?? null,
          edition: entry.package ?? null,
          obtainedAt: entry.obtainedAt ?? null,
          source: entry.source ?? null,
          note: decoded.note ?? null
        });
      } catch (error) {
        return errorResult(error);
      }
    }
  );

  server.registerTool(
    "get_trial_page_url",
    {
      title: "Manual trial application URL",
      description: [
        "Official Dynamsoft trial-license page for a product and edition.",
        "",
        "WHEN TO USE:",
        "- The user prefers to apply by hand instead of signing in from this server.",
        "- Interactive sign-in is unavailable (no browser on the host, or Node older than 22).",
        "",
        "WHEN NOT TO USE:",
        "- If the user wants this server to fetch the key — use prepare_trial_license.",
        "",
        "PARAMETERS:",
        "- product: dcv, dbr, dwt, ddv, mrz, mds, mwc, dwt-ddv. Default dcv.",
        "- package: cross-platform, web, mobile, desktop. Default cross-platform.",
        "",
        "RETURNS: the trial page URL, the resolved product and edition, and a note that nothing is stored by this server when applying there.",
        "",
        "RELATED TOOLS: prepare_trial_license (sign in from this server), get_license_guide (wiring code)."
      ].join("\n"),
      inputSchema: {
        product: z.enum(PRODUCT_NAMES).optional(),
        package: z.enum(PACKAGE_NAMES).optional()
      },
      annotations: READ_ONLY_ANNOTATIONS
    },
    async ({ product, package: packageName }) => {
      try {
        const productKey = normalizeProduct(product ?? "dcv");
        const resolvedPackage = normalizePackage(packageName, productKey);
        return textResult({
          url: trialPageUrl(productKey, resolvedPackage),
          product: productKey,
          package: resolvedPackage,
          note: "Open this page and sign in there to get the key by email; nothing is stored by this server."
        });
      } catch (error) {
        return errorResult(error);
      }
    }
  );
}
