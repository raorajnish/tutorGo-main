"use client";

import { useRef, useState } from "react";

type Tone = "success" | "warning" | "neutral" | "accent";

const TONE_CLASSES: Record<Tone, string> = {
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  neutral: "bg-secondary text-secondary-foreground",
  accent: "bg-accent/12 text-accent",
};

interface ModuleTab {
  id: string;
  label: string;
  title: string;
  description: string;
  points: string[];
  panelTitle: string;
  panelMeta: string;
  stats: { label: string; value: string; tone: Tone }[];
  rows: { primary: string; secondary: string; value: string; status: string; tone: Tone }[];
}

const MODULES: ModuleTab[] = [
  {
    id: "admissions",
    label: "Admissions",
    title: "A warm welcome. A seamless start.",
    description:
      "Keep every conversation moving with a clear enquiry pipeline. When they’re ready, turn a lead into a student with their course and batch already assigned.",
    points: [
      "A clear lead pipeline with source tracking",
      "Convert without re-entering student details",
      "Validated CSV imports for your existing lists",
      "PIN-protected self-fill admission forms",
    ],
    panelTitle: "Enquiry pipeline",
    panelMeta: "This week",
    stats: [
      { label: "New enquiries", value: "48", tone: "accent" },
      { label: "Converted", value: "31", tone: "success" },
      { label: "Follow-ups due", value: "7", tone: "warning" },
    ],
    rows: [
      { primary: "Aarav Mehta", secondary: "Walk-in · JEE Advanced", value: "2 calls", status: "Converted", tone: "success" },
      { primary: "Diya Sharma", secondary: "Website · NEET Foundation", value: "1 call", status: "Contacted", tone: "warning" },
      { primary: "Kabir Nair", secondary: "Referral · Class 12 CBSE", value: "—", status: "New", tone: "neutral" },
      { primary: "Ishita Rao", secondary: "Walk-in · Class 11 PCM", value: "3 calls", status: "Converted", tone: "success" },
    ],
  },
  {
    id: "attendance",
    label: "Attendance",
    title: "Less roll call. More classroom.",
    description:
      "Build a timetable that works for your batches and faculty. Mark attendance in bulk, or connect a biometric device, and keep staff and students looking at the same picture.",
    points: [
      "Conflict-aware lecture and test scheduling",
      "Full-roster attendance marking in seconds",
      "Support for biometric device scans",
      "Daily summaries and CSV exports",
    ],
    panelTitle: "Physics · Batch B2",
    panelMeta: "Today, 09:00",
    stats: [
      { label: "Present", value: "42", tone: "success" },
      { label: "Absent", value: "3", tone: "warning" },
      { label: "Rate", value: "93%", tone: "accent" },
    ],
    rows: [
      { primary: "Aarav Mehta", secondary: "Roll 14", value: "09:02", status: "Present", tone: "success" },
      { primary: "Diya Sharma", secondary: "Roll 15", value: "—", status: "Absent", tone: "warning" },
      { primary: "Kabir Nair", secondary: "Roll 16", value: "08:57", status: "Present", tone: "success" },
      { primary: "Ishita Rao", secondary: "Roll 17", value: "09:14", status: "Late", tone: "neutral" },
    ],
  },
  {
    id: "fees",
    label: "Fees",
    title: "From payment to receipt. All connected.",
    description:
      "Make fee collection easier for your front desk and clearer for your students. Installments, UPI, payment-proof reviews, and receipts come together in one reliable record.",
    points: [
      "Flexible installments, waivers, and reschedules",
      "Numbered receipts with shareable links",
      "UPI QR codes prefilled with the amount due",
      "Student payment proofs reviewed by staff",
    ],
    panelTitle: "Collections",
    panelMeta: "September",
    stats: [
      { label: "Collected", value: "₹8.4L", tone: "success" },
      { label: "Outstanding", value: "₹1.9L", tone: "warning" },
      { label: "Defaulters", value: "12", tone: "accent" },
    ],
    rows: [
      { primary: "Aarav Mehta", secondary: "Installment 3 of 4", value: "₹18,000", status: "Paid", tone: "success" },
      { primary: "Diya Sharma", secondary: "Installment 2 of 4", value: "₹16,500", status: "Overdue", tone: "warning" },
      { primary: "Kabir Nair", secondary: "Proof submitted", value: "₹18,000", status: "In review", tone: "neutral" },
      { primary: "Ishita Rao", secondary: "Installment 4 of 4", value: "₹18,000", status: "Paid", tone: "success" },
    ],
  },
  {
    id: "payroll",
    label: "Payroll",
    title: "Good work deserves a clear payslip.",
    description:
      "Bring salary profiles, teaching sessions, and payroll approvals together. See what’s earned, what’s paid, and what’s outstanding, with an itemised payslip to match.",
    points: [
      "Fixed monthly or per-lecture salary profiles",
      "Draft, approve, and settle payroll runs",
      "Itemised payslips for each pay period",
      "A combined income and expense ledger",
    ],
    panelTitle: "Payroll run",
    panelMeta: "September · Approved",
    stats: [
      { label: "Gross", value: "₹4.6L", tone: "accent" },
      { label: "Paid", value: "₹3.9L", tone: "success" },
      { label: "Pending", value: "₹70K", tone: "warning" },
    ],
    rows: [
      { primary: "Rahul Verma", secondary: "Faculty · Per lecture", value: "48 sessions", status: "Paid", tone: "success" },
      { primary: "Sneha Iyer", secondary: "Faculty · Fixed", value: "₹62,000", status: "Paid", tone: "success" },
      { primary: "Manoj Gupta", secondary: "Reception · Fixed", value: "₹28,000", status: "Partial", tone: "warning" },
      { primary: "Anita Desai", secondary: "External · Per lecture", value: "12 sessions", status: "Unpaid", tone: "neutral" },
    ],
  },
];

function CheckIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.2" aria-hidden="true">
      <path d="M5 12.5l5 5L19 7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Keyboard-accessible explorer paired with illustrative product records. */
export function ModuleShowcase() {
  const [activeId, setActiveId] = useState(MODULES[0].id);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const active = MODULES.find((m) => m.id === activeId) ?? MODULES[0];

  return (
    <div>
      {/* Tabs — a horizontally scrollable rail on mobile rather than a wrap,
          so the row never becomes two ragged lines on a narrow screen. */}
      <div
        role="tablist"
        aria-label="Modules"
        className="module-tablist no-scrollbar"
      >
        {MODULES.map((m, index) => {
          const selected = m.id === active.id;
          return (
            <button
              key={m.id}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`module-panel-${m.id}`}
              id={`module-tab-${m.id}`}
              ref={element => { tabRefs.current[index] = element; }}
              tabIndex={selected ? 0 : -1}
              onClick={() => setActiveId(m.id)}
              onKeyDown={event => {
                let next = index;
                if (event.key === "ArrowRight") next = (index + 1) % MODULES.length;
                else if (event.key === "ArrowLeft") next = (index - 1 + MODULES.length) % MODULES.length;
                else if (event.key === "Home") next = 0;
                else if (event.key === "End") next = MODULES.length - 1;
                else return;
                event.preventDefault();
                setActiveId(MODULES[next].id);
                tabRefs.current[next]?.focus();
              }}
              className="module-tab"
            >
              <span>0{index + 1}</span>
              {m.label}
            </button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        id={`module-panel-${active.id}`}
        aria-labelledby={`module-tab-${active.id}`}
        tabIndex={0}
        className="module-panel"
      >
        {/* Claim */}
        <div key={`${active.id}-copy`} className="module-copy tg-page-enter">
          <h3>
            {active.title}
          </h3>
          <p>{active.description}</p>
          <ul>
            {active.points.map((point) => (
               <li key={point}>
                 <span>
                  <CheckIcon />
                </span>
                {point}
              </li>
            ))}
          </ul>
        </div>

        {/* Evidence */}
        <div
          key={`${active.id}-panel`}
          aria-hidden="true"
          className="module-evidence tg-page-enter overflow-hidden rounded-xl border border-border bg-card"
        >
          <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3.5 sm:px-5">
            <p className="font-display text-sm font-semibold text-foreground">{active.panelTitle}</p>
            <span className="rounded-full bg-secondary px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
              {active.panelMeta}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-2 px-4 py-4 sm:gap-3 sm:px-5">
            {active.stats.map((s) => (
              <div key={s.label} className="rounded-xl border border-border p-3">
                <p className="truncate text-[10px] font-medium text-muted-foreground sm:text-xs">{s.label}</p>
                <p className="font-display mt-1 text-lg font-semibold text-foreground sm:text-xl">{s.value}</p>
              </div>
            ))}
          </div>

          <div className="border-t border-border">
            {active.rows.map((row, i) => (
              <div
                key={row.primary}
                className={`flex items-center gap-3 px-4 py-3 sm:px-5 ${i > 0 ? "border-t border-border" : ""}`}
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary text-[11px] font-semibold text-secondary-foreground">
                  {row.primary.charAt(0)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-semibold text-foreground sm:text-sm">{row.primary}</span>
                  <span className="block truncate text-[11px] text-muted-foreground">{row.secondary}</span>
                </span>
                <span className="hidden text-xs text-muted-foreground sm:block">{row.value}</span>
                <span className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-semibold sm:text-[11px] ${TONE_CLASSES[row.tone]}`}>
                  {row.status}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
