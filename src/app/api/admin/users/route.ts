import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { requirePermission } from "@/lib/apiAuth";
import { maskDataForRole } from "@/lib/masking";
import { logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";

export const dynamic = "force-dynamic";

export interface UserItem {
  id: string;
  name: string;
  role: "host" | "guest" | "admin";
  phone: string;
  email: string;
  kyc: string;
  properties: number;
  totalBookings: number;
  status: string;
  bankAccount?: string;
  ifsc?: string;
  bankName?: string;
  panMasked?: string;
  aadhaarMasked?: string;
  pennyDropStatus?: "VERIFIED" | "PENDING" | "FAILED" | "NAME_MISMATCH";
  pennyDropUtr?: string;
  nameMatchScore?: number;
  rawUserId?: string;
  kycDocuments?: any[];
  adminApproved?: boolean;
  suspensionReason?: string | null;
  suspendedAt?: string | null;
}


export async function GET(req: Request) {
  try {
    const auth = await requirePermission(req, "users:read");
    if (auth.errorResponse) return auth.errorResponse;
    const adminUser = auth.user;

    const { searchParams } = new URL(req.url);
    const search = searchParams.get("search")?.toLowerCase();
    const role = searchParams.get("role");

    let userList: UserItem[] = [];

    if (sql) {
      try {
        const dbUsers = await sql`
          SELECT 
            u.id::text,
            u.full_name,
            u.email,
            u.phone,
            u.role,
            u.verified,
            u.created_at,
            u.account_status,
            u.suspension_reason,
            u.suspended_at,
            hp.bank_account_last4,
            hp.ifsc,
            hp.bank_name,
            hp.pan_last4,
            hp.bank_verified,
            hp.admin_approved,
            hp.kyc_documents,
            (SELECT COUNT(*)::int FROM properties p WHERE p.host_id = u.id OR p.owner_id = u.id) as properties_count
          FROM users u
          LEFT JOIN host_profiles hp ON u.id = hp.host_id OR u.id::text = hp.host_id::text
          ORDER BY u.created_at DESC
          LIMIT 100;
        `;

        if (dbUsers.length > 0) {
          const mappedDb: UserItem[] = dbUsers.map((u: any) => ({
            id: `USR-DB-${u.id}`,
            rawUserId: String(u.id),
            name: u.full_name || "User",
            role: (u.role || "guest") as any,
            phone: u.phone || "",
            email: u.email || "",
            kyc: u.admin_approved ? "Admin Approved" : u.bank_verified ? "Bank Verified" : u.verified ? "Verified" : "Pending Verification",
            adminApproved: Boolean(u.admin_approved),
            properties: Number(u.properties_count) || 0,
            totalBookings: 0,
            status: u.account_status === "SUSPENDED" ? "Suspended" : "Active",
            suspensionReason: u.account_status === "SUSPENDED" ? u.suspension_reason || null : null,
            suspendedAt: u.account_status === "SUSPENDED" ? u.suspended_at || null : null,
            bankAccount: u.bank_account_last4 ? `••••••••${u.bank_account_last4}` : undefined,
            ifsc: u.ifsc || undefined,
            bankName: u.bank_name || undefined,
            panMasked: u.pan_last4 ? `••••••${u.pan_last4}` : undefined,
            pennyDropStatus: u.bank_verified ? "VERIFIED" : u.bank_account_last4 ? "PENDING" : undefined,
            kycDocuments: Array.isArray(u.kyc_documents) ? u.kyc_documents : [],
          }));

          userList.push(...mappedDb);
        }
      } catch (dbErr) {
        console.warn("DB users read warning:", dbErr);
      }
    }

    if (role && role !== "all") {
      userList = userList.filter((u) => u.role === role);
    }

    if (search) {
      userList = userList.filter(
        (u) =>
          u.name.toLowerCase().includes(search) ||
          u.email.toLowerCase().includes(search) ||
          u.phone.includes(search) ||
          u.id.toLowerCase().includes(search)
      );
    }

    const sanitizedUsers = maskDataForRole(userList, adminUser.role);

    await logAuditEvent({
      category: "security",
      eventType: "USER_PII_READ",
      actor: adminUser.email || "admin@payana.in",
      referenceId: "users_registry",
      description: `Admin ${adminUser.email} accessed users registry and PII records (${sanitizedUsers.length} records).`,
      req,
      metadata: { count: sanitizedUsers.length, roleFilter: role || "all", search: search || null },
    }).catch((e: any) => console.error("Audit log write failed:", e?.code || e?.name || "unknown"));

    return NextResponse.json({
      success: true,
      users: sanitizedUsers,
      totalCount: sanitizedUsers.length,
      hostCount: sanitizedUsers.filter((u: any) => u.role === "host").length,
      guestCount: sanitizedUsers.filter((u: any) => u.role === "guest").length,
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to fetch users.", err);
  }
}
