// The tool surface the server is expected to expose, shared by the unit,
// integration and legacy script tests so a new tool is declared once.
//
// Two groups are optional per deployment: the license tools open a browser on
// the host and the generator tools write files there, so a shared HTTP
// deployment can switch either off. The expectations below mirror that switch
// rather than hard-coding one shape.

const DOC_TOOLS = [
  "get_index",
  "search",
  "read_document",
  "list_samples",
  "resolve_version",
  "get_quickstart",
  "get_sample_files"
];

const LICENSE_TOOLS = [
  "prepare_trial_license",
  "get_trial_license",
  "get_license_guide",
  "describe_license",
  "get_trial_page_url"
];

const GENERATOR_TOOLS = [
  "generate_test_images",
  "generate_id_card_test_images",
  "generate_mrz_test_images",
  "describe_test_image_generators"
];

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false
};

// Reaches the Dynamsoft portal and may spend one of the account's trial
// requests, so it is neither read-only nor idempotent.
const PROVISIONING = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: true
};

// Writes PNGs and annotations.json under the allowed output root. Same input
// and seed give the same files, so it stays idempotent.
const WRITES_FILES = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false
};

const ANNOTATIONS = new Map([
  ...DOC_TOOLS.map((name) => [name, READ_ONLY]),
  ["prepare_trial_license", PROVISIONING],
  ["get_trial_license", PROVISIONING],
  ["get_license_guide", READ_ONLY],
  ["describe_license", READ_ONLY],
  ["get_trial_page_url", READ_ONLY],
  ["generate_test_images", WRITES_FILES],
  ["generate_mrz_test_images", WRITES_FILES],
  ["generate_id_card_test_images", WRITES_FILES],
  ["describe_test_image_generators", READ_ONLY]
]);

function isEnabled(value) {
  const normalized = String(value ?? "").trim().toLowerCase();
  return !(normalized === "off" || normalized === "false" || normalized === "0" || normalized === "no");
}

function expectedToolNames(env = process.env) {
  const names = [...DOC_TOOLS];
  if (isEnabled(env.MCP_LICENSE_TOOLS)) names.push(...LICENSE_TOOLS);
  if (isEnabled(env.MCP_TEST_IMAGE_TOOLS)) names.push(...GENERATOR_TOOLS);
  return names;
}

function expectedAnnotations(toolName) {
  return ANNOTATIONS.get(toolName);
}

export {
  DOC_TOOLS,
  LICENSE_TOOLS,
  GENERATOR_TOOLS,
  READ_ONLY,
  PROVISIONING,
  WRITES_FILES,
  expectedToolNames,
  expectedAnnotations
};
