import { describe, expect, it } from "vitest";
import { readSeedSource, seedIsSet } from "../src/seed-source.js";

const yaml = "settings:\n  timezone: America/New_York\n";
const files: Record<string, string> = { "my-seed.yaml": yaml };
const readFile = (path: string | 0) => {
  const text = files[String(path)];
  if (text === undefined) throw new Error(`no file ${path}`);
  return text;
};

describe("finding the seed", () => {
  it("reads a file path", () => {
    expect(readSeedSource("my-seed.yaml", {}, readFile)).toEqual({
      text: yaml,
      from: "my-seed.yaml",
    });
  });

  it("reads raw YAML from SEED_YAML when no path is given", () => {
    expect(readSeedSource(undefined, { SEED_YAML: yaml }, readFile)).toEqual({
      text: yaml,
      from: "SEED_YAML",
    });
  });

  it("decodes SEED_YAML_BASE64", () => {
    const encoded = Buffer.from(yaml).toString("base64");

    expect(
      readSeedSource(undefined, { SEED_YAML_BASE64: encoded }, readFile)
    ).toEqual({ text: yaml, from: "SEED_YAML_BASE64" });
  });

  it("prefers an explicit path over the environment", () => {
    expect(
      readSeedSource("my-seed.yaml", { SEED_YAML: "other" }, readFile).from
    ).toBe("my-seed.yaml");
  });

  it("refuses to guess when both variables are set", () => {
    expect(() =>
      readSeedSource(
        undefined,
        { SEED_YAML: yaml, SEED_YAML_BASE64: "abc" },
        readFile
      )
    ).toThrow(/only one of SEED_YAML and SEED_YAML_BASE64/);
  });

  it("explains where a seed can come from when there is none", () => {
    expect(() => readSeedSource(undefined, {}, readFile)).toThrow(
      /pass a file path, or set SEED_YAML or SEED_YAML_BASE64/
    );
  });
});

describe("whether a seed is set", () => {
  it.each([
    [{}, false],
    // An unset Railway shared variable reaches the service as an empty string.
    [{ SEED_YAML: "" }, false],
    [{ SEED_YAML: "  \n" }, false],
    [{ SEED_YAML: yaml }, true],
    [{ SEED_YAML_BASE64: "c2V0dGluZ3M6Cg==" }, true],
  ])("%j is %s", (env, expected) => {
    expect(seedIsSet(env)).toBe(expected);
  });
});
