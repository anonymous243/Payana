import type { Metadata } from "next";
import Link from "next/link";
import { InfoPageShell, InfoSection, COMPANY } from "@/components/InfoPageShell";

export const metadata: Metadata = {
  title: "Help centre & FAQ",
  description: "How booking, payment, cancellation, refunds, check-in and host payouts work on Payana.",
};

type QA = { q: string; a: React.ReactNode };

const GUEST: QA[] = [
  {
    q: "How do I book a stay?",
    a: "Choose your dates and guests on the stay page, review the full price (room, fees and taxes are shown before you pay), and pay through Razorpay by UPI, card or net banking. Your booking is confirmed only after the payment is verified.",
  },
  {
    q: "Is the price I see the price I pay?",
    a: "Yes. The total is calculated by our server and shown before you pay; the amount charged is exactly that total. Payana's guest service fee is 5%. Applicable taxes are listed separately in the price breakdown.",
  },
  {
    q: "What happens if my payment fails or I close the payment window?",
    a: "The dates are held for you for a short time while you pay. If the payment does not complete, the hold expires automatically and the dates become available again. If money was deducted but the booking did not confirm, write to us with the payment reference; such payments are reviewed and refunded if the booking cannot be confirmed.",
  },
  {
    q: "How do I cancel, and how much will I get back?",
    a: "Each stay shows its cancellation policy before you pay, and that policy is saved with your booking. Open My Trips, choose the booking and select Cancel: you will see the exact refund amount before you confirm. Cancellation is not available after check-in.",
  },
  {
    q: "How long do refunds take?",
    a: "Refunds go back to the original payment method through Razorpay. Once processed, banks usually take 5–7 working days to show the money in your account.",
  },
  {
    q: "What if something is wrong when I arrive?",
    a: (
      <>
        Report it from <Link href="/trips" className="text-accent-ink font-semibold hover:underline">My Trips</Link> as soon
        as possible. Reporting a problem puts the host&apos;s payout on hold until our team has reviewed it.
      </>
    ),
  },
  {
    q: "What are the check-in and check-out times?",
    a: "They are set by each host and shown on the stay page and in your booking confirmation.",
  },
];

const HOST: QA[] = [
  {
    q: "How do I list my property?",
    a: (
      <>
        Start at <Link href="/host/onboard" className="text-accent-ink font-semibold hover:underline">List your property</Link>:
        sign in with your email, accept the host agreement, complete identity (KYC) and bank details, and add your listing.
        Every new listing is reviewed by our team before it goes live.
      </>
    ),
  },
  {
    q: "When do I get paid?",
    a: "Your payout becomes eligible 24 hours after you mark the guest as checked in on your host dashboard, if the guest has not reported a problem. If check-in is not marked, it becomes eligible after check-out. Eligible payouts are paid by bank transfer in the next payout batch, and the transfer reference (UTR) is recorded.",
  },
  {
    q: "What does Payana charge hosts?",
    a: "A flat 4% host fee on each booking. There is no listing fee.",
  },
  {
    q: "What if a guest does not arrive?",
    a: "Use \"Guest didn't arrive\" on your host dashboard from the check-in date. Our team reviews every no-show before anything is cancelled or refunded.",
  },
  {
    q: "Why must my bank details be verified?",
    a: "To make sure payouts reach the right account. If you change your bank details, they must be verified again before the next payout.",
  },
];

function FaqList({ items }: { items: QA[] }) {
  return (
    <div className="space-y-3">
      {items.map((item) => (
        <details key={item.q} className="card group p-4">
          <summary className="cursor-pointer font-semibold text-brand list-none flex justify-between gap-4">
            <span>{item.q}</span>
            <span className="text-accent group-open:rotate-45 transition-transform">+</span>
          </summary>
          <div className="mt-3 text-sm text-muted leading-relaxed">{item.a}</div>
        </details>
      ))}
    </div>
  );
}

export default function HelpPage() {
  return (
    <InfoPageShell
      badge="Help centre"
      title="How Payana works"
      subtitle="Answers about booking, payments, cancellations, refunds, check-in and host payouts."
    >
      <InfoSection title="For guests">
        <FaqList items={GUEST} />
      </InfoSection>
      <InfoSection title="For hosts">
        <FaqList items={HOST} />
      </InfoSection>
      <InfoSection title="Still need help?">
        <p>
          Email <a href={`mailto:${COMPANY.supportEmail}`} className="text-accent-ink font-semibold hover:underline">{COMPANY.supportEmail}</a>{" "}
          with your booking reference, or see all ways to <Link href="/contact" className="text-accent-ink font-semibold hover:underline">contact us</Link>.
          Full rules are in our <Link href="/terms" className="text-accent-ink font-semibold hover:underline">Terms</Link> and{" "}
          <Link href="/privacy" className="text-accent-ink font-semibold hover:underline">Privacy Policy</Link>.
        </p>
      </InfoSection>
    </InfoPageShell>
  );
}
