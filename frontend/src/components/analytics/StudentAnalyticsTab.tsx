"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { apiFetch, ApiClientError } from "@/lib/api";
import { Input } from "@/components/ui/Input";
import { Dropdown } from "@/components/ui/Dropdown";
import { Badge } from "@/components/ui/Badge";
import { StatCard } from "@/components/ui/StatCard";
import { SkeletonRow } from "@/components/ui/Skeleton";
import { StudentAnalyticsModal } from "@/components/analytics/StudentAnalyticsModal";
import { todayInput } from "@/lib/format";
import type { StudentAnalyticsListResponse, StudentAnalyticsFlag } from "@/lib/types";
import type { AnalysisLookups } from "@/lib/analysis-types";

function monthsAgoInput(months: number): string {
  const d = new Date();
  d.setUTCMonth(d.getUTCMonth() - months);
  return todayInput(d);
}

const FLAG_LABEL: Record<StudentAnalyticsFlag, string> = {
  LOW_ATTENDANCE: "Low attendance",
  DECLINING_SCORES: "Declining scores",
};

type FlagFilter = "ALL" | "FLAGGED";

export function StudentAnalyticsTab() {
  const params = useSearchParams();
  // Empty until mount — see the matching comment in InstituteAnalyticsTab
  // for why an IST-computed default can't be the useState initializer here.
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const [flagFilter, setFlagFilter] = useState<FlagFilter>("ALL");
  const [data, setData] = useState<StudentAnalyticsListResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [openStudent, setOpenStudent] = useState<{ id: string; name: string } | null>(null);
  const [courseId, setCourseId] = useState("");
  const [courses, setCourses] = useState<AnalysisLookups["courses"]>([]);

  useEffect(() => {
    setFrom(params.get("from") ?? monthsAgoInput(3));
    setTo(params.get("to") ?? todayInput());
    setCourseId(params.get("courseId") ?? "");
  }, [params]);

  useEffect(() => {
    const controller = new AbortController();
    apiFetch<AnalysisLookups>("/analytics/lookups", { signal: controller.signal }).then(data => { if (!controller.signal.aborted) setCourses(data.courses); }).catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!from || !to) return;
    if (from > to) { setError("From date must not be after To date."); setLoading(false); return; }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const query = new URLSearchParams({ from, to });
    if (courseId) query.set("courseId", courseId);
    apiFetch<StudentAnalyticsListResponse>(`/analytics/students?${query}`, { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setData(value); })
      .catch((err) => { if (!controller.signal.aborted) setError(err instanceof ApiClientError ? err.message : "Could not load student analytics."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [from, to, courseId]);

  const rows = useMemo(() => {
    const all = data?.students ?? [];
    const searched = search.trim()
      ? all.filter((r) => r.student.name.toLowerCase().includes(search.trim().toLowerCase()) || r.student.studentCode.toLowerCase().includes(search.trim().toLowerCase()))
      : all;
    return flagFilter === "FLAGGED" ? searched.filter((r) => r.flags.length > 0) : searched;
  }, [data, search, flagFilter]);

  const flaggedCount = (data?.students ?? []).filter((r) => r.flags.length > 0).length;

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-border bg-card p-4">
        <div className="grid min-w-0 grid-cols-1 items-end gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Input
            id="student-analytics-search"
            label="Search"
            placeholder="Name or student code"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />

          <Dropdown
            label="Course"
            value={courseId}
            onChange={setCourseId}
            options={[{ value: "", label: "All courses" }, ...courses.map((c) => ({ value: c.id, label: c.name }))]}
          />

          <div className="grid grid-cols-2 items-end gap-2 sm:col-span-2 sm:grid-cols-2 sm:gap-3 lg:col-span-2 lg:contents">
            <Input id="student-analytics-from" label="From" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            <Input id="student-analytics-to" label="To" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>
      </div>

      {error && <div className="rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm text-danger">{error}</div>}

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <StatCard label="Active students" value={data?.students.length ?? 0} tone="primary" />
        <StatCard label="Flagged" value={flaggedCount} tone="danger" />
        <div className="col-span-2 flex items-center gap-1.5 sm:col-span-1">
          {(["ALL", "FLAGGED"] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFlagFilter(f)}
              className={`rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors ${
                flagFilter === f ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:bg-secondary"
              }`}
            >
              {f === "ALL" ? "All students" : "Flagged only"}
            </button>
          ))}
        </div>
      </div>

      <div className="hidden overflow-x-auto rounded-xl border border-border bg-card md:block">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border bg-muted text-left text-xs uppercase tracking-wide text-muted-foreground">
              <th className="px-4 py-2.5 font-medium">Student</th>
              <th className="px-4 py-2.5 font-medium">Course</th>
              <th className="px-4 py-2.5 font-medium">Attendance</th>
              <th className="px-4 py-2.5 font-medium">Test average</th>
              <th className="px-4 py-2.5 font-medium">Flags</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              Array.from({ length: 6 }, (_, i) => (
                <tr key={i}>
                  <td colSpan={5}>
                    <SkeletonRow lines={2} />
                  </td>
                </tr>
              ))
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-sm text-muted-foreground">
                  {flagFilter === "FLAGGED" ? "No flagged students in this range." : "No active students found."}
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr
                  key={r.student.id}
                  className="cursor-pointer border-b border-border last:border-0 hover:bg-muted"
                  onClick={() => setOpenStudent({ id: r.student.id, name: r.student.name })}
                >
                  <td className="px-4 py-2.5 font-medium text-foreground">
                    {r.student.name} <span className="font-normal text-muted-foreground">· {r.student.studentCode}</span>
                  </td>
                  <td className="px-4 py-2.5 text-foreground">{r.student.course.name}</td>
                  <td className="px-4 py-2.5 text-foreground">{r.attendancePercent !== null ? `${r.attendancePercent}%` : "—"}</td>
                  <td className="px-4 py-2.5 text-foreground">{r.testAveragePercent !== null ? `${r.testAveragePercent}%` : "—"}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex flex-wrap gap-1.5">
                      {r.flags.map((f) => (
                        <Badge key={f} tone="danger">
                          {FLAG_LABEL[f]}
                        </Badge>
                      ))}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="space-y-3 md:hidden">
        {loading ? <SkeletonRow lines={5} /> : error ? null : rows.length === 0 ? <p className="rounded-xl border border-dashed border-border p-5 text-center text-sm text-muted-foreground">No matching students.</p> : rows.map(r => <button key={r.student.id} type="button" onClick={() => setOpenStudent({ id: r.student.id, name: r.student.name })} className="w-full rounded-xl border border-border bg-card p-4 text-left hover:border-primary/40">
          <span className="block font-semibold text-foreground">{r.student.name}</span><span className="mt-1 block text-xs text-muted-foreground">{r.student.studentCode} · {r.student.course.name}</span>
          <span className="mt-3 grid grid-cols-2 gap-3 text-sm text-foreground"><span>Attendance: {r.attendancePercent !== null ? `${r.attendancePercent}%` : "—"}</span><span>Test average: {r.testAveragePercent !== null ? `${r.testAveragePercent}%` : "—"}</span></span>
          <span className="mt-3 flex flex-wrap gap-2">{r.flags.map(flag => <Badge key={flag} tone="danger">{FLAG_LABEL[flag]}</Badge>)}</span><span className="mt-3 block text-xs font-medium text-primary">View student analysis →</span>
        </button>)}
      </div>

      <StudentAnalyticsModal
        studentId={openStudent?.id ?? null}
        studentName={openStudent?.name ?? ""}
        from={from}
        to={to}
        onClose={() => setOpenStudent(null)}
      />
    </div>
  );
}
