import { NextResponse } from "next/server";
import { sql } from "@/lib/db";
import { requirePermission } from "@/lib/apiAuth";
import { createErrorResponse } from "@/lib/errors";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const auth = await requirePermission(req, "finance:read");
    if (auth.errorResponse) return auth.errorResponse;

    const url = new URL(req.url);
    const range = url.searchParams.get("range") || "30d";
    const windowDays = range === "fy" ? 365 : range === "festive" ? 90 : 30;

    if (!sql) {
      return NextResponse.json({
        range,
        summary: {
          adr: 0,
          revpar: 0,
          occupancy: 0,
          avgLeadDays: 0,
          totalBookings: 0,
          confirmedBookings: 0,
          cancelledBookings: 0,
          totalNights: 0,
          totalGmvInr: 0,
          cancellationRate: 0,
          totalProperties: 0,
        },
        destinationYields: [],
        leadTimeBuckets: [
          { range: "0 – 2 Days (Last Minute)", percentage: 0, count: 0, color: "bg-amber-500" },
          { range: "3 – 7 Days (Short Getaway)", percentage: 0, count: 0, color: "bg-emerald-600" },
          { range: "8 – 21 Days (Advance Trip)", percentage: 0, count: 0, color: "bg-brand" },
          { range: "22+ Days (Early Bird / Festive)", percentage: 0, count: 0, color: "bg-accent-soft" },
        ],
        stateCancellations: [],
      });
    }

    const properties = await sql`
      SELECT id, title, city, state, nightly_price, status
      FROM properties;
    `;

    const bookings = await sql`
      SELECT
        b.id,
        b.property_id,
        b.status,
        b.check_in,
        b.check_out,
        b.created_at,
        COALESCE(b.total_amount, 0) AS total_amount,
        p.city,
        p.state
      FROM bookings b
      LEFT JOIN properties p ON b.property_id = p.id
      WHERE b.created_at >= NOW() - (${windowDays} * INTERVAL '1 day');
    `;

    const publishedProps = properties.filter(
      (p: any) => String(p.status || "").toUpperCase() === "PUBLISHED" || !p.status
    );
    const totalProperties = publishedProps.length || properties.length;

    const activeStatuses = new Set(["confirmed", "checkedin", "checked_in", "completed", "in_escrow"]);
    const cancelledStatuses = new Set(["cancelled", "cancellation_review", "refunded"]);

    let totalGmvInr = 0;
    let totalNights = 0;
    let confirmedBookings = 0;
    let cancelledBookings = 0;
    let leadTimeSum = 0;
    let leadTimeCount = 0;
    const buckets = { b0_2: 0, b3_7: 0, b8_21: 0, b22p: 0 };

    const cityAgg: Record<
      string,
      { state: string; props: number; revenue: number; nights: number; bookings: number; listPriceSum: number }
    > = {};
    for (const p of properties) {
      const city = String(p.city || "Other");
      const state = String(p.state || "India");
      if (!cityAgg[city]) {
        cityAgg[city] = { state, props: 0, revenue: 0, nights: 0, bookings: 0, listPriceSum: 0 };
      }
      cityAgg[city].props += 1;
      cityAgg[city].listPriceSum += Number(p.nightly_price || 0);
    }

    const stateAgg: Record<string, { total: number; cancelled: number }> = {};

    for (const b of bookings) {
      const st = String(b.status || "").toLowerCase();
      const city = String(b.city || "Other");
      const state = String(b.state || "India");

      if (!stateAgg[state]) stateAgg[state] = { total: 0, cancelled: 0 };
      stateAgg[state].total += 1;

      if (cancelledStatuses.has(st)) {
        cancelledBookings += 1;
        stateAgg[state].cancelled += 1;
      }

      if (activeStatuses.has(st)) {
        confirmedBookings += 1;
        const amount = Number(b.total_amount || 0);
        totalGmvInr += amount;

        const ci = b.check_in ? new Date(b.check_in).getTime() : 0;
        const co = b.check_out ? new Date(b.check_out).getTime() : 0;
        const nights = ci && co && co > ci ? Math.max(1, Math.round((co - ci) / 86400000)) : 1;
        totalNights += nights;

        if (!cityAgg[city]) {
          cityAgg[city] = { state, props: 1, revenue: 0, nights: 0, bookings: 0, listPriceSum: 0 };
        }
        cityAgg[city].revenue += amount;
        cityAgg[city].nights += nights;
        cityAgg[city].bookings += 1;

        if (b.created_at && ci) {
          const leadDays = Math.max(0, Math.round((ci - new Date(b.created_at).getTime()) / 86400000));
          leadTimeSum += leadDays;
          leadTimeCount += 1;
          if (leadDays <= 2) buckets.b0_2 += 1;
          else if (leadDays <= 7) buckets.b3_7 += 1;
          else if (leadDays <= 21) buckets.b8_21 += 1;
          else buckets.b22p += 1;
        }
      }
    }

    const availableRoomNights = Math.max(1, totalProperties * windowDays);
    const overallOccupancy =
      totalProperties > 0 ? Math.min(100, Number(((totalNights / availableRoomNights) * 100).toFixed(1))) : 0;
    const overallAdr = totalNights > 0 ? Math.round(totalGmvInr / totalNights) : 0;
    const overallRevpar = totalProperties > 0 ? Math.round(totalGmvInr / availableRoomNights) : 0;
    const avgLeadDays = leadTimeCount > 0 ? Number((leadTimeSum / leadTimeCount).toFixed(1)) : 0;
    const cancellationRate =
      bookings.length > 0 ? Number(((cancelledBookings / bookings.length) * 100).toFixed(1)) : 0;

    const destinationYields = Object.entries(cityAgg)
      .map(([destination, d]) => {
        const capNights = Math.max(1, d.props * windowDays);
        const occ = d.props > 0 ? Math.min(100, Math.round((d.nights / capNights) * 100)) : 0;
        const adr = d.nights > 0 ? Math.round(d.revenue / d.nights) : d.props > 0 ? Math.round(d.listPriceSum / d.props) : 0;
        const revpar = Math.round(d.revenue / capNights);
        return {
          destination,
          state: d.state,
          adr,
          revpar,
          occupancy: occ,
          totalNights: d.nights,
          bookingsCount: d.bookings,
          revenueInr: Math.round(d.revenue),
        };
      })
      .sort((a, b) => b.revenueInr - a.revenueInr || b.adr - a.adr);

    const pct = (n: number) => (leadTimeCount > 0 ? Math.round((n / leadTimeCount) * 100) : 0);
    const leadTimeBuckets = [
      { range: "0 – 2 Days (Last Minute)", percentage: pct(buckets.b0_2), count: buckets.b0_2, color: "bg-amber-500" },
      { range: "3 – 7 Days (Short Getaway)", percentage: pct(buckets.b3_7), count: buckets.b3_7, color: "bg-emerald-600" },
      { range: "8 – 21 Days (Advance Trip)", percentage: pct(buckets.b8_21), count: buckets.b8_21, color: "bg-brand" },
      { range: "22+ Days (Early Bird / Festive)", percentage: pct(buckets.b22p), count: buckets.b22p, color: "bg-accent-soft" },
    ];

    const stateCancellations = Object.entries(stateAgg)
      .map(([state, s]) => ({
        state,
        totalBookings: s.total,
        cancelledBookings: s.cancelled,
        cancellationRate: s.total > 0 ? Number(((s.cancelled / s.total) * 100).toFixed(1)) : 0,
      }))
      .sort((a, b) => b.totalBookings - a.totalBookings);

    return NextResponse.json({
      range,
      summary: {
        adr: overallAdr,
        revpar: overallRevpar,
        occupancy: overallOccupancy,
        avgLeadDays,
        totalBookings: bookings.length,
        confirmedBookings,
        cancelledBookings,
        totalNights,
        totalGmvInr: Math.round(totalGmvInr),
        cancellationRate,
        totalProperties,
      },
      destinationYields,
      leadTimeBuckets,
      stateCancellations,
    });
  } catch (err: any) {
    return createErrorResponse(500, "Failed to compute live analytics.", err);
  }
}
