"use client";

import { useEffect, useState, useMemo } from "react";
import { apiFetch, ApiClientError } from "@/lib/api";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { SkeletonRow } from "@/components/ui/Skeleton";
import type { Lecture, RosterEntry } from "@/lib/types";
import { formatDate as fmtDate, fmtTime12, isFacultyWindowExpired } from "@/lib/format";
import { useAuth } from "@/lib/auth-context";

interface Props {
  lecture: Lecture | null;
  onClose: () => void;
  onMark?: (lecture: Lecture) => void;
}

const STATUS_BADGE_CONFIG: Record<
  string,
  { label: string; tone: "success" | "danger" | "warning" | "neutral" | "primary" | "accent" }
> = {
  PRESENT: { label: "Present", tone: "success" },
  PRESENT_BIOMETRIC: { label: "Present (Biometric)", tone: "success" },
  LATE: { label: "Late", tone: "warning" },
  ABSENT: { label: "Absent", tone: "danger" },
  LEAVE: { label: "Leave", tone: "neutral" },
  HOLIDAY: { label: "Holiday", tone: "neutral" },
  UNMARKED: { label: "Not marked", tone: "neutral" },
};

type FilterStatus = "ALL" | "PRESENT" | "LATE" | "ABSENT" | "UNMARKED";

export function ViewAttendanceModal({ lecture, onClose, onMark }: Props) {
  const { user } = useAuth();
  const isFaculty = user?.role === "FACULTY";
  const windowHours = user?.institute?.facultyUpdateWindowHours ?? 48;
  const isExpired = isFaculty && lecture ? isFacultyWindowExpired(lecture.date, lecture.endTime, windowHours) : false;

  const [roster, setRoster] = useState<RosterEntry[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FilterStatus>("ALL");

  const lectureId = lecture?.id;

  useEffect(() => {
    if (!lectureId) {
      setRoster(null);
      setSearch("");
      setFilter("ALL");
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    setSearch("");
    setFilter("ALL");

    apiFetch<RosterEntry[]>(`/attendance/lectures/${lectureId}/roster`)
      .then((data) => {
        const seen = new Set<string>();
        const unique = data.filter((r) => {
          if (seen.has(r.student.id)) return false;
          seen.add(r.student.id);
          return true;
        });
        setRoster(unique);
      })
      .catch((err) => {
        setError(err instanceof ApiClientError ? err.message : "Could not load the attendance roster.");
      })
      .finally(() => {
        setLoading(false);
      });
  }, [lectureId]);

  // Aggregate stats
  const stats = useMemo(() => {
    if (!roster) return { total: 0, present: 0, late: 0, absent: 0, unmarked: 0 };
    let present = 0;
    let late = 0;
    let absent = 0;
    let unmarked = 0;

    for (const r of roster) {
      if (r.status === "PRESENT" || r.status === "PRESENT_BIOMETRIC") {
        present++;
      } else if (r.status === "LATE") {
        late++;
      } else if (r.status === "ABSENT") {
        absent++;
      } else {
        unmarked++;
      }
    }

    return { total: roster.length, present, late, absent, unmarked };
  }, [roster]);

  // Filtered list
  const filteredList = useMemo(() => {
    if (!roster) return [];
    const q = search.trim().toLowerCase();

    return roster.filter((r) => {
      // Search matching
      const matchesSearch =
        !q ||
        r.student.name.toLowerCase().includes(q) ||
        r.student.studentCode.toLowerCase().includes(q);

      if (!matchesSearch) return false;

      // Status matching
      if (filter === "ALL") return true;
      if (filter === "PRESENT") return r.status === "PRESENT" || r.status === "PRESENT_BIOMETRIC";
      if (filter === "LATE") return r.status === "LATE";
      if (filter === "ABSENT") return r.status === "ABSENT";
      if (filter === "UNMARKED") return r.status === null || r.status === undefined;

      return true;
    });
  }, [roster, search, filter]);

  if (!lecture) return null;

  return (
    <Modal
      open={!!lecture}
      onClose={onClose}
      title={`${lecture.subject.name} · ${lecture.batch.name}`}
      description={`${fmtDate(lecture.date)} · ${fmtTime12(lecture.startTime)}–${fmtTime12(lecture.endTime)} · ${lecture.faculty.fullName}${
        lecture.room ? ` · 📍 ${lecture.room.name}` : ""
      }`}
      width="lg"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3 w-full">
          <p className="text-xs text-muted-foreground">
            {roster ? `Showing ${filteredList.length} of ${roster.length} students` : ""}
          </p>
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
            {!lecture.cancelled && !isExpired && onMark && (
              <Button
                variant="primary"
                onClick={() => {
                  onClose();
                  onMark(lecture);
                }}
              >
                Mark / Edit attendance
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {lecture.cancelled && (
          <div className="rounded-xl border border-danger/30 bg-danger-soft p-3 text-sm text-danger">
            This lecture was cancelled{lecture.cancelReason ? `: "${lecture.cancelReason}"` : "."}
          </div>
        )}

        {/* Status Stat Pills */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-xl border border-border bg-card/60 p-2.5 text-center sm:text-left">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Expected</p>
            <p className="mt-0.5 text-lg font-bold text-foreground">{stats.total}</p>
          </div>
          <div className="rounded-xl border border-success/30 bg-success-soft/30 p-2.5 text-center sm:text-left">
            <p className="text-[11px] font-medium uppercase tracking-wider text-success">Present</p>
            <p className="mt-0.5 text-lg font-bold text-success">
              {stats.present} <span className="text-xs font-normal text-muted-foreground">({stats.total > 0 ? Math.round((stats.present / stats.total) * 100) : 0}%)</span>
            </p>
          </div>
          <div className="rounded-xl border border-warning/30 bg-warning-soft/30 p-2.5 text-center sm:text-left">
            <p className="text-[11px] font-medium uppercase tracking-wider text-warning">Late</p>
            <p className="mt-0.5 text-lg font-bold text-warning">{stats.late}</p>
          </div>
          <div className="rounded-xl border border-danger/30 bg-danger-soft/30 p-2.5 text-center sm:text-left">
            <p className="text-[11px] font-medium uppercase tracking-wider text-danger">Absent</p>
            <p className="mt-0.5 text-lg font-bold text-danger">{stats.absent}</p>
          </div>
        </div>

        {/* Search & Filter row */}
        <div className="space-y-2">
          <Input
            placeholder="Search student by name or code…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full"
          />

          {/* Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <button
              type="button"
              onClick={() => setFilter("ALL")}
              className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                filter === "ALL"
                  ? "bg-primary text-primary-foreground"
                  : "bg-secondary text-muted-foreground hover:bg-secondary/80 hover:text-foreground"
              }`}
            >
              All ({stats.total})
            </button>
            <button
              type="button"
              onClick={() => setFilter("PRESENT")}
              className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                filter === "PRESENT"
                  ? "bg-success text-success-foreground"
                  : "bg-secondary text-muted-foreground hover:bg-secondary/80 hover:text-foreground"
              }`}
            >
              Present ({stats.present})
            </button>
            <button
              type="button"
              onClick={() => setFilter("LATE")}
              className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                filter === "LATE"
                  ? "bg-warning text-warning-foreground"
                  : "bg-secondary text-muted-foreground hover:bg-secondary/80 hover:text-foreground"
              }`}
            >
              Late ({stats.late})
            </button>
            <button
              type="button"
              onClick={() => setFilter("ABSENT")}
              className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                filter === "ABSENT"
                  ? "bg-danger text-danger-foreground"
                  : "bg-secondary text-muted-foreground hover:bg-secondary/80 hover:text-foreground"
              }`}
            >
              Absent ({stats.absent})
            </button>
            {stats.unmarked > 0 && (
              <button
                type="button"
                onClick={() => setFilter("UNMARKED")}
                className={`rounded-lg px-2.5 py-1 font-medium transition-colors ${
                  filter === "UNMARKED"
                    ? "bg-foreground text-background"
                    : "bg-secondary text-muted-foreground hover:bg-secondary/80 hover:text-foreground"
                }`}
              >
                Not marked ({stats.unmarked})
              </button>
            )}
          </div>
        </div>

        {/* Content list */}
        {loading && (
          <div className="space-y-2 p-2">
            <SkeletonRow lines={4} />
          </div>
        )}

        {error && (
          <div className="rounded-xl border border-danger/30 bg-danger-soft p-3 text-sm text-danger">
            {error}
          </div>
        )}

        {!loading && !error && roster && (
          <div className="max-h-[46vh] overflow-y-auto divide-y divide-border rounded-xl border border-border bg-card">
            {filteredList.map((r) => {
              const statusKey = r.status ?? "UNMARKED";
              const badgeCfg = STATUS_BADGE_CONFIG[statusKey] ?? { label: statusKey, tone: "neutral" as const };

              return (
                <div
                  key={r.student.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-secondary/30"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground">
                      {r.student.name.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-foreground">{r.student.name}</p>
                      <p className="text-xs text-muted-foreground">{r.student.studentCode}</p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 text-right">
                    <div className="flex flex-col items-end">
                      <Badge tone={badgeCfg.tone} className="whitespace-nowrap">
                        {badgeCfg.label}
                      </Badge>
                      {r.method === "KIOSK_FACE" && (
                        <span className="mt-0.5 text-[10px] text-muted-foreground">Kiosk face</span>
                      )}
                      {r.method === "FACULTY_FACE" && (
                        <span className="mt-0.5 text-[10px] text-primary">Face-verified</span>
                      )}
                      {r.method === "AUTO_ABSENT" && (
                        <span className="mt-0.5 text-[10px] text-muted-foreground">Auto-absent</span>
                      )}
                      {r.markedByName && (
                        <span className="mt-0.5 text-[10px] text-muted-foreground">by {r.markedByName}</span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}

            {filteredList.length === 0 && (
              <div className="p-8 text-center text-sm text-muted-foreground">
                {search ? `No students found matching "${search}".` : "No students in this list."}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
