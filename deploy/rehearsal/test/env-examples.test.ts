import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseEnvExample, SERVICES, varsReadBy } from "../env-example.ts";

const here = (rel: string) => new URL(`../${rel}`, import.meta.url);
const example = (file: string) => parseEnvExample(readFileSync(here(`env/${file}`), "utf8"));

describe("parseEnvExample", () => {
  it("assigns each variable to the owner section above it, marks commented-out ones optional and honours tags", () => {
    const text = [
      "# == operator secret ==",
      "SESSION_SECRET=",
      "# == deployment output ==",
      "# @compose-only",
      "# ACCOUNT_DB=/data/account.json",
      "# prose that is not a variable",
      "# == public ==",
      "PORT=3400",
    ].join("\n");
    expect(parseEnvExample(text)).toEqual([
      { name: "SESSION_SECRET", owner: "secret", composeOnly: false, optional: false, value: "" },
      { name: "ACCOUNT_DB", owner: "output", composeOnly: true, optional: true, value: "/data/account.json" },
      { name: "PORT", owner: "public", composeOnly: false, optional: false, value: "3400" },
    ]);
  });

  it("refuses a variable that appears before any owner section", () => {
    expect(() => parseEnvExample("PORT=1")).toThrow(/owner/);
  });
});

describe("env examples cover every variable the entry points read", () => {
  for (const [service, file] of Object.entries(SERVICES)) {
    it(`${service}: ${file} lists what the source reads`, () => {
      const listed = new Set(example(file).map(v => v.name));
      const missing = varsReadBy(service).filter(v => !listed.has(v));
      expect(missing).toEqual([]);
    });
  }

  it("ships the synthetic Streamer off, and nothing publishes its trigger's port", () => {
    const vars = example("streamer.env.example");
    const find = (name: string) => vars.find(v => v.name === name);
    expect(find("SYNTHETIC_STREAMER")).toMatchObject({ owner: "public", value: "" });
    expect(find("SYNTHETIC_STREAMER_RPC")).toMatchObject({ owner: "secret", value: "" });
    expect(find("SYNTHETIC_STREAMER_PORT")).toMatchObject({ value: "3501" });
    const uncommented = (file: string) => readFileSync(here(file), "utf8").replace(/#.*$/gm, "");
    for (const file of ["compose.yaml", "Caddyfile", "Dockerfile", "render.yaml"]) expect(uncommented(file), file).not.toMatch(/3501|SYNTHETIC/);
  });

  it("never ships a value for an operator secret", () => {
    for (const file of Object.values(SERVICES)) {
      for (const v of example(file)) if (v.owner === "secret") expect(v.value, `${file} ${v.name}`).toBe("");
    }
  });
});
