import { ImageResponse } from "next/og";

// Link preview image (WhatsApp, Instagram, X, Slack...). Drawn from text, so it always
// shows the current Payana name and colours.
export const alt = "Payana: handpicked stays across India";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px 80px",
          background: "linear-gradient(135deg, #0C2B24 0%, #154238 60%, #1d5446 100%)",
          color: "#FCFBF7",
          fontFamily: "serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          <div
            style={{
              width: 64,
              height: 64,
              borderRadius: 16,
              background: "#C5832B",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 40,
              fontWeight: 700,
              color: "#0C2B24",
            }}
          >
            P
          </div>
          <div style={{ fontSize: 44, fontWeight: 700, letterSpacing: 2 }}>PAYANA</div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ fontSize: 76, fontWeight: 700, lineHeight: 1.05, maxWidth: 950 }}>
            Handpicked stays across India
          </div>
          <div style={{ fontSize: 32, color: "#d7e4de", maxWidth: 950 }}>
            Homestays, heritage havelis, plantations and boutique lodges. Clear prices, checked listings.
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 28 }}>
          <div style={{ color: "#E8C38A" }}>Karnataka · Kerala · Himachal · Rajasthan</div>
          <div style={{ color: "#FCFBF7", fontWeight: 700 }}>payana.in</div>
        </div>
      </div>
    ),
    size
  );
}
