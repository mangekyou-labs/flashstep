import { renderToStaticMarkup } from "react-dom/server";
import { FORK_PROGRAM } from "@flashstep/predict-client";
import { expect, it } from "vitest";
import { BroadcastCards } from "~/components/BroadcastCards";
import { type BroadcastMarket, watchBroadcastMarket } from "./broadcast";

it("renders each live account update immediately, then shows the settled outcome in the same overlay", () => {
  const market: BroadcastMarket = {
    id: "42",
    account: "11111111111111111111111111111111",
    program: FORK_PROGRAM,
    coin: "$COIN",
    windowMin: 15,
    opensAt: 1000,
    closesAt: 1100,
  };
  type Update = { owner: string; data: Uint8Array; slot: bigint };
  let onAccount!: (update: Update) => void;
  const markup: string[] = [];
  const stop = watchBroadcastMarket({
    market,
    now: () => 1000,
    subscribe: (_, onUpdate) => { onAccount = onUpdate; return () => {}; },
    onMarket: state => markup.push(renderToStaticMarkup(
      <BroadcastCards origin="https://game.example" markets={[state]} qr={{ "42": "data:image/png;base64,AAAA" }} />,
    )),
  });

  const data = new Uint8Array(600);
  data.set([219, 190, 213, 55, 0, 227, 198, 154]); // Anchor Market discriminator
  const bytes = new DataView(data.buffer);
  bytes.setBigUint64(40, 42n, true);
  bytes.setBigInt64(184, 1100n, true);
  bytes.setBigUint64(200, 100n, true); // L0 = 100
  bytes.setBigUint64(216, 400n, true); // YES reserves = 400
  bytes.setBigUint64(232, 400n, true); // NO reserves = 400
  const push = (slot: bigint) => onAccount({ owner: FORK_PROGRAM, data: new Uint8Array(data), slot });
  push(300n);
  expect(markup.at(-1)).toContain("YES 50¢");
  bytes.setBigUint64(232, 450n, true);
  push(301n);
  expect(markup.at(-1)).toContain("YES 52¢");
  expect(markup.at(-1)).toContain("https://game.example/s/42");
  expect(markup.at(-1)).toContain('alt="Scan to open the market"');
  data[312] = 1;
  data[313] = 3;
  push(302n);
  expect(markup.at(-1)).toContain("Split");
  expect(markup.at(-1)).not.toContain("YES 52¢");
  stop();
});
