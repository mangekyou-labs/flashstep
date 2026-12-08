// Fork test: the Readings program against a real Pump.fun curve and a real graduated PumpSwap
// pool, on a Surfpool mainnet fork with time travel. Dependency-free (node >= 20).
//
//   cd packages/solana && NO_DNA=1 ~/.avm/bin/anchor-1.2.2 build && node --test tests/fork/
//
// Needs `surfpool` on PATH and network access to a mainnet RPC (SURFPOOL_FORK_RPC, default
// the public endpoint). Signs only with throwaway keys; nothing is sent to mainnet.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { generateKeyPairSync, sign, createPublicKey } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../..");
const PORT = 18899;
const URL = `http://127.0.0.1:${PORT}`;
const FORK_RPC = process.env.SURFPOOL_FORK_RPC ?? "https://api.mainnet-beta.solana.com";

// ---- two real mainnet coins (both Token-2022 mints with authority revoked) ----
// LIVE: still on its Pump.fun bonding curve when this was written.
const LIVE_MINT = "EL1V2wd6VSc6y8RsrZqQeCM3GHv4JU33fjgHjkvFpump";
// GRAD: graduated; its curve is `complete`, its canonical PumpSwap pool is live.
const GRAD_MINT = "Auo4rvQRPfjJprAsxRQb2f4vBKBMVehrey1cwMgXpump";

const IDL = JSON.parse(readFileSync(path.join(root, "target/idl/readings.json"), "utf8"));
const PROGRAM_ID = IDL.address;
const PYTH_RECEIVER = "rec5EKMGg6MxZYaMdyBfgwp4d5rB9T1VQH5pJv5LtFJ";
const SOL_USD_FEED = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";
const SYSTEM = "11111111111111111111111111111111";
const BPF_LOADER_2 = "BPFLoader2111111111111111111111111111111111";

// ---- base58 / ed25519 / PDA ----
const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
const b58 = (bytes) => {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let s = "";
  while (n > 0n) {
    s = B58[Number(n % 58n)] + s;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    s = "1" + s;
  }
  return s;
};
const unb58 = (s) => {
  let n = 0n;
  for (const c of s) n = n * 58n + BigInt(B58.indexOf(c));
  const out = [];
  while (n > 0n) {
    out.unshift(Number(n & 0xffn));
    n >>= 8n;
  }
  let zeros = 0;
  for (const c of s) {
    if (c !== "1") break;
    zeros++;
  }
  return Buffer.from([...new Array(zeros).fill(0), ...out]);
};
const { createHash } = await import("node:crypto");
const sha256 = (...parts) => createHash("sha256").update(Buffer.concat(parts)).digest();

const P = 2n ** 255n - 19n;
const D = (-121665n * modinv(121666n)) % P;
function modinv(a) {
  return modpow(((a % P) + P) % P, P - 2n);
}
function modpow(b, e) {
  let r = 1n;
  b %= P;
  while (e > 0n) {
    if (e & 1n) r = (r * b) % P;
    b = (b * b) % P;
    e >>= 1n;
  }
  return r;
}
function onCurve(bytes) {
  const y = BigInt("0x" + Buffer.from(bytes).reverse().toString("hex")) & ((1n << 255n) - 1n);
  if (y >= P) return false;
  const y2 = (y * y) % P;
  const u = (y2 - 1n + P) % P;
  const v = (D * y2 + 1n) % P;
  const x2 = (u * modinv(v)) % P;
  if (x2 === 0n) return true;
  return modpow(x2, (P - 1n) / 2n) === 1n;
}
function pda(seeds, programId) {
  const prog = unb58(programId);
  for (let bump = 255; bump >= 0; bump--) {
    const h = sha256(...seeds, Buffer.from([bump]), prog, Buffer.from("ProgramDerivedAddress"));
    if (!onCurve(h)) return b58(h);
  }
  throw new Error("no pda");
}
const i64le = (n) => {
  const b = Buffer.alloc(8);
  b.writeBigInt64LE(BigInt(n));
  return b;
};
const PUMP = "6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P";
const PUMP_AMM = "pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA";
const WSOL = "So11111111111111111111111111111111111111112";
const curveOf = (mint) => pda([Buffer.from("bonding-curve"), unb58(mint)], PUMP);
const poolOf = (mint) => {
  const auth = pda([Buffer.from("pool-authority"), unb58(mint)], PUMP);
  return pda([Buffer.from("pool"), Buffer.from([0, 0]), unb58(auth), unb58(mint), unb58(WSOL)], PUMP_AMM);
};
const configPda = () => pda([Buffer.from("config")], PROGRAM_ID);
const readingPda = (market, t) => pda([Buffer.from("reading"), unb58(market), i64le(t)], PROGRAM_ID);
const logPda = (reading) => pda([Buffer.from("samples"), unb58(reading)], PROGRAM_ID);

function keypair() {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const pub = Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url");
  return { privateKey, pub, address: b58(pub) };
}

// ---- legacy transactions ----
const cu16 = (n) => Buffer.from(n < 128 ? [n] : [(n & 0x7f) | 0x80, n >> 7]);
function buildTx(payer, signers, ixs, blockhash) {
  const metas = new Map();
  const add = (key, signer, writable) => {
    const m = metas.get(key) ?? { signer: false, writable: false };
    m.signer ||= signer;
    m.writable ||= writable;
    metas.set(key, m);
  };
  add(payer.address, true, true);
  for (const ix of ixs) {
    for (const a of ix.accounts) add(a.key, a.signer ?? false, a.writable ?? false);
    add(ix.program, false, false);
  }
  const keys = [...metas.entries()];
  const rank = ([k, m]) => (k === payer.address ? 0 : m.signer ? (m.writable ? 1 : 2) : m.writable ? 3 : 4);
  keys.sort((a, b) => rank(a) - rank(b));
  const order = keys.map(([k]) => k);
  const nSig = keys.filter(([, m]) => m.signer).length;
  const nROsig = keys.filter(([, m]) => m.signer && !m.writable).length;
  const nROuns = keys.filter(([, m]) => !m.signer && !m.writable).length;
  const msg = Buffer.concat([
    Buffer.from([nSig, nROsig, nROuns]),
    cu16(order.length),
    ...order.map(unb58),
    unb58(blockhash),
    cu16(ixs.length),
    ...ixs.map((ix) =>
      Buffer.concat([
        Buffer.from([order.indexOf(ix.program)]),
        cu16(ix.accounts.length),
        Buffer.from(ix.accounts.map((a) => order.indexOf(a.key))),
        cu16(ix.data.length),
        ix.data,
      ]),
    ),
  ]);
  const sigs = order.slice(0, nSig).map((k) => {
    const s = [payer, ...signers].find((x) => x.address === k);
    return sign(null, msg, s.privateKey);
  });
  return Buffer.concat([cu16(nSig), ...sigs, msg]);
}

// ---- rpc ----
let rpcId = 0;
async function rpc(method, params = []) {
  const r = await fetch(URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
  });
  const j = await r.json();
  if (j.error) throw new Error(`${method}: ${JSON.stringify(j.error)}`);
  return j.result;
}
const getAccount = async (addr) =>
  (await rpc("getAccountInfo", [addr, { encoding: "base64", commitment: "confirmed" }])).value;
const dataOf = async (addr) => Buffer.from((await getAccount(addr)).data[0], "base64");
const setAccount = (addr, { lamports, data, owner, executable }) =>
  rpc("surfnet_setAccount", [addr, { lamports, data: data && Buffer.from(data).toString("hex"), owner, executable }]);
// Slots keep running in real time on the fork, so a step can find the clock a little past its
// target; the Samples' own timestamps are what the program reads, and tests assert on those.
const travel = async (unixSeconds) => {
  const { ts } = await clockNow();
  if (ts >= unixSeconds) return;
  await rpc("surfnet_timeTravel", [{ absoluteTimestamp: unixSeconds * 1000 }]);
};
const clockNow = async () => {
  const d = await dataOf("SysvarC1ock11111111111111111111111111111111");
  return { slot: Number(d.readBigUInt64LE(0)), ts: Number(d.readBigInt64LE(32)) };
};

async function send(payer, signers, ixs) {
  const { value } = await rpc("getLatestBlockhash", [{ commitment: "confirmed" }]);
  const tx = buildTx(payer, signers, ixs, value.blockhash);
  let sig;
  for (let attempt = 0; ; attempt++) {
    try {
      sig = await rpc("sendTransaction", [tx.toString("base64"), { encoding: "base64", skipPreflight: true }]);
      break;
    } catch (e) {
      // the public mainnet RPC rate-limits the fork's lazy account fetches; retry those
      if (attempt >= 4 || !/Failed to fetch accounts from remote/.test(e.message)) throw e;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  for (let i = 0; i < 50; i++) {
    const st = (await rpc("getSignatureStatuses", [[sig]])).value[0];
    if (st) {
      if (st.err) {
        const t = await rpc("getTransaction", [sig, { encoding: "json", maxSupportedTransactionVersion: 0 }]);
        throw new Error(`tx failed ${JSON.stringify(st.err)}\n${t?.meta?.logMessages?.join("\n")}`);
      }
      return sig;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("tx not confirmed");
}

// ---- instruction builders (accounts in IDL order) ----
const disc = (name) => Buffer.from(IDL.instructions.find((i) => i.name === name).discriminator);
const A = (key, { s = false, w = false } = {}) => ({ key, signer: s, writable: w });
const ixInit = (payer, authority) => ({
  program: PROGRAM_ID,
  data: Buffer.concat([disc("initialize_config"), unb58(authority)]),
  accounts: [A(payer, { s: true, w: true }), A(configPda(), { w: true }), A(SYSTEM)],
});
const ixSetCrank = (authority, key, allowed) => ({
  program: PROGRAM_ID,
  data: Buffer.concat([disc("set_crank"), unb58(key), Buffer.from([allowed ? 1 : 0])]),
  accounts: [A(authority, { s: true }), A(configPda(), { w: true })],
});
const ixOpen = (crank, mint, market, t) => ({
  program: PROGRAM_ID,
  data: Buffer.concat([disc("open_reading"), unb58(market), i64le(t)]),
  accounts: [
    A(crank, { s: true, w: true }),
    A(configPda()),
    A(mint),
    A(readingPda(market, t), { w: true }),
    A(logPda(readingPda(market, t)), { w: true }),
    A(SYSTEM),
  ],
});
const ixSample = (crank, mint, market, t, venue, extra = []) => ({
  program: PROGRAM_ID,
  data: disc("record_sample"),
  accounts: [
    A(crank, { s: true }),
    A(configPda()),
    A(readingPda(market, t)),
    A(logPda(readingPda(market, t)), { w: true }),
    A(mint),
    A(venue),
    ...extra.map((k) => A(k)),
  ],
});
const ixFinalize = (mint, market, t, pyth) => ({
  program: PROGRAM_ID,
  data: disc("finalize_reading"),
  accounts: [
    A(readingPda(market, t), { w: true }),
    A(logPda(readingPda(market, t))),
    A(mint),
    A(pyth),
  ],
});

// ---- account decoding ----
function decodeReading(d) {
  let o = 8;
  const key = () => b58(d.subarray(o, (o += 32)));
  const r = { market: key(), mint: key() };
  r.pinnedAt = Number(d.readBigInt64LE(o)); o += 8;
  r.openedBy = key();
  r.finalized = d[o++] === 1;
  r.samplesClosed = d[o++] === 1;
  r.sampleCount = d.readUInt16LE(o); o += 2;
  r.emptySlices = d[o++];
  r.thin = d[o++] === 1;
  r.medianPrice = d.readBigUInt64LE(o); o += 8;
  r.supply = d.readBigUInt64LE(o); o += 8;
  r.decimals = d[o++];
  r.mintAuthorityRevoked = d[o++] === 1;
  r.marketCap = d[o++] === 1 ? d.readBigUInt64LE(o) : null; o += 8;
  r.finalizedAt = Number(d.readBigInt64LE(o)); o += 8;
  r.pythPrice = d.readBigInt64LE(o); o += 8;
  r.pythExponent = d.readInt32LE(o); o += 4;
  r.pythPublishTime = Number(d.readBigInt64LE(o));
  return r;
}
const decodeLog = (d) => {
  const n = d.readUInt32LE(8 + 32);
  return Array.from({ length: n }, (_, i) => {
    const o = 8 + 32 + 4 + i * 24;
    return { slot: Number(d.readBigUInt64LE(o)), ts: Number(d.readBigInt64LE(o + 8)), price: d.readBigUInt64LE(o + 16) };
  });
};
const pythAccount = (publishTime) => {
  const b = Buffer.alloc(8 + 32 + 1 + 32 + 8 + 8 + 4 + 8 + 8 + 8 + 8 + 8);
  Buffer.from([34, 241, 35, 99, 157, 126, 244, 205]).copy(b, 0);
  let o = 40;
  b[o++] = 1; // Full verification
  Buffer.from(SOL_USD_FEED, "hex").copy(b, o); o += 32;
  b.writeBigInt64LE(15_000_000_000n, o); o += 8; // $150 at expo -8
  o += 8;
  b.writeInt32LE(-8, o); o += 4;
  b.writeBigInt64LE(BigInt(publishTime), o);
  return b;
};

// ---- the fork ----
let surf;
const authority = keypair();
const crank = keypair();
let programSo;

before(async () => {
  // PDAs agree with the Rust program (spot check against `cargo run --example addresses`).
  const out = execFileSync("cargo", ["run", "-q", "-p", "readings", "--example", "addresses", "--", GRAD_MINT], {
    cwd: root,
    encoding: "utf8",
  }).trim().split(" ");
  assert.equal(curveOf(GRAD_MINT), out[1]);
  assert.equal(poolOf(GRAD_MINT), out[2]);

  programSo = readFileSync(path.join(root, "target/deploy/readings.so"));
  surf = spawn(
    "surfpool",
    ["start", "--ci", "--no-tui", "--no-studio", "--no-deploy", "-u", FORK_RPC, "-p", String(PORT), "-w", String(PORT + 1), "--skip-blockhash-check"],
    { stdio: "ignore", env: { ...process.env, NO_DNA: "1" } },
  );
  for (let i = 0; i < 100; i++) {
    try {
      await rpc("getHealth");
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 300));
    }
  }
  for (const k of [authority, crank]) await setAccount(k.address, { lamports: 50_000_000_000, owner: SYSTEM, data: [] });
  await setAccount(PROGRAM_ID, { lamports: 1_000_000_000, data: programSo, owner: BPF_LOADER_2, executable: true });
  await send(authority, [], [ixInit(authority.address, authority.address)]);
  await send(authority, [], [ixSetCrank(authority.address, crank.address, true)]);
});

after(() => surf?.kill());

/** Take a Reading pinned at T by sampling each second of the lookback with `venueFor(second)`. */
async function takeReading({ mint, market, T, venueFor, warm = [], skip = () => false }) {
  // pull every real account into the fork's cache first, so the sampling loop is not slowed
  // (or broken) by mainnet round trips
  for (const a of [mint, ...warm]) await getAccount(a);
  await send(crank, [], [ixOpen(crank.address, mint, market, T)]);
  for (let i = 0; i <= 30; i++) {
    if (skip(i)) continue;
    await travel(T - 30 + i);
    const v = await venueFor(i);
    await send(crank, [], [ixSample(crank.address, mint, market, T, v.venue, v.extra)]);
  }
  await travel(T);
  const pyth = keypair().address;
  await setAccount(pyth, { lamports: 1_000_000, owner: PYTH_RECEIVER, data: pythAccount(T) });
  await send(crank, [], [ixFinalize(mint, market, T, pyth)]);
  return {
    reading: decodeReading(await dataOf(readingPda(market, T))),
    samples: decodeLog(await dataOf(logPda(readingPda(market, T)))),
  };
}

const priceOf = (quote, base) => (BigInt(quote) * 10n ** 6n * 10n ** 9n) / BigInt(base);

test("a real Pump.fun curve yields a median Reading and a market cap", async () => {
  const curve = curveOf(LIVE_MINT);
  const raw = await dataOf(curve);
  assert.equal(raw[48], 0, "the curve must still be live for this test");
  const vt = raw.readBigUInt64LE(8);
  const vq = raw.readBigUInt64LE(16);
  const { ts } = await clockNow();
  const T = ts + 1000;
  const market = keypair().address;
  const { reading, samples } = await takeReading({
    mint: LIVE_MINT,
    market,
    T,
    warm: [curve],
    venueFor: async () => ({ venue: curve, extra: [] }),
  });
  assert.equal(samples.length, 31);
  assert.deepEqual(reading.finalized, true);
  assert.equal(reading.thin, false);
  // the curve was not traded during the test, so every Sample, and the median, is the price
  // computed independently here from the real reserves
  assert.equal(reading.medianPrice, priceOf(vq, vt));
  assert.equal(reading.mintAuthorityRevoked, true);
  const supply = (await dataOf(LIVE_MINT)).readBigUInt64LE(36);
  assert.equal(reading.supply, supply);
  assert.equal(reading.marketCap, (reading.medianPrice * supply) / 10n ** 15n);
  assert.equal(reading.pythPrice, 15_000_000_000n);
});

test("one market carries across graduation: curve, then nothing, then the canonical pool", async () => {
  const mint = GRAD_MINT;
  const curve = curveOf(mint);
  const pool = poolOf(mint);
  const realCurve = await dataOf(curve);
  assert.equal(realCurve[48], 1, "the real curve is complete");
  const poolData = await dataOf(pool);
  const baseVault = b58(poolData.subarray(139, 171));
  const quoteVault = b58(poolData.subarray(171, 203));
  const baseAmt = (await dataOf(baseVault)).readBigUInt64LE(64);
  const quoteAmt = (await dataOf(quoteVault)).readBigUInt64LE(64);
  const virtualQuote = poolData.readBigInt64LE(245); // i128 low half; small positive here
  assert.ok(poolData.subarray(253, 261).every((b) => b === 0), "virtual quote fits i64 and is positive");
  const poolPrice = priceOf(quoteAmt + virtualQuote, baseAmt);

  // Pre-graduation state: the same real curve layout, flipped back to live with launch-like
  // reserves (copied from the live coin's real curve account).
  const liveRaw = await dataOf(curveOf(LIVE_MINT));
  const liveCurve = Buffer.from(liveRaw);
  const liveVt = liveRaw.readBigUInt64LE(8);
  const liveVq = liveRaw.readBigUInt64LE(16);
  await setAccount(curve, { lamports: 5_000_000, data: liveCurve, owner: PUMP });

  const { ts } = await clockNow();
  const T = ts + 5000;
  const market = keypair().address;
  const GRAD_AT = 10; // seconds into the lookback: the curve completes
  const MIGRATE_AT = 15; // the pool is live from here
  const { reading, samples } = await takeReading({
    mint,
    market,
    T,
    warm: [pool, baseVault, quoteVault],
    venueFor: async (i) => {
      if (i === GRAD_AT) await setAccount(curve, { lamports: 5_000_000, data: realCurve, owner: PUMP }); // complete
      return i < MIGRATE_AT ? { venue: curve, extra: [] } : { venue: pool, extra: [baseVault, quoteVault] };
    },
  });
  const onCurve = samples.filter((s) => s.ts < T - 30 + GRAD_AT);
  const onPool = samples.filter((s) => s.ts >= T - 30 + MIGRATE_AT);
  assert.equal(onCurve.length, 10);
  assert.equal(onPool.length, 16);
  assert.equal(samples.length, 26, "nothing recorded in the gap");
  assert.ok(samples.every((s) => s.ts < T - 30 + GRAD_AT || s.ts >= T - 30 + MIGRATE_AT));
  assert.ok(onCurve.every((s) => s.price === priceOf(liveVq, liveVt)));
  assert.ok(onPool.every((s) => s.price === poolPrice));
  // the gap leaves one 5 s slice empty, so the Reading is thin; the median is the pool's price
  assert.equal(reading.emptySlices, 1);
  assert.equal(reading.thin, true);
  assert.equal(reading.medianPrice, poolPrice);
});

test("a side pool and a lookalike venue are rejected on the real fork", async () => {
  const { ts } = await clockNow();
  const T = ts + 9000;
  const market = keypair().address;
  await send(crank, [], [ixOpen(crank.address, GRAD_MINT, market, T)]);
  await travel(T - 10);
  // the LIVE coin's real curve is a real Pump account, but not this mint's curve
  await assert.rejects(
    send(crank, [], [ixSample(crank.address, GRAD_MINT, market, T, curveOf(LIVE_MINT))]),
    /NotCanonicalVenue/,
  );
  // a pool at any non-canonical address (here: the wrong mint's pool) is rejected too
  const pool = poolOf(LIVE_MINT);
  await setAccount(pool, { lamports: 5_000_000, data: await dataOf(poolOf(GRAD_MINT)), owner: PUMP_AMM });
  await assert.rejects(
    send(crank, [], [ixSample(crank.address, GRAD_MINT, market, T, pool)]),
    /NotCanonicalVenue/,
  );
  assert.equal(decodeLog(await dataOf(logPda(readingPda(market, T)))).length, 0);
});
