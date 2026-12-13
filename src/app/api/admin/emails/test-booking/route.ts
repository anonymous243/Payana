import { NextResponse } from "next/server";
import { sendBookingConfirmationEmail } from "@/lib/resend";
import { requireAdmin } from "@/lib/apiAuth";
import { createErrorResponse } from "@/lib/errors";

export async function GET(req: Request) {
  const auth = await requireAdmin(req);
  if (auth.errorResponse) return auth.errorResponse;

  const url = new URL(req.url);
  const to = url.searchParams.get("to") || "payanaindia@gmail.com";

  try {
    const result = await sendBookingConfirmationEmail({
      to,
      guestName: "Sanju",
      bookingId: "PYN-84920",
      propertyTitle: "Agastya Heritage Lakefront Haveli",
      propertyAddress: "Agastya Lake Road, Badami Fort View, Karnataka 587201",
      propertyCity: "Badami",
      propertyCoverPhoto: "https://images.unsplash.com/photo-1566073771259-6a8506099945?q=80&w=1200&auto=format&fit=crop",
      checkIn: "Fri, 14 Nov 2026",
      checkOut: "Sun, 16 Nov 2026",
      nights: 2,
      guests: 4,
      spaceType: "Entire Private Heritage Villa",
      hostName: "Shivanna Pattadakal",
      hostPhone: "+91 94480 11223",
      totalPaid: 12331,
      basePrice: 9600,
      cleaningFee: 850,
      gst: 1881,
      paymentMethod: "Razorpay Instant UPI (GPay)",
    });

    return NextResponse.json({
      success: true,
      message: `Sample booking confirmation voucher successfully sent to ${to}! Check your inbox.`,
      result,
    });
  } catch (error: any) {
    return createErrorResponse(500, "Failed to send test email.", error);
  }
}

