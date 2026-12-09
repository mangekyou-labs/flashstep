import {
  address, type Address, createSolanaRpc, getAddressDecoder, getAddressEncoder, getBase64Encoder,
  getProgramDerivedAddress,
} from "@solana/kit";
import {
  decideAboveCap, decideUpOrDown, decodeMarket, isMarketAccount, marketPda, PREDICT_PROGRAM, winningSideFor,
} from "@flashstep/predict-client";
import type { ReportSource, StreamMarketSource } from "~/screen-model";
import { readingData } from "~/streams/live";
import { type Checker, type Sample } from "./check";
import { type CheckOutcome, runCheck } from "./run";

const SAMPLE_LOG = [107, 4, 3, 245, 151, 241, 219, 192];
const enc = getAddressEncoder();
const dec = getAddressDecoder();
const text = (s: string) => new TextEncoder().encode(s);

type Account = { owner: string; data: Uint8Array };
type ReadAccount = (a: Address) => Promise<Account | null>;

export function sampleLogLoader(program: Address, getAccount: ReadAccount) {
  return async (readingAddress: string): Promise<Sample[]> => {
    const [log] = await getProgramDerivedAddress({
      programAddress: program, seeds: [text("samples"), enc.encode(address(readingAddress))],
    });
    const account = await getAccount(log);
    if (!account) throw new Error("the Sample log is no longer onchain");
    const d = account.data;
    if (account.owner !== program || d.length < 45 || !SAMPLE_LOG.every((byte, i) => d[i] === byte) ||
      dec.decode(d.subarray(8, 40)) !== readingAddress) throw new Error("the Sample log account does not match the Reading");
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const n = v.getUint32(40, true);
    if (n > 96 || d.length < 45 + n * 24) throw new Error("the Sample log length is invalid");
    let lastSlot = -1n;
    return Array.from({ length: n }, (_, i) => {
      const offset = 44 + i * 24;
      const slot = v.getBigUint64(offset, true);
      const timestamp = Number(v.getBigInt64(offset + 8, true));
      const price = v.getBigUint64(offset + 16, true);
      if (slot <= lastSlot || !Number.isSafeInteger(timestamp)) throw new Error("the Sample log entries are invalid");
      lastSlot = slot;
      return { timestamp, price };
    });
  };
}

function rpcReader(url: string): ReadAccount {
  const rpc = createSolanaRpc(url);
  return async account => {
    const { value } = await rpc.getAccountInfo(account, { encoding: "base64", commitment: "finalized" })
      .send({ abortSignal: AbortSignal.timeout(5_000) });
    return value ? { owner: value.owner, data: Uint8Array.from(getBase64Encoder().encode(value.data[0])) } : null;
  };
}

async function pinnedReadings(program: Address, source: StreamMarketSource, getAccount: ReadAccount) {
  const pins = source.readingPins;
  if (!pins || pins.start !== source.opensAt || pins.end !== source.closesAt + source.lookbackSecs) {
    throw new Error("the catalog does not identify the market's Reading pins");
  }
  return Promise.all(([["Start Reading", pins.start], ["End Reading", pins.end]] as const).map(async ([label, pinnedAt]) => {
    const pin = new Uint8Array(8);
    new DataView(pin.buffer).setBigInt64(0, BigInt(pinnedAt), true);
    const [key] = await getProgramDerivedAddress({ programAddress: program, seeds: [text("reading"), enc.encode(address(pins.market)), pin] });
    const account = await getAccount(key);
    if (!account || account.owner !== program || account.data.length < 145) throw new Error(`${label} is unavailable`);
    const reading = readingData({ kind: "reading", pubkey: key, slot: 0, data: btoa(String.fromCharCode(...account.data)) });
    if (!reading?.finalized || reading.market !== pins.market || reading.mint !== pins.mint || reading.pinnedAt !== pinnedAt) {
      throw new Error(`${label} does not match the market's finalized Reading`);
    }
    const v = new DataView(account.data.buffer, account.data.byteOffset, account.data.byteLength);
    const capTag = account.data[136];
    if (capTag > 1) throw new Error(`${label} market cap encoding is invalid`);
    const marketCapLamports = capTag === 1 ? v.getBigUint64(137, true) : null;
    const supply = v.getBigUint64(126, true);
    const decimals = account.data[134];
    const scale = 1_000_000_000n * 10n ** BigInt(decimals);
    const computedCap = account.data[135] === 1 && reading.sampleCount > 0 && scale < (1n << 128n)
      ? reading.medianPrice * supply / scale : null;
    if (marketCapLamports !== (computedCap !== null && computedCap > 0xffffffffffffffffn ? null : computedCap)) {
      throw new Error(`${label} market cap does not match its median and supply`);
    }
    return { ...reading, address: key, label, marketCapLamports };
  }));
}

export async function readLiveReport(program: Address, source: StreamMarketSource, readingsRpc: string): Promise<ReportSource> {
  return { ...source.report, readings: await pinnedReadings(program, source, rpcReader(readingsRpc)) };
}

export async function checkLiveReport(a: {
  checker: Checker; source: StreamMarketSource; readingsRpc: string; predictRpc: string; readingsProgram: Address;
}): Promise<CheckOutcome> {
  try {
    const { source } = a;
    const pins = source.readingPins;
    const report = source.report;
    if (!pins || !report || report.readings.length !== 2 || !source.outcome) throw new Error("the published report is incomplete");
    if (source.outcome === "split" && (!report.topUp || report.topUp.holders.some(h => h.paid > 0n && h.done !== true))) {
      throw new Error("the Split top-up is still pending");
    }
    const getReadingAccount = rpcReader(a.readingsRpc);
    const [verified, rawMarket] = await Promise.all([
      pinnedReadings(a.readingsProgram, source, getReadingAccount), rpcReader(a.predictRpc)(address(source.id)),
    ]);
    for (const reading of verified) {
      const published = report.readings.find(r => r.label === reading.label);
      if (!published || published.address !== reading.address || published.pinnedAt !== reading.pinnedAt ||
        published.sampleCount !== reading.sampleCount || published.emptySlices !== reading.emptySlices ||
        published.medianPrice !== reading.medianPrice || published.thin !== reading.thin) {
        return { ok: false, why: `${reading.label} differs from the finalized account` };
      }
    }
    const checked = await runCheck(a.checker, report, sampleLogLoader(a.readingsProgram, getReadingAccount));
    if (!("ok" in checked) || !checked.ok) return checked;
    if (!rawMarket || rawMarket.owner !== PREDICT_PROGRAM || !isMarketAccount(rawMarket.data)) throw new Error("the settled Predict market is unavailable");
    const market = decodeMarket(rawMarket.data);
    if (!market.resolved || market.endTs !== source.closesAt || market.authority !== source.resolver ||
      String(market.marketId) !== pins.marketId || await marketPda(market.marketId) !== source.id) {
      throw new Error("the finalized Predict account does not match this market");
    }
    const [start, end] = verified;
    if (source.template === "mcap" && !pins.thresholdLamports) throw new Error("the published market-cap threshold is unavailable");
    const result = source.template === "mcap" ? decideAboveCap(BigInt(pins.thresholdLamports!), end) : decideUpOrDown(start, end);
    if (result.outcome !== source.outcome || market.winningSide !== (winningSideFor(result) === "Yes" ? 1 : 2)) {
      return { ok: false, why: "the Predict result differs from the Readings" };
    }
    return { ok: true };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
