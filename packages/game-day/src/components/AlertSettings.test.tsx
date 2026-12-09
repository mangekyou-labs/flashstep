import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NO_ALERTS } from "~/alerts/alerts";
import { AlertSettings } from "./AlertSettings";

const targets = [
  { kind: "game" as const, targetId: "g1", result: "home" as const, label: "Arsenal v Chelsea: Arsenal" },
  { kind: "market" as const, targetId: "m1", side: "YES" as const, label: "Demo: $DOG up in 5 min: Yes" },
];
const noop = () => {};

describe("AlertSettings", () => {
  it("starts with settlement alerts unchecked and no price alerts", () => {
    const out = renderToString(<AlertSettings prefs={NO_ALERTS} targets={targets} permission="default" onChange={noop} onAllow={noop} />);
    expect(out).toContain("Tell me when a position I hold settles");
    expect(out).not.toMatch(/checked=""/);
    expect(out).toContain("Demo: $DOG up in 5 min: Yes");
    expect(out).toContain("Add alert");
  });
  it("lists a set price alert in cents and offers to allow notifications on this device", () => {
    const prefs = { settle: true, prices: [{ id: "r", kind: "game" as const, targetId: "g1", result: "home" as const, cents: 60, dir: "above" as const }] };
    const out = renderToString(<AlertSettings prefs={prefs} targets={targets} permission="default" onChange={noop} onAllow={noop} />);
    expect(out).toContain("Arsenal v Chelsea: Arsenal");
    expect(out).toContain("above 60¢");
    expect(out).toContain("Allow notifications on this device");
  });
  it("never says bet or odds", () => {
    const out = renderToString(<AlertSettings prefs={NO_ALERTS} targets={targets} permission="denied" onChange={noop} onAllow={noop} />);
    expect(out).not.toMatch(/\b(bet|bets|betting|odds)\b/i);
    expect(out).toContain("blocked");
  });
});
