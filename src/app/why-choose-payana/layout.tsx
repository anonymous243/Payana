import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Why Choose Payana",
  description:
    "Discover why travelers and hosts choose Payana: flat fees (5% guest, 4% host), hosts paid only after check-in, and every listing reviewed by our team.",
};

export default function WhyChoosePayanaLayout({ children }: { children: React.ReactNode }) {
  return children;
}
