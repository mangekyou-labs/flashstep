/** Live Sample progress: one account subscription on a Reading's SampleLog, each notification becomes one update. */
import type { Address } from "@solana/kit";
import type { ReadingProgress } from "~/screen-model";
import { progressFromLog } from "./progress";

/** The slice of a chain subscription this needs: account data pushed as it changes. Returns an unsubscribe. */
export type AccountUpdates = {
  subscribe(account: Address, onData: (data: Uint8Array) => void, signal?: AbortSignal): () => void;
};

export function watchReadingProgress(a: {
  updates: AccountUpdates;
  log: Address;
  pinnedAt: number;
  onProgress: (p: ReadingProgress) => void;
  onError?: (e: unknown) => void;
}): () => void {
  return a.updates.subscribe(a.log, data => {
    try {
      a.onProgress(progressFromLog(data, a.pinnedAt));
    } catch (e) {
      a.onError?.(e); // a malformed account shows nothing rather than wrong progress
    }
  });
}
