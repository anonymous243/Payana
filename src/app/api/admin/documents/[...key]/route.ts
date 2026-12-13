import { NextResponse } from "next/server";
import { requirePermission, verifyStepUpAuth } from "@/lib/apiAuth";
import { getPresignedR2DownloadUrl } from "@/lib/storage/r2";
import { logAuditEvent } from "@/lib/auditLog";
import { createErrorResponse } from "@/lib/errors";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ key: string[] }> }
) {
  try {
    // 1. Mandatory Admin Permission check
    const auth = await requirePermission(req, "documents:read");
    if (auth.errorResponse) return auth.errorResponse;
    const adminUser = auth.user;

    // Requirement 3: Enforce step-up re-authentication for document-key actions
    const stepUpError = await verifyStepUpAuth(req, adminUser);
    if (stepUpError) return stepUpError;

    const { key } = await context.params;
    const documentKey = Array.isArray(key) ? key.join("/") : String(key);

    if (!documentKey) {
      return NextResponse.json({ error: "Document key required." }, { status: 400 });
    }

    // Requirement G: Reject path traversal and restrict to allowed prefixes
    if (
      documentKey.includes("..") ||
      documentKey.includes("\\") ||
      documentKey.startsWith("/") ||
      documentKey.includes("//")
    ) {
      return NextResponse.json(
        { error: "Invalid document key: path traversal sequences are forbidden." },
        { status: 400 }
      );
    }

    const ALLOWED_PREFIXES = ["kyc/", "deeds/", "bank/"];
    const isAllowedPrefix = ALLOWED_PREFIXES.some((prefix) => documentKey.startsWith(prefix));

    if (!isAllowedPrefix) {
      return NextResponse.json(
        {
          error: `Invalid document prefix. Only secure private documents under ${ALLOWED_PREFIXES.join(", ")} may be accessed.`,
        },
        { status: 400 }
      );
    }

    // 2. Generate 5-minute temporary presigned URL
    const presignedUrl = await getPresignedR2DownloadUrl({
      filename: documentKey,
      expiresIn: 300, // 5 minutes
    });

    // 3. Write immutable security audit log (Requirement 4 & 8)
    await logAuditEvent({
      category: "security",
      eventType: "PRIVATE_DOCUMENT_ACCESSED",
      actor: adminUser.email || "admin@payana.in",
      referenceId: documentKey,
      description: `Administrator requested 5-minute authorized presigned URL for document '${documentKey}'.`,
      req,
      metadata: {
        documentKey,
        expiresInSeconds: 300,
        accessGrantedAt: new Date().toISOString(),
      },
    });

    return NextResponse.json({
      success: true,
      key: documentKey,
      downloadUrl: presignedUrl,
      expiresInSeconds: 300,
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to generate document access URL.", err);
  }
}

