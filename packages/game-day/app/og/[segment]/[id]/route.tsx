import { ImageResponse } from "next/og";
import { buildCard, cardFromQuery, type CardSpec } from "~/share/card";
import { fetchSharedRecap } from "~/share/recap";

export async function GET(request: Request, { params }: { params: Promise<{ segment: string; id: string }> }) {
  const { segment, id } = await params;
  let card: CardSpec | null;
  if (segment === "r") {
    const recap = await fetchSharedRecap(process.env.NEXT_PUBLIC_ACCOUNT_URL, id);
    card = recap ? { kind: "recap", recap } : null;
  } else {
    card = cardFromQuery(new URL(request.url).searchParams);
    if (card && segment !== (card.kind === "game" ? "g" : "m")) card = null;
  }
  if (!card) {
    return new Response("Preview unavailable", { status: 404 });
  }
  const preview = buildCard(card);
  const rows = preview.rows?.slice(0, 5) ?? [];
  return new ImageResponse(
    <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "center", background: "#171a18", color: "#f3f4f2", padding: 80 }}>
      <div style={{ fontSize: 27, color: card.kind === "market" ? "#e6b84a" : "#9bdcb1" }}>{preview.footer}</div>
      <div style={{ fontSize: 62, lineHeight: 1.15, marginTop: 22, fontWeight: 700 }}>{preview.title}</div>
      <div style={{ fontSize: 35, lineHeight: 1.35, marginTop: 25 }}>{preview.line}</div>
      {rows.map((row, index) => <div key={index} style={{ fontSize: 23, marginTop: 8 }}>{row}</div>)}
      {preview.rows && preview.rows.length > rows.length && (
        <div style={{ fontSize: 19, marginTop: 8 }}>+{preview.rows.length - rows.length} more positions</div>
      )}
    </div>,
    { width: 1200, height: 630 },
  );
}
