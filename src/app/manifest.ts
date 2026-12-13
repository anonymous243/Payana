import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Payana - Handpicked stays across India",
    short_name: "Payana",
    description:
      "Discover handpicked homestays, heritage Havelis, nature retreats and authentic travel experiences across India.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#fcfbf7",
    theme_color: "#0c2b24",
    orientation: "portrait-primary",
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any",
      },
      {
        src: "/icon.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "maskable",
      },
      {
        src: "/apple-touch-icon.png",
        sizes: "512x512",
        type: "image/png",
      },
    ],
  };
}
