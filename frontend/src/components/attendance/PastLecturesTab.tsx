"use client";

import { useEffect, useState, useCallback } from "react";
import { apiFetch, ApiClientError } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Dropdown } from "@/components/ui/Dropdown";
import { SkeletonRow } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { Pagination } from "@/components/ui/Pagination";
import { ExportButton } from "@/components/ui/ExportButton";
import { CopyLectureButton } from "@/components/attendance/CopyLectureButton";
import { ViewAttendanceModal } from "@/components/attendance/ViewAttendanceModal";
import { MarkAttendanceModal } from "@/components/attendance/MarkAttendanceModal";
import { EditLectureModal } from "@/components/attendance/EditLectureModal";
import { CancelLectureModal } from "@/components/attendance/CancelLectureModal";
import { formatDate, fmtTime12 } from "@/lib/format";
import type { Lecture, LectureSummary, Batch, FacultyRef } from "@/lib/types";

interface PastLecturesResponse {
  items: LectureSummary[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

type StatusFilter = "all" | "marked" | "unmarked" | "cancelled";

const STATUS_FILTERS: { id: StatusFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "marked", label: "Marked" },
  { id: "unmarked", label: "Unmarked" },
  { id: "cancelled", label: "Cancelled" },
];

export function PastLecturesTab() {
  const [items, setItems] = useState<LectureSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [batchId, setBatchId] = useState("");
  const [facultyId, setFacultyId] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  // Metadata for filter dropdowns
  const [batches, setBatches] = useState<Batch[]>([]);
  const [facultyList, setFacultyList] = useState<FacultyRef[]>([]);

  // Modals
  const [viewLecture, setViewLecture] = useState<Lecture | null>(null);
  const [markLecture, setMarkLecture] = useState<Lecture | null>(null);
  const [editLecture, setEditLecture] = useState<Lecture | null>(null);
  const [cancelLecture, setCancelLecture] = useState<Lecture | null>(null);

  // Debounce search
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  // Load dropdown options once
  useEffect(() => {
    apiFetch<Batch[]>("/academics/batches")
      .then(setBatches)
      .catch(() => setBatches([]));
    apiFetch<FacultyRef[]>("/attendance/faculty")
      .then(setFacultyList)
      .catch(() => setFacultyList([]));
  }, []);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(page), limit: String(pageSize) });
      if (debouncedSearch.trim()) params.set("search", debouncedSearch.trim());
      if (batchId) params.set("batchId", batchId);
      if (facultyId) params.set("facultyId", facultyId);
      if (status !== "all") params.set("status", status);
      if (fromDate) params.set("from", fromDate);
      if (toDate) params.set("to", toDate);

      const res = await apiFetch<PastLecturesResponse>(`/attendance/history?${params.toString()}`);
      setItems(res.items);
      setTotal(res.total);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to load past lectures.");
      setItems([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [page, pageSize, debouncedSearch, batchId, facultyId, status, fromDate, toDate]);

  useEffect(() => { loadData(); }, [loadData]);

  function handleResetFilters() {
    setSearch(""); setDebouncedSearch("");
    setBatchId(""); setFacultyId("");
    setStatus("all"); setFromDate(""); setToDate("");
    setPage(1);
  }

  const hasActiveFilters = Boolean(search || batchId || facultyId || status !== "all" || fromDate || toDate);

  const exportParams = new URLSearchParams();
  if (debouncedSearch.trim()) exportParams.set("search", debouncedSearch.trim());
  if (batchId) exportParams.set("batchId", batchId);
  if (facultyId) exportParams.set("facultyId", facultyId);
  if (fromDate) exportParams.set("from", fromDate);
  if (toDate) exportParams.set("to", toDate);

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-xl border border-border bg-card">

        {/* ── Row 1: search + dropdowns ── */}
        <div className="flex flex-col gap-2 border-b border-border p-3 sm:flex-row sm:items-center sm:gap-3">
          <Input
            placeholder="Search batch, subject, faculty…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full sm:w-56"
          />
          <Dropdown
            value={batchId}
            onChange={(v) => { setBatchId(v); setPage(1); }}
            options={[
              { value: "", label: "All Batches" },
              ...batches.map((b) => ({ value: b.id, label: b.name })),
            ]}
            placeholder="All Batches"
          />
          <Dropdown
            value={facultyId}
            onChange={(v) => { setFacultyId(v); setPage(1); }}
            options={[
              { value: "", label: "All Faculty" },
              ...facultyList.map((f) => ({ value: f.id, label: f.fullName })),
            ]}
            placeholder="All Faculty"
          />
        </div>

        {/* ── Row 2: status pills + date range + count + export ── */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-3 py-2.5">
          {/* Status pills */}
          <div className="flex items-center gap-1.5">
            {STATUS_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => { setStatus(f.id); setPage(1); }}
                className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                  status === f.id
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground hover:bg-secondary"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {/* Date range — compact native date inputs */}
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span>From</span>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => { setFromDate(e.target.value); setPage(1); }}
              className="rounded-lg border border-border bg-background px-2 py-1 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20"
            />
            <span>to</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => { setToDate(e.target.value); setPage(1); }}
              className="rounded-lg border border-border bg-background px-2 py-1 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-primary/20"
            />
          </div>

          {/* Spacer + count + reset + export */}
          <div className="flex items-center gap-2 ml-auto">
            <span className="text-xs text-muted-foreground">
              {total} {total === 1 ? "lecture" : "lectures"}
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground transition-colors"
              >
                Reset
              </button>
            )}
            <ExportButton path={`/attendance/history/export.csv?${exportParams.toString()}`} filename="past-lectures.csv" title="Export to CSV" />
          </div>
        </div>

        {/* Error banner */}
        {error && (
          <div className="border-b border-border bg-danger-soft px-4 py-2 text-sm text-danger flex items-center justify-between">
            <span>{error}</span>
            <button type="button" onClick={() => loadData()} className="text-xs underline">Retry</button>
          </div>
        )}

        {/* ── Desktop table ── */}
        <div className="hidden overflow-x-auto sm:block">
          <table className="w-full min-w-[700px] table-fixed text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs uppercase tracking-wide text-muted-foreground">
                <th className="w-[19%] px-4 py-3 font-medium">Date &amp; Time</th>
                <th className="w-[19%] px-4 py-3 font-medium">Batch &amp; Course</th>
                <th className="w-[15%] px-4 py-3 font-medium">Subject</th>
                <th className="w-[14%] px-4 py-3 font-medium">Faculty</th>
                <th className="w-[9%] px-4 py-3 font-medium">Room</th>
                <th className="w-[14%] px-4 py-3 font-medium">Attendance</th>
                <th className="w-[10%] px-4 py-3 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody>
              {loading && Array.from({ length: 5 }, (_, i) => (
                <tr key={`sk-${i}`}>
                  <td colSpan={7}><SkeletonRow lines={2} /></td>
                </tr>
              ))}

              {!loading && items.map((l) => (
                <tr
                  key={l.id}
                  onClick={() => setViewLecture(l)}
                  className="cursor-pointer border-b border-border last:border-0 hover:bg-muted transition-colors"
                >
                  <td className="px-4 py-3 whitespace-nowrap">
                    <p className="font-medium text-foreground">{formatDate(l.date, { weekday: true })}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">{fmtTime12(l.startTime)} – {fmtTime12(l.endTime)}</p>
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-medium text-foreground truncate">{l.batch.name}</p>
                    <p className="text-xs text-muted-foreground truncate">{l.batch.course.name}</p>
                  </td>
                  <td className="px-4 py-3 text-foreground">
                    <div className="flex flex-wrap items-center gap-1">
                      <span>{l.subject.name}</span>
                      {l.kind === "TEST" && (
                        <Badge tone="accent" className="whitespace-nowrap" title={l.testTitle ?? undefined}>
                          Test{l.testTitle ? `: ${l.testTitle}` : ""}
                        </Badge>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-foreground">{l.faculty.fullName}</td>
                  <td className="px-4 py-3 text-foreground">
                    {l.room ? <span>{l.room.name}</span> : <span className="text-muted-foreground">—</span>}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    {l.cancelled ? (
                      <Badge tone="danger">Cancelled</Badge>
                    ) : l.unmarked === 0 && l.expected > 0 ? (
                      <Badge tone="success">{l.present}/{l.expected} present</Badge>
                    ) : l.expected > 0 ? (
                      <Badge tone="warning">{l.present}/{l.expected} marked</Badge>
                    ) : (
                      <Badge tone="neutral">Unmarked ({l.expected})</Badge>
                    )}
                  </td>
                  <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-end gap-1">
                      <CopyLectureButton lecture={l} />
                      <Button variant="secondary" onClick={() => setMarkLecture(l)}>
                        {l.unmarked === 0 && l.expected > 0 ? "Edit" : "Mark"}
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}

              {!loading && items.length === 0 && (
                <tr>
                  <td colSpan={7}>
                    <EmptyState
                      message={hasActiveFilters ? "No past lectures match the current filters." : "No past lectures recorded yet."}
                      actionLabel={hasActiveFilters ? "Clear filters" : undefined}
                      onAction={hasActiveFilters ? handleResetFilters : undefined}
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* ── Mobile card view ── */}
        <div className="divide-y divide-border sm:hidden">
          {loading && Array.from({ length: 3 }, (_, i) => (
            <div key={`m-sk-${i}`} className="px-4 py-3"><SkeletonRow lines={3} /></div>
          ))}

          {!loading && items.map((l) => (
            <div
              key={l.id}
              onClick={() => setViewLecture(l)}
              className="cursor-pointer space-y-2 p-4 hover:bg-muted transition-colors"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-medium text-foreground">
                    {l.subject.name} · {l.batch.name}
                    {l.kind === "TEST" && (
                      <Badge tone="accent" className="ml-1.5 whitespace-nowrap">
                        Test{l.testTitle ? `: ${l.testTitle}` : ""}
                      </Badge>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {formatDate(l.date, { weekday: true })} · {fmtTime12(l.startTime)} – {fmtTime12(l.endTime)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {l.faculty.fullName}{l.room && ` · ${l.room.name}`}
                  </p>
                </div>
                {l.cancelled ? (
                  <Badge tone="danger">Cancelled</Badge>
                ) : l.unmarked === 0 && l.expected > 0 ? (
                  <Badge tone="success">{l.present}/{l.expected}</Badge>
                ) : (
                  <Badge tone="warning">{l.present}/{l.expected}</Badge>
                )}
              </div>
              <div className="flex items-center justify-end gap-2" onClick={(e) => e.stopPropagation()}>
                <CopyLectureButton lecture={l} />
                <Button variant="secondary" onClick={() => setMarkLecture(l)}>
                  {l.unmarked === 0 && l.expected > 0 ? "Edit" : "Mark"}
                </Button>
              </div>
            </div>
          ))}

          {!loading && items.length === 0 && (
            <div className="p-4">
              <EmptyState
                message={hasActiveFilters ? "No past lectures match the current filters." : "No past lectures recorded yet."}
                actionLabel={hasActiveFilters ? "Clear filters" : undefined}
                onAction={hasActiveFilters ? handleResetFilters : undefined}
              />
            </div>
          )}
        </div>

        {/* ── Pagination ── */}
        {total > 0 && (
          <Pagination
            page={page}
            pageSize={pageSize}
            total={total}
            onPageChange={(p) => setPage(p)}
            onPageSizeChange={(sz) => { setPageSize(sz); setPage(1); }}
            pageSizeOptions={[10, 20, 50]}
            className="border-t border-border bg-card/50"
          />
        )}
      </div>

      {/* Modals */}
      {viewLecture && (
        <ViewAttendanceModal
          lecture={viewLecture}
          onClose={() => setViewLecture(null)}
          onMark={(lec) => { setViewLecture(null); setMarkLecture(lec); }}
        />
      )}
      {markLecture && (
        <MarkAttendanceModal
          lecture={markLecture}
          onClose={() => setMarkLecture(null)}
          onMarked={() => { setMarkLecture(null); loadData(); }}
        />
      )}
      {editLecture && (
        <EditLectureModal
          lecture={editLecture}
          onClose={() => setEditLecture(null)}
          onSaved={() => { setEditLecture(null); loadData(); }}
        />
      )}
      {cancelLecture && (
        <CancelLectureModal
          lecture={cancelLecture}
          onClose={() => setCancelLecture(null)}
          onCancelled={() => { setCancelLecture(null); loadData(); }}
        />
      )}
    </div>
  );
}
