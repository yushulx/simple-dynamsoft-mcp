import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ensureDataScopesHydrated } from "../data/bootstrap.js";
import { DELIVERY_LINKS, normalizeDelivery, stripCodeFromToolResult, toLinksOnlyResource } from "./helpers/delivery.js";
import { createScopeHydrator } from "./helpers/server-helpers.js";
import { registerResourceHandlers } from "./resources/register-resources.js";
import { createIndexedResourceReader } from "./resources/read-indexed-resource.js";
import { registerIndexTools } from "./tools/register-index-tools.js";
import { registerDocumentTools } from "./tools/register-document-tools.js";
import { registerSampleTools } from "./tools/register-sample-tools.js";
import { registerVersionTools } from "./tools/register-version-tools.js";
import { registerQuickstartTools } from "./tools/register-quickstart-tools.js";
import { registerProjectTools } from "./tools/register-project-tools.js";
import { registerLicenseTools, licenseToolsEnabled } from "./tools/register-license-tools.js";
import { registerGeneratorTools, generatorToolsEnabled } from "./tools/register-generator-tools.js";

// `delivery` is "full" (default) or "links": a links-only connection gets docs
// and sample links but no code blocks or file contents from any tool or
// resource (see helpers/delivery.js).
export function createMcpServerInstance({ pkgVersion, resourceIndexApi, ragApi, delivery }) {
  const linksOnly = normalizeDelivery(delivery) === DELIVERY_LINKS;
  const withLicenseTools = licenseToolsEnabled();
  const withGeneratorTools = generatorToolsEnabled();
  const {
    registry,
    LATEST_VERSIONS,
    LATEST_MAJOR,
    discoverDwtSamples,
    discoverDcvMobileSamples,
    discoverDcvWebSamples,
    findCodeFilesInSample,
    getMobileSamplePath,
    getDbrServerSamplePath,
    getDcvMobileSamplePath,
    getDcvServerSamplePath,
    getDcvWebSamplePath,
    getMrzWebSamplePath,
    getMdsWebSamplePath,
    getDwtSamplePath,
    getDdvSamplePath,
    getSampleSourceUrl,
    getSampleUriSourceUrl,
    resolveSampleUriPath,
    readCodeFile,
    getMainCodeFile,
    ensureLatestMajor,
    parseResourceUri,
    parseSampleUri,
    getSampleIdFromUri,
    getSampleEntries,
    buildIndexData,
    getDisplayEdition,
    getDisplayPlatform,
    formatScopeLabel,
    getPinnedResources,
    readResourceContent: readRawResourceContent,
    refreshResourceIndex,
    normalizePlatform,
    normalizeApiLevel,
    normalizeSampleName,
    normalizeProduct,
    normalizeEdition,
    resourceIndex,
    getWebSamplePath
  } = resourceIndexApi;

  const {
    searchResources: searchAllResources,
    getSampleSuggestions: suggestAllSamples,
    refreshRagIndexes
  } = ragApi;

  // Search excerpts are cut at character offsets, so one can start inside a
  // fenced example with no fence left to strip. Links-only connections get no
  // excerpts; titles, summaries, and public links remain.
  const withoutExcerpts = (entries) => entries.map(({ matchedSnippet, matchedPassage, ...entry }) => entry);
  const searchResources = linksOnly
    ? async (...args) => withoutExcerpts(await searchAllResources(...args))
    : searchAllResources;
  const getSampleSuggestions = linksOnly
    ? async (...args) => withoutExcerpts(await suggestAllSamples(...args))
    : suggestAllSamples;

  const ensureScopeHydrated = createScopeHydrator({
    ensureDataScopesHydrated,
    refreshResourceIndex,
    refreshRagIndexes
  });

  const server = new McpServer({
    name: "simple-dynamsoft-mcp",
    version: pkgVersion,
    description: "MCP server for the public Dynamsoft offerings: Barcode Reader (DBR), Capture Vision (DCV), Dynamic Web TWAIN (DWT), Document Viewer (DDV), MRZ, MDS, and Batch Barcode Scanner (BBS). Includes guidance for choosing the right public product by workflow."
  }, {
    instructions: [
      "This server answers questions about seven public Dynamsoft offerings: DBR, DCV, DWT, DDV, MRZ, MDS, BBS.",
      "",
      "How to use it:",
      "- Call get_index first to see valid product/edition/platform combinations before asking the user anything. Its productSelection.capabilities lists known facts (OCR, VIN, ID documents, batch scanning) that take precedence over inference; for other capabilities, search before saying something is not offered.",
      "- To recommend products for a described workflow, call read_document with productSelection.guideUri from get_index and follow that guide.",
      "- To answer from documentation: call search. When a matched passage in the search response covers the question, answer from it and cite its Source URL. Otherwise call read_document with the exact doc:// uri it returned, base the answer on that text, and cite the public documentation URL it contains. Do not answer from search summaries alone or hand doc:// links to the user.",
      "- For sample:// results, call get_sample_files with resource_uri to get the complete sample project.",
      "- Only ask the user to disambiguate dimensions that actually vary for the chosen product. Do NOT ask about dimensions that don't apply.",
      "",
      "Platform/edition rules (important):",
      "- DBR (Dynamsoft Barcode Reader) and DCV (Dynamsoft Capture Vision) have multiple editions: DBR mobile/web/server, DCV core/mobile/web/server. Ask which one when it is unclear.",
      "- DBR vs DCV: DBR is a submodule of DCV, so the same CaptureVisionRouter code works with either package after changing the import. Pick DBR for barcode-only work; pick DCV the moment a second capability is needed (document normalization, label/MRZ recognition, code parsing), or when the UX must differ from the packaged MRZ Scanner / MDS flows.",
      "- DWT (Dynamic Web TWAIN), DDV (Document Viewer), MRZ (MRZ Scanner), and MDS (Mobile Document Scanner) are web/JavaScript-only in this MCP. NEVER ask the user which platform or language for these — there is no .NET/Java/C++/mobile option here. Go straight to the web quickstart or samples.",
      "- BBS (Batch Barcode Scanner) is a ready-made Android/iOS app, not an SDK: it has only documentation, no quickstart or code samples. NEVER ask the user which programming language for it. The Android and iOS apps release separately, so ask which app (android or ios) only when the answer differs by app, such as versions or release notes. Answer from search and read_document; for integration, point to its result export (CSV/images, sharing, cloud), or to DBR when the user wants multi-barcode scanning inside their own app.",
      "",
      "api_level rule:",
      "- api_level (high-level / low-level) applies ONLY to DBR mobile. Never ask about it, or pass it, for web, server, or any product other than DBR mobile.",
      "",
      "For scopes with no packaged product here (e.g. MRZ or document scanning on mobile/server), use DCV: it is indexed with its own editions, docs and server scenario samples. For BBS, the quickstart and sample tools return its documentation and integration links.",
      "",
      "Companion skills:",
      "- This server is the retrieval and provisioning layer: documentation, samples, versions, trial licenses and test images. If Dynamsoft SDK skills are installed (for example dynamsoft-sdk-skill), use them for implementation patterns, product trade-offs and pitfalls, and use this server for the facts they point at. Do not restate a skill's code patterns from memory, and do not re-derive what a skill already answers — search or read the document instead.",
      ...(withLicenseTools
        ? [
          "",
          "Trial licenses:",
          "- When the user is about to write or run SDK code and has no key, call prepare_trial_license first. It returns a status only, never the key, so it is safe inside a chat transcript.",
          "- Use get_trial_license only when a program outside the conversation needs the key value itself. Use get_license_guide for the wiring code and get_trial_page_url when the user prefers to apply by hand."
        ]
        : []),
      ...(withGeneratorTools
        ? [
          "",
          "Test images:",
          "- To measure an SDK's read rate, accuracy or speed, call generate_test_images (barcodes, QR codes) or generate_mrz_test_images (passports, ID cards, visas). Both are seeded: the same seed and settings reproduce the same test cases, so versions and settings can be compared on identical input.",
          "- Each run writes the PNGs and an annotations.json with the expected decode results and corner quads. Call describe_test_image_generators first to see valid symbologies, presets and degradation rows."
        ]
        : []),
      ...(linksOnly
        ? ["", "This connection serves links only: code blocks and sample file contents are omitted. When the user asks for code, a sample, or a demo, share the sample's GitHub source link (Source/source_url in tool output) and a documentation link."]
        : [])
    ].join("\n")
  });

  const readResourceContent = linksOnly
    ? async (uri) => toLinksOnlyResource(await readRawResourceContent(uri), { getSampleUriSourceUrl })
    : readRawResourceContent;

  if (linksOnly) {
    // Every tool result passes through the same filter, so no tool can hand
    // this connection a fenced code block, including documents and quickstarts.
    const registerTool = server.registerTool.bind(server);
    server.registerTool = (name, config, handler) => registerTool(name, config, async (...args) => stripCodeFromToolResult(await handler(...args)));
  }

  const readIndexedResource = createIndexedResourceReader({
    parseResourceUri,
    ensureLatestMajor,
    readResourceContent
  });

  registerIndexTools({
    server,
    ensureScopeHydrated,
    ensureLatestMajor,
    normalizeProduct,
    normalizePlatform,
    normalizeEdition,
    buildIndexData,
    getSampleIdFromUri,
    formatScopeLabel,
    searchResources,
    normalizeSampleName,
    getSampleEntries,
    getSampleSuggestions,
    getSampleUriSourceUrl
  });

  registerDocumentTools({
    server,
    readIndexedResource
  });

  registerSampleTools({
    server,
    registry,
    ensureScopeHydrated,
    ensureLatestMajor,
    normalizeProduct,
    normalizePlatform,
    normalizeEdition,
    getSampleEntries,
    getSampleIdFromUri,
    getDisplayEdition,
    getDisplayPlatform,
    getSampleUriSourceUrl
  });

  registerVersionTools({
    server,
    ensureLatestMajor,
    normalizeProduct,
    normalizePlatform,
    normalizeEdition,
    LATEST_MAJOR,
    LATEST_VERSIONS
  });

  registerQuickstartTools({
    server,
    registry,
    ensureScopeHydrated,
    ensureLatestMajor,
    normalizeProduct,
    normalizePlatform,
    normalizeEdition,
    normalizeApiLevel,
    discoverDcvMobileSamples,
    discoverDcvWebSamples,
    findCodeFilesInSample,
    getMobileSamplePath,
    getDbrServerSamplePath,
    getDcvMobileSamplePath,
    getDcvServerSamplePath,
    getDcvWebSamplePath,
    getDwtSamplePath,
    getDdvSamplePath,
    readCodeFile,
    getMainCodeFile,
    getWebSamplePath,
    getMrzWebSamplePath,
    getSampleSuggestions,
    getSampleIdFromUri,
    formatScopeLabel,
    getSampleSourceUrl
  });

  registerProjectTools({
    server,
    ensureScopeHydrated,
    ensureLatestMajor,
    normalizeProduct,
    normalizePlatform,
    normalizeEdition,
    normalizeApiLevel,
    normalizeSampleName,
    parseResourceUri,
    parseSampleUri,
    formatScopeLabel,
    getSampleIdFromUri,
    discoverDwtSamples,
    getMobileSamplePath,
    getWebSamplePath,
    getDbrServerSamplePath,
    getDcvMobileSamplePath,
    getDcvServerSamplePath,
    getDcvWebSamplePath,
    getMrzWebSamplePath,
    getMdsWebSamplePath,
    getDwtSamplePath,
    getDdvSamplePath,
    getSampleSourceUrl,
    resolveSampleUriPath,
    getSampleSuggestions,
    linksOnly
  });

  // Provisioning and file-writing tools come last: they are the only tools
  // that reach outside this process, and both can be switched off per
  // deployment (MCP_LICENSE_TOOLS / MCP_TEST_IMAGE_TOOLS).
  if (withLicenseTools) {
    registerLicenseTools({ server });
  }

  if (withGeneratorTools) {
    registerGeneratorTools({ server });
  }

  registerResourceHandlers({
    server,
    getPinnedResources,
    readResourceContent,
    readIndexedResource
  });

  return server;
}
