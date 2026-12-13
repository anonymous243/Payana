import type { Metadata } from "next";
import Link from "next/link";
import { InfoPageShell, InfoSection, COMPANY } from "@/components/InfoPageShell";

// TODO(counsel): review before launch (DPDP notice contents, retention periods, grievance officer).
// Keep every statement in step with what the code does: which fields are encrypted, who sees what,
// which services receive data.

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "What personal data Payana collects, why, who it is shared with, and how to use your rights.",
};

const LAST_UPDATED = "December 2026";
const link = "text-accent-ink font-semibold hover:underline";

export default function PrivacyPage() {
  return (
    <InfoPageShell
      badge="Privacy"
      title="Privacy Policy"
      subtitle={`What personal data we collect, why, and the choices you have. Last updated: ${LAST_UPDATED}.`}
    >
      <InfoSection title="1. Who is responsible">
        <p>
          Your personal data is handled by <strong>{COMPANY.legalName}</strong>, {COMPANY.address}, which runs Payana
          (payana.in).
        </p>
      </InfoSection>

      <InfoSection title="2. What we collect">
        <ul className="list-disc pl-5 space-y-1.5">
          <li><strong>Account:</strong> your name, email address and, if you give it, your phone number.</li>
          <li>
            <strong>Bookings:</strong> stays, dates, number of guests, prices paid, cancellations, refunds and messages
            you send us about a booking.
          </li>
          <li>
            <strong>Payments:</strong> Razorpay processes your payment. We receive payment references and status, not
            your card number or UPI PIN.
          </li>
          <li>
            <strong>Hosts:</strong> property details and photos, identity and ownership documents, PAN, and bank details
            for payouts. Of Aadhaar we keep only the last 4 digits.
          </li>
          <li>
            <strong>Security:</strong> a sign-in cookie that keeps you logged in, and a one-way scrambled (hashed) form of
            your IP address used to stop abuse such as repeated sign-in attempts.
          </li>
          <li><strong>Reviews</strong> you write after a completed stay.</li>
        </ul>
      </InfoSection>

      <InfoSection title="3. Why we use it">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>To sign you in, take bookings and payments, and send booking emails and invoices.</li>
          <li>To process cancellations, refunds and host payouts.</li>
          <li>To verify hosts and review listings before they go live.</li>
          <li>To keep the service secure and prevent fraud.</li>
          <li>To keep records that tax and other laws require.</li>
        </ul>
        <p>We do not sell your personal data and do not use it for advertising.</p>
      </InfoSection>

      <InfoSection title="4. Who we share it with">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>
            <strong>Your host:</strong> your name and booking details. Your phone number and email are shown to the host
            only for a confirmed booking, around the time of your stay.
          </li>
          <li>
            <strong>Service providers</strong> that run parts of Payana for us: Razorpay (payments), Resend (email),
            Cloudflare (website delivery and file storage) and Railway (servers and database).
          </li>
          <li><strong>Authorities</strong> when the law requires it.</li>
        </ul>
      </InfoSection>

      <InfoSection title="5. How we protect it">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>The website is served only over HTTPS.</li>
          <li>Host PAN and bank details are stored encrypted.</li>
          <li>
            Host identity and ownership documents are kept in private storage. Only authorised team members can open
            them, through short-lived links, and every view is logged.
          </li>
          <li>Our team&apos;s access is limited by role, protected by two-step sign-in, and logged.</li>
        </ul>
      </InfoSection>

      <InfoSection title="6. How long we keep it">
        <p>
          We keep your account data while your account is open. Booking, payment and invoice records are kept for as long
          as tax and accounting laws require, even after an account is deleted; other personal data is then deleted or
          anonymised.
        </p>
      </InfoSection>

      <InfoSection title="7. Your choices and rights">
        <p>
          From your <Link href="/account" className={link}>account page</Link> you can see and update your details,
          download a copy of your data, manage your consents and ask us to delete your account. You can also write to us
          to correct your data or to complain about how it is handled.
        </p>
      </InfoSection>

      <InfoSection title="8. Contact and grievances">
        <p>
          For privacy questions, requests and complaints, email{" "}
          <a href={`mailto:${COMPANY.privacyEmail}`} className={link}>{COMPANY.privacyEmail}</a>, or write to{" "}
          {COMPANY.legalName}, {COMPANY.address}. Please do not send passwords, one-time codes or full ID numbers by
          email.
        </p>
        <p>
          We may update this policy; the date at the top shows the latest version. See also our{" "}
          <Link href="/terms" className={link}>Terms of Service</Link>.
        </p>
      </InfoSection>
    </InfoPageShell>
  );
}
