import { ImageResponse } from "next/og";

export const size = { width: 32, height: 32 };
export const contentType = "image/png";

export default function Icon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#e56b9a",
          color: "#3a1024",
          fontSize: 20,
          fontWeight: 700,
          borderRadius: 8,
        }}
      >
        B
      </div>
    ),
    { ...size },
  );
}
