import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { GameDayPage } from "~/components/GameDayPage";
import { buildCard, cardFromQuery, cardToQuery } from "~/share/card";
import { parseDeepLink } from "~/share/deeplink";
import { ogImagePath } from "~/share/links";

type Props = {
  params: Promise<{ segment: string; id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

async function readLink({ params, searchParams }: Props) {
  const [{ segment, id }, query] = await Promise.all([params, searchParams]);
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (typeof value === "string") search.set(key, value);
  }
  return parseDeepLink(`/${segment}/${encodeURIComponent(id)}`, search, cardFromQuery);
}

// Metadata is built independently of the visitor's tier so crawlers can still show the preview.
export async function generateMetadata(props: Props): Promise<Metadata> {
  const link = await readLink(props);
  if (!link || (link.kind !== "game" && link.kind !== "market") || !link.card) return {};
  const preview = buildCard(link.card);
  const request = await headers();
  const host = request.get("host");
  if (!host) return {};
  const scheme = request.get("x-forwarded-proto") === "http" ? "http" : "https";
  const image = new URL(ogImagePath(link.kind, link.id, cardToQuery(link.card)), `${scheme}://${host}`);
  const images = [{ url: image, width: 1200, height: 630, alt: preview.title }];
  const description = `${preview.line} · ${preview.footer}`;
  return {
    title: preview.title,
    openGraph: { type: "website", title: preview.title, description, images },
    twitter: { card: "summary_large_image", title: preview.title, description, images },
  };
}

export default async function LinkedGameDay(props: Props) {
  const link = await readLink(props);
  if (!link) notFound();
  return <GameDayPage link={link} />;
}
