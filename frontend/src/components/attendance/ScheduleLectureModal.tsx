"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { apiFetch, ApiClientError } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { Modal } from "@/components/ui/Modal";
import { DatePicker } from "@/components/ui/DatePicker";
import { TimePicker } from "@/components/ui/TimePicker";
import { Dropdown } from "@/components/ui/Dropdown";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { CopyMessageBox } from "@/components/attendance/CopyMessageBox";
import { useMessageTemplate } from "@/lib/useMessageTemplate";
import { lectureScheduledVars, renderTemplate } from "@/lib/messageTemplates";
import {
  MAX_NOTE_LENGTH,
  type Batch,
  type Course,
  type FacultyCourseAssignment,
  type FacultyRef,
  type Lecture,
  type Room,
  type ScheduleLecturePayload,
} from "@/lib/types";
import { fmtTime12, formatDate, todayInput } from "@/lib/format";
import { haptic } from "@/lib/haptics";
import { clearQuickActionQuery } from "@/lib/urlClean";

interface Props {
  open: boolean;
  onClose: () => void;
  onScheduled: () => void;
  defaultDate: string;
}

interface LectureDraft {
  key: string;
  facultyId: string;
  subjectId: string;
  roomId: string;
  date: string;
  startTime: string;
  duration: string;
  note: string;
}

// 1 hr through 12 hrs, in 30-minute steps.
const DURATION_OPTIONS = Array.from({ length: 24 }, (_, i) => {
  const totalMinutes = (i + 1) * 30;
  const hrs = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  const label = mins === 0 ? `${hrs} hr${hrs > 1 ? "s" : ""}` : `${hrs} hr${hrs > 1 ? "s" : ""} ${mins} mins`;
  return { value: String(totalMinutes), label };
});

function addMinutes(hhmm: string, minutes: number): string {
  const [h, m] = hhmm.split(":").map(Number);
  const total = (((h * 60 + m + minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

function makeDraftKey(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function getDraftOverlaps(drafts: LectureDraft[]): Map<number, string> {
  const overlaps = new Map<number, string>();
  for (let i = 0; i < drafts.length; i++) {
    const a = drafts[i]!;
    if (!a.date || !a.startTime) continue;
    const aEnd = addMinutes(a.startTime, Number(a.duration));
    for (let j = i + 1; j < drafts.length; j++) {
      const b = drafts[j]!;
      if (!b.date || !b.startTime || b.date !== a.date) continue;
      const bEnd = addMinutes(b.startTime, Number(b.duration));
      if (a.startTime < bEnd && aEnd > b.startTime) {
        const extra: string[] = [];
        if (a.roomId && b.roomId && a.roomId === b.roomId) extra.push("same room");
        if (a.facultyId && b.facultyId && a.facultyId === b.facultyId) extra.push("same faculty");
        const suffix = extra.length > 0 ? ` (${extra.join(", ")})` : "";
        if (!overlaps.has(j)) {
          overlaps.set(
            j,
            `Overlaps with Lecture #${i + 1} (${fmtTime12(a.startTime)}–${fmtTime12(aEnd)}) for this batch${suffix}.`
          );
        }
      }
    }
  }
  return overlaps;
}

function formatCombinedBatchMessage(lectures: Lecture[]): string {
  if (lectures.length === 0) return "";
  const first = lectures[0]!;
  const sorted = [...lectures].sort((a, b) =>
    `${a.date.slice(0, 10)}T${a.startTime}`.localeCompare(`${b.date.slice(0, 10)}T${b.startTime}`)
  );

  // Group by calendar date (YYYY-MM-DD) so the date is never repeated for same-day lectures.
  const byDate = new Map<string, Lecture[]>();
  for (const l of sorted) {
    const key = l.date.slice(0, 10);
    const list = byDate.get(key);
    if (list) list.push(l);
    else byDate.set(key, [l]);
  }

  const header = `📚 *Schedule for ${first.batch.name}* (${first.batch.course.name})`;
  const sections: string[] = [];

  for (const [dateKey, dayLectures] of byDate.entries()) {
    const dateLabel = formatDate(dateKey, { weekday: true });
    const blocks = dayLectures.map((l, idx) => {
      const prefix = dayLectures.length > 1 ? `${idx + 1}. ` : "";
      const indent = dayLectures.length > 1 ? "   " : "";
      const timeStr = `${fmtTime12(l.startTime)}–${fmtTime12(l.endTime)}`;
      const roomStr = l.room ? ` · ${l.room.name}` : "";
      const lines = [
        `${prefix}${timeStr}${roomStr}`,
        `${indent}Subject: *${l.subject.name}*`,
        `${indent}Faculty: ${l.faculty.fullName}`,
      ];
      if (l.note) lines.push(`${indent}📝 ${l.note}`);
      return lines.join("\n");
    });
    sections.push(`📅 *${dateLabel}*\n${blocks.join("\n\n")}`);
  }

  return `${header}\n\n${sections.join("\n\n")}`;
}

export function ScheduleLectureModal({ open, onClose, onScheduled, defaultDate }: Props) {
  const { user } = useAuth();
  const isFaculty = user?.role === "FACULTY";

  const [courses, setCourses] = useState<Course[]>([]);
  const [batches, setBatches] = useState<Batch[]>([]);
  const [faculty, setFaculty] = useState<FacultyRef[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [assignments, setAssignments] = useState<FacultyCourseAssignment[]>([]);
  const [facultyAssignments, setFacultyAssignments] = useState<Record<string, FacultyCourseAssignment[]>>({});
  const [allCourseSubjects, setAllCourseSubjects] = useState<{ id: string; name: string; shortCode: string }[]>([]);

  const [courseId, setCourseId] = useState("");
  const [batchId, setBatchId] = useState("");
  const [drafts, setDrafts] = useState<LectureDraft[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [serverConflict, setServerConflict] = useState<{ index: number; message: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [scheduledList, setScheduledList] = useState<Lecture[] | null>(null);

  const singleScheduled = scheduledList && scheduledList.length === 1 ? scheduledList[0]! : null;
  const template = useMessageTemplate(singleScheduled ? "LECTURE_SCHEDULED" : null);

  // Reset + initial loads on open.
  useEffect(() => {
    if (!open) return;
    setCourseId("");
    setBatchId("");
    setAssignments([]);
    setFacultyAssignments({});
    setAllCourseSubjects([]);
    setError(null);
    setServerConflict(null);
    setScheduledList(null);
    setDrafts([
      {
        key: makeDraftKey(),
        facultyId: isFaculty ? (user?.id ?? "") : "",
        subjectId: "",
        roomId: "",
        date: defaultDate,
        startTime: "",
        duration: "120",
        note: "",
      },
    ]);

    apiFetch<Course[]>("/academics/courses?active=true").then(setCourses).catch(() => setCourses([]));
    apiFetch<Room[]>("/rooms")
      .then((data) => {
        setRooms(data);
        if (data.length === 1) {
          setDrafts((prev) => prev.map((d) => (d.roomId ? d : { ...d, roomId: data[0]!.id })));
        }
      })
      .catch(() => setRooms([]));

    if (isFaculty && user?.id) {
      apiFetch<FacultyCourseAssignment[]>(`/attendance/faculty/${user.id}/assignments`)
        .then((data) => {
          setAssignments(data);
          if (data.length === 1) setCourseId(data[0]!.course.id);
        })
        .catch(() => setAssignments([]));
    } else {
      apiFetch<FacultyRef[]>("/attendance/faculty").then(setFaculty).catch(() => setFaculty([]));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultDate, isFaculty]);

  // Course changed → load batches, subjects, and (for staff) faculty assigned to this course.
  useEffect(() => {
    if (!courseId) {
      setBatches([]);
      setBatchId("");
      setAllCourseSubjects([]);
      return;
    }

    apiFetch<Batch[]>(`/academics/batches?courseId=${courseId}`)
      .then((data) => {
        setBatches(data);
        setBatchId(data.length === 1 ? data[0]!.id : "");
      })
      .catch(() => setBatches([]));

    if (!isFaculty) {
      apiFetch<FacultyRef[]>(`/attendance/faculty?courseId=${courseId}`)
        .then(setFaculty)
        .catch(() => {});

      apiFetch<{ id: string; name: string; shortCode: string; courses: { id: string }[] }[]>("/academics/subjects")
        .then((all) => setAllCourseSubjects(all.filter((s) => s.courses.some((c) => c.id === courseId))))
        .catch(() => setAllCourseSubjects([]));
    }
  }, [courseId, isFaculty]);

  const courseOptions = isFaculty ? assignments.map((a) => a.course) : courses;
  const assignmentForCourse = assignments.find((a) => a.course.id === courseId);
  const resolvedSubjects = assignmentForCourse ? assignmentForCourse.subjects : allCourseSubjects;

  // Auto-fill subject on drafts when resolvedSubjects narrows to 1, or clear invalid selections.
  useEffect(() => {
    setDrafts((prev) =>
      prev.map((d) => {
        if (resolvedSubjects.length === 1) return { ...d, subjectId: resolvedSubjects[0]!.id };
        if (d.subjectId && !resolvedSubjects.some((s) => s.id === d.subjectId)) return { ...d, subjectId: "" };
        return d;
      })
    );
  }, [resolvedSubjects]);

  const intraOverlaps = useMemo(() => getDraftOverlaps(drafts), [drafts]);

  function getSubjectsForDraft(d: LectureDraft) {
    if (isFaculty) return assignmentForCourse ? assignmentForCourse.subjects : [];
    if (d.facultyId) {
      const fAssign = facultyAssignments[d.facultyId]?.find((a) => a.course.id === courseId);
      if (fAssign && fAssign.subjects.length > 0) return fAssign.subjects;
    }
    return allCourseSubjects;
  }

  function handleFacultyChange(index: number, newFacultyId: string) {
    if (!newFacultyId) {
      updateDraft(index, { facultyId: "" });
      return;
    }

    const applySubjects = (list: FacultyCourseAssignment[]) => {
      const match = list.find((a) => a.course.id === courseId);
      const subs = match && match.subjects.length > 0 ? match.subjects : allCourseSubjects;
      setDrafts((prev) =>
        prev.map((d, i) => {
          if (i !== index) return d;
          const nextSub =
            subs.length === 1
              ? subs[0]!.id
              : subs.some((s) => s.id === d.subjectId)
                ? d.subjectId
                : "";
          return { ...d, facultyId: newFacultyId, subjectId: nextSub };
        })
      );
      if (serverConflict?.index === index) setServerConflict(null);
      setError(null);
    };

    if (facultyAssignments[newFacultyId]) {
      applySubjects(facultyAssignments[newFacultyId]!);
    } else {
      updateDraft(index, { facultyId: newFacultyId });
      apiFetch<FacultyCourseAssignment[]>(`/attendance/faculty/${newFacultyId}/assignments`)
        .then((data) => {
          setFacultyAssignments((prev) => ({ ...prev, [newFacultyId]: data }));
          applySubjects(data);
        })
        .catch(() => {});
    }
  }

  function updateDraft(index: number, patch: Partial<LectureDraft>) {
    setDrafts((prev) => prev.map((d, i) => (i === index ? { ...d, ...patch } : d)));
    if (serverConflict?.index === index) setServerConflict(null);
    setError(null);
  }

  function addDraft() {
    const last = drafts[drafts.length - 1];
    const nextStart = last?.startTime ? addMinutes(last.startTime, Number(last.duration)) : "";
    const defaultRoom = last?.roomId || (rooms.length === 1 ? rooms[0]!.id : "");
    setDrafts((prev) => [
      ...prev,
      {
        key: makeDraftKey(),
        facultyId: isFaculty ? (user?.id ?? "") : "",
        subjectId: resolvedSubjects.length === 1 ? resolvedSubjects[0]!.id : "",
        roomId: defaultRoom,
        date: last?.date || defaultDate,
        startTime: nextStart,
        duration: last?.duration || "120",
        note: "",
      },
    ]);
    setError(null);
  }

  function removeDraft(index: number) {
    setDrafts((prev) => prev.filter((_, i) => i !== index));
    if (serverConflict) setServerConflict(null);
    setError(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!courseId || !batchId) {
      setError("Select a course and batch.");
      return;
    }
    for (let i = 0; i < drafts.length; i++) {
      const d = drafts[i]!;
      const label = drafts.length > 1 ? `Lecture #${i + 1}: ` : "";
      if (!isFaculty && !d.facultyId) {
        setError(`${label}Select the faculty for this lecture.`);
        return;
      }
      if (!d.subjectId) {
        setError(`${label}Select a subject.`);
        return;
      }
      if (!d.date || !d.startTime) {
        setError(`${label}Select a date and start time.`);
        return;
      }
    }
    if (intraOverlaps.size > 0) {
      setError("Resolve the overlapping lecture times highlighted below before scheduling.");
      return;
    }

    setError(null);
    setServerConflict(null);
    setSubmitting(true);

    try {
      if (drafts.length === 1) {
        const d = drafts[0]!;
        const payload: ScheduleLecturePayload & { roomId?: string } = {
          batchId,
          subjectId: d.subjectId,
          date: d.date,
          startTime: d.startTime,
          endTime: addMinutes(d.startTime, Number(d.duration)),
          facultyId: isFaculty ? undefined : d.facultyId,
          roomId: d.roomId || undefined,
          note: d.note.trim() || undefined,
        };
        const created = await apiFetch<Lecture>("/attendance/lectures", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        haptic.success();
        onScheduled();
        setScheduledList([created]);
      } else {
        const payload = {
          batchId,
          items: drafts.map((d) => ({
            subjectId: d.subjectId,
            date: d.date,
            startTime: d.startTime,
            endTime: addMinutes(d.startTime, Number(d.duration)),
            facultyId: isFaculty ? undefined : d.facultyId,
            roomId: d.roomId || undefined,
            note: d.note.trim() || undefined,
          })),
        };
        const created = await apiFetch<Lecture[]>("/attendance/lectures/bulk", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        haptic.success();
        onScheduled();
        setScheduledList(created);
      }
    } catch (err) {
      haptic.warning();
      if (err instanceof ApiClientError) {
        const body = err.body as { error?: { details?: { index?: number } } } | undefined;
        const idx = body?.error?.details?.index;
        if (typeof idx === "number") {
          setServerConflict({ index: idx, message: err.message });
        } else {
          setError(err.message);
        }
      } else {
        setError("Could not schedule the lecture(s).");
      }
    } finally {
      setSubmitting(false);
    }
  }

  function handleClose() {
    clearQuickActionQuery();
    setScheduledList(null);
    setServerConflict(null);
    onClose();
  }

  if (scheduledList) {
    const isSingle = scheduledList.length === 1;
    const first = scheduledList[0]!;
    return (
      <Modal
        open={open}
        onClose={handleClose}
        title={isSingle ? "Lecture scheduled" : `${scheduledList.length} lectures scheduled`}
        description="Share the details with your batch group, or close this."
        width="md"
        footer={<Button onClick={handleClose}>Done</Button>}
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-success/30 bg-success-soft px-3.5 py-2.5 text-sm text-success">
            {isSingle
              ? `${first.subject.name} for ${first.batch.name} is on the schedule.`
              : `${scheduledList.length} lectures for ${first.batch.name} are on the schedule.`}
          </div>
          {isSingle ? (
            template && <CopyMessageBox message={renderTemplate(template, lectureScheduledVars(first))} />
          ) : (
            <CopyMessageBox message={formatCombinedBatchMessage(scheduledList)} />
          )}
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Schedule lecture"
      description={
        isFaculty
          ? "Pick a course and batch, then add one or more lectures."
          : "Pick a course and batch, then add one or more lectures for it."
      }
      width="lg"
      footer={
        <>
          <Button variant="ghost" onClick={handleClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="schedule-lecture-form"
            disabled={submitting || !batchId || intraOverlaps.size > 0}
          >
            {submitting
              ? "Scheduling…"
              : drafts.length > 1
                ? `Schedule ${drafts.length} lectures`
                : "Schedule lecture"}
          </Button>
        </>
      }
    >
      <form id="schedule-lecture-form" onSubmit={handleSubmit} className="space-y-4">
        {/* Shared Course & Batch row */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Dropdown
            label="Course"
            value={courseId}
            onChange={setCourseId}
            options={courseOptions.map((c) => ({ value: c.id, label: `${c.name} (${c.code})` }))}
            placeholder={isFaculty && courseOptions.length === 0 ? "No courses assigned to you yet" : "Select course…"}
            disabled={isFaculty && courseOptions.length === 0}
          />
          <Dropdown
            label="Batch"
            value={batchId}
            onChange={setBatchId}
            options={batches.map((b) => ({ value: b.id, label: b.name }))}
            placeholder={courseId ? "Select batch…" : "Select a course first"}
            disabled={!courseId}
          />
        </div>

        {/* Repeatable Lecture Cards */}
        <div className="space-y-3">
          {drafts.map((d, index) => {
            const cardSubjects = getSubjectsForDraft(d);
            const endTime = d.startTime ? addMinutes(d.startTime, Number(d.duration)) : "";
            const overlapMsg = intraOverlaps.get(index);
            const conflictMsg = serverConflict?.index === index ? serverConflict.message : null;
            const cardError = conflictMsg || overlapMsg;

            return (
              <div
                key={d.key}
                className={`overflow-hidden rounded-xl border transition-colors ${
                  cardError ? "border-danger bg-danger-soft/20" : "border-border bg-card shadow-xs"
                }`}
              >
                {drafts.length > 1 && (
                  <div className="flex items-center justify-between border-b border-border bg-muted/50 px-3.5 py-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary/10 text-[11px] font-bold text-primary">
                        {index + 1}
                      </span>
                      Lecture #{index + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeDraft(index)}
                      className="rounded-md px-2 py-0.5 text-xs font-medium text-danger transition-colors hover:bg-danger-soft"
                    >
                      Remove
                    </button>
                  </div>
                )}

                <div className="space-y-3 p-3.5">
                  <div className={`grid grid-cols-1 gap-3 ${isFaculty ? "" : "sm:grid-cols-2"}`}>
                    {!isFaculty && (
                      <Dropdown
                        label="Faculty"
                        value={d.facultyId}
                        onChange={(val) => handleFacultyChange(index, val)}
                        options={faculty.map((f) => ({ value: f.id, label: f.fullName }))}
                        placeholder={courseId ? "Select faculty…" : "Select a course first"}
                        disabled={!courseId}
                      />
                    )}
                    <Dropdown
                      label="Subject"
                      value={d.subjectId}
                      onChange={(val) => updateDraft(index, { subjectId: val })}
                      options={cardSubjects.map((s) => ({ value: s.id, label: `${s.name} (${s.shortCode})` }))}
                      placeholder={courseId ? "Select subject…" : "Select a course first"}
                      disabled={!courseId}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <div className="col-span-2 min-w-0 sm:col-span-1">
                      <DatePicker
                        label="Date"
                        required
                        min={todayInput()}
                        value={d.date}
                        onChange={(val) => updateDraft(index, { date: val })}
                      />
                    </div>
                    <div className="min-w-0">
                      <TimePicker
                        label="Start time"
                        required
                        value={d.startTime}
                        onChange={(val) => updateDraft(index, { startTime: val })}
                      />
                    </div>
                    <div className="min-w-0">
                      <Dropdown
                        label="Duration"
                        value={d.duration}
                        onChange={(val) => updateDraft(index, { duration: val })}
                        options={DURATION_OPTIONS}
                      />
                    </div>
                  </div>
                  {d.startTime && endTime && (
                    <p className="-mt-1.5 text-xs text-muted-foreground">Ends at {fmtTime12(endTime)}</p>
                  )}

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <Dropdown
                      label="Room (optional)"
                      value={d.roomId}
                      onChange={(val) => updateDraft(index, { roomId: val })}
                      options={rooms.map((r) => ({ value: r.id, label: `${r.name}${r.capacity ? ` (${r.capacity} seats)` : ""}` }))}
                      placeholder="Select room…"
                    />
                    <Input
                      label="Note (optional)"
                      value={d.note}
                      onChange={(e) => updateDraft(index, { note: e.target.value })}
                      maxLength={MAX_NOTE_LENGTH}
                      placeholder="e.g. Bring calculators…"
                    />
                  </div>

                  {cardError && (
                    <div className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs text-danger">
                      {cardError}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {drafts.length < 25 && (
          <Button
            type="button"
            variant="secondary"
            onClick={addDraft}
            disabled={!batchId}
            className="w-full"
          >
            + Add another lecture for this batch
          </Button>
        )}

        {error && <div className="rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm text-danger">{error}</div>}
      </form>
    </Modal>
  );
}
