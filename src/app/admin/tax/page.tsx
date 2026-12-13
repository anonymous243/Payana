"use client";

import React, { useState } from "react";
import {
  FileTextIcon,
  DownloadIcon,
  ShieldCheckIcon,
  SearchIcon,
  CloseIcon,
  AlertTriangleIcon,
} from "@/components/icons";

interface TaxRecord {
  id: string;
  bookingRef: string;
  invoiceNo: string;
  guestName: string;
  guestGstin?: string;
  state: string;
  checkIn: string;
  nights: number;
  grossAmount: number;
  tariffPerNight: number;
  hasSnapshot: boolean;
  gstSlabRate: number | "No Snapshot";
  taxableValue: number | "No Snapshot";
  cgst: number | "—";
  sgst: number | "—";
  igst: number | "—";
  totalGst: number | "No Snapshot";
  tcsDeducted: number | "—";
  tdsDeducted?: number | "—";
  status: "Remitted" | "Payable to Govt" | "No Snapshot";
}

interface TaxSettings {
  prices_include_gst: boolean;
  cleaning_fee_in_gst_tariff?: boolean;
  discounts_affect_gst_slab: boolean;
  platform_fee_gst_rate_bps: number;
  tds_194o_rate_bps?: number | null;
  gst_tcs_rate_bps?: number | null;
  tax_settings_confirmed_by_ca: boolean;
  tax_settings_ca_reference?: any;
}

export default function AdminTaxPage() {
  const [records, setRecords] = useState<TaxRecord[]>([]);
  const [search, setSearch] = useState("");
  const [stateFilter, setStateFilter] = useState("all");
  const [selectedInvoice, setSelectedInvoice] = useState<TaxRecord | null>(null);

  // CA Confirmation & Slabs State
  const [hasUnconfirmedSlabs, setHasUnconfirmedSlabs] = useState(false);
  const [taxSettings, setTaxSettings] = useState<TaxSettings | null>(null);
  const [showCaModal, setShowCaModal] = useState(false);
  const [caName, setCaName] = useState("");
  const [caDate, setCaDate] = useState(new Date().toISOString().slice(0, 10));
  const [caDocRef, setCaDocRef] = useState("");
  const [isConfirmingCa, setIsConfirmingCa] = useState(false);
  const [caConfirmMessage, setCaConfirmMessage] = useState<string | null>(null);

  // Fetch Slabs & Tax Settings Status
  const loadTaxConfig = () => {
    fetch("/api/admin/tax/slabs")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) {
          setHasUnconfirmedSlabs(Boolean(data.hasUnconfirmedSlabs));
          if (data.taxSettings) {
            setTaxSettings(data.taxSettings);
          }
        }
      })
      .catch((e) => console.warn("Could not load tax configuration:", e));
  };

  React.useEffect(() => {
    loadTaxConfig();
  }, []);

  // Live Database Fetch for Tax Invoices from Bookings
  React.useEffect(() => {
    fetch("/api/bookings")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.bookings && Array.isArray(data.bookings) && data.bookings.length > 0) {
          const mapped: TaxRecord[] = data.bookings.map((b: any, idx: number) => {
            const gross = Number(b.total_paid || b.total_amount || 0);
            const nights = Math.max(1, Number(b.nights || 1));

            // Parse stored immutable price_breakdown snapshot (Requirement 2)
            let breakdown = b.price_breakdown;
            if (typeof breakdown === "string") {
              try {
                breakdown = JSON.parse(breakdown);
              } catch {
                breakdown = null;
              }
            }

            if (breakdown && typeof breakdown === "object") {
              const roomTariffPaise = Number(breakdown.room_tariff_paise || 0);
              const roomGstPaise = Number(breakdown.room_gst_paise || 0);
              const guestFeeGstPaise = Number(breakdown.guest_fee_gst_paise || 0);
              const cleaningFeePaise = Number(breakdown.cleaning_fee_paise || 0);
              const tcsPaise = Number(breakdown.host_payout?.gst_tcs_paise || 0);
              const tdsPaise = Number(breakdown.host_payout?.tds_194o_paise || 0);

              const firstNight = breakdown.nightly_breakdown?.[0];
              const gstRate = firstNight?.rate_bps !== undefined ? firstNight.rate_bps / 100 : 0;
              const perNight = Math.round(roomTariffPaise / nights / 100);
              const taxable = Math.round((roomTariffPaise + cleaningFeePaise) / 100);
              const totalGst = Math.round((roomGstPaise + guestFeeGstPaise) / 100);

              const pos = breakdown.place_of_supply;
              let cgst = Math.round(totalGst / 2);
              let sgst = totalGst - cgst;
              let igst = 0;

              if (pos?.is_interstate) {
                cgst = 0;
                sgst = 0;
                igst = totalGst;
              }

              return {
                id: `TX-DB-${b.id || idx}`,
                bookingRef: b.booking_ref || `PAY-2026-${9000 + idx}`,
                invoiceNo: `INV-2026-${1000 + idx}`,
                guestName: b.guest_name || "Verified Traveler",
                state: b.destination?.includes(",") ? b.destination.split(",")[1].trim() : (b.state || "Karnataka"),
                checkIn: b.check_in || "2026-11-15",
                nights,
                grossAmount: gross,
                tariffPerNight: perNight,
                hasSnapshot: true,
                gstSlabRate: gstRate,
                taxableValue: taxable,
                cgst,
                sgst,
                igst,
                totalGst,
                tcsDeducted: Math.round(tcsPaise / 100),
                tdsDeducted: Math.round(tdsPaise / 100),
                status: "Remitted",
              };
            }

            // Zero guessing: Bookings without a stored price_breakdown show "No Snapshot"
            return {
              id: `TX-DB-${b.id || idx}`,
              bookingRef: b.booking_ref || `PAY-2026-${9000 + idx}`,
              invoiceNo: `INV-2026-${1000 + idx}`,
              guestName: b.guest_name || "Verified Traveler",
              state: b.destination?.includes(",") ? b.destination.split(",")[1].trim() : (b.state || "Karnataka"),
              checkIn: b.check_in || "2026-11-15",
              nights,
              grossAmount: gross,
              tariffPerNight: Math.round(gross / nights),
              hasSnapshot: false,
              gstSlabRate: "No Snapshot",
              taxableValue: "No Snapshot",
              cgst: "—",
              sgst: "—",
              igst: "—",
              totalGst: "No Snapshot",
              tcsDeducted: "—",
              tdsDeducted: "—",
              status: "No Snapshot",
            };
          });

          setRecords(mapped);
        }
      })
      .catch((e) => console.error("Error loading live tax records:", e));
  }, []);

  const handleConfirmByCa = async () => {
    setIsConfirmingCa(true);
    setCaConfirmMessage(null);
    try {
      const res = await fetch("/api/admin/tax/slabs", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ca_name: caName,
          confirmation_date: caDate,
          document_reference: caDocRef,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to confirm by CA");
      }

      setCaConfirmMessage("✓ Successfully recorded CA confirmation. Live payment gate unlocked!");
      setShowCaModal(false);
      loadTaxConfig();
    } catch (err: any) {
      setCaConfirmMessage(`Error: ${err.message}`);
    } finally {
      setIsConfirmingCa(false);
    }
  };

  const filtered = records.filter((r) => {
    const matchState = stateFilter === "all" || r.state === stateFilter;
    const matchSearch =
      r.bookingRef.toLowerCase().includes(search.toLowerCase()) ||
      r.invoiceNo.toLowerCase().includes(search.toLowerCase()) ||
      r.guestName.toLowerCase().includes(search.toLowerCase()) ||
      r.state.toLowerCase().includes(search.toLowerCase());
    return matchState && matchSearch;
  });

  const totalGross = records.reduce((s, r) => s + r.grossAmount, 0);
  const totalTaxable = records.reduce((s, r) => s + (typeof r.taxableValue === "number" ? r.taxableValue : 0), 0);
  const totalGst = records.reduce((s, r) => s + (typeof r.totalGst === "number" ? r.totalGst : 0), 0);
  const totalTcs = records.reduce((s, r) => s + (typeof r.tcsDeducted === "number" ? r.tcsDeducted : 0), 0);

  const handleExportGstr1 = () => {
    const headers = [
      "Invoice Number",
      "Invoice Date",
      "Place Of Supply (State)",
      "Reverse Charge",
      "Applicable % of Tax Rate",
      "Invoice Type",
      "E-Commerce GSTIN",
      "Rate",
      "Taxable Value",
      "Cess Amount",
    ];

    const rows = filtered.map((r) => [
      r.invoiceNo,
      r.checkIn,
      r.state,
      "N",
      "Regular",
      "B2C Others",
      "29AAEFZ9982Q1Z3",
      typeof r.gstSlabRate === "number" ? `${r.gstSlabRate}%` : "No Snapshot",
      typeof r.taxableValue === "number" ? r.taxableValue : "No Snapshot",
      0,
    ]);

    const csvContent =
      "data:text/csv;charset=utf-8," +
      [headers.join(","), ...rows.map((e) => e.join(","))].join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute(
      "download",
      `payana_gstr1_section9_5_${new Date().toISOString().slice(0, 10)}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-6">
      {/* CA CONFIRMATION WARNING BANNER (FAIL-CLOSED GATE) */}
      {hasUnconfirmedSlabs && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
          <div className="flex items-start gap-3">
            <AlertTriangleIcon className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <strong className="font-bold text-sm">
                Chartered Accountant Confirmation Required (Go-Live Gate Active)
              </strong>
              <p className="text-xs text-amber-800 mt-0.5 leading-relaxed">
                One or more active GST slabs or tax rules are currently unconfirmed by a CA. Live payment checkout (<code>rzp_live_*</code>) will fail-closed and reject customer checkout until a Super Administrator records formal CA verification.
              </p>
            </div>
          </div>
          <button
            onClick={() => setShowCaModal(true)}
            className="shrink-0 px-4 py-2 bg-amber-700 hover:bg-amber-800 text-white rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer"
          >
            Record CA Confirmation
          </button>
        </div>
      )}

      {caConfirmMessage && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-900 text-xs font-semibold">
          {caConfirmMessage}
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-6 border-b border-line">
        <div>
          <div className="flex items-center gap-3">
            <span className="w-8 h-8 rounded-lg bg-brand text-accent-soft flex items-center justify-center font-bold">
              <FileTextIcon className="w-4 h-4" />
            </span>
            <div>
              <h1 className="text-2xl font-serif font-bold text-brand tracking-tight">
                Taxes, GST Slabs &amp; Invoicing
              </h1>
              <p className="text-xs text-muted mt-0.5">
                Indian E-Commerce Operator tax ledger, immutable price snapshots, and statutory returns TODO(CA).
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={handleExportGstr1}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-brand text-canvas hover:bg-brand-hover transition-all shadow-xs active:scale-95 cursor-pointer"
          >
            <DownloadIcon className="w-3.5 h-3.5 text-accent-soft" />
            Download GST Report (CSV)
          </button>
        </div>
      </div>

      {/* 4 Statutory Metric Gauges */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-5 rounded-2xl bg-[#FFFFFF] border border-line shadow-xs">
          <span className="text-xs font-semibold text-subtle uppercase tracking-wider">Total Bookings (Gross)</span>
          <div className="mt-2 text-2xl font-serif font-bold text-brand">
            ₹{totalGross.toLocaleString("en-IN")}
          </div>
          <p className="text-xs text-subtle mt-1">Total revenue collected from travelers</p>
        </div>

        <div className="p-5 rounded-2xl bg-[#FFFFFF] border border-line shadow-xs">
          <span className="text-xs font-semibold text-subtle uppercase tracking-wider">Taxable Base (Snapshots)</span>
          <div className="mt-2 text-2xl font-serif font-bold text-brand">
            ₹{totalTaxable.toLocaleString("en-IN")}
          </div>
          <p className="text-xs text-subtle mt-1">Sum of taxable room tariffs</p>
        </div>

        <div className="p-5 rounded-2xl bg-[#FFFFFF] border border-line shadow-xs">
          <span className="text-xs font-semibold text-subtle uppercase tracking-wider">Total GST (Snapshots)</span>
          <div className="mt-2 text-2xl font-serif font-bold text-emerald-800">
            ₹{totalGst.toLocaleString("en-IN")}
          </div>
          <p className="text-xs text-subtle mt-1">Statutory GST payable to Govt</p>
        </div>

        <div className="p-5 rounded-2xl bg-[#FFFFFF] border border-line shadow-xs">
          <span className="text-xs font-semibold text-subtle uppercase tracking-wider">GST TCS 1% (Snapshots)</span>
          <div className="mt-2 text-2xl font-serif font-bold text-accent">
            ₹{totalTcs.toLocaleString("en-IN")}
          </div>
          <p className="text-xs text-subtle mt-1">GST TCS withheld from host TODO(CA)</p>
        </div>
      </div>

      {/* STATUTORY WITHHOLDING SETTINGS (TODO CA) */}
      <div className="p-5 rounded-2xl bg-sand border border-line space-y-3 text-xs">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheckIcon className="w-4 h-4 text-emerald-700" />
            <strong className="text-sm font-bold text-brand">
              Statutory Withholding &amp; Tax Rules (TODO(CA) Reference Panel)
            </strong>
          </div>
          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-300">
            {hasUnconfirmedSlabs ? "Unconfirmed by CA" : "CA Confirmed"}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 pt-2">
          <div className="p-3 rounded-xl bg-white border border-line">
            <span className="text-[10px] uppercase font-bold text-subtle">E-Commerce TDS Rate</span>
            <div className="text-base font-bold font-mono text-brand mt-1">
              {typeof taxSettings?.tds_194o_rate_bps === "number"
                ? `${taxSettings.tds_194o_rate_bps / 100}%`
                : "Not configured, ask CA"}
            </div>
            <span className="text-[10px] text-amber-700 font-semibold">TODO(CA): E-commerce operator TDS</span>
          </div>

          <div className="p-3 rounded-xl bg-white border border-line">
            <span className="text-[10px] uppercase font-bold text-subtle">E-Commerce GST TCS Rate</span>
            <div className="text-base font-bold font-mono text-brand mt-1">
              {typeof taxSettings?.gst_tcs_rate_bps === "number"
                ? `${taxSettings.gst_tcs_rate_bps / 100}%`
                : "Not configured, ask CA"}
            </div>
            <span className="text-[10px] text-amber-700 font-semibold">TODO(CA): GST Tax Collected at Source</span>
          </div>

          <div className="p-3 rounded-xl bg-white border border-line">
            <span className="text-[10px] uppercase font-bold text-subtle">Platform Fee GST</span>
            <div className="text-base font-bold font-mono text-brand mt-1">
              {(taxSettings?.platform_fee_gst_rate_bps || 1800) / 100}%
            </div>
            <span className="text-[10px] text-subtle">18% Statutory Service Tax</span>
          </div>

          <div className="p-3 rounded-xl bg-white border border-line">
            <span className="text-[10px] uppercase font-bold text-subtle">Place of Supply (POS)</span>
            <div className="text-base font-bold font-mono text-brand mt-1">Destination State TODO(CA)</div>
            <span className="text-[10px] text-subtle">Property State determines CGST/SGST vs IGST</span>
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="relative flex-1 max-w-sm">
          <SearchIcon className="w-4 h-4 text-subtle absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search booking ref, invoice, guest, state..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2 bg-[#FFFFFF] border border-line rounded-xl text-xs focus:outline-none focus:border-brand"
          />
        </div>

        <div className="flex items-center gap-3">
          <select
            value={stateFilter}
            onChange={(e) => setStateFilter(e.target.value)}
            className="px-3 py-2 bg-[#FFFFFF] border border-line rounded-xl text-xs font-semibold text-brand focus:outline-none cursor-pointer"
          >
            <option value="all">All States (Place of Supply)</option>
            <option value="Karnataka">Karnataka (Intrastate)</option>
            <option value="Kerala">Kerala</option>
            <option value="Uttarakhand">Uttarakhand</option>
            <option value="Himachal Pradesh">Himachal Pradesh</option>
            <option value="Maharashtra">Maharashtra</option>
          </select>
        </div>
      </div>

      {/* Invoices Table */}
      <div className="bg-[#FFFFFF] rounded-2xl border border-line overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="bg-sand border-b border-line text-subtle">
                <th className="py-3 px-4 font-semibold">Tax Invoice No.</th>
                <th className="py-3 px-4 font-semibold">Guest &amp; Booking</th>
                <th className="py-3 px-4 font-semibold">Place of Supply</th>
                <th className="py-3 px-4 font-semibold">Tariff / Night</th>
                <th className="py-3 px-4 font-semibold">GST Slab Rate</th>
                <th className="py-3 px-4 font-semibold">Taxable Base</th>
                <th className="py-3 px-4 font-semibold">Total GST</th>
                <th className="py-3 px-4 font-semibold">Status</th>
                <th className="py-3 px-4 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-16 text-center">
                    <div className="max-w-md mx-auto space-y-2">
                      <FileTextIcon className="w-10 h-10 text-emerald-800/40 mx-auto" />
                      <div className="font-serif font-bold text-base text-brand">No Tax Invoices Found</div>
                      <p className="text-xs text-gray-500">
                        Invoices and GST credit ledgers will automatically populate from confirmed reservations under E-Commerce Operator guidelines TODO(CA).
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                filtered.map((r) => (
                  <tr key={r.id} className="hover:bg-sand/60 transition-colors">
                    <td className="py-3 px-4 font-mono font-bold text-brand">
                      {r.invoiceNo}
                      <div className="text-[10px] text-subtle font-sans">Date: {r.checkIn}</div>
                    </td>

                    <td className="py-3 px-4">
                      <div className="font-bold text-brand">{r.guestName}</div>
                      <div className="text-[11px] font-mono text-subtle">{r.bookingRef}</div>
                    </td>

                    <td className="py-3 px-4 text-muted">
                      <span className="font-medium text-brand">{r.state}</span>
                      <div className="text-[10px] text-subtle">
                        {r.state === "Karnataka" ? "CGST + SGST (Intrastate)" : "IGST (Interstate)"}
                      </div>
                    </td>

                    <td className="py-3 px-4 font-mono text-brand">
                      ₹{r.tariffPerNight.toLocaleString("en-IN")}
                    </td>

                    <td className="py-3 px-4">
                      {r.hasSnapshot ? (
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            r.gstSlabRate === 18
                              ? "bg-purple-50 text-purple-800 border border-purple-200"
                              : r.gstSlabRate === 5
                              ? "bg-blue-50 text-blue-800 border border-blue-200"
                              : "bg-emerald-50 text-emerald-800 border border-emerald-200"
                          }`}
                        >
                          {r.gstSlabRate}% GST
                        </span>
                      ) : (
                        <span className="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-200">
                          No Snapshot
                        </span>
                      )}
                    </td>

                    <td className="py-3 px-4 font-mono text-brand">
                      {typeof r.taxableValue === "number" ? `₹${r.taxableValue.toLocaleString("en-IN")}` : "—"}
                    </td>

                    <td className="py-3 px-4 font-mono font-bold text-emerald-800">
                      {typeof r.totalGst === "number" ? `₹${r.totalGst.toLocaleString("en-IN")}` : "—"}
                    </td>

                    <td className="py-3 px-4">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          r.status === "Remitted"
                            ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                            : "bg-amber-50 text-amber-800 border border-amber-200"
                        }`}
                      >
                        {r.status}
                      </span>
                    </td>

                    <td className="py-3 px-4 text-right">
                      {r.hasSnapshot ? (
                        <button
                          onClick={() => setSelectedInvoice(r)}
                          className="inline-flex items-center gap-1.5 px-3 py-1 bg-sand hover:bg-line text-brand border border-line rounded-lg text-xs font-bold transition-all cursor-pointer"
                        >
                          <FileTextIcon className="w-3.5 h-3.5 text-accent" />
                          <span>View Invoice</span>
                        </button>
                      ) : (
                        <span className="text-[11px] text-subtle italic">Legacy</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* CA CONFIRMATION MODAL (SUPER ADMIN ONLY) */}
      {showCaModal && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-brand/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] rounded-2xl border border-line shadow-2xl max-w-lg w-full p-6 text-xs text-brand space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-line">
              <div className="flex items-center gap-2">
                <ShieldCheckIcon className="w-5 h-5 text-emerald-700" />
                <h3 className="font-bold text-sm text-brand">Chartered Accountant Confirmation</h3>
              </div>
              <button onClick={() => setShowCaModal(false)} className="p-1 rounded text-subtle hover:bg-sand">
                <CloseIcon className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-muted leading-relaxed">
              Confirming active GST slabs unlocks the live payment gateway gate. As a Super Administrator, record the Chartered Accountant firm name, opinion date, and document reference.
            </p>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-bold text-brand mb-1">CA Firm / Practitioner Name</label>
                <input
                  type="text"
                  placeholder="e.g. Sharma & Associates, Chartered Accountants"
                  value={caName}
                  onChange={(e) => setCaName(e.target.value)}
                  className="w-full px-3 py-2 bg-sand border border-line rounded-xl text-xs focus:outline-none focus:border-brand"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-brand mb-1">Opinion / Confirmation Date</label>
                <input
                  type="date"
                  value={caDate}
                  onChange={(e) => setCaDate(e.target.value)}
                  className="w-full px-3 py-2 bg-sand border border-line rounded-xl text-xs focus:outline-none focus:border-brand"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-brand mb-1">Document Reference / Opinion ID</label>
                <input
                  type="text"
                  placeholder="e.g. CA-OPINION-2026-GST-PAYANA-01"
                  value={caDocRef}
                  onChange={(e) => setCaDocRef(e.target.value)}
                  className="w-full px-3 py-2 bg-sand border border-line rounded-xl text-xs focus:outline-none focus:border-brand"
                />
              </div>
            </div>

            <div className="pt-3 border-t border-line flex justify-end gap-2">
              <button
                onClick={() => setShowCaModal(false)}
                className="px-4 py-2 rounded-xl border border-line text-xs font-semibold hover:bg-sand"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmByCa}
                disabled={!caName.trim() || !caDocRef.trim() || isConfirmingCa}
                className="px-4 py-2 rounded-xl bg-emerald-800 hover:bg-emerald-900 text-white text-xs font-bold transition-all disabled:opacity-40"
              >
                {isConfirmingCa ? "Recording..." : "Confirm & Unlock Gate"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STATUTORY TAX INVOICE PRINTABLE MODAL */}
      {selectedInvoice && (
        <div className="fixed inset-0 z-50 overflow-y-auto bg-brand/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-[#FFFFFF] rounded-2xl border border-line shadow-2xl max-w-2xl w-full p-8 text-xs text-brand space-y-6 animate-scale-in">
            {/* Actions Header */}
            <div className="flex items-center justify-between pb-4 border-b border-line print:hidden">
              <div className="flex items-center gap-2">
                <FileTextIcon className="w-5 h-5 text-accent" />
                <span className="font-bold text-sm text-brand">
                  Tax Invoice Preview ({selectedInvoice.invoiceNo})
                </span>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={`/api/bookings/${selectedInvoice.id}/invoice?format=pdf`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-brand-hover text-canvas rounded-xl text-xs font-bold hover:bg-brand"
                >
                  <DownloadIcon className="w-3.5 h-3.5 text-accent-soft" />
                  Download Official PDF
                </a>
                <button
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 bg-sand text-brand border border-line rounded-xl text-xs font-bold hover:bg-line"
                >
                  <DownloadIcon className="w-3.5 h-3.5" />
                  Print Web View
                </button>
                <button
                  onClick={() => setSelectedInvoice(null)}
                  className="p-1.5 rounded-lg text-subtle hover:bg-sand"
                >
                  <CloseIcon className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Invoice Printable Body */}
            <div className="space-y-6">
              <div className="flex justify-between items-start">
                <div>
                  <h2 className="text-xl font-serif font-extrabold text-brand tracking-wider uppercase">
                    PAYANA
                  </h2>
                  <p className="text-[11px] text-muted mt-0.5">Operated by ZORVAK Studios LLP</p>
                  <p className="text-[11px] text-subtle">Bangalore, Karnataka • support@payana.in</p>
                  <p className="text-[11px] font-mono text-brand font-semibold mt-1">
                    GSTIN: 29AAEFZ9982Q1Z3 (Karnataka)
                  </p>
                </div>

                <div className="text-right">
                  <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-sand border border-line">
                    TAX INVOICE (SEC 9(5))
                  </span>
                  <div className="text-sm font-bold font-mono text-brand mt-2">
                    {selectedInvoice.invoiceNo}
                  </div>
                  <div className="text-subtle">Date: {selectedInvoice.checkIn}</div>
                  <div className="text-subtle font-mono">Ref: {selectedInvoice.bookingRef}</div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 p-4 rounded-xl bg-sand border border-line">
                <div>
                  <span className="text-[10px] uppercase font-bold text-subtle">Billed To (Traveler):</span>
                  <div className="font-bold text-brand mt-0.5">{selectedInvoice.guestName}</div>
                  <div className="text-muted">Place of Supply: {selectedInvoice.state}</div>
                  <div className="text-subtle">Category: B2C (Consumer)</div>
                </div>

                <div>
                  <span className="text-[10px] uppercase font-bold text-subtle">Accommodation Details:</span>
                  <div className="font-bold text-brand mt-0.5">{selectedInvoice.nights} Night(s) Stay</div>
                  <div className="text-muted">Check-in: {selectedInvoice.checkIn}</div>
                  <div className="text-subtle">SAC Code: 996311 (Lodging Services)</div>
                </div>
              </div>

              <table className="w-full text-left text-xs border border-line rounded-xl overflow-hidden">
                <thead className="bg-sand border-b border-line text-subtle">
                  <tr>
                    <th className="py-2.5 px-3">Description</th>
                    <th className="py-2.5 px-3 text-right">SAC</th>
                    <th className="py-2.5 px-3 text-right">Taxable Val</th>
                    <th className="py-2.5 px-3 text-right">Rate</th>
                    <th className="py-2.5 px-3 text-right">GST Total</th>
                    <th className="py-2.5 px-3 text-right">Amount (₹)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  <tr>
                    <td className="py-3 px-3 font-medium">
                      Homestay Room Accommodation
                      <div className="text-[10px] text-subtle">
                        ₹{selectedInvoice.tariffPerNight.toLocaleString("en-IN")} × {selectedInvoice.nights} nights
                      </div>
                    </td>
                    <td className="py-3 px-3 text-right font-mono text-subtle">996311</td>
                    <td className="py-3 px-3 text-right font-mono">
                      {typeof selectedInvoice.taxableValue === "number" ? `₹${selectedInvoice.taxableValue.toLocaleString("en-IN")}` : "—"}
                    </td>
                    <td className="py-3 px-3 text-right font-mono">
                      {selectedInvoice.gstSlabRate}%
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-bold text-emerald-800">
                      {typeof selectedInvoice.totalGst === "number" ? `₹${selectedInvoice.totalGst.toFixed(2)}` : "—"}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-bold">
                      ₹{selectedInvoice.grossAmount.toLocaleString("en-IN")}
                    </td>
                  </tr>
                </tbody>
              </table>

              <div className="flex justify-end">
                <div className="w-64 space-y-1.5 text-xs">
                  <div className="flex justify-between text-subtle">
                    <span>Taxable Value:</span>
                    <span className="font-mono text-brand">
                      {typeof selectedInvoice.taxableValue === "number" ? `₹${selectedInvoice.taxableValue.toLocaleString("en-IN")}` : "—"}
                    </span>
                  </div>

                  {typeof selectedInvoice.cgst === "number" && selectedInvoice.cgst > 0 ? (
                    <>
                      <div className="flex justify-between text-subtle">
                        <span>CGST:</span>
                        <span className="font-mono text-brand">₹{selectedInvoice.cgst.toFixed(2)}</span>
                      </div>
                      <div className="flex justify-between text-subtle">
                        <span>SGST:</span>
                        <span className="font-mono text-brand">{typeof selectedInvoice.sgst === "number" ? `₹${selectedInvoice.sgst.toFixed(2)}` : "—"}</span>
                      </div>
                    </>
                  ) : (
                    <div className="flex justify-between text-subtle">
                      <span>IGST:</span>
                      <span className="font-mono text-brand">{typeof selectedInvoice.igst === "number" ? `₹${selectedInvoice.igst.toFixed(2)}` : "—"}</span>
                    </div>
                  )}

                  <div className="pt-2 border-t border-line flex justify-between font-bold text-sm text-brand">
                    <span>Total Amount Paid:</span>
                    <span className="font-mono text-emerald-800">
                      ₹{selectedInvoice.grossAmount.toLocaleString("en-IN")}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
