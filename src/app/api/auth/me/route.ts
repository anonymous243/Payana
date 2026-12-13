import { NextResponse } from "next/server";
import { getAuthenticatedUser, SESSION_COOKIE_NAME } from "@/lib/auth";
import { sql } from "@/lib/db";
import { hasUsersAvatarColumn } from "@/lib/account/profile";

export async function GET(req: Request) {
  try {
    const payload = await getAuthenticatedUser(req);

    if (!payload) {
      const res = NextResponse.json({ authenticated: false, user: null });
      res.cookies.delete(SESSION_COOKIE_NAME);
      return res;
    }

    const clientIp =
      req.headers.get("cf-connecting-ip") ||
      req.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
      req.headers.get("x-real-ip") ||
      "127.0.0.1";
    const country = req.headers.get("cf-ipcountry") || "IN";
    const userAgent = req.headers.get("user-agent") || "Browser Client";

    let fullName = payload.full_name;
    let phone = payload.phone;
    let avatarUrl: string | null = null;

    if (sql && payload.id) {
      try {
        const hasAvatar = await hasUsersAvatarColumn();
        const rows = hasAvatar
          ? await sql`SELECT full_name, phone, avatar_url FROM users WHERE id::text = ${String(payload.id)} LIMIT 1;`
          : await sql`SELECT full_name, phone FROM users WHERE id::text = ${String(payload.id)} LIMIT 1;`;
        if (rows[0]) {
          fullName = rows[0].full_name ?? fullName;
          phone = rows[0].phone ?? phone;
          avatarUrl = rows[0].avatar_url ?? null;
        }
      } catch {}
    }

    return NextResponse.json({
      authenticated: true,
      user: {
        id: payload.id,
        full_name: fullName,
        email: payload.email,
        phone,
        avatar_url: avatarUrl,
        role: payload.role,
        verified: payload.verified,
      },
      telemetry: {
        clientIp,
        country,
        userAgent,
        sessionExpiresAt: new Date(payload.exp).toISOString(),
        sessionDuration:
          payload.role === "host" || payload.role === "super_admin" || payload.role === "finance" || payload.role === "ops_inspector" || payload.role === "support" || payload.role === "read_only"
            ? "8 Hours (Absolute)"
            : "30 Days (Absolute)",
        idleTimeout:
          payload.role === "host" || payload.role === "super_admin" || payload.role === "finance" || payload.role === "ops_inspector" || payload.role === "support" || payload.role === "read_only"
            ? "30 Minutes Idle"
            : "7 Days Idle",
      },
    });
  } catch (err) {
    console.error("Auth check error:", err);
    return NextResponse.json({ authenticated: false, user: null }, { status: 500 });
  }
}
