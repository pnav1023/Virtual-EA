import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const VERSION = "v1";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

/**
 * Encrypts secrets kept at rest, such as OAuth tokens, with AES-256-GCM.
 * Each value is sealed for a context (e.g. "google:1:refresh_token"): opening
 * it with any other context fails, so a sealed value copied to another row or
 * user is useless.
 */
export interface TokenCipher {
  seal(plaintext: string, context: string): string;
  /** Throws if the value was tampered with or sealed for another context or key. */
  open(sealed: string, context: string): string;
}

/** Parses a base64 key of exactly 32 bytes, or returns null if it isn't one. */
export function parseEncryptionKey(base64: string): Buffer | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return null;
  const key = Buffer.from(base64, "base64");
  return key.length === KEY_BYTES ? key : null;
}

export function createTokenCipher(key: Buffer): TokenCipher {
  if (key.length !== KEY_BYTES) {
    throw new Error(`The encryption key must be ${KEY_BYTES} bytes`);
  }
  return {
    seal(plaintext, context) {
      const iv = randomBytes(IV_BYTES);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(Buffer.from(context, "utf8"));
      const body = Buffer.concat([
        cipher.update(plaintext, "utf8"),
        cipher.final(),
      ]);
      const packed = Buffer.concat([iv, cipher.getAuthTag(), body]);
      return `${VERSION}:${packed.toString("base64url")}`;
    },
    open(sealed, context) {
      const [version, data] = sealed.split(":");
      if (version !== VERSION || !data) {
        throw new Error("Not a sealed value");
      }
      const packed = Buffer.from(data, "base64url");
      if (packed.length < IV_BYTES + TAG_BYTES) {
        throw new Error("Not a sealed value");
      }
      const decipher = createDecipheriv(
        "aes-256-gcm",
        key,
        packed.subarray(0, IV_BYTES)
      );
      decipher.setAAD(Buffer.from(context, "utf8"));
      decipher.setAuthTag(packed.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
      return Buffer.concat([
        decipher.update(packed.subarray(IV_BYTES + TAG_BYTES)),
        decipher.final(),
      ]).toString("utf8");
    },
  };
}
