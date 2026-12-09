import { ImageResponse } from "next/og";
import { buildCard, cardFromQuery } from "~/share/card";

export async function GET(request: Request, { params }: { params: Promise<{ segment: string; id: string }> }) {
  const { segment } = await params;
  const card = cardFromQuery(new URL(request.url).searchParams);
  if (!card || segment !== (card.kind === "game" ? "g" : "m")) {
    return new Response("Preview unavailable", { status: 404 });
  }
  const preview = buildCard(card);
  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", background: "#171a18", color: "#f3f4f2", padding: 80 }}>
      <div style={{ fontSize: 27, color: card.kind === "market" ? "#e6b84a" : "#9bdcb1" }}>{preview.footer}</div>
      <div style={{ fontSize: 62, lineHeight: 1.15, marginTop: 22, fontWeight: 700 }}>{preview.title}</div>
      <div style={{ fontSize: 35, lineHeight: 1.35, marginTop: 25 }}>{preview.line}</div>
    </div>,
    { width: 1200, height: 630 },
  );
}
