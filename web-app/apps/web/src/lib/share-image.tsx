import { ImageResponse } from "next/og";

// The picture a chat app shows for a shared season or creature link (roadmap Phase 4). Plain shapes and text in the
// jungle palette; no fonts or images to fetch, so it renders even when nothing else is reachable.

export const SHARE_SIZE = { width: 1200, height: 630 };

export function shareImage(options: { kicker: string; title: string; lines: readonly string[] }): ImageResponse {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: "64px 72px",
        background: "linear-gradient(160deg, #0f2a1d 0%, #1f4d33 55%, #12181b 100%)",
        color: "#f4efe3",
      }}
    >
      <div style={{ display: "flex", fontSize: 30, letterSpacing: 6, color: "#8fd694", textTransform: "uppercase" }}>
        {options.kicker}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
        <div style={{ display: "flex", fontSize: 84, fontWeight: 700, lineHeight: 1.05 }}>{options.title}</div>
        {options.lines.map((line) => (
          <div key={line} style={{ display: "flex", fontSize: 38, color: "#d9c08a" }}>
            {line}
          </div>
        ))}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 16, fontSize: 34 }}>
        <div style={{ display: "flex", width: 22, height: 22, borderRadius: 11, background: "#f5b841" }} />
        <div style={{ display: "flex", fontWeight: 700, color: "#f5b841" }}>EcoFight</div>
        <div style={{ display: "flex", color: "#f4efe3", opacity: 0.75 }}>a live jungle you can watch</div>
      </div>
    </div>,
    SHARE_SIZE,
  );
}
