import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "crypto";
import { pool } from "@/lib/db";
import { createPersistentSession } from "@/lib/auth";
import { sanitizeKycDocuments, maskDocumentNumber } from "@/lib/kyc/documents";
import { PATCH as patchHostProfile } from "@/app/api/host/profile/route";
import { GET as getQueue } from "@/app/api/admin/kyc/queue/route";
import { POST as postReview } from "@/app/api/admin/kyc/review/route";

const key = (n = 1) => `kyc/2026-12/pyn_${1765000000000 + n}_a1b2c3d4_aadhaar_front.jpg`;

describe("KYC document cleaning", () => {
  it("keeps only server-generated private keys and never the full ID number", () => {
    const r = sanitizeKycDocuments([
      { url: `/api/admin/documents/${key()}`, name: "Aadhaar.jpg", type: "Aadhaar Card", docNumber: "2345 6789 0124", size: 1000 },
    ]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.documents[0].key).toBe(key());
    expect(r.documents[0].docNumberMasked).toBe("••••0124");
    expect(JSON.stringify(r.documents)).not.toContain("234567890124");
    expect(JSON.stringify(r.documents)).not.toContain("6789");
  });

  it("rejects public, external or traversal keys", () => {
    for (const bad of [
      "https://evil.example/x.jpg",
      "stays/2026-12/pyn_1765000000000_ab_photo.jpg",
      "kyc/../secrets",
      "kyc/2026-12/anything.jpg",
    ]) {
      expect(sanitizeKycDocuments([{ key: bad }]).ok).toBe(false);
    }
    expect(sanitizeKycDocuments("nope").ok).toBe(false);
    expect(sanitizeKycDocuments(Array.from({ length: 21 }, (_, i) => ({ key: key(i) }))).ok).toBe(false);
  });

  it("masks to at most 4 real characters", () => {
    expect(maskDocumentNumber("ABCDE1234F")).toBe("••••234F");
    expect(maskDocumentNumber("••••9012")).toBe("••••9012");
    expect(maskDocumentNumber("")).toBeNull();
  });
});

const run = pool ? describe : describe.skip;

run("KYC review queue (real PostgreSQL)", () => {
  const tag = crypto.randomBytes(3).toString("hex");
  const ids = { host: crypto.randomUUID(), ops: crypto.randomUUID(), ops2: crypto.randomUUID(), support: crypto.randomUUID() };
  const tokens: Record<string, string> = {};
  let client: any;

  const headers = (who: string, extra: Record<string, string> = {}) => ({
    "Content-Type": "application/json",
    Origin: "http://localhost:3000",
    Cookie: `payana_session=${tokens[who]}`,
    ...extra,
  });
  const queue = (who: string, status = "PENDING_REVIEW") =>
    getQueue(new Request(`http://localhost:3000/api/admin/kyc/queue?status=${status}`, { headers: headers(who) }));
  const review = (who: string, body: unknown, extra: Record<string, string> = {}) =>
    postReview(new Request("http://localhost:3000/api/admin/kyc/review", { method: "POST", headers: headers(who, extra), body: JSON.stringify(body) }));
  const uploadDocs = (docs: unknown) =>
    patchHostProfile(new Request("http://localhost:3000/api/host/profile", { method: "PATCH", headers: headers("host"), body: JSON.stringify({ kycDocuments: docs }) }));
  const profile = async () =>
    (await client.query(`SELECT kyc_status, admin_approved, kyc_documents, kyc_rejection_reason, kyc_reviewed_by FROM host_profiles WHERE host_id = $1;`, [ids.host])).rows[0];

  beforeAll(async () => {
    client = await pool.connect();
    for (const [id, role] of [[ids.host, "host"], [ids.ops, "ops_inspector"], [ids.ops2, "ops_inspector"], [ids.support, "support"]]) {
      await client.query(`INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, $2, $3, $4, true);`, [id, `${role}-${id.slice(0, 6)}-${tag}@example.com`, `${role} ${tag}`, role]);
    }
    await client.query(
      `INSERT INTO host_profiles (host_id, host_agreement_version, host_agreement_accepted_at, last_edited_by) VALUES ($1, 'v1', now(), $1);`,
      [ids.host]
    );
    tokens.host = await createPersistentSession({ id: ids.host, full_name: "Host", email: `h-${tag}@example.com`, role: "host", verified: true } as any);
    for (const who of ["ops", "ops2", "support"] as const) {
      tokens[who] = await createPersistentSession({
        id: ids[who],
        full_name: who,
        email: `${who}-${tag}@example.com`,
        role: who === "support" ? "support" : "ops_inspector",
        verified: true,
        mfa_enrolled: true,
      } as any);
    }
  });

  afterAll(() => client?.release());

  it("a host upload is stored without the full ID number and enters the queue", async () => {
    const res = await uploadDocs([
      { url: `/api/admin/documents/${key(1)}`, name: "Aadhaar.jpg", type: "Aadhaar Card", docNumber: "2345 6789 0124", uploadedAt: new Date().toISOString() },
    ]);
    expect(res.status).toBe(200);
    const p = await profile();
    expect(p.kyc_status).toBe("PENDING_REVIEW");
    expect(JSON.stringify(p.kyc_documents)).not.toMatch(/docNumber"|234567890124|2345 6789/);
    expect(p.kyc_documents[0].docNumberMasked).toBe("••••0124");

    const q = await queue("ops");
    expect(q.status).toBe(200);
    const host = (await q.json()).hosts.find((h: any) => h.hostId === ids.host);
    expect(host).toBeTruthy();
    expect(host.documents).toHaveLength(1);
  });

  it("a host cannot attach a file that is not a private upload", async () => {
    const res = await uploadDocs([{ url: "https://evil.example/a.jpg", type: "Aadhaar Card" }]);
    expect(res.status).toBe(400);
  });

  it("roles without kyc:verify cannot see the queue or review", async () => {
    expect((await queue("support")).status).toBe(403);
    expect((await queue("host")).status).toBe(403);
    expect((await review("support", { hostId: ids.host, decision: "APPROVE" })).status).toBe(403);
  });

  it("approval needs a fresh step-up code", async () => {
    const res = await review("ops", { hostId: ids.host, decision: "APPROVE" }, { "x-require-stepup": "1" });
    expect(res.status).toBe(403);
    expect((await profile()).kyc_status).toBe("PENDING_REVIEW");
  });

  it("an admin who edited the host's details cannot review them", async () => {
    await client.query(`UPDATE host_profiles SET last_edited_by = $2 WHERE host_id = $1;`, [ids.host, ids.ops2]);
    expect((await review("ops2", { hostId: ids.host, decision: "APPROVE" })).status).toBe(403);
    await client.query(`UPDATE host_profiles SET last_edited_by = $1 WHERE host_id = $1;`, [ids.host]);
  });

  it("rejection needs a reason, and the host sees it", async () => {
    expect((await review("ops", { hostId: ids.host, decision: "REJECT", reason: "bad" })).status).toBe(400);
    const res = await review("ops", { hostId: ids.host, decision: "REJECT", reason: "The Aadhaar photo is blurred, please re-upload." });
    expect(res.status).toBe(200);
    const p = await profile();
    expect(p.kyc_status).toBe("REJECTED");
    expect(p.admin_approved).toBe(false);
    expect(p.kyc_rejection_reason).toContain("blurred");
    // A rejected KYC cannot be approved until the host uploads again.
    expect((await review("ops", { hostId: ids.host, decision: "APPROVE" })).status).toBe(409);
  });

  it("re-uploading sends the host back to review, then approval sets admin_approved", async () => {
    expect((await uploadDocs([{ key: key(2), name: "Aadhaar-clear.jpg", type: "Aadhaar Card", docNumber: "2345 6789 0124" }])).status).toBe(200);
    let p = await profile();
    expect(p.kyc_status).toBe("PENDING_REVIEW");
    expect(p.kyc_rejection_reason).toBeNull();

    const res = await review("ops", { hostId: ids.host, decision: "APPROVE" });
    expect(res.status).toBe(200);
    p = await profile();
    expect(p.kyc_status).toBe("APPROVED");
    expect(p.admin_approved).toBe(true);
    expect(p.kyc_reviewed_by).toBe(ids.ops);

    // Changing documents after approval removes the approval until reviewed again.
    expect((await uploadDocs([{ key: key(3), name: "Deed.pdf", type: "Property deed" }])).status).toBe(200);
    p = await profile();
    expect(p.kyc_status).toBe("PENDING_REVIEW");
    expect(p.admin_approved).toBe(false);
  });

  it("a host without an accepted agreement cannot be approved", async () => {
    await client.query(`UPDATE host_profiles SET host_agreement_accepted_at = NULL WHERE host_id = $1;`, [ids.host]);
    expect((await review("ops", { hostId: ids.host, decision: "APPROVE" })).status).toBe(409);
    await client.query(`UPDATE host_profiles SET host_agreement_accepted_at = now() WHERE host_id = $1;`, [ids.host]);
  });
});
