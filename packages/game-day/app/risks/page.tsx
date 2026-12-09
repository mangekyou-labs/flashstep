import { SettlementPage } from "~/components/SettlementPage";

export const metadata = { title: "Known risks" };

/** Public in every region tier, signed in or not. */
export default function Page() {
  return <SettlementPage showAbout={false} />;
}
