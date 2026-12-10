/**
 * Starts the rehearsal stack with Devnet values and dummy non-secret keys, checks each service's health and CORS
 * for one origin through the reverse proxy, checks that Streamer and Account state survives a restart, then
 * stops the stack. Run from this directory: `node smoke.ts [--origin URL] [--crank] [--kora] [--keep]`.
 *   --origin  the app origin the services must allow (default http://localhost:3100)
 *   --crank   also start both Crank hosts and wait for both to reach the heartbeat board
 *   --kora    also start the Kora gateway and check it at kora.$DOMAIN, including a getPayerSigner call
 *   --keep    leave the stack running afterwards
 * Needs Docker. Nothing here is a secret: the keys are generated for the run and thrown away.
 */
import { spawnSync } from "node:child_process";
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { checkCors, checkHealth, type Reply, targetsFor } from "./smoke-lib.ts";

const args = process.argv.slice(2);
const flag = (n: string) => args.includes(`--${n}`);
const opt = (n: string, d: string) => args[args.indexOf(`--${n}`) + 1] && args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d;
const origin = opt("origin", "http://localhost:3100");
const domain = "rehearsal.localhost";
const port = 18080;
const project = "rehearsal-smoke";
const dir = new URL(".", import.meta.url).pathname;
const smoke = `${dir}.smoke`;
const DEVNET = "https://api.devnet.solana.com";
const PREDICT_PROGRAM = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";
const DEMO_MINT = "8m8VRDdvuxE4MQZBX8RqKMpuwqBYTQiME7n85Mw73j6A";

/** A 64-byte Solana keypair as the Keychain memory backend's "[1, 2, ...]" string. Generated per run. */
function throwawayKey(): string {
  const seed = randomBytes(32);
  const der = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), seed]);
  const pub = createPublicKey(createPrivateKey({ key: der, format: "der", type: "pkcs8" })).export({ format: "der", type: "spki" }).subarray(-32);
  return JSON.stringify([...Buffer.concat([seed, pub])]);
}

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function base58(bytes: Uint8Array): string {
  let n = BigInt(`0x${Buffer.from(bytes).toString("hex")}`);
  let out = "";
  for (; n > 0n; n /= 58n) out = B58[Number(n % 58n)] + out;
  return "1".repeat(bytes.findIndex(b => b !== 0)) + out;
}
const payerOf = (key: string) => base58(Uint8Array.from(JSON.parse(key) as number[]).subarray(32));

/** The gateway's Privy settings for the run: a throwaway ES256 key, and a token it signs so the smoke can sign in. */
const privy = (() => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const part = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const signing = `${part({ alg: "ES256", typ: "JWT" })}.${part({ sub: "did:privy:smoke", iss: "privy.io", aud: "smoke-app", iat: now, exp: now + 3600, linked_accounts: "[]" })}`;
  const token = `${signing}.${sign("sha256", Buffer.from(signing), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
  return { appId: "smoke-app", pem: publicKey.export({ type: "spki", format: "pem" }).toString().trim().replaceAll("\n", "\\n"), token };
})();
const koraKey = throwawayKey();

function writeEnv() {
  rmSync(smoke, { recursive: true, force: true });
  mkdirSync(`${smoke}/env`, { recursive: true });
  const heartbeatSecret = randomBytes(16).toString("hex");
  const files: Record<string, string> = {
    "account.env": `SESSION_SECRET=${randomBytes(32).toString("hex")}\nACCOUNT_ALLOWED_ORIGIN=${origin}\nSIGN_IN_DOMAIN=localhost\nINSECURE_COOKIE=1\nACCOUNT_DB=/data/account.json\nPORT=3400\n`,
    "slate.env": `SLATE_ALLOWED_ORIGIN=${origin}\nACCOUNT_URL=http://account:3400\nSLATE_PREDICT_PROGRAM=${PREDICT_PROGRAM}\nPORT=3200\n`,
    "streamer.env": `STREAMER_ALLOWLIST=${PREDICT_PROGRAM}\nSTREAMER_ALLOWED_ORIGIN=${origin}\nSTREAMER_JOBS=/state/jobs.json\nPAIR_DIR=/state/pairs\nSTREAM_SPLITS_DIR=/state/stream-splits\nTOPUP_DIR=/state/topups\nPORT=3500\n`,
    "heartbeat.env": `CRANK_HEARTBEAT_SECRET=${heartbeatSecret}\nCRANK_ALLOWED_ORIGIN=${origin}\nPORT=3300\n`,
    "kora.env": [
      `KORA_PRIVATE_KEY=${koraKey}`, `KORA_PAYER=${payerOf(koraKey)}`, `PRIVY_APP_ID=${privy.appId}`, `PRIVY_VERIFICATION_KEY="${privy.pem}"`, `KORA_API_KEY=${randomBytes(16).toString("hex")}`, `RPC_URL=${DEVNET}`, `ALLOWED_ORIGINS=${origin}`,
      `MARKET_AUTHORITIES=${PREDICT_PROGRAM}`, "JOBS_FILE=/state/jobs.json", `DEMO_MINT=${DEMO_MINT}`, "PORT=8090", "",
    ].join("\n"),
  };
  const key = throwawayKey();
  for (const h of ["a", "b"]) {
    files[`crank-host-${h}.env`] = [
      `CRANK_HOST=${h}`, `CRANK_SIGNER=${JSON.stringify({ backend: "memory", privateKeyString: key })}`, "CRANK_ALLOW_MEMORY_KEY=1",
      "CRANK_HEARTBEAT_URL=http://heartbeat:3300", `CRANK_HEARTBEAT_SECRET=${heartbeatSecret}`, `CRANK_PROGRAM_ID=${PREDICT_PROGRAM}`,
      `CRANK_READ_RPC=${DEVNET}`, `CRANK_SEND_RPCS=one=${DEVNET},two=${DEVNET}`, `KEEPER_PREDICT_RPC=${DEVNET}`, `KEEPER_READINGS_RPC=${DEVNET}`,
      "CRANK_SCHEDULE=/schedules/empty.json", "KEEPER_SCHEDULE=/schedules/empty.json", "STREAMER_JOBS=/state/jobs.json",
      "PAIR_DIR=/state/pairs", "PAIR_INPUTS_DIR=/state/pair-inputs", "STREAM_SPLITS_DIR=/state/stream-splits", "TOPUP_DIR=/state/topups",
      `PREDICT_COLLATERAL_MINT=${DEMO_MINT}`, "READINGS_RETAIN_SAMPLE_LOGS=1", "",
    ].join("\n");
  }
  for (const [f, body] of Object.entries(files)) writeFileSync(`${smoke}/env/${f}`, body, { mode: 0o600 });
  writeFileSync(`${smoke}/stack.env`, `DOMAIN=${domain}\nSITE_SCHEME=http://\nHTTP_PORT=${port}\nHTTPS_PORT=18443\n`);
}

const compose = (...a: string[]) => {
  const profiles = [...(flag("crank") ? ["--profile", "crank"] : []), ...(flag("kora") ? ["--profile", "kora"] : [])];
  return spawnSync("docker", ["compose", "-p", project, "--env-file", `${smoke}/stack.env`, ...profiles, ...a], {
    cwd: dir, env: { ...process.env, ENV_DIR: `${smoke}/env` }, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8",
  });
};
const must = (r: ReturnType<typeof compose>, what: string) => {
  if (r.status !== 0) throw new Error(`${what} failed:\n${r.stdout}${r.stderr}`.slice(-2000));
  return r.stdout;
};

/** One request through the proxy: dial the published port, name the service in Host. */
const ask = (host: string, path: string, method = "GET", headers: Record<string, string> = {}, payload?: string) =>
  new Promise<Reply & { body: string }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers: { host: `${host}:${port}`, ...headers }, timeout: 5000 }, res => {
      let body = "";
      res.on("data", c => (body += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k, String(v)])), body }));
    });
    req.on("error", reject).on("timeout", () => req.destroy(new Error("timeout")));
    req.end(payload);
  });

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
async function until<T>(what: string, fn: () => Promise<T | undefined>, secs = 90): Promise<T> {
  const end = Date.now() + secs * 1000;
  for (;;) {
    try {
      const v = await fn();
      if (v !== undefined) return v;
    } catch {}
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(1000);
  }
}

const failures: string[] = [];
const report = (label: string, v: { ok: boolean; why?: string }) => {
  console.log(`${v.ok ? "PASS" : "FAIL"} ${label}${v.ok ? "" : `: ${v.why}`}`);
  if (!v.ok) failures.push(label);
};

async function main() {
  writeEnv();
  console.log("starting the stack (the first build takes a few minutes)");
  must(compose("up", "-d", "--build", "--wait", "--wait-timeout", "300"), "docker compose up");

  for (const t of targetsFor(domain, { kora: flag("kora") })) {
    const health = await until(`${t.name} health`, async () => {
      const r = await ask(t.host, t.path);
      return r.status === t.expect ? r : undefined;
    }, 120).catch(() => ask(t.host, t.path).catch(() => ({ status: 0, headers: {} })));
    report(`${t.name} health`, checkHealth(t, health));
    const cors = await ask(t.host, t.path, "GET", { origin }).catch(() => ({ status: 0, headers: {} }));
    report(`${t.name} CORS for ${origin}`, checkCors(t.name, origin, cors, { credentials: t.credentials }));
    const pre = await ask(t.host, t.path, "OPTIONS", { origin, "access-control-request-method": "GET" }).catch(() => ({ status: 0, headers: {} }));
    report(`${t.name} CORS preflight`, checkCors(t.name, origin, pre, { credentials: t.credentials }));
  }

  // State survives a container restart: write beside the services' own files, restart, read back.
  for (const [service, file] of [["streamer", "/state/restart-marker"], ["account", "/data/restart-marker"]] as const) {
    must(compose("exec", "-T", service, "sh", "-c", `echo kept > ${file}`), `write ${file}`);
    must(compose("restart", service), `restart ${service}`);
    const back = compose("exec", "-T", service, "cat", file);
    report(`${service} state survives a restart (${file})`, back.stdout.trim() === "kept" ? { ok: true } : { ok: false, why: `read back "${back.stdout.trim()}"` });
  }

  if (flag("kora")) {
    // The browser's first call: the gateway forwards to its Kora, which reports the payer.
    const rpc = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getPayerSigner", params: [] });
    const call = (authorization?: string) =>
      ask(`kora.${domain}`, "/", "POST", { origin, "content-type": "application/json", ...(authorization ? { authorization } : {}) }, rpc).catch(() => undefined);
    const payerOfReply = (r?: { body: string }) => r && (JSON.parse(r.body) as { result?: { signer_address?: string } }).result?.signer_address;
    const anonymous = await call();
    report("Kora gateway refuses getPayerSigner without a Privy token", anonymous && !payerOfReply(anonymous) ? { ok: true } : { ok: false, why: `answered ${anonymous?.status ?? "nothing"} ${anonymous?.body.slice(0, 200) ?? ""}` });
    const r = await call(`Bearer ${privy.token}`);
    const payer = payerOfReply(r);
    report("Kora gateway returns the payer through getPayerSigner for a signed-in user", payer === payerOf(koraKey) ? { ok: true } : { ok: false, why: `answered ${r?.status ?? "nothing"} ${r?.body.slice(0, 200) ?? ""}` });
  }

  if (flag("crank")) {
    const seen = await until("both Crank hosts on the heartbeat board", async () => {
      const r = await ask(`heartbeat.${domain}`, "/crank-status");
      const hosts = Object.keys((JSON.parse(r.body) as { hosts: Record<string, number> }).hosts);
      return ["a", "b"].every(h => hosts.includes(h)) ? hosts : undefined;
    }, 90).catch(() => undefined);
    report("both Crank hosts reach the heartbeat board", seen ? { ok: true } : { ok: false, why: "hosts a and b did not both appear in /crank-status" });
    const state = compose("exec", "-T", "crank-host-a", "cat", "/state/restart-marker");
    report("Crank host sees the Streamer's shared state volume", state.stdout.trim() === "kept" ? { ok: true } : { ok: false, why: "marker missing on the host" });
  }
}

try {
  await main();
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  failures.push("setup");
} finally {
  if (!flag("keep")) {
    compose("down", "-v", "--remove-orphans");
    rmSync(smoke, { recursive: true, force: true });
  }
}
console.log(failures.length ? `\nSMOKE FAILED: ${failures.join("; ")}` : "\nSMOKE PASSED");
process.exit(failures.length ? 1 : 0);
