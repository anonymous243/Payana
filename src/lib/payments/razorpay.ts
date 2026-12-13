import Razorpay from "razorpay";
import crypto from "crypto";

const isProd = process.env.NODE_ENV === "production" && process.env.NEXT_PHASE !== "phase-production-build";

function getRazorpayCredentials() {
  const keyId = process.env.RAZORPAY_KEY_ID || process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;

  if (isProd) {
    if (!keyId || keyId.includes("Demo") || keyId.includes("payanaDemoKey")) {
      throw new Error("FATAL CONFIG ERROR: RAZORPAY_KEY_ID is missing or demo in production.");
    }
    if (!keySecret || keySecret.includes("Demo") || keySecret.includes("payanaDemoSecret")) {
      throw new Error("FATAL CONFIG ERROR: RAZORPAY_KEY_SECRET is missing or demo in production.");
    }
    if (!webhookSecret || webhookSecret.includes("Demo") || webhookSecret.includes("payanaWebhookSecret")) {
      throw new Error("FATAL CONFIG ERROR: RAZORPAY_WEBHOOK_SECRET is missing or demo in production.");
    }
  }

  return {
    keyId: keyId || "rzp_test_payanaDemoKey",
    keySecret: keySecret || "payanaDemoSecret1234567890",
    webhookSecret: webhookSecret || "payanaWebhookSecret123",
  };
}

const creds = getRazorpayCredentials();
export const RAZORPAY_KEY_ID = creds.keyId;
export const RAZORPAY_KEY_SECRET = creds.keySecret;
export const RAZORPAY_WEBHOOK_SECRET = creds.webhookSecret;

export function getRazorpayKeyId(): string {
  return process.env.RAZORPAY_KEY_ID || creds.keyId || "";
}

export const isRazorpayLive = Boolean(
  process.env.RAZORPAY_KEY_ID &&
  process.env.RAZORPAY_KEY_SECRET &&
  !process.env.RAZORPAY_KEY_ID.includes("Demo") &&
  !process.env.RAZORPAY_KEY_ID.includes("rzp_test_payanaDemoKey")
);

// Lazy-initialized Razorpay instance
let razorpayInstance: Razorpay | null = null;

export function getRazorpayClient(): Razorpay {
  if (!razorpayInstance) {
    razorpayInstance = new Razorpay({
      key_id: RAZORPAY_KEY_ID,
      key_secret: RAZORPAY_KEY_SECRET,
    });
  }
  return razorpayInstance;
}

/**
 * Verifies Razorpay HMAC SHA256 payment signature
 */
export function verifyPaymentSignature({
  orderId,
  paymentId,
  signature,
  secret,
}: {
  orderId: string;
  paymentId: string;
  signature: string;
  secret?: string;
}): boolean {
  if (!orderId || !paymentId || !signature) {
    return false;
  }

  const effectiveSecret = secret || process.env.RAZORPAY_KEY_SECRET || RAZORPAY_KEY_SECRET;

  // Strictly allow demo_sig_ ONLY in NODE_ENV=test when not using live Razorpay keys
  if (
    process.env.NODE_ENV === "test" &&
    !isRazorpayLive &&
    signature.startsWith("demo_sig_")
  ) {
    return true;
  }

  try {
    const generatedSignature = crypto
      .createHmac("sha256", effectiveSecret)
      .update(`${orderId}|${paymentId}`)
      .digest("hex");

    return crypto.timingSafeEqual(
      Buffer.from(generatedSignature, "utf-8"),
      Buffer.from(signature, "utf-8")
    );
  } catch (err) {
    console.error("Razorpay signature verification error:", err);
    return false;
  }
}

/**
 * Verifies Razorpay Webhook signature
 */
export function verifyWebhookSignature({
  body,
  signature,
  secret,
}: {
  body: string;
  signature: string;
  secret?: string;
}): boolean {
  if (!body || !signature) return false;
  const effectiveSecret = secret || process.env.RAZORPAY_WEBHOOK_SECRET || RAZORPAY_WEBHOOK_SECRET;
  try {
    const expectedSignature = crypto
      .createHmac("sha256", effectiveSecret)
      .update(body)
      .digest("hex");

    return crypto.timingSafeEqual(
      Buffer.from(expectedSignature, "utf-8"),
      Buffer.from(signature, "utf-8")
    );
  } catch (err) {
    console.error("Webhook signature verification error:", err);
    return false;
  }
}

export interface RazorpayRefundOptions {
  paymentId: string;
  amountInRupees?: number; // If omitted, full refund is issued
  notes?: Record<string, string>;
  speed?: "normal" | "optimum";
}

/**
 * Executes a refund on Razorpay gateway (Requirement 9)
 */
export async function createRazorpayRefund(options: RazorpayRefundOptions) {
  const { paymentId, amountInRupees, notes = {}, speed = "normal" } = options;

  if (!paymentId) {
    throw new Error("Razorpay paymentId is required to issue a refund.");
  }

  // In test / simulated mode without live API keys
  if (!isRazorpayLive || paymentId.startsWith("pay_demo") || paymentId.startsWith("demo_")) {
    return {
      id: `rfnd_sim_${Date.now()}`,
      entity: "refund",
      amount: amountInRupees ? Math.round(amountInRupees * 100) : 100000,
      currency: "INR",
      payment_id: paymentId,
      status: "processed",
      speed_processed: speed,
      created_at: Math.floor(Date.now() / 1000),
      notes,
    };
  }

  const client = getRazorpayClient();
  const refundPayload: any = {
    notes,
    speed,
  };

  if (amountInRupees !== undefined && amountInRupees > 0) {
    refundPayload.amount = Math.round(amountInRupees * 100); // Amount in paise
  }

  const refund = await client.payments.refund(paymentId, refundPayload);
  return refund;
}
