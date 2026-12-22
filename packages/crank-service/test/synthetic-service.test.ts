/** The Streamer service and the operator's command as real processes, against a local stand-in for a Devnet RPC. */
import { type ChildProcess, execFile, spawn } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { readJobs } from "../src/jobs-file.ts";
import { MINT } from "./helpers.ts";

const src = (f: string) => fileURLToPath(new URL(`../src/${f}`, import.meta.url));
const listen = (s: Server) => new Promise<number>(r => s.listen(0, "127.0.0.1", () => r((s.address() as AddressInfo).port)));
const freePort = async () => {
  const s = createServer();
  const port = await listen(s);
  await new Promise(r => s.close(r));
  return port;
};
const accepts = (port: number) => new Promise<boolean>(r => {
  const c = connect(port, "127.0.0.1", () => (c.destroy(), r(true)));
  c.on("error", () => r(false));
});

let child: ChildProcess | undefined;
let rpc: Server | undefined;
afterEach(() => (child?.kill(), rpc?.close(), (child = rpc = undefined)));

async function service(over: Record<string, string>, hash = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG") {
  rpc = createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ jsonrpc: "2.0", id: JSON.parse(raw).id, result: hash }));
  });
  const jobs = join(await mkdtemp(join(tmpdir(), "synthetic-")), "jobs.json");
  const [port, triggerPort] = [await freePort(), await freePort()];
  const env = {
    PATH: process.env.PATH, STREAMER_ALLOWLIST: MINT, STREAMER_JOBS: jobs, STREAMER_ALLOWED_ORIGIN: "http://app", PORT: String(port),
    SYNTHETIC_STREAMER_RPC: `http://127.0.0.1:${await listen(rpc)}`, SYNTHETIC_STREAMER_PORT: String(triggerPort), ...over,
  };
  const p = (child = spawn(process.execPath, [src("streamer-main.ts")], { env }));
  let err = "";
  p.stderr!.on("data", d => (err += d));
  const exited = await new Promise<number | null | false>(r => {
    p.once("exit", code => r(code));
    p.stdout!.on("data", d => String(d).includes("streamerConsole") && r(false));
  });
  const cli = (...args: string[]) => new Promise<{ code: number; out: string }>(r =>
    execFile(process.execPath, [src("synthetic-open.ts"), ...args], { env }, (e, stdout, stderr) => r({ code: e ? Number(e.code) : 0, out: stdout + stderr })));
  const streams = async () => ((await (await fetch(`http://127.0.0.1:${port}/streams`)).json()) as { streams: any[] }).streams;
  return { jobs, port, triggerPort, exited, err, cli, streams };
}

describe("the Streamer service with the synthetic Streamer", { timeout: 20_000 }, () => {
  it("is off by default: no loopback listener, nothing listed, and the command says so", async () => {
    const s = await service({});
    expect(s.exited).toBe(false);
    expect(await accepts(s.triggerPort)).toBe(false);
    const r = await s.cli("--mint", MINT, "--coin", "$BONK", "--window", "15");
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/off/);
    expect(await s.streams()).toEqual([]);
    expect(await readJobs(s.jobs)).toEqual([]);
  });

  it.each([["another value", { SYNTHETIC_STREAMER: "1" }], ["fork mode", { SYNTHETIC_STREAMER: "devnet", STREAMER_MODE: "fork" }], ["no RPC", { SYNTHETIC_STREAMER: "devnet", SYNTHETIC_STREAMER_RPC: "" }]])("refuses to start with %s", async (_n, over) => {
    const s = await service(over);
    expect(s.exited).toBe(1);
    expect(s.err).toMatch(/SYNTHETIC_STREAMER/);
  });

  it("opens a market from the operator's command and lists it, labelled", async () => {
    const s = await service({ SYNTHETIC_STREAMER: "devnet" });
    expect(await s.cli("--mint", MINT, "--coin", "$BONK", "--window", "15")).toMatchObject({ code: 0, out: expect.stringContaining(`synthetic-${MINT}`) });
    expect(await readJobs(s.jobs)).toMatchObject([{ synthetic: true, job: { windowMin: 15, coin: "$BONK" } }]);
    expect(await s.streams()).toMatchObject([{ id: `synthetic-${MINT}`, synthetic: true, verified: false }]);
    expect((await fetch(`http://127.0.0.1:${s.port}/open`, { method: "POST", body: JSON.stringify({ mint: MINT, coin: "$BONK", window: 5 }) })).status).toBe(400);

    expect(await s.cli("--mint", MINT, "--coin", "$BONK", "--window", "5")).toMatchObject({ code: 1, out: expect.stringContaining("already") });
    expect((await s.cli("--mint", MINT, "--coin", "$BONK", "--window", "5", "--url", "https://x.com")).code).toBe(1);
  });

  it("opens nothing on mainnet", async () => {
    const s = await service({ SYNTHETIC_STREAMER: "devnet" }, "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d");
    expect(await s.cli("--mint", MINT, "--coin", "$BONK", "--window", "15")).toMatchObject({ code: 1, out: expect.stringContaining("not on Devnet") });
    expect(await readJobs(s.jobs)).toEqual([]);
  });
});
