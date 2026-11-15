import type { CSSProperties, ReactNode } from "react";
import type { InstituteBrand } from "@/lib/instituteBrand";

/**
 * Shared layout for every printable financial document (fee receipts,
 * payslips). A4-proportioned "paper": institute letterhead with logo, a
 * titled reference bar, boxed detail panels, a ruled item table, an
 * emphasised total with amount-in-words, a signature block and a footer.
 *
 * Print: `@page` is A4 (see globals.css); on `print:` the card chrome is
 * removed so the sheet itself reaches the printer, and colours are forced to
 * print so the accent bars and table shading survive "Save as PDF".
 */
export function DocumentSheet({
  accent = "primary",
  statusBadge,
  children,
}: {
  /** "primary" for receipts (money in), "accent" for payslips (money out). */
  accent?: "primary" | "accent";
  /** e.g. a VOID stamp — drawn as a large faint watermark across the sheet. */
  statusBadge?: ReactNode;
  children: ReactNode;
}) {
  const accentVar = accent === "accent" ? "var(--accent)" : "var(--primary)";
  return (
    <div
      className="tg-doc relative mx-auto w-full max-w-[794px] overflow-hidden rounded-lg border border-border bg-white text-neutral-900 shadow-(--shadow-card) print:max-w-none print:rounded-none print:border-0 print:shadow-none"
      style={{ "--doc-accent": accentVar, WebkitPrintColorAdjust: "exact", printColorAdjust: "exact" } as CSSProperties}
    >
      <div className="h-2 w-full" style={{ background: "var(--doc-accent)" }} />
      {statusBadge && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">{statusBadge}</div>
      )}
      <div className="space-y-6 p-7 sm:p-10 print:p-0 print:pt-4">{children}</div>
    </div>
  );
}

/** Logo (or initial mark when none is uploaded) + name, address, contact, reg. no. */
export function DocumentLetterhead({ brand }: { brand: InstituteBrand }) {
  return (
    <div className="flex min-w-0 items-start gap-4">
      {brand.logoDataUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={brand.logoDataUrl} alt={`${brand.name} logo`} className="h-16 w-16 shrink-0 rounded-md object-contain" />
      ) : (
        <div
          className="flex h-16 w-16 shrink-0 items-center justify-center rounded-md text-2xl font-bold text-white"
          style={{ background: "var(--doc-accent)" }}
          aria-hidden="true"
        >
          {brand.name.charAt(0).toUpperCase()}
        </div>
      )}
      <div className="min-w-0">
        <p className="font-display text-xl font-bold leading-tight tracking-tight text-neutral-900">{brand.name}</p>
        {brand.addressLine && <p className="mt-1 text-xs leading-snug text-neutral-600">{brand.addressLine}</p>}
        {brand.contactLine && <p className="text-xs leading-snug text-neutral-600">{brand.contactLine}</p>}
        {brand.registrationNo && <p className="mt-0.5 text-[11px] font-medium text-neutral-500">{brand.registrationNo}</p>}
      </div>
    </div>
  );
}

/** Document title bar under the letterhead: big title left, key/value refs right. */
export function DocumentTitleBar({ title, refs }: { title: string; refs: { label: string; value: string }[] }) {
  return (
    <div
      className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 border-y-2 py-3"
      style={{ borderColor: "var(--doc-accent)" }}
    >
      <h2 className="font-display text-2xl font-bold uppercase tracking-[0.18em]" style={{ color: "var(--doc-accent)" }}>
        {title}
      </h2>
      <dl className="flex flex-wrap gap-x-8 gap-y-1 text-right">
        {refs.map((r) => (
          <div key={r.label}>
            <dt className="text-[10px] font-semibold uppercase tracking-widest text-neutral-500">{r.label}</dt>
            <dd className="text-sm font-semibold tabular-nums text-neutral-900">{r.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** Boxed label/value panel — "Received from", "Payment details", … */
export function DocumentPartyBlock({ label, rows }: { label: string; rows: { label: string; value: ReactNode }[] }) {
  return (
    <div className="rounded-md border border-neutral-200">
      <p className="border-b border-neutral-200 bg-neutral-50 px-3.5 py-1.5 text-[10px] font-semibold uppercase tracking-widest text-neutral-500">
        {label}
      </p>
      <dl className="space-y-1 px-3.5 py-3">
        {rows.map((r) => (
          <div key={r.label} className="flex gap-3 text-sm">
            <dt className="w-24 shrink-0 text-neutral-500">{r.label}</dt>
            <dd className="min-w-0 break-words font-medium text-neutral-900">{r.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export interface DocumentLineItem {
  label: string;
  sublabel?: string;
  amount: string;
  tag?: ReactNode;
}

/** Ruled, numbered item table with a shaded header. */
export function DocumentItemTable({ items, columnLabel = "Description" }: { items: DocumentLineItem[]; columnLabel?: string }) {
  return (
    <table className="w-full border-collapse text-sm">
      <thead>
        <tr className="bg-neutral-100 text-left text-[10px] font-semibold uppercase tracking-widest text-neutral-600">
          <th className="w-10 px-3 py-2 font-semibold">#</th>
          <th className="px-3 py-2 font-semibold">{columnLabel}</th>
          <th className="px-3 py-2 text-right font-semibold">Amount</th>
        </tr>
      </thead>
      <tbody>
        {items.map((item, i) => (
          <tr key={i} className="border-b border-neutral-200 [break-inside:avoid]">
            <td className="px-3 py-2.5 align-top tabular-nums text-neutral-500">{i + 1}</td>
            <td className="px-3 py-2.5 align-top">
              <span className="font-medium text-neutral-900">{item.label}</span>
              {item.sublabel && <span className="block text-xs text-neutral-500">{item.sublabel}</span>}
            </td>
            <td className="px-3 py-2.5 text-right align-top">
              <span className="font-medium tabular-nums text-neutral-900">{item.amount}</span>
              {item.tag && <span className="mt-1 block text-right">{item.tag}</span>}
            </td>
          </tr>
        ))}
        {items.length === 0 && (
          <tr>
            <td colSpan={3} className="px-3 py-6 text-center text-sm text-neutral-500">
              Nothing to show.
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );
}

/** Subtotal rows, then the emphasised bottom line in an accent bar. */
export function DocumentTotals({ rows }: { rows: { label: string; value: string; emphasize?: boolean }[] }) {
  return (
    <div className="ml-auto w-full max-w-[320px] [break-inside:avoid]">
      {rows.map((r, i) =>
        r.emphasize ? (
          <div
            key={i}
            className="mt-1.5 flex items-center justify-between rounded-md px-3.5 py-2.5 text-base font-bold text-white"
            style={{ background: "var(--doc-accent)" }}
          >
            <span>{r.label}</span>
            <span className="tabular-nums">{r.value}</span>
          </div>
        ) : (
          <div key={i} className="flex items-center justify-between border-b border-neutral-200 px-3.5 py-1.5 text-sm text-neutral-600">
            <span>{r.label}</span>
            <span className="font-medium tabular-nums text-neutral-900">{r.value}</span>
          </div>
        ),
      )}
    </div>
  );
}

/** "Amount in words" line, as printed on Indian fee receipts. */
export function DocumentAmountWords({ words }: { words: string }) {
  if (!words) return null;
  return (
    <p className="rounded-md bg-neutral-50 px-3.5 py-2 text-xs text-neutral-600 [break-inside:avoid]">
      <span className="font-semibold uppercase tracking-widest text-neutral-500">Amount in words: </span>
      <span className="font-medium text-neutral-900">{words}</span>
    </p>
  );
}

/** Signature lines — signed by hand on the printout. */
export function DocumentSignature({ left, right = "Authorised signatory" }: { left?: string; right?: string }) {
  return (
    <div className="flex items-end justify-between gap-8 pt-10 [break-inside:avoid]">
      <div className="w-44 border-t border-neutral-400 pt-1.5 text-center text-xs text-neutral-500">{left ?? ""}</div>
      <div className="w-52 border-t border-neutral-400 pt-1.5 text-center text-xs text-neutral-500">{right}</div>
    </div>
  );
}

export function DocumentFooter({ lines, note }: { lines: string[]; note?: string | null }) {
  return (
    <div className="space-y-1 border-t border-neutral-300 pt-3 text-center [break-inside:avoid]">
      {note && <p className="text-xs leading-snug text-neutral-700">{note}</p>}
      {lines.map((l, i) => (
        <p key={i} className="text-[11px] text-neutral-500">
          {l}
        </p>
      ))}
    </div>
  );
}

/** Large rotated watermark stamp (VOID / status) centred over the sheet. */
export function DocumentStamp({ label, tone = "danger" }: { label: string; tone?: "danger" | "warning" }) {
  const color = tone === "danger" ? "var(--danger)" : "var(--warning)";
  return (
    <div
      className="-rotate-[18deg] select-none rounded-xl border-[6px] px-8 py-2 font-display text-6xl font-black uppercase tracking-[0.2em] opacity-25"
      style={{ borderColor: color, color }}
    >
      {label}
    </div>
  );
}
