import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/apiAuth";
import { getDbPool } from "@/lib/db";
import { createErrorResponse } from "@/lib/errors";

export async function GET(req: NextRequest) {
  try {
    const auth = await requirePermission(req, "users:read");
    if (auth.errorResponse) return auth.errorResponse;

    const pool = getDbPool();
    const res = await pool.query(
      `SELECT dr.*, u.email as user_email, u.full_name as user_name
       FROM dpdp_requests dr
       LEFT JOIN users u ON dr.user_id = u.id
       ORDER BY dr.requested_at DESC
       LIMIT 100`
    );

    return NextResponse.json({
      success: true,
      count: res.rows.length,
      requests: res.rows,
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to fetch privacy requests.", err);
  }
}
