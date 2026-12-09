/** Demo glue for fixture mode: applies the intents that need no outside world. Later tickets replace this with real handlers. */
import { toggleFollow } from "./follows";
import type { Snapshot } from "./types";
import type { Intent } from "./ui";

export type IntentResult = { snapshot: Snapshot; toast: string | null };

export function applyIntentToFixture(snap: Snapshot, i: Intent): IntentResult {
  if (i.type === "toggle-follow") {
    const r = toggleFollow(snap, i.name);
    return { snapshot: { ...snap, follows: r.follows }, toast: r.rejected ? "Only Teams and leagues can be Followed." : null };
  }
  return { snapshot: snap, toast: "Fixture mode: nothing is signed or sent." };
}
