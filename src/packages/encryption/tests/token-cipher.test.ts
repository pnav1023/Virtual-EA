import { describe, expect, it } from "vitest";
import { createTokenCipher, parseEncryptionKey } from "../index.js";

const KEY = Buffer.alloc(32, 7);
const OTHER_KEY = Buffer.alloc(32, 8);

describe("token cipher", () => {
  it("opens what it sealed, for the same context", () => {
    const cipher = createTokenCipher(KEY);
    const sealed = cipher.seal("1//refresh-token", "google:1:refresh_token");

    expect(sealed).toMatch(/^v1:/);
    expect(sealed).not.toContain("refresh-token");
    expect(cipher.open(sealed, "google:1:refresh_token")).toBe(
      "1//refresh-token"
    );
  });

  it("seals the same value differently each time", () => {
    const cipher = createTokenCipher(KEY);

    expect(cipher.seal("token", "ctx")).not.toBe(cipher.seal("token", "ctx"));
  });

  it("refuses a value sealed for another context, such as another user", () => {
    const cipher = createTokenCipher(KEY);
    const sealed = cipher.seal("token", "google:1:refresh_token");

    expect(() => cipher.open(sealed, "google:2:refresh_token")).toThrow();
    expect(() => cipher.open(sealed, "google:1:access_token")).toThrow();
  });

  it("refuses a tampered value or another key", () => {
    const sealed = createTokenCipher(KEY).seal("token", "ctx");
    const data = Buffer.from(sealed.slice(3), "base64url");
    data[data.length - 1]! ^= 1;

    expect(() =>
      createTokenCipher(KEY).open(`v1:${data.toString("base64url")}`, "ctx")
    ).toThrow();
    expect(() => createTokenCipher(OTHER_KEY).open(sealed, "ctx")).toThrow();
    expect(() => createTokenCipher(KEY).open("plain-token", "ctx")).toThrow();
  });

  it("accepts only a base64 key of 32 bytes", () => {
    expect(parseEncryptionKey(KEY.toString("base64"))).toEqual(KEY);
    expect(parseEncryptionKey(Buffer.alloc(16).toString("base64"))).toBeNull();
    expect(parseEncryptionKey("not base64!")).toBeNull();
    expect(parseEncryptionKey("")).toBeNull();
  });
});
