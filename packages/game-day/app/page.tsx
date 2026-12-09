import { GameDayPage } from "~/components/GameDayPage";
import { parseDeepLink } from "~/share/deeplink";

export default async function Page({ searchParams }: { searchParams: Promise<{ open?: string; scene?: string }> }) {
  const { open, scene } = await searchParams;
  const link = typeof open === "string" ? parseDeepLink("/", new URLSearchParams({ open })) : null;
  return <GameDayPage link={link} localFork={scene === "fork-local"} />;
}
