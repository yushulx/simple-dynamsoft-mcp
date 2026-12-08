import { createServer as createHttpServer } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { logEvent } from "../../observability/logging.js";
import { attachRequestLogging, buildHttpRequestContext } from "../../observability/request-logging.js";
import { DELIVERY_FULL, normalizeDelivery } from "../helpers/delivery.js";
import { closeRequestLogFile } from "../../observability/request-log-file.js";

async function startHttpServer({
  host,
  port,
  mcpPath,
  createServer,
  isReady = () => true,
  getReadinessState = () => ({}),
  registerSignalHandlers = true,
  onShutdown = async () => {}
}) {
  logEvent("transport", "server_start", { mode: "http", host, port, path: mcpPath });

  const httpServer = createHttpServer(async (req, res) => {
    const requestUrl = new URL(req.url || "/", `http://${host}:${port}`);
    if (requestUrl.pathname !== mcpPath) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("Not Found");
      return;
    }

    if (!isReady()) {
      const readiness = getReadinessState();
      logEvent("transport", "request_rejected_not_ready", {
        mode: "http",
        path: requestUrl.pathname,
        stage: readiness?.stage || "initializing"
      }, { level: "debug" });

      res.writeHead(503, {
        "content-type": "application/json; charset=utf-8",
        "retry-after": "2"
      });
      res.end(
        JSON.stringify({
          jsonrpc: "2.0",
          error: {
            code: -32000,
            message: "Server is warming up. Please retry shortly.",
            data: {
              stage: readiness?.stage || "initializing"
            }
          },
          id: null
        })
      );
      return;
    }

    let server = null;
    let transport = null;

    let closed = false;
    const closeResources = async () => {
      if (closed) return;
      closed = true;
      try {
        if (transport) {
          await transport.close();
        }
      } catch {}
      try {
        if (server) {
          await server.close();
        }
      } catch {}
    };

    res.on("close", () => {
      void closeResources();
    });

    try {
      // Per-connection sample delivery (?delivery=links or X-Sample-Delivery):
      // the deployment is shared, so links-only is opted into per client URL.
      const delivery = normalizeDelivery(requestUrl.searchParams.get("delivery") || req.headers["x-sample-delivery"]);
      server = createServer({ delivery });
      const requestContext = buildHttpRequestContext(req);
      if (delivery !== DELIVERY_FULL) requestContext.delivery = delivery;
      transport = attachRequestLogging(
        new StreamableHTTPServerTransport({ sessionIdGenerator: undefined }),
        requestContext
      );
      await server.connect(transport);
      await transport.handleRequest(req, res);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logEvent("transport", "request_error", { mode: "http", message }, { level: "error" });
      if (!res.headersSent) {
        res.writeHead(500, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({
          jsonrpc: "2.0",
          error: {
            code: -32603,
            message: "Internal server error"
          },
          id: null
        }));
      }
      await closeResources();
    }
  });

  await new Promise((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(port, host, () => {
      httpServer.off("error", reject);
      resolve();
    });
  });

  const shutdown = async (signal) => {
    logEvent("transport", "server_shutdown", { mode: "http", signal });
    await new Promise((resolve) => {
      httpServer.close(() => resolve());
    });
    await closeRequestLogFile();
    // Runs before the exit so anything holding a child process (the license
    // sign-in browser) gets a chance to close it.
    await onShutdown().catch(() => {});
    process.exit(0);
  };

  if (registerSignalHandlers) {
    process.on("SIGINT", () => {
      void shutdown("SIGINT");
    });
    process.on("SIGTERM", () => {
      void shutdown("SIGTERM");
    });
  }

  return { httpServer };
}

export { startHttpServer };
