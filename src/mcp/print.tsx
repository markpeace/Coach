import { ImageResponse } from "next/og";
import { drawing } from "@/components/postage";
import type { Artwork } from "@/domain/stamps";

// No third-party drawing service, external requests or public image URLs.
export async function print(art: Artwork) {
  const image = new ImageResponse(
    <div style={{ display: "flex", background: "#fff3d9", padding: 21, width: 420, height: 486 }}>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          background: "#34243a",
          color: "#fff4d9",
          padding: 9,
          width: 378,
          height: 444,
        }}
      >
        {drawing(art, 360)}
        <div
          style={{
            display: "flex",
            fontSize: 28,
            letterSpacing: 3,
            marginTop: 17,
            textTransform: "uppercase",
          }}
        >
          {art.caption}
        </div>
      </div>
    </div>,
    { width: 420, height: 486 },
  );
  return {
    type: "image" as const,
    mimeType: "image/png",
    data: Buffer.from(await image.arrayBuffer()).toString("base64"),
  };
}
