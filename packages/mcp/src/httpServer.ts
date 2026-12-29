import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { StoryRepoContext } from "./context.js";
import { createStoryMcpServer, type McpRole } from "./server.js";

export interface HttpServerOptions {
  ctx: StoryRepoContext;
  host?: string;
  port?: number;
  token?: string;
  reviewToken?: string;
}

export interface RunningHttpServer {
  server: Server;
  host: string;
  port: number;
  url: string;
  close: () => Promise<void>;
}

// Hash first so the comparison is constant-time regardless of token length.
function tokensMatch(supplied: string, expected: string): boolean {
  const a = createHash("sha256").update(supplied, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

/** Returns the role granted by the request's bearer token, or null if unauthorized. */
function authenticate(
  req: IncomingMessage,
  token: string | undefined,
  reviewToken: string | undefined,
): McpRole | null {
  if (!token) return "full";
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) return null;
  const supplied = header.slice("Bearer ".length);
  // Compare against both tokens so timing does not reveal which one matched.
  const isFull = tokensMatch(supplied, token);
  const isReview = reviewToken ? tokensMatch(supplied, reviewToken) : false;
  if (isFull) return "full";
  if (isReview) return "review";
  return null;
}

export function validateTokens(token: string | undefined, reviewToken: string | undefined): void {
  if (!reviewToken) return;
  if (!token) {
    throw new Error("STORY_MCP_REVIEW_TOKEN requires STORY_MCP_TOKEN; otherwise unauthenticated requests keep full access.");
  }
  if (tokensMatch(token, reviewToken)) {
    throw new Error("STORY_MCP_REVIEW_TOKEN must differ from STORY_MCP_TOKEN.");
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const raw = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(raw),
  });
  res.end(raw);
}

export async function startHttpServer(options: HttpServerOptions): Promise<RunningHttpServer> {
  const host = options.host ?? "127.0.0.1";
  const requestedPort = options.port ?? 3847;
  const token = options.token && options.token.length > 0 ? options.token : undefined;
  const reviewToken =
    options.reviewToken && options.reviewToken.length > 0 ? options.reviewToken : undefined;
  validateTokens(token, reviewToken);

  const server = createServer(async (req, res) => {
    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;

    if (pathname === "/health" && req.method === "GET") {
      const autoCommit = options.ctx.autoCommit;
      sendJson(res, 200, {
        ok: true,
        readonly: options.ctx.readonly,
        ...(autoCommit ? { autoCommit: autoCommit.getStatus() } : {}),
      });
      return;
    }

    if (pathname !== "/mcp") {
      sendJson(res, 404, { error: "Not found" });
      return;
    }

    const role = authenticate(req, token, reviewToken);
    if (!role) {
      res.setHeader("WWW-Authenticate", "Bearer");
      sendJson(res, 401, { error: "Unauthorized" });
      return;
    }

    const mcpServer = createStoryMcpServer(options.ctx, role);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on("close", () => {
      void transport.close().catch(() => {});
      void mcpServer.close().catch(() => {});
    });

    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res);
    } catch (err) {
      if (!res.headersSent) {
        sendJson(res, 500, {
          jsonrpc: "2.0",
          error: {
            code: -32603,
            message: err instanceof Error ? err.message : "Internal server error",
          },
          id: null,
        });
      }
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(requestedPort, host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const addr = server.address() as AddressInfo;
  const actualPort = addr.port;
  const url = `http://${host}:${actualPort}/mcp`;

  return {
    server,
    host,
    port: actualPort,
    url,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
