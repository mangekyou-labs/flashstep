/** Reads the env example files: which variable has which owner, and which variables each service's source reads. */
import { readFileSync } from "node:fs";

export type Owner = "secret" | "output" | "public";
export type EnvVar = { name: string; owner: Owner; composeOnly: boolean; optional: boolean; value: string };
// optional: commented out in the example, so a deployment may leave it unset.

const SECTION = /^#\s*==\s*(operator secret|deployment output|public)\s*==\s*$/;
const OWNER: Record<string, Owner> = { "operator secret": "secret", "deployment output": "output", public: "public" };
const VAR = /^#?\s*([A-Z][A-Z0-9_]*)=(.*)$/;

/** Variables sit under a `# == owner ==` header, set or commented out. `# @compose-only` tags the next one. */
export function parseEnvExample(text: string): EnvVar[] {
  const vars: EnvVar[] = [];
  let owner: Owner | undefined;
  let composeOnly = false;
  for (const line of text.split("\n")) {
    const section = SECTION.exec(line.trim());
    if (section) { owner = OWNER[section[1]]; continue; }
    if (line.trim() === "# @compose-only") { composeOnly = true; continue; }
    const v = VAR.exec(line.trim());
    if (!v) continue;
    if (!owner) throw new Error(`${v[1]} appears before any owner section`);
    vars.push({ name: v[1], owner, composeOnly, optional: line.trim().startsWith("#"), value: v[2].trim() });
    composeOnly = false;
  }
  return vars;
}

/** Service name to its env example under `env/`. */
export const SERVICES: Record<string, string> = {
  account: "account.env.example",
  slate: "slate.env.example",
  streamer: "streamer.env.example",
  heartbeat: "heartbeat.env.example",
  "crank-host": "crank-host.env.example",
  kora: "kora.env.example",
};

const packages = new URL("../../packages/", import.meta.url);
/** The files each entry point's variables live in. A module shared by several entry points is listed for each. */
const SOURCES: Record<string, string[]> = {
  account: ["account-service/src/server.ts"],
  slate: ["slate-service/src/server.ts"],
  streamer: ["crank-service/src/streamer-main.ts", "crank-service/src/kora.ts", "crank-service/src/synthetic.ts"],
  heartbeat: ["crank-service/src/heartbeat-main.ts"],
  "crank-host": ["crank-service/src/host-main.ts", "crank-service/src/signer.ts", "crank-service/src/pair-inputs.ts"],
  kora: ["kora-gateway/src/config.ts", "kora-gateway/docker-entrypoint.sh"],
};

/** Names read through `process.env.X`, `env.X` `need("X")`, `need(env, "X")`, `int(env, "X", ...)` or a shell `${X`. */
export function varsReadBy(service: string): string[] {
  const names = new Set<string>();
  for (const file of SOURCES[service]) {
    const text = readFileSync(new URL(file, packages), "utf8");
    for (const m of text.matchAll(/(?:process\.env|\benv)\.([A-Z][A-Z0-9_]+)|process\.env\[["']([A-Z][A-Z0-9_]+)["']\]|\b(?:need|int)\((?:env, )?["']([A-Z][A-Z0-9_]+)["']/g)) names.add(m[1] ?? m[2] ?? m[3]);
    // Shell entry points read `${X:?...}`; in TypeScript the same text is a template string.
    if (file.endsWith(".sh")) for (const m of text.matchAll(/\$\{([A-Z][A-Z0-9_]+)/g)) names.add(m[1]);
  }
  return [...names].sort();
}
