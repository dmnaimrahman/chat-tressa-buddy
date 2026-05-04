// AES-GCM encryption helpers for FB secrets stored in app_config.
// Key source: FB_SECRETS_KEY env var (base64-encoded 32 bytes).

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

async function getKey(): Promise<CryptoKey> {
  const raw = Deno.env.get("FB_SECRETS_KEY");
  if (!raw) throw new Error("FB_SECRETS_KEY not configured");
  const trimmed = raw.trim();
  let keyBytes: Uint8Array | null = null;

  // 1) Try base64 → must be exactly 32 bytes
  try {
    const b = b64ToBytes(trimmed);
    if (b.length === 32) keyBytes = b;
  } catch { /* not base64 */ }

  // 2) Try 64-char hex → 32 bytes
  if (!keyBytes && /^[0-9a-fA-F]{64}$/.test(trimmed)) {
    keyBytes = new Uint8Array(32);
    for (let i = 0; i < 32; i++) keyBytes[i] = parseInt(trimmed.substr(i * 2, 2), 16);
  }

  // 3) Fallback: SHA-256 of the raw string → always 32 bytes
  if (!keyBytes) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(trimmed));
    keyBytes = new Uint8Array(digest);
  }

  return await crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function encryptSecret(plaintext: string): Promise<string> {
  const key = await getKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(plaintext)),
  );
  // Pack: [12-byte IV][ciphertext+tag] -> base64
  const packed = new Uint8Array(iv.length + ct.length);
  packed.set(iv, 0);
  packed.set(ct, iv.length);
  return bytesToB64(packed);
}

export async function decryptSecret(packedB64: string): Promise<string> {
  const key = await getKey();
  const packed = b64ToBytes(packedB64);
  if (packed.length < 13) throw new Error("ciphertext too short");
  const iv = packed.slice(0, 12);
  const ct = packed.slice(12);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
  return new TextDecoder().decode(pt);
}
