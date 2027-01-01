import type { MetadataRoute } from "next";
export default function manifest(): MetadataRoute.Manifest { return { name: "Coach", short_name: "Coach", description: "Your persistent personal trainer", start_url: "/today", display: "standalone", background_color: "#faf8f4", theme_color: "#30293f", icons: [{ src: "/icon.svg", sizes: "any", type: "image/svg+xml" }] }; }
