import { expect, it } from "vitest";
import { withLivePositions } from "./live-positions";
import type { JupPosition } from "./positions";

it("uses the chain's position size and cost while retaining the public market metadata", () => {
  const hash = "ae4520585f8b6f1d1b29f380fd669ba3";
  const position: JupPosition = { pubkey: "Pos", marketId: "POLY-123-1", marketIdHash: hash, isYes: true, contractsDecimal: "1", totalCostUsd: "500000" };
  const bytes = new Uint8Array(204);
  bytes.set([0xaa, 0xbc, 0x8f, 0xe4, 0x7a, 0x40, 0xf7, 0xd0]);
  const view = new DataView(bytes.buffer);
  view.setUint32(40, 32, true);
  bytes.set(new TextEncoder().encode(hash), 44);
  bytes[76] = 1;
  view.setBigUint64(94, 2_500_000n, true);
  view.setBigUint64(102, 1_130_000n, true);
  bytes[139] = 1;
  expect(withLivePositions([position], {
    Pos: { pubkey: "Pos", kind: "position", slot: 123, data: Buffer.from(bytes).toString("base64") },
  })).toEqual([{ ...position, contractsDecimal: undefined, contractsMicro: "2500000", totalCostUsd: "1130000", claimed: false }]);
});
