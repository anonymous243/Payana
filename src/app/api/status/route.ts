import { NextResponse } from "next/server";
import { getBookingPauseState } from "@/lib/settings/maintenance";

/**
 * GET /api/status — public, read-only. Tells the site whether new bookings are paused.
 * Returns only the pause flag and the guest-facing message; nothing else from settings.
 */
export async function GET() {
  try {
    const state = await getBookingPauseState();
    return NextResponse.json(
      { bookingsPaused: state.paused, message: state.message },
      { headers: { "Cache-Control": "public, max-age=30, s-maxage=30" } }
    );
  } catch {
    return NextResponse.json(
      { bookingsPaused: false, message: null },
      { headers: { "Cache-Control": "no-store" } }
    );
  }
}
