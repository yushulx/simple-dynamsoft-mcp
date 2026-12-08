import { createHmac, randomBytes } from "node:crypto";
import { createLogEntry, logEvent } from "./logging.js";
import { getRequestLogFile } from "./request-log-file.js";

// JSON-RPC methods whose parameters and responses are logged. These are the
// user-driven operations worth reviewing (what was asked, what was returned).
const LOGGED_METHODS = new Map([
  ["tools/call", "tool_call"],
  ["resources/read", "resource_read"]
]);

// Tools whose answer is a set of results. A call that returns none is the
// signal the eval and synonym work runs on, so it is derived here rather than
// per handler: the request log already carries the full response, and a
// dedicated flag keeps it queryable without parsing bodies.
const RETRIEVAL_TOOLS = new Set(["search", "list_samples"]);

// A DLS2 envelope, or the legacy `t0…` form Dynamic Web TWAIN uses. The
// detailed log writes arguments and responses to disk, and `get_trial_license`
// returns a key by design, so a key must never survive into a log file.
const LICENSE_KEY_PATTERN = /DLS2[A-Za-z0-9+/=]{8,}|\bt0[A-Za-z0-9]{16,}\b/g;
const REDACTED_KEY = "[redacted-license-key]";

function redactLicenseKeys(value) {
  if (typeof value === "string") return value.replace(LICENSE_KEY_PATTERN, REDACTED_KEY);
  if (Array.isArray(value)) return value.map(redactLicenseKeys);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, redactLicenseKeys(entry)]));
  }
  return value;
}

function countResultLinks(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return undefined;
  let count = 0;
  for (const item of content) {
    if (item?.type === "resource_link") count += 1;
  }
  return count;
}

// Detailed entries go to disk, so arguments/responses are kept whole unless
// MCP_LOG_MAX_FIELD_CHARS sets a cap.
const DEFAULT_MAX_FIELD_CHARS = 0;
const MAX_PENDING_REQUESTS = 1000;
const MAX_USER_AGENT_CHARS = 256;
// Cap for caller-controlled scalars (uri, tool name, JSON-RPC id).
const MAX_SCALAR_CHARS = 1024;
const CLIENT_IP_MODES = new Set(["hash", "full", "off"]);

// Salt for hashed client ids, so they are not reversible by brute forcing the
// IPv4 space without it. Use MCP_LOG_IP_SALT (a deployment secret) for ids that
// are stable across restarts and replicas. Without it, a per-process salt is
// used: ids only group requests within one process lifetime. The salt is never
// written next to the logs it de-identifies.
const processSalt = randomBytes(32).toString("hex");

function resolveIpSalt(env = process.env) {
  return env.MCP_LOG_IP_SALT || processSalt;
}

function readBoolEnv(env, key, fallback) {
  const value = env[key];
  if (value === undefined || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(value).trim().toLowerCase());
}

function isRequestLoggingEnabled(env = process.env) {
  return readBoolEnv(env, "MCP_LOG_REQUESTS", true);
}

function resolveMaxFieldChars(env = process.env) {
  const raw = env.MCP_LOG_MAX_FIELD_CHARS;
  if (raw === undefined || raw === "") return DEFAULT_MAX_FIELD_CHARS;
  const parsed = Number.parseInt(String(raw), 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : DEFAULT_MAX_FIELD_CHARS;
}

// IP-derived fields are personal data, so they are opt-in.
function resolveClientIpMode(env = process.env) {
  const mode = String(env.MCP_LOG_CLIENT_IP || "").trim().toLowerCase();
  return CLIENT_IP_MODES.has(mode) ? mode : "off";
}

// Bounds a logged value when a cap is configured. 0 disables the limit.
function limitForLog(value, maxChars) {
  if (value === undefined || !maxChars) return value;
  let text;
  try {
    text = JSON.stringify(value);
  } catch {
    return "[unserializable]";
  }
  if (text === undefined || text.length <= maxChars) return value;
  return { truncated: true, original_chars: text.length, preview: text.slice(0, maxChars) };
}

// Bounds caller-controlled fields that are expected to be short (uri, tool
// name, JSON-RPC id, error message) even when the caller sends something else.
function capScalar(value) {
  if (typeof value !== "string") return limitForLog(value, MAX_SCALAR_CHARS);
  if (value.length <= MAX_SCALAR_CHARS) return value;
  return `${value.slice(0, MAX_SCALAR_CHARS)}...[truncated ${value.length - MAX_SCALAR_CHARS} chars]`;
}

function normalizeIp(value) {
  let ip = String(value || "").trim();
  if (!ip) return "";
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(ip);
  if (bracketed) ip = bracketed[1];
  const ipv4WithPort = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(ip);
  if (ipv4WithPort) ip = ipv4WithPort[1];
  if (ip.toLowerCase().startsWith("::ffff:") && ip.includes(".")) ip = ip.slice(7);
  return ip;
}

// X-Forwarded-For is client-controlled unless a proxy in front of the server
// rewrites it, so it is only honored with MCP_LOG_TRUST_PROXY=true (e.g. Azure
// Container Apps ingress). The trusted proxy appends the peer it saw, so the
// right-most entry is the one a client cannot spoof. Otherwise the socket peer
// is used.
function resolveClientIp(req, env = process.env) {
  if (readBoolEnv(env, "MCP_LOG_TRUST_PROXY", false)) {
    const forwarded = req?.headers?.["x-forwarded-for"];
    const header = Array.isArray(forwarded) ? forwarded.join(",") : forwarded;
    if (header) {
      const parts = String(header).split(",").map((part) => part.trim()).filter(Boolean);
      if (parts.length > 0) return normalizeIp(parts[parts.length - 1]);
    }
  }
  return normalizeIp(req?.socket?.remoteAddress);
}

function describeClientIp(ip, env = process.env) {
  if (!ip) return {};
  const mode = resolveClientIpMode(env);
  if (mode === "off") return {};
  if (mode === "full") return { client_ip: ip };
  const salt = resolveIpSalt(env);
  return { client_id: createHmac("sha256", salt).update(ip).digest("hex").slice(0, 16) };
}

function buildHttpRequestContext(req, env = process.env) {
  const context = { transport: "http" };
  if (resolveClientIpMode(env) !== "off") {
    Object.assign(context, describeClientIp(resolveClientIp(req, env), env));
  }
  const userAgent = req?.headers?.["user-agent"];
  if (userAgent) context.user_agent = String(userAgent).slice(0, MAX_USER_AGENT_CHARS);
  return context;
}

function isResponse(message) {
  return Boolean(message) && message.id !== undefined && message.id !== null
    && ("result" in message || "error" in message);
}

function jsonLength(value) {
  try {
    return JSON.stringify(value)?.length ?? 0;
  } catch {
    return undefined;
  }
}

// One entry per tools/call or resources/read. stderr gets a short summary
// (what was called, outcome, duration, response size). The detailed entry
// (arguments, full response, caller context) is appended to the request log
// file when MCP_REQUEST_LOG_DIR is set. Hooks the transport so every tool and
// resource handler is covered without per-handler code. Safe to call before or
// after server.connect(transport).
function attachRequestLogging(transport, context = {}, {
  env = process.env,
  now = Date.now,
  file = getRequestLogFile(env)
} = {}) {
  if (!isRequestLoggingEnabled(env)) return transport;
  const maxChars = resolveMaxFieldChars(env);
  const pending = new Map();

  const previousOnMessage = transport.onmessage;
  transport.onmessage = (message, extra) => {
    const event = message && message.id !== undefined ? LOGGED_METHODS.get(message.method) : undefined;
    if (event) {
      if (pending.size >= MAX_PENDING_REQUESTS) {
        pending.delete(pending.keys().next().value);
      }
      pending.set(message.id, { event, params: message.params || {}, startedAt: now() });
    }
    previousOnMessage?.(message, extra);
  };

  function record(message, request, durationMs, sendError) {
    const params = request.params;
    const isToolCall = request.event === "tool_call";
    const rpcError = message.error;
    const level = rpcError || sendError ? "warn" : "info";
    const resultLinks = rpcError ? undefined : countResultLinks(message.result);
    const isRetrievalCall = isToolCall && RETRIEVAL_TOOLS.has(params.name);
    const summary = {
      ...context,
      request_id: capScalar(message.id),
      tool: isToolCall ? capScalar(params.name) : undefined,
      uri: isToolCall ? undefined : capScalar(params.uri),
      duration_ms: durationMs,
      is_error: Boolean(rpcError) || message.result?.isError === true,
      result_links: resultLinks,
      // Only a retrieval call that answered with nothing counts: an error is
      // already flagged, and "no exact results but related samples" still
      // returns links, so it is degraded rather than empty.
      zero_results: !rpcError && isRetrievalCall && resultLinks === 0 ? true : undefined,
      error: rpcError ? { code: rpcError.code, message: capScalar(rpcError.message) } : undefined,
      send_failed: sendError ? true : undefined,
      send_error: sendError ? capScalar(sendError instanceof Error ? sendError.message : String(sendError)) : undefined
    };

    logEvent("mcp", request.event, {
      ...summary,
      response_chars: rpcError ? undefined : jsonLength(message.result)
    }, { level, env });

    file?.write(createLogEntry("mcp", request.event, {
      ...summary,
      arguments: isToolCall ? redactLicenseKeys(limitForLog(params.arguments || {}, maxChars)) : undefined,
      response: rpcError ? undefined : redactLicenseKeys(limitForLog(message.result, maxChars))
    }, level));
  }

  // Logged after the transport accepts the response, so an entry reflects
  // delivery; a rejected send is logged with send_failed and rethrown.
  // duration_ms measures handler time (request received -> response ready).
  const originalSend = transport.send.bind(transport);
  transport.send = async (message, options) => {
    const request = isResponse(message) ? pending.get(message.id) : undefined;
    if (!request) return originalSend(message, options);
    pending.delete(message.id);
    const durationMs = now() - request.startedAt;
    try {
      const result = await originalSend(message, options);
      record(message, request, durationMs, null);
      return result;
    } catch (error) {
      record(message, request, durationMs, error);
      throw error;
    }
  };

  return transport;
}

export {
  attachRequestLogging,
  buildHttpRequestContext,
  describeClientIp,
  limitForLog,
  redactLicenseKeys,
  resolveClientIp
};
