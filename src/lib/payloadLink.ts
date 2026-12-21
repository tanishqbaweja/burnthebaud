/**
 * UTF-8-safe base64url encoder/decoder for `#payload=` shareable sound links.
 */

export function encodeAcousticPayloadHash(program: string): string {
  const bytes = new TextEncoder().encode(program);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]!);
  }
  const encoded = btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `#payload=${encodeURIComponent(encoded)}`;
}

export function decodeAcousticPayloadHash(hash: string): string | null {
  if (typeof hash !== "string" || !hash.startsWith("#payload=") || hash.length > 24000) return null;
  try {
    const raw = decodeURIComponent(hash.slice("#payload=".length))
      .replace(/-/g, "+")
      .replace(/_/g, "/");
    const pad = raw.length % 4 === 0 ? "" : "=".repeat(4 - (raw.length % 4));
    const bin = atob(raw + pad);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (decoded.length > 12000) return null;
    return decoded.includes("=") ? decoded : null;
  } catch {
    return null;
  }
}
