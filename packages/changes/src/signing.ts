const encoder = new TextEncoder();

function toHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

/**
 * Computes HMAC-SHA256 hex digest using Web Crypto (works in browser, Tauri, and Node 20+).
 * For an empty secret, pads to a 64-byte zero block per RFC 2104 so Web Crypto accepts it.
 */
export async function computeHmacSha256Hex(secret: string, rawBody: string): Promise<string> {
  const keyBytes = secret.length > 0 ? encoder.encode(secret) : new Uint8Array(64);
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await globalThis.crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(rawBody));
  return toHex(new Uint8Array(signature));
}

export function formatSignatureHeader(hexDigest: string): string {
  return `sha256=${hexDigest}`;
}

export async function verifyHmacSha256Signature(
  secret: string,
  rawBody: string,
  signatureHeader: string,
): Promise<boolean> {
  const expected = formatSignatureHeader(await computeHmacSha256Hex(secret, rawBody));
  if (expected.length !== signatureHeader.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ signatureHeader.charCodeAt(i);
  }
  return diff === 0;
}
