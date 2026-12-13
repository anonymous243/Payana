import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { destroySession, destroyAllUserSessions, getAuthenticatedUser, SESSION_COOKIE_NAME } from "@/lib/auth";
import { verifyCsrfOrigin } from "@/lib/apiAuth";
import { logAuditEvent } from "@/lib/auditLog";

export async function POST(req: Request) {
  try {
    const csrfError = verifyCsrfOrigin(req);
    if (csrfError) return csrfError;
    let token: string | undefined;

    const cookieHeader = req.headers.get("cookie");
    if (cookieHeader) {
      const match = cookieHeader
        .split(";")
        .map((c) => c.trim())
        .find((c) => c.startsWith(`${SESSION_COOKIE_NAME}=`));
      if (match) {
        token = match.substring(`${SESSION_COOKIE_NAME}=`.length).trim();
      }
    }

    if (!token) {
      try {
        const cookieStore = await cookies();
        token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
      } catch {}
    }

    // Check if "logout everywhere" is requested
    let logoutEverywhere = false;
    const url = new URL(req.url);
    if (url.searchParams.get("everywhere") === "true") {
      logoutEverywhere = true;
    } else {
      try {
        const body = await req.json();
        if (body?.everywhere) logoutEverywhere = true;
      } catch {
        // Body might be empty
      }
    }

    const user = await getAuthenticatedUser(req);

    if (logoutEverywhere && user?.id) {
      await destroyAllUserSessions(String(user.id));
      await logAuditEvent({
        category: "security",
        eventType: "SESSION_REVOKED",
        actor: user.email || String(user.id),
        referenceId: String(user.id),
        description: `User ${user.email || user.id} signed out of all devices and revoked all active sessions.`,
        req,
      }).catch(() => {});
    } else if (token) {
      await destroySession(token);
      if (user?.id) {
        await logAuditEvent({
          category: "security",
          eventType: "SESSION_REVOKED",
          actor: user.email || String(user.id),
          referenceId: String(user.id),
          description: `User ${user.email || user.id} signed out and session was revoked.`,
          req,
        }).catch(() => {});
      }
    }

    const res = NextResponse.json({
      success: true,
      message: logoutEverywhere
        ? "Successfully signed out of all devices and active sessions."
        : "Successfully signed out. Session destroyed.",
      everywhere: logoutEverywhere,
    });

    const isProd = process.env.NODE_ENV === "production";

    res.cookies.set({
      name: SESSION_COOKIE_NAME,
      value: "",
      path: "/",
      maxAge: 0,
      expires: new Date(0),
      httpOnly: true,
      secure: isProd,
      sameSite: "lax",
    });

    return res;
  } catch (err) {
    console.error("Logout error:", err);
    return NextResponse.json({ success: false, error: "Failed to logout" }, { status: 500 });
  }
}
