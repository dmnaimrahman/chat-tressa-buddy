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
  let keyBytes: Uint8Array;
  try {
    keyBytes = b64ToBytes(raw.trim());
  } catch {
    throw new Error("FB_SECRETS_KEY must be base64");
  }
  if (keyBytes.length !== 32) {
    throw new Error(`FB_SECRETS_KEY must decode to 32 bytes (got ${keyBytes.length})`);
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
