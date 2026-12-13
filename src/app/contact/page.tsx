import type { Metadata } from "next";
import Link from "next/link";
import { InfoPageShell, InfoSection, COMPANY } from "@/components/InfoPageShell";

export const metadata: Metadata = {
  title: "Contact Payana",
  description: "Contact Payana support for bookings, payments, refunds, hosting and privacy requests.",
};

const card = "p-5 rounded-2xl bg-white border border-line space-y-1.5";

export default function ContactPage() {
  return (
    <InfoPageShell
      badge="Contact"
      title="We're here to help"
      subtitle="Write to us and our team will get back to you. Please include your booking reference (for example PYN-…) if your question is about a booking."
    >
      <div className="p-5 rounded-2xl bg-white border border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <div>
          <div className="font-bold text-brand">Have a Payana account?</div>
          <p className="text-sm">Send us a message from your account and follow the replies in one place.</p>
        </div>
        <Link href="/support" className="btn btn-primary btn-sm shrink-0 text-center">
          Contact support
        </Link>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className={card}>
          <div className="font-bold text-brand">Guests &amp; bookings</div>
          <p className="text-sm">Bookings, payments, cancellations, refunds and problems during your stay.</p>
          <a href={`mailto:${COMPANY.supportEmail}`} className="text-accent-ink font-semibold hover:underline">
            {COMPANY.supportEmail}
          </a>
        </div>
        <div className={card}>
          <div className="font-bold text-brand">Hosts</div>
          <p className="text-sm">Listing your property, verification, calendar and payouts.</p>
          <a href={`mailto:${COMPANY.supportEmail}`} className="text-accent-ink font-semibold hover:underline">
            {COMPANY.supportEmail}
          </a>
        </div>
        <div className={card}>
          <div className="font-bold text-brand">Privacy &amp; grievances</div>
          <p className="text-sm">Data access, correction or deletion requests and privacy complaints.</p>
          <a href={`mailto:${COMPANY.privacyEmail}`} className="text-accent-ink font-semibold hover:underline">
            {COMPANY.privacyEmail}
          </a>
        </div>
        <div className={card}>
          <div className="font-bold text-brand">Registered office</div>
          <p className="text-sm">
            {COMPANY.legalName}
            <br />
            {COMPANY.address}
          </p>
        </div>
      </div>

      <InfoSection title="Before you write">
        <p>
          Many answers are in our <Link href="/help" className="text-accent-ink font-semibold hover:underline">Help centre</Link>.
          Never share card numbers, UPI PINs, OTP codes or passwords with anyone, including people claiming to be from
          Payana. We will never ask for them.
        </p>
      </InfoSection>
    </InfoPageShell>
  );
}
