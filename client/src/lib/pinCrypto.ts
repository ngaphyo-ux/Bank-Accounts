// Encryption helpers for the optional PIN lock. Everything uses the browser's built-in Web Crypto:
// the PIN is stretched into a 256-bit AES-GCM key with PBKDF2-SHA256, and each piece of data is
// encrypted with its own random IV. The PIN itself is never stored.

export type KdfParams = { salt: string; iterations: number };

export const PBKDF2_ITERATIONS = 600_000;
const MIN_ITERATIONS = 100_000;
const MAX_ITERATIONS = 2_000_000;

export class DecryptionError extends Error {
  constructor() {
    super("Could not decrypt this data with the given key.");
    this.name = "DecryptionError";
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export function newKdfParams(): KdfParams {
  return { salt: toBase64(crypto.getRandomValues(new Uint8Array(16))), iterations: PBKDF2_ITERATIONS };
}

/** Stretches a PIN into a non-extractable AES-GCM key. Takes a fraction of a second on purpose. */
export async function deriveKey(pin: string, kdf: KdfParams): Promise<CryptoKey> {
  if (!Number.isInteger(kdf.iterations) || kdf.iterations < MIN_ITERATIONS || kdf.iterations > MAX_ITERATIONS) {
    throw new Error("This data uses unsupported encryption settings.");
  }
  const base = await crypto.subtle.importKey("raw", encoder.encode(pin), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: fromBase64(kdf.salt), iterations: kdf.iterations, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** Returns "v1.<iv>.<ciphertext>" (base64 parts). */
export async function encryptText(key: CryptoKey, plaintext: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(plaintext)));
  return `v1.${toBase64(iv)}.${toBase64(cipher)}`;
}

export async function decryptText(key: CryptoKey, payload: string): Promise<string> {
  const parts = typeof payload === "string" ? payload.split(".") : [];
  if (parts.length !== 3 || parts[0] !== "v1") throw new DecryptionError();
  try {
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(parts[1]) }, key, fromBase64(parts[2]));
    return decoder.decode(plain);
  } catch {
    throw new DecryptionError();
  }
}
