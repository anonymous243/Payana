import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Terms & Conditions",
  description:
    "Read Payana's Terms & Conditions covering guest bookings, host standards, transparent 5%/4% fees, GST, cancellations, and Indian jurisdiction.",
};

export default function TermsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
