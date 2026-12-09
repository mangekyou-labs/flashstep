import type { ChainUpdate } from "~/slate/client";
import type { JupPosition } from "./positions";

const POSITION = [0xaa, 0xbc, 0x8f, 0xe4, 0x7a, 0x40, 0xf7, 0xd0];

function decodePosition(account: ChainUpdate) {
  const bytes = Uint8Array.from(atob(account.data), character => character.charCodeAt(0));
  if (bytes.length !== 204 || !POSITION.every((byte, i) => bytes[i] === byte)) return null;
  const view = new DataView(bytes.buffer);
  if (view.getUint32(40, true) !== 32 || bytes[76] > 1 || bytes[77] > 1 || bytes[139] > 1) return null;
  const marketIdHash = new TextDecoder().decode(bytes.subarray(44, 76));
  if (!/^[0-9a-f]{32}$/.test(marketIdHash)) return null;
  const contracts = view.getBigUint64(94, true);
  return {
    pubkey: account.pubkey,
    marketIdHash,
    isYes: bytes[76] === 1,
    claimed: bytes[77] === 1,
    contractsDecimal: undefined,
    contractsMicro: String(bytes[139] === 0 ? contracts * 1_000_000n : contracts),
    totalCostUsd: String(view.getBigUint64(102, true)),
  };
}

/** The account gives the live quantities; the position's Jupiter metadata maps its hash to a Game. */
export function withLivePositions(metadata: JupPosition[], accounts: Record<string, ChainUpdate>, snapshotSlot?: number): JupPosition[] {
  const decoded = Object.values(accounts).flatMap(account => {
    try {
      const position = decodePosition(account);
      return position ? [position] : [];
    } catch {
      return [];
    }
  });
  const byPubkey = new Map(metadata.map(position => [position.pubkey, position]));
  const byHash = new Map(metadata.filter(position => position.marketIdHash).map(position => [`${position.marketIdHash}:${position.isYes}`, position]));
  const results: JupPosition[] = snapshotSlot === undefined
    ? metadata.filter(position => !accounts[position.pubkey])
    : [];
  for (const position of decoded) {
    const match = byPubkey.get(position.pubkey) ?? byHash.get(`${position.marketIdHash}:${position.isYes}`);
    if (match) results.push({ ...match, ...position });
  }
  return results;
}
