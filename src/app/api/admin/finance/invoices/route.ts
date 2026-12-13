import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/apiAuth";
import { getDbPool } from "@/lib/db";
import { createErrorResponse } from "@/lib/errors";

export async function GET(req: NextRequest) {
  try {
    const auth = await requirePermission(req, "finance:read");
    if (auth.errorResponse) return auth.errorResponse;

    const url = new URL(req.url);
    const fy = url.searchParams.get("fy");
    const docType = url.searchParams.get("type");
    const search = url.searchParams.get("search");

    const pool = getDbPool();
    let query = `
      SELECT td.*, b.booking_ref, b.status as booking_status,
             p.title as property_title, p.city as property_city
      FROM tax_documents td
      LEFT JOIN bookings b ON td.booking_id = b.id
      LEFT JOIN properties p ON b.property_id = p.id
      WHERE 1=1
    `;
    const params: any[] = [];

    if (fy) {
      params.push(fy);
      query += ` AND td.financial_year = $${params.length}`;
    }

    if (docType) {
      params.push(docType);
      query += ` AND td.document_type = $${params.length}`;
    }

    if (search) {
      params.push(`%${search.trim().toLowerCase()}%`);
      query += ` AND (
        LOWER(td.document_number) LIKE $${params.length} OR
        LOWER(td.recipient_name) LIKE $${params.length} OR
        LOWER(td.recipient_email) LIKE $${params.length} OR
        LOWER(COALESCE(b.booking_ref, '')) LIKE $${params.length}
      )`;
    }

    query += ` ORDER BY td.created_at DESC LIMIT 200`;

    const res = await pool.query(query, params);

    return NextResponse.json({
      success: true,
      count: res.rows.length,
      documents: res.rows,
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to fetch tax documents.", err);
  }
}
