import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Privacy Policy (DPDP Act 2023)",
  description:
    "Learn how Payana collects, protects, encrypts, and processes your personal data under India's Digital Personal Data Protection (DPDP) Act, 2023.",
};

export default function PrivacyLayout({ children }: { children: React.ReactNode }) {
  return children;
}
