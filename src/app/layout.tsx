import type { Metadata, Viewport } from "next";
import { Poppins, Playfair_Display, Noto_Sans_Kannada, Noto_Sans_Devanagari } from "next/font/google";
import "./globals.css";

const poppins = Poppins({
  variable: "--font-sans",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700", "800"],
  display: "swap",
});

const playfair = Playfair_Display({
  variable: "--font-serif",
  subsets: ["latin"],
  display: "swap",
});

const notoKannada = Noto_Sans_Kannada({
  variable: "--font-kannada",
  subsets: ["kannada"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

const notoDevanagari = Noto_Sans_Devanagari({
  variable: "--font-devanagari",
  subsets: ["devanagari"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

// Phones: full width, zoom allowed (accessibility), content can use the notch/home-bar safe areas.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0c2b24",
};

export const metadata: Metadata = {
  metadataBase: new URL("https://payana.in"),
  title: {
    default: "Payana - Handpicked stays across India",
    template: "%s | Payana",
  },
  description:
    "Discover handpicked homestays, heritage Havelis, nature retreats and authentic travel experiences across India with Payana. Fairer commissions, transparent pricing, verified hosts.",
  keywords: [
    "Payana",
    "Payana stays",
    "Payana travel",
    "Payana experiences",
    "India homestays",
    "unique stays India",
    "Hampi heritage stays",
    "Goa villas",
    "Coorg coffee estates",
    "Kerala backwaters",
    "Rishikesh retreats",
  ],
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icon.png", sizes: "512x512", type: "image/png" },
    ],
    shortcut: "/favicon.ico",
    apple: [
      { url: "/apple-touch-icon.png", sizes: "512x512", type: "image/png" },
    ],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Payana",
  },
  openGraph: {
    title: "Payana - Handpicked stays across India",
    description:
      "Discover handpicked homestays, heritage Havelis, nature retreats and authentic travel experiences across India with Payana.",
    url: "https://payana.in",
    siteName: "Payana",
    locale: "en_IN",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Payana - Handpicked stays across India",
    description: "Discover handpicked homestays, nature retreats & authentic travel experiences with Payana.",
  },
  ...(process.env.APP_ENV === "staging"
    ? {
        robots: {
          index: false,
          follow: false,
          nocache: true,
          googleBot: {
            index: false,
            follow: false,
            noimageindex: true,
          },
        },
      }
    : {}),
};

import { Suspense } from "react";
import { StagingBanner } from "@/components/StagingBanner";
import { MaintenanceBanner } from "@/components/MaintenanceBanner";
import { RouteProgressBar } from "@/components/RouteProgressBar";
import { Analytics } from "@/components/Analytics";
import { PwaInstallBanner } from "@/components/PwaInstallBanner";
import { I18nProvider } from "@/lib/i18n";

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      className={`${poppins.variable} ${playfair.variable} ${notoKannada.variable} ${notoDevanagari.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col font-sans bg-success-wash text-[#0F4D3A]">
        <I18nProvider>
          <Suspense fallback={null}>
            <RouteProgressBar />
            <Analytics />
          </Suspense>
          <StagingBanner />
          <MaintenanceBanner />
          {children}
          <PwaInstallBanner />
        </I18nProvider>
      </body>
    </html>
  );
}
