import type { Metadata } from "next";
import Link from "next/link";
import { InfoPageShell, InfoSection, COMPANY } from "@/components/InfoPageShell";

export const metadata: Metadata = {
  title: "About Payana",
  description:
    "Payana is an India-focused marketplace for verified homestays, heritage havelis, plantation stays and boutique lodges, run by ZORVAK Studios LLP.",
};

export default function AboutPage() {
  return (
    <InfoPageShell
      badge="About us"
      title="Stays with a story, hosted by real people"
      subtitle="Payana helps travellers book homestays, heritage havelis, plantation bungalows and boutique lodges across India, directly with the families and owners who run them."
    >
      <InfoSection title="What we do">
        <p>
          Payana is a stay-booking marketplace focused on India. We start with Karnataka, Kerala, Himachal Pradesh and
          Rajasthan, and list properties whose hosts have signed our host agreement and completed identity and bank
          verification.
        </p>
        <p>
          Guests pay securely through Razorpay. Hosts are paid after the guest has checked in, so travellers have
          time to report a problem before any money is released to the host.
        </p>
      </InfoSection>

      <InfoSection title="Why we built it">
        <p>
          Many of India&apos;s best stays are small, family-run places that are hard to find and hard to book with
          confidence. Payana gives them a fair, simple way to reach travellers, with low flat fees (5% for guests, 4%
          for hosts) and clear rules for cancellations and refunds.
        </p>
      </InfoSection>

      <InfoSection title="Who we are">
        <p>
          Payana is operated by <strong>{COMPANY.legalName}</strong>, registered at {COMPANY.address}.
        </p>
        <p>
          Questions? Visit our <Link href="/help" className="text-accent-ink font-semibold hover:underline">Help centre</Link>{" "}
          or <Link href="/contact" className="text-accent-ink font-semibold hover:underline">contact us</Link>.
        </p>
      </InfoSection>
    </InfoPageShell>
  );
}
