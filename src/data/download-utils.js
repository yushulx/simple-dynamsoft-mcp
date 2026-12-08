import { basename, dirname, join } from "node:path";
import { cpSync, existsSync, renameSync, rmSync } from "node:fs";

function sleepMs(delayMs) {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}

function parseHttpStatus(message) {
  const match = String(message || "").match(/HTTP\s+(\d{3})/i);
  if (!match) return 0;
  return Number.parseInt(match[1], 10);
}

function shouldRetryDownloadError(error) {
  const message = String(error?.message || "");
  const status = parseHttpStatus(message);
  if (status === 408 || status === 429) return true;
  if (status >= 500 && status <= 599) return true;

  if (error?.name === "AbortError") return true;
  if (/timed?\s*out/i.test(message)) return true;
  if (/ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN/i.test(message)) return true;
  return false;
}

function getBackoffDelayMs(attempt, baseDelayMs, maxDelayMs) {
  const exp = Math.max(0, attempt - 1);
  const delay = baseDelayMs * (2 ** exp);
  return Math.min(delay, maxDelayMs);
}

async function withRetry(operation, {
  maxAttempts,
  baseDelayMs,
  maxDelayMs,
  shouldRetry,
  onRetry
}) {
  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await operation(attempt);
    } catch (error) {
      lastError = error;
      const canRetry = attempt < maxAttempts && shouldRetry(error);
      if (!canRetry) throw error;
      const delayMs = getBackoffDelayMs(attempt, baseDelayMs, maxDelayMs);
      if (typeof onRetry === "function") {
        onRetry({ attempt, delayMs, error });
      }
      await sleepMs(delayMs);
    }
  }
  throw lastError || new Error("Retry operation failed");
}

function buildBackupPath(targetPath, { pathApi, now } = {}) {
  const activePathApi = pathApi || { basename, dirname, join };
  const nowValue = typeof now === "function" ? now : Date.now;
  const parent = activePathApi.dirname(targetPath);
  const repoName = activePathApi.basename(targetPath) || "repo";
  return activePathApi.join(parent, `${repoName}.bak-${nowValue()}`);
}

function isCrossDeviceError(error) {
  if (error?.code === "EXDEV") return true;
  return /EXDEV|cross-device|cross-device link/i.test(String(error?.message || ""));
}

/* rename(2) only works within one filesystem. Lazy hydration stages a repo
   under os.tmpdir() and moves it into the cache root, and on Windows those are
   routinely different drives (C: temp, D: cache), where rename fails with
   EXDEV. Copy then delete is slower but correct, so it is the fallback rather
   than an error the caller has to explain away. */
function moveDirectory(from, to, { rename = renameSync, copy = cpSync, remove = rmSync } = {}) {
  try {
    rename(from, to);
    return "rename";
  } catch (error) {
    if (!isCrossDeviceError(error)) throw error;
    copy(from, to, { recursive: true });
    remove(from, { recursive: true, force: true });
    return "copy";
  }
}

function replaceDirectoryWithRollback(targetPath, stagedPath, options = {}) {
  const { rename = renameSync, copy = cpSync, remove = rmSync } = options;
  const move = (from, to) => moveDirectory(from, to, { rename, copy, remove });
  const backupPath = buildBackupPath(targetPath, options);
  let movedExisting = false;
  try {
    if (existsSync(targetPath)) {
      move(targetPath, backupPath);
      movedExisting = true;
    }

    move(stagedPath, targetPath);
    if (movedExisting && existsSync(backupPath)) {
      remove(backupPath, { recursive: true, force: true });
    }
  } catch (error) {
    if (existsSync(targetPath)) {
      remove(targetPath, { recursive: true, force: true });
    }
    if (movedExisting && existsSync(backupPath)) {
      move(backupPath, targetPath);
    }
    throw error;
  }
}

function buildHydrationFailureMessage({ reason, scopeSummary }) {
  const lines = [
    `Lazy hydration failed: ${reason}`,
    scopeSummary ? `Scope: ${scopeSummary}` : "",
    "Try one of the following:",
    "- retry the same request",
    "- set MCP_DATA_HYDRATION_MODE=eager to prefetch repos at startup",
    "- set MCP_DATA_DOWNLOAD_TIMEOUT_MS to a higher value in slow networks"
  ].filter(Boolean);
  return lines.join("\n");
}

export {
  shouldRetryDownloadError,
  withRetry,
  buildBackupPath,
  isCrossDeviceError,
  moveDirectory,
  replaceDirectoryWithRollback,
  buildHydrationFailureMessage
};
