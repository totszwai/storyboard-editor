import { beforeEach, describe, expect, it } from "vitest";
import {
  NETWORK_LOG_LIMIT,
  addNetworkLogEntry,
  clearNetworkLog,
  countFailedRequests,
  getNetworkLog,
  redactHeaderValue,
  redactUrl,
} from "../networkLog.js";
import { loggedFetch } from "../loggedFetch.js";

function entry(url: string, status: number | null = 200, error: string | null = null) {
  return {
    startedAt: 0,
    method: "POST",
    url,
    status,
    error,
    durationMs: 1,
    responsePreview: "",
    requestHeaders: [],
    responseHeaders: [],
    requestBodyBytes: 0,
  };
}

beforeEach(() => clearNetworkLog());

describe("redaction", () => {
  it("shows only the first 8 hex chars of signature headers", () => {
    expect(redactHeaderValue("X-Hub-Signature-256", "sha256=0123456789abcdef")).toBe("sha256=01234567…");
    expect(redactHeaderValue("x-story-editor-signature", "sha256=0123456789abcdef")).toBe("sha256=01234567…");
  });

  it("shows only the scheme of Authorization", () => {
    expect(redactHeaderValue("Authorization", "Bearer super-secret")).toBe("Bearer …");
    expect(redactHeaderValue("authorization", "super-secret")).toBe("…");
  });

  it("redacts other secret-bearing headers and keeps normal ones", () => {
    expect(redactHeaderValue("Cookie", "sid=abc")).toBe("…");
    expect(redactHeaderValue("X-Api-Key", "abc")).toBe("…");
    expect(redactHeaderValue("Content-Type", "application/json")).toBe("application/json");
  });

  it("strips credentials and query strings from URLs", () => {
    expect(redactUrl("https://user:pw@example.com/hook?token=abc")).toBe("https://example.com/hook?…");
    expect(redactUrl("https://example.com/hook")).toBe("https://example.com/hook");
  });
});

describe("ring buffer", () => {
  it("keeps the newest entries first, capped at the limit", () => {
    for (let index = 0; index < NETWORK_LOG_LIMIT + 5; index++) addNetworkLogEntry(entry(`u${index}`));
    const log = getNetworkLog();
    expect(log).toHaveLength(NETWORK_LOG_LIMIT);
    expect(log[0]?.url).toBe(`u${NETWORK_LOG_LIMIT + 4}`);
    expect(log.at(-1)?.url).toBe("u5");
  });

  it("counts failed requests and clears", () => {
    addNetworkLogEntry(entry("a", 200));
    addNetworkLogEntry(entry("b", 401));
    addNetworkLogEntry(entry("c", null, "Failed to fetch"));
    expect(countFailedRequests(getNetworkLog())).toBe(2);
    clearNetworkLog();
    expect(getNetworkLog()).toHaveLength(0);
  });
});

describe("loggedFetch", () => {
  it("records status, redacted headers, body size and preview without consuming the response", async () => {
    const fakeFetch = (async () =>
      new Response("x".repeat(600), { status: 401, headers: { "content-type": "application/json" } })) as typeof fetch;
    const response = await loggedFetch(fakeFetch)("https://example.com/hook", {
      method: "POST",
      headers: { "X-Hub-Signature-256": "sha256=0123456789abcdef", "Content-Type": "application/json" },
      body: "{\"a\":1}",
    });
    expect(await response.text()).toHaveLength(600);
    const [logged] = getNetworkLog();
    expect(logged?.status).toBe(401);
    expect(logged?.method).toBe("POST");
    expect(logged?.requestBodyBytes).toBe(7);
    expect(logged?.responsePreview).toHaveLength(500);
    expect(logged?.requestHeaders).toContainEqual(["x-hub-signature-256", "sha256=01234567…"]);
    expect(logged?.responseHeaders).toContainEqual(["content-type", "application/json"]);
  });

  it("records network errors and rethrows", async () => {
    const failingFetch = (async () => {
      throw new TypeError("Failed to fetch");
    }) as typeof fetch;
    await expect(loggedFetch(failingFetch)("https://example.com/hook")).rejects.toThrow("Failed to fetch");
    expect(getNetworkLog()[0]?.error).toBe("Failed to fetch");
  });
});
