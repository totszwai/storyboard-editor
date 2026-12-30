import {
  RESPONSE_PREVIEW_CHARS,
  addNetworkLogEntry,
  redactHeaders,
  redactUrl,
} from "./networkLog.js";

function describeInput(input: RequestInfo | URL, init?: RequestInit) {
  const request = typeof Request !== "undefined" && input instanceof Request ? input : null;
  const url = request ? request.url : String(input);
  const method = (init?.method ?? request?.method ?? "GET").toUpperCase();
  const headers = new Headers(request?.headers);
  if (init?.headers) new Headers(init.headers).forEach((value, name) => headers.set(name, value));
  return { request, url, method, headers };
}

function byteLength(body: BodyInit): number | null {
  if (typeof body === "string") return new TextEncoder().encode(body).byteLength;
  if (body instanceof URLSearchParams) return new TextEncoder().encode(body.toString()).byteLength;
  if (body instanceof Blob) return body.size;
  if (body instanceof ArrayBuffer) return body.byteLength;
  if (ArrayBuffer.isView(body)) return body.byteLength;
  return null;
}

async function requestBodyBytes(request: Request | null, init?: RequestInit): Promise<number> {
  if (init?.body != null) return byteLength(init.body) ?? 0;
  if (!request?.body) return 0;
  try {
    return (await request.clone().arrayBuffer()).byteLength;
  } catch {
    return 0;
  }
}

async function responsePreview(response: Response): Promise<string> {
  try {
    return (await response.clone().text()).slice(0, RESPONSE_PREVIEW_CHARS);
  } catch {
    return "";
  }
}

/** Wraps a fetch implementation and records each request in the in-memory network log. */
export function loggedFetch(fetchImpl: typeof fetch): typeof fetch {
  return async (input, init) => {
    const { request, url, method, headers } = describeInput(input, init);
    const startedAt = Date.now();
    const started = performance.now();
    const base = {
      startedAt,
      method,
      url: redactUrl(url),
      requestHeaders: redactHeaders(headers),
      requestBodyBytes: await requestBodyBytes(request, init),
    };
    try {
      const response = await fetchImpl(input, init);
      addNetworkLogEntry({
        ...base,
        status: response.status,
        error: null,
        durationMs: Math.round(performance.now() - started),
        responsePreview: await responsePreview(response),
        responseHeaders: redactHeaders(response.headers),
      });
      return response;
    } catch (error) {
      addNetworkLogEntry({
        ...base,
        status: null,
        error: error instanceof Error ? error.message : String(error),
        durationMs: Math.round(performance.now() - started),
        responsePreview: "",
        responseHeaders: [],
      });
      throw error;
    }
  };
}
