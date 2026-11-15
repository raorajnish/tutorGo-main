"use client";

import type { ReactNode } from "react";
import { formatMoney } from "@/lib/money";

export function percent(value: number | null) { return value === null ? "—" : `${value}%`; }

export function MetricCard({ label, value, note, change, good }: { label: string; value: string | number; note: string; change?: string; good?: boolean }) {
  return <div className="min-w-0 rounded-xl border border-border bg-card p-4 shadow-(--shadow-card)">
    <p className="text-xs font-medium text-muted-foreground">{label}</p>
    <p className="font-display mt-2 break-words text-xl font-semibold text-foreground sm:text-2xl">{value}</p>
    <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{note}</p>
    {change && <p className={`mt-2 text-xs font-medium ${good === undefined ? "text-muted-foreground" : good ? "text-success" : "text-danger"}`}>{change}</p>}
  </div>;
}

export function comparison(current: number, previous: number, money = false) {
  const difference = current - previous;
  const absolute = money ? formatMoney(Math.abs(difference)) : Math.round(Math.abs(difference)*10)/10;
  if (difference === 0) return "No change vs previous period";
  const rate = previous > 0 ? ` (${Math.round(Math.abs(difference) / previous * 1000) / 10}%)` : "";
  return `${difference > 0 ? "+" : "−"}${absolute}${rate} vs previous period`;
}

export function AnalysisSection({ title, description, children, action }: { title: string; description: string; children: ReactNode; action?: ReactNode }) {
  return <section className="space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-display text-lg font-semibold text-foreground">{title}</h2><p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted-foreground">{description}</p></div>{action}</div>
    {children}
  </section>;
}

/** No wide-table dependency on mobile: the same records are displayed as labeled cards. */
export function AnalysisTable({ columns, rows, empty = "No matching activity for these filters." }: {
  columns: string[]; rows: { id: string; title: ReactNode; subtitle?: ReactNode; cells: ReactNode[]; action?: ReactNode }[]; empty?: string;
}) {
  if (!rows.length) return <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{empty}</p>;
  return <>
    <div className="hidden overflow-x-auto rounded-xl border border-border bg-card md:block"><table className="w-full text-sm"><thead><tr className="border-b border-border bg-muted text-left text-xs uppercase tracking-wide text-muted-foreground">
      <th className="px-4 py-3 font-medium">{columns[0]}</th>{columns.slice(1).map(column=><th key={column} className="whitespace-nowrap px-4 py-3 font-medium">{column}</th>)}<th className="px-4 py-3"><span className="sr-only">Actions</span></th>
    </tr></thead><tbody>{rows.map(row=><tr key={row.id} className="border-b border-border last:border-0 hover:bg-muted/40">
      <td className="px-4 py-3 font-medium text-foreground">{row.title}{row.subtitle&&<div className="mt-1 text-xs font-normal text-muted-foreground">{row.subtitle}</div>}</td>
      {row.cells.map((cell,index)=><td key={index} className="whitespace-nowrap px-4 py-3 text-foreground">{cell}</td>)}<td className="px-4 py-3">{row.action}</td>
    </tr>)}</tbody></table></div>
    <div className="grid gap-3 md:hidden">{rows.map(row=><article key={row.id} className="min-w-0 rounded-xl border border-border bg-card p-4">
      <h3 className="font-medium text-foreground">{row.title}</h3>{row.subtitle&&<div className="mt-1 text-xs text-muted-foreground">{row.subtitle}</div>}
      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-3">{row.cells.map((cell,index)=><div key={index} className="min-w-0"><dt className="text-xs text-muted-foreground">{columns[index+1]}</dt><dd className="mt-1 break-words text-sm font-medium text-foreground">{cell}</dd></div>)}</dl>
      {row.action&&<div className="mt-3 border-t border-border pt-3">{row.action}</div>}
    </article>)}</div>
  </>;
}
