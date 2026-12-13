import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Explore Stays Across India",
  description:
    "Browse verified homestays, heritage havelis, coffee estates, and nature retreats across India with transparent pricing and a flat 5% guest fee.",
};

export default function StaysLayout({ children }: { children: React.ReactNode }) {
  return children;
}
