// manifest.json: the network request (manifest review, finding 7).

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (f: string) =>
  JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), "utf8"));
const manifest = read("manifest.json");

describe("manifest.json", () => {
  it("asks for api.github.com, the Enterprise origin and lan, not loopback", () => {
    expect(manifest.network).toEqual({
      hosts: ["api.github.com"],
      origin_settings: ["github_api_base"],
      lan: true,
    });
  });

  it("calls a function of every requested capability, so none is hooks_only", () => {
    expect(manifest.hooks_only).toBeUndefined();
  });

  it("matches package.json's version", () => {
    expect(manifest.version).toBe(read("package.json").version);
  });
});
