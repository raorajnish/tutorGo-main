"use client";

import { useEffect, useState } from "react";
import { apiFetch, ApiClientError } from "@/lib/api";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Dropdown } from "@/components/ui/Dropdown";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { PhotoModal } from "@/components/face/PhotoModal";
import { useAuth } from "@/lib/auth-context";
import { EditStudentModal } from "@/components/students/EditStudentModal";
import { SetupFeeAccountModal } from "@/components/fees/SetupFeeAccountModal";
import { EditFeeAccountPricingModal } from "@/components/fees/EditFeeAccountPricingModal";
import { formatMoney } from "@/lib/money";
import {
  ATTENDANCE_STATUS_LABELS,
  FEE_PLAN_TYPE_LABELS,
  type Batch,
  type StudentDetail,
  type StudentListItem,
  type StudentSubject,
} from "@/lib/types";
import { formatDate as fmtDate } from "@/lib/format";

interface Props {
  studentId: string | null;
  initialData?: Partial<StudentDetail> | StudentListItem | null;
  onClose: () => void;
  onChanged: () => void;
}

export function StudentProfileModal({ studentId, initialData, onClose, onChanged }: Props) {
  const [student, setStudent] = useState<StudentDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reassignOpen, setReassignOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  const { user: authUser } = useAuth();
  const canEditPhoto = !!authUser && ['OWNER', 'ADMIN', 'RECEPTION'].includes(authUser.role);
  const [deactivateOpen, setDeactivateOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [setupFeeOpen, setSetupFeeOpen] = useState(false);
  const [editPricingOpen, setEditPricingOpen] = useState(false);
  const [subjects, setSubjects] = useState<StudentSubject[]>([]);
  const [subjectBusy, setSubjectBusy] = useState<string | null>(null);

  function load() {
    if (!studentId) return;
    setLoading(true);
    apiFetch<StudentDetail>(`/students/${studentId}`)
      .then(setStudent)
      .catch(() => setError("Could not load this student."))
      .finally(() => setLoading(false));
    // Empty on a FLAT course, which is why the section below renders nothing
    // rather than an empty state — there is no subject enrollment to show.
    apiFetch<StudentSubject[]>(`/students/${studentId}/subjects`)
      .then(setSubjects)
      .catch(() => setSubjects([]));
  }

  useEffect(() => {
    setStudent(null);
    setError(null);
    setSubjects([]);
    if (studentId) {
      load();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studentId]);

  /// Roster-only. Dropping a subject deliberately leaves every installment
  /// alone — whether a family is owed anything back is a policy call, made
  /// explicitly through the fee tools, not as a silent side-effect here.
  async function toggleSubject(subjectId: string, isActive: boolean) {
    if (!student) return;
    setSubjectBusy(subjectId);
    try {
      await apiFetch(`/students/${student.id}/subjects/${subjectId}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive }),
      });
      load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not update this subject.");
    } finally {
      setSubjectBusy(null);
    }
  }

  async function toggleActive() {
    if (!student) return;
    setBusy(true);
    try {
      await apiFetch(`/students/${student.id}/${student.isActive ? "deactivate" : "activate"}`, { method: "POST" });
      onChanged();
      load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not update this student.");
    } finally {
      setBusy(false);
    }
  }

  const baseName = student?.name ?? initialData?.name ?? "";
  const baseCode = student?.studentCode ?? initialData?.studentCode ?? "";
  const basePhoto = student?.photoUrl ?? initialData?.photoUrl ?? null;
  const baseActive = student ? student.isActive : initialData ? initialData.isActive : true;
  const baseCourse = student?.course ?? initialData?.course ?? null;
  const baseEmail = student?.email ?? initialData?.email ?? null;
  const basePhone = student?.phone ?? initialData?.phone ?? null;
  const baseAdmissionDate = student?.admissionDate ?? initialData?.admissionDate ?? null;

  const hasBaseInfo = Boolean(baseName || student);

  return (
    <>
      {(student || (initialData?.id && baseName)) && (
        <PhotoModal
          open={photoOpen}
          onClose={() => setPhotoOpen(false)}
          kind="student"
          id={student?.id ?? initialData!.id!}
          name={baseName}
          currentUrl={basePhoto}
          onChanged={() => {
            load();
            onChanged();
          }}
        />
      )}
      <Modal
        open={!!studentId}
        onClose={onClose}
        title={baseName || (loading ? "Loading student…" : "Student profile")}
        description={baseCode || (loading ? "Fetching details…" : undefined)}
        width="lg"
      >
        {error && <div className="mb-4 rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm text-danger">{error}</div>}

        {hasBaseInfo ? (
          <div className="space-y-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-border/60 pb-4">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  disabled={!canEditPhoto}
                  onClick={() => setPhotoOpen(true)}
                  title={canEditPhoto ? "Change photo" : undefined}
                  className="h-12 w-12 sm:h-14 sm:w-14 shrink-0 overflow-hidden rounded-full bg-secondary disabled:cursor-default ring-2 ring-border/50 hover:ring-accent transition-all"
                >
                  {basePhoto ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={basePhoto} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <span className="text-base sm:text-lg font-semibold text-muted-foreground">{baseName.slice(0, 1).toUpperCase()}</span>
                  )}
                </button>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={baseActive ? "success" : "danger"}>{baseActive ? "Active" : "Inactive"}</Badge>
                    {baseCourse ? (
                      <Badge tone="primary">{baseCourse.name} ({baseCourse.code})</Badge>
                    ) : loading ? (
                      <div className="h-5 w-24 animate-pulse rounded-full bg-muted" />
                    ) : null}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">ID: {baseCode || "—"}</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button variant="secondary" disabled={!student} onClick={() => setEditOpen(true)} className="flex-1 sm:flex-none">
                  Edit
                </Button>
                <Button variant="secondary" disabled={!student} onClick={() => setReassignOpen(true)} className="flex-1 sm:flex-none">
                  Change batch
                </Button>
                <Button
                  variant={baseActive ? "destructive" : "primary"}
                  disabled={!student || busy}
                  onClick={() => (baseActive ? setDeactivateOpen(true) : toggleActive())}
                  className="w-full sm:w-auto"
                >
                  {baseActive ? "Deactivate" : "Activate"}
                </Button>
              </div>
            </div>

            {/* Student Details Card */}
            <div className="rounded-2xl border border-border bg-card/60 p-3.5 sm:p-4 shadow-2xs">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-4 gap-y-3 sm:gap-4">
                <div className="col-span-2 sm:col-span-2 lg:col-span-2 min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Email</p>
                  {baseEmail ? (
                    <a
                      href={`mailto:${baseEmail}`}
                      className="mt-0.5 block truncate text-xs sm:text-sm font-medium text-foreground hover:text-accent hover:underline transition-colors"
                      title={baseEmail}
                    >
                      {baseEmail}
                    </a>
                  ) : loading ? (
                    <div className="mt-1 h-4 w-36 animate-pulse rounded bg-muted/80" />
                  ) : (
                    <p className="mt-0.5 text-xs sm:text-sm text-muted-foreground/50">—</p>
                  )}
                </div>

                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Phone</p>
                  {basePhone ? (
                    <a
                      href={`tel:${basePhone}`}
                      className="mt-0.5 flex items-center gap-1.5 text-xs sm:text-sm font-medium text-foreground hover:text-accent transition-colors"
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-muted-foreground shrink-0">
                        <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                      </svg>
                      <span className="truncate">{basePhone}</span>
                    </a>
                  ) : loading && !student ? (
                    <div className="mt-1 h-4 w-24 animate-pulse rounded bg-muted/80" />
                  ) : (
                    <p className="mt-0.5 text-xs sm:text-sm text-muted-foreground/50">—</p>
                  )}
                </div>

                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Parent phone</p>
                  {student?.parentPhone ? (
                    <a
                      href={`tel:${student.parentPhone}`}
                      className="mt-0.5 flex items-center gap-1.5 text-xs sm:text-sm font-medium text-foreground hover:text-accent transition-colors"
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-muted-foreground shrink-0">
                        <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
                      </svg>
                      <span className="truncate">{student.parentPhone}</span>
                    </a>
                  ) : loading && !student ? (
                    <div className="mt-1 h-4 w-24 animate-pulse rounded bg-muted/80" />
                  ) : (
                    <p className="mt-0.5 text-xs sm:text-sm text-muted-foreground/50">—</p>
                  )}
                </div>

                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Date of birth</p>
                  {student ? (
                    <p className="mt-0.5 truncate text-xs sm:text-sm font-medium text-foreground">
                      {student.dob ? fmtDate(student.dob) : <span className="text-muted-foreground/50">—</span>}
                    </p>
                  ) : loading ? (
                    <div className="mt-1 h-4 w-20 animate-pulse rounded bg-muted/80" />
                  ) : (
                    <p className="mt-0.5 text-xs sm:text-sm text-muted-foreground/50">—</p>
                  )}
                </div>

                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Admission date</p>
                  {baseAdmissionDate ? (
                    <p className="mt-0.5 truncate text-xs sm:text-sm font-medium text-foreground">
                      {fmtDate(baseAdmissionDate)}
                    </p>
                  ) : loading ? (
                    <div className="mt-1 h-4 w-20 animate-pulse rounded bg-muted/80" />
                  ) : (
                    <p className="mt-0.5 text-xs sm:text-sm text-muted-foreground/50">—</p>
                  )}
                </div>

                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Father&apos;s name</p>
                  {student ? (
                    <p className="mt-0.5 truncate text-xs sm:text-sm font-medium text-foreground">
                      {student.fatherName || <span className="text-muted-foreground/50">—</span>}
                    </p>
                  ) : loading ? (
                    <div className="mt-1 h-4 w-24 animate-pulse rounded bg-muted/80" />
                  ) : (
                    <p className="mt-0.5 text-xs sm:text-sm text-muted-foreground/50">—</p>
                  )}
                </div>

                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Mother&apos;s name</p>
                  {student ? (
                    <p className="mt-0.5 truncate text-xs sm:text-sm font-medium text-foreground">
                      {student.motherName || <span className="text-muted-foreground/50">—</span>}
                    </p>
                  ) : loading ? (
                    <div className="mt-1 h-4 w-24 animate-pulse rounded bg-muted/80" />
                  ) : (
                    <p className="mt-0.5 text-xs sm:text-sm text-muted-foreground/50">—</p>
                  )}
                </div>

                <div className="col-span-2 sm:col-span-2 lg:col-span-4 min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">School</p>
                  {student ? (
                    <p className="mt-0.5 truncate text-xs sm:text-sm font-medium text-foreground">
                      {student.school || <span className="text-muted-foreground/50">—</span>}
                    </p>
                  ) : loading ? (
                    <div className="mt-1 h-4 w-32 animate-pulse rounded bg-muted/80" />
                  ) : (
                    <p className="mt-0.5 text-xs sm:text-sm text-muted-foreground/50">—</p>
                  )}
                </div>
              </div>
            </div>

            {student ? (
              <div>
                <p className="mb-2 text-sm font-medium text-foreground">Batch history</p>
                <div className="divide-y divide-border rounded-xl border border-border">
                  {student.batchHistory.map((h) => (
                    <div key={h.id} className="flex items-center justify-between gap-3 px-3.5 py-3 text-sm">
                      <div>
                        <p className="font-medium text-foreground">{h.batch.name}</p>
                        <p className="text-xs text-muted-foreground">{h.batch.course.name}</p>
                      </div>
                      <div className="text-right text-xs text-muted-foreground">
                        {fmtDate(h.joinedAt)} – {h.leftAt ? fmtDate(h.leftAt) : "Present"}
                      </div>
                    </div>
                  ))}
                  {student.batchHistory.length === 0 && (
                    <p className="px-3.5 py-6 text-center text-sm text-muted-foreground">No batch assigned yet.</p>
                  )}
                </div>
              </div>
            ) : loading ? (
              <div>
                <p className="mb-2 text-sm font-medium text-foreground">Batch history</p>
                <div className="space-y-2 rounded-xl border border-border/60 p-3.5">
                  <div className="h-4 w-36 animate-pulse rounded bg-muted" />
                  <div className="h-3 w-48 animate-pulse rounded bg-muted/60" />
                </div>
              </div>
            ) : null}

            {subjects.length > 0 && (
              <div>
                <div className="mb-2 flex items-baseline justify-between">
                  <p className="text-sm font-medium text-foreground">Subjects</p>
                  <p className="text-xs text-muted-foreground">Dropping a subject changes rosters only — never the fee.</p>
                </div>
                <div className="divide-y divide-border rounded-xl border border-border">
                  {subjects.map((s) => (
                    <div key={s.id} className="flex flex-wrap items-center gap-3 px-3.5 py-2.5">
                      <div className="min-w-0 flex-1">
                        <p className={`text-sm ${s.isActive ? "text-foreground" : "text-muted-foreground line-through"}`}>
                          {s.subjectName} <span className="text-muted-foreground">· {s.subjectShortCode}</span>
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {Number(s.amount) === 0 ? "Complementary" : formatMoney(s.amount)}
                          {s.leftAt ? ` · dropped ${fmtDate(s.leftAt)}` : ""}
                        </p>
                      </div>
                      <Badge tone={s.isActive ? "success" : "neutral"}>{s.isActive ? "Enrolled" : "Dropped"}</Badge>
                      <Button
                        variant="ghost"
                        disabled={subjectBusy === s.subjectId}
                        onClick={() => toggleSubject(s.subjectId, !s.isActive)}
                      >
                        {subjectBusy === s.subjectId ? "Saving…" : s.isActive ? "Drop" : "Resume"}
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {student ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <p className="mb-2 text-sm font-medium text-foreground">Fee account</p>
                  {!student.feesModuleEnabled ? (
                    <p className="rounded-xl border border-dashed border-border px-3.5 py-3 text-sm text-muted-foreground">
                      Fees module not enabled yet.
                    </p>
                  ) : student.feeAccount ? (
                    <div className="space-y-2 rounded-xl border border-border px-3.5 py-3 text-sm">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Badge tone="primary">{FEE_PLAN_TYPE_LABELS[student.feeAccount.planType]}</Badge>
                          <Badge tone={student.feeAccount.status === "ACTIVE" ? "success" : "neutral"}>
                            {student.feeAccount.status === "ACTIVE" ? "Active" : "Closed"}
                          </Badge>
                        </div>
                        {student.feeAccount.planType === "ONE_TIME" && Number(student.feeAccount.totalPaid) === 0 && (
                          <button
                            type="button"
                            onClick={() => setEditPricingOpen(true)}
                            className="text-xs font-medium text-accent underline underline-offset-2 hover:text-accent/80"
                          >
                            Correct pricing
                          </button>
                        )}
                      </div>
                      <div className="flex justify-between text-foreground">
                        <span className="text-muted-foreground">Total due</span>
                        <span>{formatMoney(student.feeAccount.totalDue)}</span>
                      </div>
                      <div className="flex justify-between text-foreground">
                        <span className="text-muted-foreground">Paid</span>
                        <span>{formatMoney(student.feeAccount.totalPaid)}</span>
                      </div>
                      <div className="flex justify-between font-semibold text-foreground">
                        <span>Balance</span>
                        <span>{formatMoney(student.feeAccount.balance)}</span>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2 rounded-xl border border-dashed border-border px-3.5 py-3 text-center">
                      <p className="text-sm text-muted-foreground">No fee account set up yet.</p>
                      <Button variant="primary" onClick={() => setSetupFeeOpen(true)}>
                        Set up fee account
                      </Button>
                    </div>
                  )}
                </div>
                <div>
                  <p className="mb-2 text-sm font-medium text-foreground">Recent attendance</p>
                  {!student.attendanceModuleEnabled ? (
                    <p className="rounded-xl border border-dashed border-border px-3.5 py-3 text-sm text-muted-foreground">
                      Attendance module not enabled yet.
                    </p>
                  ) : student.recentAttendance.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-border px-3.5 py-3 text-sm text-muted-foreground">
                      No attendance recorded yet.
                    </p>
                  ) : (
                    <div className="divide-y divide-border rounded-xl border border-border">
                      {student.recentAttendance.map((r) => (
                        <div key={r.lectureId} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
                          <div className="min-w-0">
                            <p className="truncate font-medium text-foreground">{r.subject}</p>
                            <p className="text-xs text-muted-foreground">
                              {r.batch} · {fmtDate(r.date)}
                            </p>
                          </div>
                          <Badge tone={ATTENDANCE_STATUS_TONE[r.status]}>{ATTENDANCE_STATUS_LABELS[r.status]}</Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            ) : loading ? (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <p className="mb-2 text-sm font-medium text-foreground">Fee account</p>
                  <div className="h-28 animate-pulse rounded-xl border border-border bg-muted/30 p-3.5" />
                </div>
                <div>
                  <p className="mb-2 text-sm font-medium text-foreground">Recent attendance</p>
                  <div className="h-28 animate-pulse rounded-xl border border-border bg-muted/30 p-3.5" />
                </div>
              </div>
            ) : null}
          </div>
        ) : loading ? (
          /* Full skeleton layout when no base info is provided */
          <div className="space-y-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-border/60 pb-4">
              <div className="flex items-center gap-3">
                <div className="h-12 w-12 sm:h-14 sm:w-14 rounded-full bg-muted animate-pulse shrink-0" />
                <div className="space-y-1.5">
                  <div className="flex gap-2">
                    <div className="h-5 w-16 rounded-full bg-muted animate-pulse" />
                    <div className="h-5 w-28 rounded-full bg-muted animate-pulse" />
                  </div>
                  <div className="h-3.5 w-20 rounded bg-muted/70 animate-pulse" />
                </div>
              </div>
              <div className="flex gap-2">
                <div className="h-9 w-16 rounded-xl bg-muted animate-pulse" />
                <div className="h-9 w-24 rounded-xl bg-muted animate-pulse" />
                <div className="h-9 w-24 rounded-xl bg-muted animate-pulse" />
              </div>
            </div>

            <div className="rounded-2xl border border-border bg-card/60 p-4">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                {Array.from({ length: 8 }, (_, i) => (
                  <div key={i} className="space-y-1.5">
                    <div className="h-3 w-16 rounded bg-muted/80 animate-pulse" />
                    <div className="h-4 w-28 rounded bg-muted/60 animate-pulse" />
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="h-4 w-24 rounded bg-muted/80 animate-pulse" />
              <div className="h-16 rounded-xl border border-border/60 bg-muted/30 animate-pulse" />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="h-28 rounded-xl border border-border/60 bg-muted/30 animate-pulse" />
              <div className="h-28 rounded-xl border border-border/60 bg-muted/30 animate-pulse" />
            </div>
          </div>
        ) : null}
      </Modal>

      {student && (
        <SetupFeeAccountModal
          open={setupFeeOpen}
          onClose={() => setSetupFeeOpen(false)}
          onSaved={load}
          student={student}
        />
      )}

      {student && (
        <EditFeeAccountPricingModal
          open={editPricingOpen}
          onClose={() => setEditPricingOpen(false)}
          onSaved={load}
          studentId={student.id}
          studentName={student.name}
          courseId={student.course.id}
        />
      )}

      {student && (
        <EditStudentModal
          open={editOpen}
          onClose={() => setEditOpen(false)}
          student={student}
          onSaved={() => {
            onChanged();
            load();
          }}
        />
      )}

      {student && (
        <ReassignBatchModal
          open={reassignOpen}
          onClose={() => setReassignOpen(false)}
          studentId={student.id}
          courseId={student.course.id}
          currentBatchId={student.batchHistory.find((h) => !h.leftAt)?.batch.id ?? null}
          currentBatchName={student.batchHistory.find((h) => !h.leftAt)?.batch.name ?? null}
          onReassigned={() => {
            onChanged();
            load();
          }}
        />
      )}

      <ConfirmModal
        open={deactivateOpen}
        onClose={() => setDeactivateOpen(false)}
        onConfirm={toggleActive}
        title={`Deactivate ${student?.name ?? "this student"}?`}
        description="Their current batch enrollment will be closed. This doesn't delete their record — you can reactivate any time."
        confirmLabel="Deactivate"
      />
    </>
  );
}

const ATTENDANCE_STATUS_TONE = {
  PRESENT: "success",
  ABSENT: "danger",
  LATE: "warning",
  LEAVE: "neutral",
  HOLIDAY: "primary",
  PRESENT_BIOMETRIC: "success",
} as const;

function ReassignBatchModal({
  open,
  onClose,
  studentId,
  courseId,
  currentBatchId,
  currentBatchName,
  onReassigned,
}: {
  open: boolean;
  onClose: () => void;
  studentId: string;
  courseId: string;
  currentBatchId?: string | null;
  currentBatchName?: string | null;
  onReassigned: () => void;
}) {
  const [batches, setBatches] = useState<Batch[]>([]);
  const [batchId, setBatchId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setBatchId("");
    setError(null);
    apiFetch<Batch[]>(`/academics/batches?courseId=${courseId}`)
      .then((all) => {
        // Exclude the batch the student is already in
        const filtered = currentBatchId ? all.filter((b) => b.id !== currentBatchId) : all;
        setBatches(filtered);
      })
      .catch(() => setBatches([]));
  }, [open, courseId, currentBatchId]);

  async function handleSubmit() {
    if (!batchId) {
      setError("Select a batch.");
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch(`/students/${studentId}/reassign-batch`, { method: "POST", body: JSON.stringify({ batchId }) });
      onReassigned();
      onClose();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not reassign this student's batch.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Change batch"
      description={
        currentBatchName
          ? `Currently in: ${currentBatchName}. Select a new batch to transfer to.`
          : "Closes the current enrollment and opens a new one — history is kept."
      }
      width="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={submitting || batches.length === 0}>
            {submitting ? "Saving…" : "Change batch"}
          </Button>
        </>
      }
    >
      {batches.length > 0 ? (
        <Dropdown
          label="New batch"
          value={batchId}
          onChange={setBatchId}
          options={batches.map((b) => ({ value: b.id, label: b.name }))}
          placeholder="Select batch…"
        />
      ) : (
        <p className="rounded-xl border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
          No other batches available in this course to switch to.
        </p>
      )}
      {error && <div className="mt-3 rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm text-danger">{error}</div>}
    </Modal>
  );
}
