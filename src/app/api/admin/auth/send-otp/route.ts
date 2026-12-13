import { NextResponse } from "next/server";
import { findAdminTeamMember } from "@/lib/adminTeam";
import { sendOtpEmail } from "@/lib/resend";
import { checkRateLimit } from "@/lib/rateLimit";
import { logAuditEvent, extractClientIp } from "@/lib/auditLog";
import { verifyCsrfOrigin } from "@/lib/apiAuth";
import { createAuthOtp } from "@/lib/otp";

// Uniform account-agnostic response to prevent user enumeration
const UNIFORM_ADMIN_OTP_RESPONSE = {
  success: true,
  message: "If this email is an authorized administrative account, a 6-digit verification code has been dispatched.",
};

export async function POST(req: Request) {
  try {
    const csrfError = verifyCsrfOrigin(req);
    if (csrfError) return csrfError;

    const body = await req.json().catch(() => ({}));
    const { email } = body;

    if (!email || typeof email !== "string") {
      return NextResponse.json(
        { error: "Please provide a valid administrator email address." },
        { status: 400 }
      );
    }

    const cleanEmail = email.trim().toLowerCase();
    const EMAIL_REGEX = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/;
    if (!EMAIL_REGEX.test(cleanEmail)) {
      return NextResponse.json(
        { error: "Please provide a valid administrator email address." },
        { status: 400 }
      );
    }

    const clientIp = extractClientIp(req);

    // 1. Strict IP Rate Limiting (blocks malicious IP traffic)
    const ipRateLimit = await checkRateLimit({
      key: `admin_send_otp_ip_${clientIp}`,
      limit: 5,
      windowSeconds: 600, // 5 requests per 10 minutes per IP
    });

    if (!ipRateLimit.allowed) {
      return NextResponse.json(
        { error: "Too many verification requests from your network. Please wait a few minutes." },
        { status: 429 }
      );
    }

    // 2. Strict (IP, email) Rate Limiting
    const ipEmailLimit = await checkRateLimit({
      key: `admin_send_otp_${clientIp}_${cleanEmail}`,
      limit: 3,
      windowSeconds: 600, // 3 requests per 10 minutes per IP+email
    });

    if (!ipEmailLimit.allowed) {
      return NextResponse.json(
        { error: "Too many verification requests for this account. Please wait a few minutes." },
        { status: 429 }
      );
    }

    // 3. Global per-email threshold (Denial-of-Service defense)
    // When an attacker bombards an admin's email, do NOT lock the administrator out!
    // Instead, log a high-priority security audit alert.
    const globalEmailLimit = await checkRateLimit({
      key: `admin_send_otp_global_${cleanEmail}`,
      limit: 10,
      windowSeconds: 600,
    });

    if (!globalEmailLimit.allowed) {
      await logAuditEvent({
        category: "security",
        eventType: "ADMIN_OTP_EXHAUSTION_ATTEMPT",
        actor: cleanEmail,
        referenceId: cleanEmail,
        description: `Potential admin lockout/exhaustion attack detected on ${cleanEmail} from IP ${clientIp}. Alert triggered; admin is not locked out.`,
        req,
      }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));
    }

    // 4. Verify whether email belongs to an ACTIVE admin_team_members row with a known role.
    //    That table is the only authority: no hardcoded emails, no SUPER_ADMIN_EMAILS shortcut.
    const member = await findAdminTeamMember(cleanEmail);
    const isAdminAuthorized = member.found && member.active && member.role !== null;
    const adminName = member.found ? member.name : "Platform Administrator";

    // 5. Anti-Enumeration Branching
    if (!isAdminAuthorized) {
      // Artificial delay to neutralize timing side-channel attacks
      await new Promise((resolve) => setTimeout(resolve, 150));
      return NextResponse.json(UNIFORM_ADMIN_OTP_RESPONSE, { status: 200 });
    }

    // 6. Generate and Persist Salted HMAC OTP in auth_otps with purpose = 'admin_login'
    const { code } = await createAuthOtp({
      identifier: cleanEmail,
      purpose: "admin_login",
      expiryMinutes: 10,
      metadata: { clientIp, requestedAt: new Date().toISOString() },
    });

    // 7. Dispatch Executive Verification Email via Resend
    await sendOtpEmail({
      to: cleanEmail,
      code,
      name: adminName,
      role: "admin_console",
    });

    await logAuditEvent({
      category: "security",
      eventType: "ADMIN_OTP_DISPATCHED",
      actor: cleanEmail,
      referenceId: cleanEmail,
      description: `Administrative login verification code dispatched to ${cleanEmail}`,
      req,
    }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));

    return NextResponse.json(UNIFORM_ADMIN_OTP_RESPONSE, { status: 200 });
  } catch (error: any) {
    console.error("[ADMIN SEND OTP ERROR]", error);
    return NextResponse.json(
      { error: "Internal authentication error. Please try again later." },
      { status: 500 }
    );
  }
}
