import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { parseEnvExample, SERVICES } from "../env-example.ts";

const here = (rel: string) => new URL(`../${rel}`, import.meta.url);
type Svc = { name: string; type: string; runtime: string; plan: string; healthCheckPath?: string; dockerCommand?: string; envVars: { key: string; value?: string; sync?: boolean; fromService?: unknown }[] };
const blueprint = parse(readFileSync(here("render.yaml"), "utf8")) as { services: Svc[] };
const byName = (n: string) => blueprint.services.find(s => s.name === n)!;
// Render free has no disk and cannot share one, so only the stateless services live there. The Streamer, the
// Crank hosts, the heartbeat board and the Kora gateway share the jobs file and run under compose.
const RENDER = { account: "account", slate: "slate" } as const;

describe("render.yaml", () => {
  it("runs each backend as a free Docker web service with a health check", () => {
    for (const s of blueprint.services) {
      expect(s.type, s.name).toBe("web");
      expect(s.runtime, s.name).toBe("docker");
      expect(s.plan, s.name).toBe("free");
      expect(s.healthCheckPath, s.name).toMatch(/^\//);
    }
    expect(blueprint.services.map(s => s.name).sort()).toEqual(["account", "slate"]);
  });

  it("lists every secret and deployment output as sync: false, and every public value as a literal", () => {
    for (const [name, key] of Object.entries(RENDER)) {
      const all = parseEnvExample(readFileSync(here(`env/${SERVICES[key]}`), "utf8"));
      const owners = new Map(all.map(v => [v.name, v]));
      const required = all.filter(v => !v.composeOnly && !v.optional).map(v => v.name);
      const vars = new Map(byName(name).envVars.map(e => [e.key, e]));
      expect(required.filter(k => !vars.has(k)), `${name} missing`).toEqual([]);
      for (const [k, e] of vars) {
        const owner = owners.get(k)?.owner;
        expect(owner, `${name} ${k} is not in its env example`).toBeDefined();
        if (owner === "public") expect(typeof e.value, `${name} ${k}`).toBe("string");
        else expect(e.sync === false || e.fromService !== undefined, `${name} ${k}`).toBe(true);
        if (owner === "secret") expect(e.sync, `${name} ${k}`).toBe(false);
      }
    }
  });

  it("starts each service from the one shared image", () => {
    expect(byName("account").dockerCommand).toBe("yarn workspace @flashstep/account-service start");
    expect(byName("slate").dockerCommand).toBe("yarn workspace @flashstep/slate-service start");
  });
});
