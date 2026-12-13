import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import crypto from "crypto";

const sent = vi.hoisted(() => [] as Array<{ to: string; subject: string; html: string }>);
vi.mock("@/lib/resend", async (importOriginal) => {
  const actual: any = await importOriginal();
  return {
    ...actual,
    resend: {
      emails: {
        send: async (msg: any) => {
          sent.push({ to: msg.to, subject: msg.subject, html: msg.html });
          return { data: { id: "test" }, error: null };
        },
      },
    },
  };
});

import { pool } from "@/lib/db";
import { createPersistentSession } from "@/lib/auth";
import { PATCH as patchHostProfile } from "@/app/api/host/profile/route";
import { POST as postReview } from "@/app/api/admin/kyc/review/route";
import { escapeHtml } from "@/lib/kyc/emails";

const run = pool ? describe : describe.skip;

run("KYC emails (real PostgreSQL, fake sender)", () => {
  const tag = crypto.randomBytes(3).toString("hex");
  const host = crypto.randomUUID();
  const ops = crypto.randomUUID();
  const emails = {
    host: `kmh-${tag}@example.com`,
    ops: `kmops-${tag}@example.com`,
    support: `kmsup-${tag}@example.com`,
    inactive: `kmoff-${tag}@example.com`,
  };
  const tokens: Record<string, string> = {};
  let client: any;
  const key = (n: number) => `kyc/2026-12/pyn_${1765100000000 + n}_ab12cd34_id.jpg`;
  const to = (addr: string) => sent.filter((m) => m.to === addr);

  const upload = (n: number) =>
    patchHostProfile(
      new Request("http://localhost:3000/api/host/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Origin: "http://localhost:3000", Cookie: `payana_session=${tokens.host}` },
        body: JSON.stringify({ kycDocuments: [{ key: key(n), type: "Aadhaar Card", docNumber: "2345 6789 0124" }] }),
      })
    );
  const review = (body: unknown) =>
    postReview(
      new Request("http://localhost:3000/api/admin/kyc/review", {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "http://localhost:3000", Cookie: `payana_session=${tokens.ops}` },
        body: JSON.stringify(body),
      })
    );

  beforeAll(async () => {
    client = await pool.connect();
    await client.query(
      `INSERT INTO users (id, email, full_name, role, verified) VALUES ($1, $2, 'Kavya <b>Host</b>', 'host', true), ($3, $4, 'Ops', 'ops_inspector', true);`,
      [host, emails.host, ops, emails.ops]
    );
    await client.query(
      `INSERT INTO host_profiles (host_id, host_agreement_version, host_agreement_accepted_at, last_edited_by) VALUES ($1, 'v1', now(), $1);`,
      [host]
    );
    await client.query(
      `INSERT INTO admin_team_members (name, email, admin_role, status) VALUES
         ('Ops', $1, 'OPS_INSPECTOR', 'ACTIVE'), ('Support', $2, 'SUPPORT_AGENT', 'ACTIVE'), ('Gone', $3, 'SUPER_ADMIN', 'DEACTIVATED');`,
      [emails.ops, emails.support, emails.inactive]
    );
    tokens.host = await createPersistentSession({ id: host, full_name: "Kavya <b>Host</b>", email: emails.host, role: "host", verified: true } as any);
    tokens.ops = await createPersistentSession({ id: ops, full_name: "Ops", email: emails.ops, role: "ops_inspector", verified: true, mfa_enrolled: true } as any);
  });

  afterAll(async () => {
    await client?.query(`DELETE FROM admin_team_members WHERE email = ANY($1);`, [Object.values(emails)]);
    client?.release();
  });

  beforeEach(() => {
    sent.length = 0;
  });

  it("a new submission emails active KYC reviewers only, once", async () => {
    expect((await upload(1)).status).toBe(200);
    expect(to(emails.ops)).toHaveLength(1);
    expect(to(emails.support)).toHaveLength(0);
    expect(to(emails.inactive)).toHaveLength(0);
    const mail = to(emails.ops)[0];
    expect(mail.html).toContain("/admin/kyc");
    expect(mail.html).toContain("Kavya &lt;b&gt;Host&lt;/b&gt;");
    expect(mail.html).not.toContain(emails.host);

    // Another upload while still pending: no second alert.
    sent.length = 0;
    expect((await upload(2)).status).toBe(200);
    expect(to(emails.ops)).toHaveLength(0);
  });

  it("rejection emails the host the reason, escaped", async () => {
    const res = await review({ hostId: host, decision: "REJECT", reason: "Blurred photo <script>alert(1)</script> please re-upload" });
    expect(res.status).toBe(200);
    const mail = to(emails.host);
    expect(mail).toHaveLength(1);
    expect(mail[0].subject).toMatch(/update your Payana KYC/);
    expect(mail[0].html).toContain("&lt;script&gt;");
    expect(mail[0].html).not.toContain("<script>");
  });

  it("re-upload after rejection alerts reviewers again; approval emails the host", async () => {
    expect((await upload(3)).status).toBe(200);
    expect(to(emails.ops)).toHaveLength(1);
    sent.length = 0;
    expect((await review({ hostId: host, decision: "APPROVE" })).status).toBe(200);
    const mail = to(emails.host);
    expect(mail).toHaveLength(1);
    expect(mail[0].subject).toMatch(/approved/);
    expect(mail[0].html).toContain("verifies your bank account");
  });

  it("escapes HTML", () => {
    expect(escapeHtml(`<a href="x">'&`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
  });
});
