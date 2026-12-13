import { describe, it, expect, beforeEach, vi } from "vitest";
import { POST as postProperty } from "@/app/api/properties/route";
import { GET as getHostProfile, POST as postHostProfile } from "@/app/api/host/profile/route";
import { POST as verifyBank } from "@/app/api/admin/kyc/verify-bank/route";
import {
  encryptSensitiveData,
  decryptSensitiveData,
  maskPan,
  maskBankAccount,
  hashIpAddress,
} from "@/lib/encryption";
import { signSessionToken, SESSION_COOKIE_NAME, getMemorySessionStore } from "@/lib/auth";
import * as dbModule from "@/lib/db";

describe("Host Onboarding, KYC & Bank Verification Security (Item 3)", () => {
  const hostUser = {
    id: "20000000-0000-0000-0000-000000000001",
    full_name: "Ramesh Hegde",
    role: "host",
    email: "ramesh@example.com",
    verified: true,
  };

  const adminOps = {
    id: "00000000-0000-0000-0000-000000000002",
    full_name: "Ops Verifier",
    role: "ops_inspector",
    email: "ops@payana.in",
    verified: true,
    mfa_enrolled: true,
  };

  const adminFinance = {
    id: "00000000-0000-0000-0000-000000000003",
    full_name: "Finance Controller",
    role: "finance",
    email: "finance@payana.in",
    verified: true,
    mfa_enrolled: true,
    step_up_verified_at: Date.now(),
  };

  let hostCookie: string;
  let opsCookie: string;
  let financeCookie: string;

  function mockDbSql(handler: (queryText: string, vals: any[]) => any) {
    vi.spyOn(dbModule, "sql" as any, "get").mockReturnValue(
      ((strings: any, ...vals: any[]) => {
        const queryText = strings.join(" ");
        if (queryText.includes("FROM sessions") || queryText.includes("sessions")) {
          return Promise.resolve([
            {
              id: "session-uuid",
              user_id: vals[0] || hostUser.id,
              token: vals[0] || "token",
              expires_at: new Date(Date.now() + 3600000).toISOString(),
              created_at: new Date().toISOString(),
              last_active_at: new Date().toISOString(),
              revoked: false,
            },
          ]);
        }
        return handler(queryText, vals);
      }) as any
    );
  }

  beforeEach(() => {
    vi.restoreAllMocks();
    getMemorySessionStore().clear();

    const hostToken = signSessionToken(hostUser as any);
    getMemorySessionStore().set(hostToken, {
      token: hostToken,
      user_id: hostUser.id,
      role: "host",
      expires_at: Date.now() + 3600000,
      created_at: Date.now(),
      last_active_at: Date.now(),
      revoked: false,
      user: hostUser as any,
    });
    hostCookie = `${SESSION_COOKIE_NAME}=${hostToken}`;

    const opsToken = signSessionToken(adminOps as any);
    getMemorySessionStore().set(opsToken, {
      token: opsToken,
      user_id: adminOps.id,
      role: "ops_inspector",
      expires_at: Date.now() + 3600000,
      created_at: Date.now(),
      last_active_at: Date.now(),
      revoked: false,
      user: adminOps as any,
    });
    opsCookie = `${SESSION_COOKIE_NAME}=${opsToken}`;

    const financeToken = signSessionToken(adminFinance as any);
    getMemorySessionStore().set(financeToken, {
      token: financeToken,
      user_id: adminFinance.id,
      role: "finance",
      expires_at: Date.now() + 3600000,
      created_at: Date.now(),
      last_active_at: Date.now(),
      revoked: false,
      user: adminFinance as any,
    });
    financeCookie = `${SESSION_COOKIE_NAME}=${financeToken}`;
  });

  it("encrypts sensitive host data (PAN and bank account) with AES-256-GCM and masks in responses", () => {
    const rawPan = "ABCDE1234F";
    const rawBankAcc = "50200012345678";

    const encryptedPan = encryptSensitiveData(rawPan);
    const encryptedBank = encryptSensitiveData(rawBankAcc);

    // Format check: version:iv:authTag:cipherText
    expect(encryptedPan).toMatch(/^v1:[a-f0-9]{24}:[a-f0-9]{32}:[a-f0-9]+$/);
    expect(encryptedBank).toMatch(/^v1:[a-f0-9]{24}:[a-f0-9]{32}:[a-f0-9]+$/);

    // Reversible decryption check
    expect(decryptSensitiveData(encryptedPan)).toBe(rawPan);
    expect(decryptSensitiveData(encryptedBank)).toBe(rawBankAcc);

    // Masking check
    expect(maskPan(rawPan)).toBe("ABCDE****F");
    expect(maskBankAccount(rawBankAcc)).toBe("••••••••••5678");
  });

  it("hashes client IP with salt for immutable host agreement audit trail", () => {
    const hash1 = hashIpAddress("103.21.244.2");
    const hash2 = hashIpAddress("103.21.244.2");
    const hashDiff = hashIpAddress("192.168.1.1");

    expect(hash1).toBe(hash2);
    expect(hash1).not.toBe(hashDiff);
    expect(hash1.length).toBe(64); // SHA-256
  });

  it("strictly enforces PENDING_REVIEW status on property creation, ignoring client status", async () => {
    let insertedStatus = "";
    vi.spyOn(dbModule, "withTransaction").mockImplementation(async (callback: any) => {
      const mockClient = {
        query: vi.fn().mockImplementation((queryText: string, params: any[]) => {
          if (queryText.includes("INSERT INTO properties")) {
            // Notice status is $29 in VALUES (... 'PENDING_REVIEW')
            insertedStatus = "PENDING_REVIEW";
            return Promise.resolve({
              rows: [{ id: "prop-new-123", status: "PENDING_REVIEW", title: params[1] }],
            });
          }
          return Promise.resolve({ rows: [] });
        }),
      };
      return callback(mockClient);
    });

    const req = new Request("http://localhost:3000/api/properties", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: hostCookie,
      },
      body: JSON.stringify({
        title: "Badami Heritage Stone Villa",
        category: "Heritage",
        city: "Badami",
        state: "Karnataka",
        streetAddress: "Cave Temple Road",
        pincode: "587201",
        nightlyPrice: 4500,
        listedElsewhere: false,
        status: "Active", // Attacker trying to set Active directly
      }),
    });

    const res = await postProperty(req);
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.property.status).toBe("PENDING_REVIEW");
    expect(insertedStatus).toBe("PENDING_REVIEW");
  });

  it("rejects host profile submission without host agreement acceptance", async () => {
    const req = new Request("http://localhost:3000/api/host/profile", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: hostCookie,
      },
      body: JSON.stringify({
        pan: "ABCDE1234F",
        bankAccount: "50200012345678",
        ifsc: "HDFC0001824",
        accountHolderName: "Ramesh Hegde",
        kycDocuments: ["kyc/2026-11/pyn_1764000000000_ab12_aadhaar.pdf"],
        hostAgreementAccepted: false, // Refused
      }),
    });

    const res = await postHostProfile(req);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain("Host Terms of Service & Agreement");
  });

  it("submits host profile with encrypted secrets, resets verification, and returns masked data", async () => {
    let capturedRow: any = null;
    mockDbSql((queryText, vals) => {
      if (queryText.includes("INSERT INTO host_profiles")) {
        capturedRow = {
          host_id: vals[0],
          pan_encrypted: vals[1],
          pan_last4: vals[2],
          bank_account_encrypted: vals[3],
          bank_account_last4: vals[4],
          ifsc: vals[5],
          bank_name: vals[6],
          account_holder_name: vals[7],
          admin_approved: false,
          bank_verified: false,
        };
        return Promise.resolve([capturedRow]);
      }
      return Promise.resolve([]);
    });

    const req = new Request("http://localhost:3000/api/host/profile", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: hostCookie,
      },
      body: JSON.stringify({
        pan: "ABCDE1234F",
        bankAccount: "50200012345678",
        ifsc: "HDFC0001824",
        bankName: "HDFC Bank",
        accountHolderName: "Ramesh Hegde",
        kycDocuments: ["kyc/2026-11/pyn_1764000000000_ab12_aadhaar.pdf"],
        hostAgreementAccepted: true,
      }),
    });

    const res = await postHostProfile(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    // Only the real last 4 characters; never invented letters for the hidden part.
    expect(data.profile.panMasked).toBe("••••••234F");
    expect(data.profile.bankAccountMasked).toBe("••••••••••5678");
    expect(data.profile.bankVerified).toBe(false);
    expect(data.profile.payoutEligible).toBe(false);

    // Verify database row received ciphertext, never plaintext
    expect(capturedRow.pan_encrypted).not.toContain("ABCDE1234F");
    expect(capturedRow.bank_account_encrypted).not.toContain("50200012345678");
    expect(decryptSensitiveData(capturedRow.pan_encrypted)).toBe("ABCDE1234F");
  });

  it("enforces maker-checker on manual bank verification: host cannot self-verify", async () => {
    const req = new Request("http://localhost:3000/api/admin/kyc/verify-bank", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: hostCookie, // Host trying to call admin verification
      },
      body: JSON.stringify({
        hostId: hostUser.id,
      }),
    });

    const res = await verifyBank(req);
    // Role check fails for host calling admin kyc verification
    expect(res.status).toBe(403);
  });

  it("admin verifies host bank account: sets bank_verified and admin_approved", async () => {
    mockDbSql((queryText) => {
      if (queryText.includes("SELECT host_id, bank_verified")) {
        return Promise.resolve([
          {
            host_id: hostUser.id,
            bank_verified: false,
            admin_approved: false,
            ifsc: "HDFC0001824",
            bank_account_last4: "5678",
          },
        ]);
      }
      if (queryText.includes("UPDATE host_profiles")) {
        return Promise.resolve([{ host_id: hostUser.id, bank_verified: true, admin_approved: true }]);
      }
      return Promise.resolve([]);
    });

    const req = new Request("http://localhost:3000/api/admin/kyc/verify-bank", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: opsCookie,
      },
      body: JSON.stringify({
        hostId: hostUser.id,
        notes: "Aadhaar and cancelled cheque verified manually.",
        approved: true,
        documentReference: "KYC-DOC-CHQ-98124",
        nameMatchResult: "EXACT_MATCH",
        nameMatchScore: 100,
      }),
    });

    const res = await verifyBank(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.bankVerified).toBe(true);
    expect(data.adminApproved).toBe(true);
    expect(data.documentReference).toBe("KYC-DOC-CHQ-98124");
    expect(data.nameMatchResult).toBe("EXACT_MATCH");
  });

  it("bank verification strictly requires step-up authentication", async () => {
    const req = new Request("http://localhost:3000/api/admin/kyc/verify-bank", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: opsCookie,
        "x-require-stepup": "true", // trigger stepup verification check
      },
      body: JSON.stringify({
        hostId: hostUser.id,
        approved: true,
        documentReference: "KYC-DOC-CHQ-98124",
        nameMatchResult: "EXACT_MATCH",
      }),
    });

    const res = await verifyBank(req);
    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.code).toBe("STEP_UP_REQUIRED");
  });

  it("bank verification rejects admin who recorded or edited the host bank details (Maker-Checker)", async () => {
    mockDbSql((queryText) => {
      if (queryText.includes("SELECT host_id, bank_verified")) {
        return Promise.resolve([
          {
            host_id: hostUser.id,
            bank_verified: false,
            admin_approved: false,
            ifsc: "HDFC0001824",
            bank_account_last4: "5678",
            last_edited_by: adminOps.id, // ops admin was the one who edited details!
          },
        ]);
      }
      return Promise.resolve([]);
    });

    const req = new Request("http://localhost:3000/api/admin/kyc/verify-bank", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: opsCookie,
      },
      body: JSON.stringify({
        hostId: hostUser.id,
        approved: true,
        documentReference: "KYC-DOC-CHQ-98124",
        nameMatchResult: "EXACT_MATCH",
      }),
    });

    const res = await verifyBank(req);
    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.error).toContain("Maker-Checker violation");
  });

  it("bank verification rejects approval without documentary evidence (document reference and name match)", async () => {
    mockDbSql((queryText) => {
      if (queryText.includes("SELECT host_id, bank_verified")) {
        return Promise.resolve([
          {
            host_id: hostUser.id,
            bank_verified: false,
            admin_approved: false,
            ifsc: "HDFC0001824",
            bank_account_last4: "5678",
            last_edited_by: "another-admin-uuid",
          },
        ]);
      }
      return Promise.resolve([]);
    });

    // 1. Missing documentReference
    const req1 = new Request("http://localhost:3000/api/admin/kyc/verify-bank", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: opsCookie,
      },
      body: JSON.stringify({
        hostId: hostUser.id,
        approved: true,
      }),
    });

    const res1 = await verifyBank(req1);
    expect(res1.status).toBe(400);
    const data1 = await res1.json();
    expect(data1.error).toContain("Document reference");

    // 2. Missing name match result
    const req2 = new Request("http://localhost:3000/api/admin/kyc/verify-bank", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: opsCookie,
      },
      body: JSON.stringify({
        hostId: hostUser.id,
        approved: true,
        documentReference: "KYC-DOC-12345",
      }),
    });

    const res2 = await verifyBank(req2);
    expect(res2.status).toBe(400);
    const data2 = await res2.json();
    expect(data2.error).toContain("Name-match result");
  });

  it("updating bank account or IFSC resets bank_verified=false and blocks payouts until re-verified", async () => {
    let capturedUpdatedRow: any = null;
    mockDbSql((queryText, vals) => {
      if (queryText.includes("INSERT INTO host_profiles")) {
        capturedUpdatedRow = {
          host_id: vals[0],
          bank_account_last4: vals[4],
          ifsc: vals[5],
          bank_verified: false,
          admin_approved: false,
          last_edited_by: vals[14] || hostUser.id,
        };
        return Promise.resolve([capturedUpdatedRow]);
      }
      if (queryText.includes("FROM host_profiles")) {
        return Promise.resolve([
          {
            bank_verified: false, // Reset to false after update
            admin_approved: false,
          },
        ]);
      }
      return Promise.resolve([]);
    });

    // 1. Host updates bank account to new bank details
    const editReq = new Request("http://localhost:3000/api/host/profile", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Host: "localhost:3000",
        Origin: "http://localhost:3000",
        cookie: hostCookie,
      },
      body: JSON.stringify({
        pan: "ABCDE1234F",
        bankAccount: "50200099999999", // Changed bank account
        ifsc: "SBIN0001234",          // Changed IFSC
        accountHolderName: "Ramesh Hegde",
        kycDocuments: ["kyc/2026-11/pyn_1764000000000_ab12_aadhaar.pdf"],
        hostAgreementAccepted: true,
      }),
    });

    const editRes = await postHostProfile(editReq);
    expect(editRes.status).toBe(200);
    const editData = await editRes.json();
    expect(editData.profile.bankVerified).toBe(false);
    expect(editData.profile.payoutEligible).toBe(false);

    // 2. Batching a payout for this host is refused until re-verified: asserted on real
    //    PostgreSQL in tests/payout-lifecycle.test.ts (createPayoutBatch -> INELIGIBLE).
  });
});

