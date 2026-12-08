import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, win32 } from "node:path";
import { tmpdir } from "node:os";
import {
  withRetry,
  shouldRetryDownloadError,
  buildHydrationFailureMessage,
  isCrossDeviceError,
  moveDirectory,
  replaceDirectoryWithRollback,
  buildBackupPath
} from "../../src/data/download-utils.js";

test("withRetry retries retryable failures and succeeds", async () => {
  let attempts = 0;
  const result = await withRetry(
    async () => {
      attempts += 1;
      if (attempts < 3) {
        throw new Error("HTTP 503 temporary outage");
      }
      return "ok";
    },
    {
      maxAttempts: 3,
      baseDelayMs: 1,
      maxDelayMs: 2,
      shouldRetry: shouldRetryDownloadError
    }
  );

  assert.equal(result, "ok");
  assert.equal(attempts, 3);
});

test("withRetry does not retry non-retryable failures", async () => {
  let attempts = 0;
  await assert.rejects(
    () => withRetry(
      async () => {
        attempts += 1;
        throw new Error("HTTP 404 not found");
      },
      {
        maxAttempts: 3,
        baseDelayMs: 1,
        maxDelayMs: 2,
        shouldRetry: shouldRetryDownloadError
      }
    ),
    /HTTP 404/
  );
  assert.equal(attempts, 1);
});

test("replaceDirectoryWithRollback swaps directory content", () => {
  const root = mkdtempSync(join(tmpdir(), "mcp-atomic-replace-"));
  const target = join(root, "target");
  const staged = join(root, "staged");
  mkdirSync(target, { recursive: true });
  mkdirSync(staged, { recursive: true });
  writeFileSync(join(target, "old.txt"), "old");
  writeFileSync(join(staged, "new.txt"), "new");

  replaceDirectoryWithRollback(target, staged);
  assert.equal(readFileSync(join(target, "new.txt"), "utf8"), "new");

  rmSync(root, { recursive: true, force: true });
});

test("isCrossDeviceError recognises EXDEV by code and by message", () => {
  assert.equal(isCrossDeviceError({ code: "EXDEV" }), true);
  assert.equal(isCrossDeviceError(new Error("EXDEV: cross-device link not permitted")), true);
  assert.equal(isCrossDeviceError(new Error("EPERM: operation not permitted")), false);
  assert.equal(isCrossDeviceError(undefined), false);
});

test("moveDirectory falls back to copy when rename crosses devices", () => {
  const root = mkdtempSync(join(tmpdir(), "mcp-move-directory-"));
  const from = join(root, "from");
  const to = join(root, "to");
  mkdirSync(from, { recursive: true });
  writeFileSync(join(from, "file.txt"), "payload");

  const exdev = Object.assign(new Error("EXDEV: cross-device link not permitted"), { code: "EXDEV" });
  const how = moveDirectory(from, to, {
    rename: () => { throw exdev; }
  });

  assert.equal(how, "copy");
  assert.equal(readFileSync(join(to, "file.txt"), "utf8"), "payload");
  assert.equal(existsSync(from), false, "the staged copy is removed after a successful copy");

  rmSync(root, { recursive: true, force: true });
});

test("moveDirectory rethrows a rename failure that is not cross-device", () => {
  const root = mkdtempSync(join(tmpdir(), "mcp-move-directory-"));
  const from = join(root, "from");
  mkdirSync(from, { recursive: true });

  assert.throws(
    () => moveDirectory(from, join(root, "to"), {
      rename: () => { throw Object.assign(new Error("EPERM"), { code: "EPERM" }); }
    }),
    /EPERM/
  );

  rmSync(root, { recursive: true, force: true });
});

test("replaceDirectoryWithRollback still swaps when the staged move crosses devices", () => {
  const root = mkdtempSync(join(tmpdir(), "mcp-atomic-replace-exdev-"));
  const target = join(root, "target");
  const staged = join(root, "staged");
  mkdirSync(target, { recursive: true });
  mkdirSync(staged, { recursive: true });
  writeFileSync(join(target, "old.txt"), "old");
  writeFileSync(join(staged, "new.txt"), "new");

  const realRename = renameSync;
  replaceDirectoryWithRollback(target, staged, {
    rename: (from, to) => {
      // Only the staged -> target move crosses devices in this scenario.
      if (String(from).includes("staged")) {
        throw Object.assign(new Error("EXDEV: cross-device link not permitted"), { code: "EXDEV" });
      }
      return realRename(from, to);
    }
  });

  assert.equal(readFileSync(join(target, "new.txt"), "utf8"), "new");
  assert.equal(existsSync(join(target, "old.txt")), false);
  assert.equal(existsSync(staged), false);

  rmSync(root, { recursive: true, force: true });
});

test("buildHydrationFailureMessage returns actionable guidance", () => {
  const message = buildHydrationFailureMessage({
    reason: "HTTP 503 for docs repo",
    scopeSummary: "product=dbr edition=web type=doc"
  });

  assert.match(message, /Lazy hydration failed/);
  assert.match(message, /MCP_DATA_HYDRATION_MODE=eager/);
  assert.match(message, /product=dbr edition=web type=doc/);
});

test("buildBackupPath handles Windows absolute target paths", () => {
  const targetPath = "C:\\temp\\simple-dynamsoft-mcp\\data\\documentation\\web-twain-docs";
  const backupPath = buildBackupPath(targetPath, {
    pathApi: win32,
    now: () => 1772844864041
  });

  assert.equal(
    backupPath,
    "C:\\temp\\simple-dynamsoft-mcp\\data\\documentation\\web-twain-docs.bak-1772844864041"
  );
});
