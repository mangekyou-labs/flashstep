import { isSyntheticId } from "@flashstep/predict-client";
import { tierFromHeaders } from "@flashstep/slate-service/src/region.ts";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { StreamerBroadcast } from "~/components/StreamerBroadcast";

type Props = { params: Promise<{ streamId: string }> };

export async function generateMetadata({ params }: Props) {
  const synthetic = isSyntheticId((await params).streamId);
  return { title: synthetic ? "Rehearsal markets" : "Live Stream markets", robots: { index: false } };
}

export default async function Overlay({ params }: Props) {
  const { streamId } = await params;
  if (!/^[\w-]{1,80}$/.test(streamId)) notFound();
  const tier = tierFromHeaders(Object.fromEntries((await headers()).entries()));
  if (tier === "nothing") return <p className="p-4">Not available in your region</p>;
  return <StreamerBroadcast streamId={streamId} overlay />;
}
