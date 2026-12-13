"use client";

import React, { useEffect, useState } from "react";
import { AdminCheckInActions } from "@/components/admin/AdminCheckInActions";
import { BookingActionsPanel } from "@/components/admin/BookingActionsPanel";
import Link from "next/link";
import { useParams } from "next/navigation";

/** Admin booking detail: one screen with everything support needs, plus the booking actions. */

const inr = (paise: number | null | undefined) =>
  paise == null ? "—" : `₹${(Number(paise) / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const when = (v: string | null | undefined) =>
  v ? new Date(v).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "—";
const day = (v: string | null | undefined) =>
  v ? new Date(v).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium" }) : "—";

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="bg-white border border-line rounded-2xl p-5">
      <h2 className="text-xs font-bold uppercase tracking-wider text-brand/60 mb-3">{title}</h2>
      {children}
    </section>
  );
}

function Row({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex justify-between gap-4 py-1.5 border-b border-sand last:border-0 text-sm">
      <span className="text-muted">{label}</span>
      <span className={`text-right text-brand font-medium break-all ${mono ? "font-mono text-xs" : ""}`}>{value ?? "—"}</span>
    </div>
  );
}

function Badge({ tone, children }: { tone: "green" | "amber" | "red" | "gray"; children: React.ReactNode }) {
  const c = {
    green: "bg-emerald-50 text-emerald-800 border-emerald-200",
    amber: "bg-amber-50 text-amber-800 border-amber-200",
    red: "bg-red-50 text-red-800 border-red-200",
    gray: "bg-gray-50 text-gray-700 border-gray-200",
  }[tone];
  return <span className={`inline-block px-2 py-0.5 rounded-full border text-xs font-semibold ${c}`}>{children}</span>;
}

function statusTone(s: string | null | undefined): "green" | "amber" | "red" | "gray" {
  const v = String(s || "").toUpperCase();
  if (["CONFIRMED", "CHECKED-IN", "COMPLETED", "REFUNDED", "PAID", "PROCESSED"].includes(v)) return "green";
  if (["CANCELLED", "FAILED", "REJECTED"].includes(v)) return "red";
  if (v.includes("PENDING") || v.includes("REVIEW") || v.includes("HOLD") || v.includes("PROCESSING") || v.includes("SCHEDULED")) return "amber";
  return "gray";
}

export default function AdminBookingDetailPage() {
  const params = useParams<{ id: string }>();
  const id = decodeURIComponent(String(params?.id || ""));
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/admin/bookings/${encodeURIComponent(id)}`, { credentials: "include", cache: "no-store" });
        const body = await res.json().catch(() => ({}));
        if (cancelled) return;
        if (!res.ok) setError(body.error || "Could not load the booking.");
        else setData(body);
      } catch {
        if (!cancelled) setError("Could not load the booking.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, reloadKey]);

  if (error) {
    return (
      <div className="p-6">
        <Link href="/admin/bookings" className="text-sm text-brand underline">← Bookings</Link>
        <p className="mt-4 text-sm text-red-700">{error}</p>
      </div>
    );
  }
  if (!data) return <div className="p-6 text-sm text-muted">Loading booking…</div>;

  const b = data.booking;
  const pb = data.priceBreakdown;
  const cs = data.cancellationSnapshot;
  const hp = pb?.host_payout;

  return (
    <div className="p-4 sm:p-6 space-y-5 max-w-6xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/admin/bookings" className="text-xs text-muted hover:underline">← Bookings</Link>
          <h1 className="text-xl font-bold font-mono text-brand mt-1">{b.bookingRef || b.id}</h1>
          <p className="text-sm text-muted">{data.property?.title || "Unknown property"} · {day(b.checkIn)} → {day(b.checkOut)} · {b.guests ?? "—"} guest(s)</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge tone={statusTone(b.status)}>{b.status}</Badge>
          {b.cancellationStatus && <Badge tone={statusTone(b.cancellationStatus)}>{b.cancellationStatus}</Badge>}
          {b.paymentReviewRequired && <Badge tone="red">Payment review</Badge>}
          {b.refundRequired && <Badge tone="red">Refund required</Badge>}
          {b.disputeOpenedAt && <Badge tone="red">Dispute</Badge>}
        </div>
      </div>

      <BookingActionsPanel
        b={{
          bookingRef: String(b.bookingRef || b.id),
          status: String(b.status || ""),
          refundRequired: Boolean(b.refundRequired),
          paymentReviewRequired: Boolean(b.paymentReviewRequired),
          refundReason: b.refundReason || null,
          cancellationStatus: b.cancellationStatus || null,
          cancellationReason: b.cancellationReason || null,
          totalAmountInr: Number(data.money.totalPaise || 0) / 100,
          totalPaidInr: Number(data.money.paidPaise || 0) / 100,
        }}
        onChanged={() => setReloadKey((k) => k + 1)}
      />

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
        {[
          ["Booking total", data.money.totalPaise],
          ["Paid", data.money.paidPaise],
          ["Refunded", data.money.refundedPaise],
          ["Refundable left", data.money.refundableLeftPaise],
        ].map(([label, v]) => (
          <div key={label as string} className="bg-canvas border border-line rounded-2xl p-4">
            <div className="text-xs text-muted">{label}</div>
            <div className="text-lg font-bold text-brand">{inr(v as number)}</div>
          </div>
        ))}
      </div>
      {data.money.refundPendingPaise > 0 && (
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
          {inr(data.money.refundPendingPaise)} of refunds are pending or processing.
        </p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card title="Guest">
          <Row label="Name" value={data.guest.name} />
          <Row label="Email" value={data.guest.email} />
          <Row label="Phone" value={data.guest.phone || "Not provided"} />
          <Row label="Special requests" value={b.specialRequests || "—"} />
        </Card>
        <Card title="Property & host">
          <Row label="Property" value={data.property ? <Link className="underline" href={`/stays/${data.property.id}`}>{data.property.title}</Link> : "—"} />
          <Row label="Location" value={[data.property?.city, data.property?.state].filter(Boolean).join(", ") || "—"} />
          <Row label="Host" value={data.host?.name} />
          <Row label="Host email" value={data.host?.email} />
          <Row label="Host phone" value={data.host?.phone || "Not provided"} />
        </Card>

        <Card title="Price breakdown (snapshot at booking)">
          {pb ? (
            <>
              <Row label={`Room (${pb.nights ?? "?"} night(s) × ${pb.units_booked ?? 1} unit(s))`} value={inr(pb.room_tariff_paise)} />
              <Row label="Room GST" value={inr(pb.room_gst_paise)} />
              <Row label="Cleaning fee" value={inr(pb.cleaning_fee_paise)} />
              <Row label="Guest service fee" value={inr(pb.guest_fee_paise)} />
              <Row label="GST on service fee" value={inr(pb.guest_fee_gst_paise)} />
              {Number(pb.discount_paise) > 0 && <Row label="Discount" value={`− ${inr(pb.discount_paise)}`} />}
              <Row label={<strong>Guest total</strong> as any} value={<strong>{inr(pb.total_payable_paise)}</strong>} />
              {hp && (
                <div className="mt-3 pt-2 border-t border-dashed border-line">
                  <Row label="Host fee" value={`− ${inr(hp.host_fee_paise)}`} />
                  <Row label="GST on host fee" value={`− ${inr(hp.host_fee_gst_paise)}`} />
                  {Number(hp.tds_194o_paise) > 0 && <Row label="TDS" value={`− ${inr(hp.tds_194o_paise)}`} />}
                  {Number(hp.gst_tcs_paise) > 0 && <Row label="GST TCS" value={`− ${inr(hp.gst_tcs_paise)}`} />}
                  <Row label={<strong>Host payout</strong> as any} value={<strong>{inr(hp.net_payout_paise)}</strong>} />
                </div>
              )}
              <p className="text-[11px] text-muted mt-2">
                Calculated {when(pb.calculated_at)} · prices {pb.prices_include_gst ? "include" : "exclude"} GST
                {pb.gst_collector ? ` · GST collected by ${pb.gst_collector.toLowerCase()}` : ""}
              </p>
            </>
          ) : (
            <p className="text-sm text-muted">No snapshot (older booking).</p>
          )}
        </Card>

        <Card title="Cancellation rule (snapshot at booking)">
          {cs ? (
            <>
              <Row label="Policy" value={cs.display_name || cs.name} />
              <Row label="Check-in time used" value={cs.check_in_time} />
              <ul className="mt-2 space-y-1.5">
                {(cs.tiers || [])
                  .slice()
                  .sort((x: any, y: any) => (x.tier_order ?? 0) - (y.tier_order ?? 0))
                  .map((t: any, i: number) => (
                    <li key={i} className="text-xs bg-canvas border border-sand rounded-lg px-3 py-2">
                      <strong>{t.cutoff_hours}h+ before check-in:</strong> {(Number(t.refund_room_rate_bps) / 100).toFixed(0)}% of room
                      {t.refund_cleaning_fee ? ", cleaning fee" : ""}
                      {t.refund_platform_fee ? ", service fee" : ""} refunded
                      {t.guest_explanation ? <div className="text-muted mt-0.5">{t.guest_explanation}</div> : null}
                    </li>
                  ))}
              </ul>
            </>
          ) : (
            <p className="text-sm text-muted">No snapshot — cancellations go to the admin review queue.</p>
          )}
          {b.cancellationStatus && (
            <div className="mt-3 pt-2 border-t border-dashed border-line">
              <Row label="Cancellation" value={b.cancellationStatus} />
              <Row label="Reason" value={b.cancellationReason} />
              <Row label="Cancelled at" value={when(b.cancelledAt)} />
              <Row label="Refund decided" value={inr(b.refundAmountPaise)} />
            </div>
          )}
        </Card>

        <Card title="Payment (Razorpay)">
          <Row label="Order ID" value={b.razorpayOrderId} mono />
          <Row label="Payment ID" value={b.razorpayPaymentId} mono />
          <Row label="Method" value={b.paymentMethod} />
          <Row label="Booked at" value={when(b.createdAt)} />
          {b.holdExpiresAt && b.status === "Pending Payment" && <Row label="Hold expires" value={when(b.holdExpiresAt)} />}
          {b.excessRefundPaise ? <Row label="Overpayment" value={inr(b.excessRefundPaise)} /> : null}
          {b.refundReason && <Row label="Review note" value={b.refundReason} />}
          <h3 className="text-xs font-semibold text-brand mt-4 mb-1">Webhook / verify events</h3>
          {data.payments.length === 0 ? (
            <p className="text-xs text-muted">None recorded.</p>
          ) : (
            <ul className="space-y-1">
              {data.payments.map((e: any, i: number) => (
                <li key={i} className="text-xs flex justify-between gap-2 border-b border-sand py-1">
                  <span>{e.eventType} <span className="text-muted">({e.source || "—"})</span></span>
                  <span className="text-right">
                    {inr(e.amountPaise)} · <Badge tone={e.signatureValid === false ? "red" : statusTone(e.status)}>{e.status || "—"}</Badge>
                    <div className="text-muted">{when(e.at)}</div>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Stay">
          <Row label="Check-in" value={day(b.checkIn)} />
          <Row label="Check-out" value={day(b.checkOut)} />
          <Row label="Guest arrived" value={b.checkedInAt ? `${when(b.checkedInAt)} (by ${String(b.checkInSource || "").toLowerCase()})` : "Not confirmed"} />
          {b.noShowReportedAt && <Row label="No-show reported" value={when(b.noShowReportedAt)} />}
          {b.status === "Confirmed" && !b.checkedInAt && !b.noShowReportedAt && (
            <AdminCheckInActions bookingId={String(b.id)} onChanged={() => setReloadKey((k) => k + 1)} />
          )}
          {b.disputeOpenedAt && (
            <>
              <Row label="Dispute opened" value={when(b.disputeOpenedAt)} />
              <Row label="Dispute ticket" value={b.disputeTicket} mono />
              <Row label="Dispute reason" value={b.disputeReason} />
            </>
          )}
        </Card>

        <Card title="Refunds">
          {data.refunds.length === 0 ? (
            <p className="text-sm text-muted">No refunds.</p>
          ) : (
            <ul className="space-y-2">
              {data.refunds.map((r: any) => (
                <li key={r.id} className="text-xs bg-canvas border border-sand rounded-lg px-3 py-2">
                  <div className="flex justify-between"><strong>{inr(r.amountPaise)}</strong><Badge tone={statusTone(r.status)}>{r.status}</Badge></div>
                  <div className="text-muted mt-1">{r.reason || "—"}</div>
                  <div className="text-muted">Created {when(r.createdAt)}{r.processedAt ? ` · processed ${when(r.processedAt)}` : ""}</div>
                  {r.razorpayRefundId && <div className="font-mono">{r.razorpayRefundId}</div>}
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Host payout">
          {data.payouts.length === 0 ? (
            <p className="text-sm text-muted">Not scheduled yet (eligible 24h after the guest arrives, or after check-out).</p>
          ) : (
            <ul className="space-y-2">
              {data.payouts.map((p: any) => (
                <li key={p.id} className="text-xs bg-canvas border border-sand rounded-lg px-3 py-2">
                  <div className="flex justify-between"><strong>{inr(p.amountPaise)}</strong><Badge tone={statusTone(p.status)}>{p.status}</Badge></div>
                  {p.batchRef && <div>Batch {p.batchRef} ({p.batchStatus})</div>}
                  {p.utr && <div className="font-mono">UTR {p.utr} · paid {when(p.paidAt)}</div>}
                  {p.holdReason && <div className="text-amber-800">On hold: {p.holdReason}</div>}
                  {p.cancelledAt && <div className="text-red-700">Cancelled {when(p.cancelledAt)}: {p.cancelReason}</div>}
                </li>
              ))}
            </ul>
          )}
        </Card>

        {data.invoices.length > 0 && (
          <Card title="Invoices & credit notes">
            {data.invoices.map((d: any, i: number) => (
              <Row key={i} label={`${d.type} ${d.number}`} value={`${inr(d.totalPaise)} · ${day(d.issueDate)}`} />
            ))}
          </Card>
        )}
      </div>

      <Card title="Timeline">
        {data.timeline.length === 0 ? (
          <p className="text-sm text-muted">No events recorded.</p>
        ) : (
          <ol className="relative border-l border-line ml-2 space-y-3">
            {data.timeline.map((e: any, i: number) => (
              <li key={i} className="ml-4">
                <span className="absolute -left-1.5 w-3 h-3 rounded-full bg-accent" />
                <div className="text-xs text-muted">{when(e.at)}</div>
                <div className="text-sm font-semibold text-brand">
                  {e.type}
                  {e.from || e.to ? <span className="font-normal text-muted"> · {e.from || "—"} → {e.to || "—"}</span> : null}
                </div>
                {e.reason && <div className="text-xs text-[#405750]">{e.reason}</div>}
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
}
