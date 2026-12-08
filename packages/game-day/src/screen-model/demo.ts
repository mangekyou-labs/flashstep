/** Demo glue for fixture mode: applies the intents that need no outside world. Later tickets replace this with real handlers. */
import type { Snapshot } from "./types";
import type { Intent } from "./ui";

export type IntentResult = { snapshot: Snapshot; toast: string | null };

export function applyIntentToFixture(snap: Snapshot, i: Intent): IntentResult {
  if (i.type === "toggle-follow") {
    const follows = snap.follows.includes(i.name) ? snap.follows.filter(f => f !== i.name) : [...snap.follows, i.name];
    return { snapshot: { ...snap, follows }, toast: null };
  }
  return { snapshot: snap, toast: "Fixture mode: nothing is signed or sent." };
}
