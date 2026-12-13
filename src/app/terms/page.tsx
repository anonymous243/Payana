import type { Metadata } from "next";
import Link from "next/link";
import { InfoPageShell, InfoSection, COMPANY } from "@/components/InfoPageShell";

// TODO(counsel): this whole page must be reviewed by counsel before launch (CLAUDE.md §14).
// Every operational statement here describes how the product actually works today; keep it in
// step with the code (cancellation snapshot, payout eligibility, problem reports, fees).

export const metadata: Metadata = {
  title: "Terms of Service",
  description: "The rules for booking and hosting on Payana: payments, fees, cancellations, payouts and disputes.",
};

const LAST_UPDATED = "December 2026";
const link = "text-accent-ink font-semibold hover:underline";

export default function TermsPage() {
  return (
    <InfoPageShell
      badge="Terms of Service"
      title="Terms of Service"
      subtitle={`The rules for booking and hosting on Payana. Last updated: ${LAST_UPDATED}.`}
    >
      <InfoSection title="1. Who we are and what we do">
        <p>
          Payana (payana.in) is operated by <strong>{COMPANY.legalName}</strong>, {COMPANY.address} (&quot;Payana&quot;,
          &quot;we&quot;). Payana is an online marketplace: hosts list their stays, and guests book and pay for them
          through Payana. The host, not Payana, provides the stay and is responsible for it.
        </p>
        <p>
          By creating an account, listing a property or making a booking, you agree to these terms and to our{" "}
          <Link href="/privacy" className={link}>Privacy Policy</Link>.
        </p>
      </InfoSection>

      <InfoSection title="2. Accounts">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>You sign in with a one-time code sent to your email. Keep access to your email account secure.</li>
          <li>Give accurate details. One person per account; do not sign in as someone else.</li>
          <li>
            We will never ask for your card number, UPI PIN, one-time codes or passwords. Do not share them with anyone.
          </li>
        </ul>
      </InfoSection>

      <InfoSection title="3. Booking and paying">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            Before you pay, the stay page and checkout show the full price: room charges, Payana&apos;s guest service
            fee, any cleaning fee and applicable taxes. The amount charged is exactly that total.
          </li>
          <li>Payments are processed by Razorpay. Payana does not see or store your card number or UPI PIN.</li>
          <li>
            The dates are held for you for a short time while you pay. A booking is confirmed only after the payment is
            verified. If the payment does not complete, the hold expires and the dates become available again.
          </li>
          <li>
            If money is taken but the booking cannot be confirmed (for example the dates were booked by someone else in
            the meantime), we review the payment and refund it.
          </li>
          <li>The booking is for the number of guests you entered. Hosts may refuse entry to extra guests.</li>
        </ul>
      </InfoSection>

      <InfoSection title="4. Fees">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>Guests pay a guest service fee of 5% of the room charges, shown in the price breakdown before payment.</li>
          <li>Hosts pay a host fee of 4% of the room charges, deducted from their payout. There is no listing fee.</li>
          <li>
            Taxes are calculated on each booking and shown separately in the price breakdown and on your invoice.
          </li>
        </ul>
      </InfoSection>

      <InfoSection title="5. Cancellations and refunds">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            Each stay shows its cancellation policy before you pay. The policy shown at the time you book is saved with
            your booking and is the one that applies, even if the host changes it later.
          </li>
          <li>
            To cancel, open <Link href="/trips" className={link}>My Trips</Link>. You will see the exact refund before
            you confirm. Cancellation through Payana is not available after check-in.
          </li>
          <li>
            If the host cancels your confirmed booking, you get a full refund of what you paid.
          </li>
          <li>
            Refunds go back to the original payment method through Razorpay. Once processed, banks usually take 5–7
            working days to show the money.
          </li>
        </ul>
      </InfoSection>

      <InfoSection title="6. During your stay">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>Carry valid government photo ID for every adult. Hosts may ask to see it at check-in.</li>
          <li>Respect the home, the neighbours, local customs and the house rules shown on the stay page.</li>
          <li>Guests are responsible for damage they cause beyond normal use.</li>
          <li>
            If something is seriously wrong when you arrive (for example the stay is not as described), report it from
            My Trips as soon as possible. A report puts the host&apos;s payout on hold until our team has reviewed it.
          </li>
        </ul>
      </InfoSection>

      <InfoSection title="7. Hosts">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            Hosts must accept the host agreement, complete identity and bank verification, and have the right to rent
            out the property. Our team reviews every new listing before it can take bookings.
          </li>
          <li>
            Listings must be accurate: photos, rooms, amenities, location and capacity. We may pause or remove a listing
            that is misleading.
          </li>
          <li>
            Keep the calendar up to date and block dates you are not available, including bookings you take elsewhere.
            Charge guests only the price confirmed on Payana.
          </li>
          <li>
            Cancel only when you truly must. Your guest is refunded in full and the cancellation is reviewed by our team.
          </li>
          <li>
            Use guests&apos; personal details only to host their stay, and keep any ID you see private.
          </li>
        </ul>
      </InfoSection>

      <InfoSection title="8. Host payouts">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            A payout becomes eligible 24 hours after the host marks the guest as checked in, if the guest has not
            reported a problem. If check-in is not marked, it becomes eligible after check-out.
          </li>
          <li>
            Eligible payouts are sent by bank transfer to the host&apos;s verified bank account in the next payout batch.
            A payout is complete only when the bank transfer reference (UTR) is recorded.
          </li>
          <li>No payout is made for a cancelled booking or to an unverified host.</li>
          <li>If bank details change, they must be verified again before the next payout.</li>
        </ul>
      </InfoSection>

      <InfoSection title="9. Reviews">
        <p>
          Only guests who completed a stay can review it, once per booking. Reviews must be honest and must not contain
          personal details, abuse or advertising. We may remove reviews that break these rules.
        </p>
      </InfoSection>

      <InfoSection title="10. Our responsibility">
        {/* TODO(counsel): liability cap amount and wording carried over from the previous version; confirm. */}
        <p>
          Payana runs the marketplace and handles payments, but does not own or run the stays. To the extent permitted
          by Indian law, Payana is not liable for indirect or consequential loss arising from a stay, and our total
          liability for a booking is limited to the greater of the service fees you paid Payana for that booking or
          ₹5,000. Nothing in these terms limits rights you have under consumer protection law.
        </p>
      </InfoSection>

      <InfoSection title="11. Suspending accounts">
        <p>
          We may suspend an account or listing that breaks these terms, is used for fraud, or puts guests or hosts at
          risk. Confirmed bookings affected by a suspension are handled under section 5.
        </p>
      </InfoSection>

      <InfoSection title="12. Disputes and governing law">
        {/* TODO(counsel): arbitration seat and jurisdiction carried over from the previous version; confirm. */}
        <p>
          If you have a problem, write to us first at{" "}
          <a href={`mailto:${COMPANY.supportEmail}`} className={link}>{COMPANY.supportEmail}</a>; we will try to resolve
          it with you. These terms are governed by the laws of India. Disputes that cannot be resolved by discussion
          within 30 days will be settled by arbitration under the Arbitration and Conciliation Act, 1996, seated in
          Bengaluru, Karnataka.
        </p>
      </InfoSection>

      <InfoSection title="13. Changes and contact">
        <p>
          We may update these terms. The date at the top shows the latest version; bookings keep the cancellation policy
          and price they were made with. Questions: <a href={`mailto:${COMPANY.supportEmail}`} className={link}>{COMPANY.supportEmail}</a>{" "}
          or see our <Link href="/contact" className={link}>contact page</Link>.
        </p>
      </InfoSection>
    </InfoPageShell>
  );
}
