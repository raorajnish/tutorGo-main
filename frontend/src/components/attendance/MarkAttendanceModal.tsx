"use client";

import { useEffect, useState } from "react";
import { apiFetch, apiForm, ApiClientError } from "@/lib/api";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { AttendanceToggleGroup } from "@/components/attendance/ToggleGroup";
import { CopyMessageBox } from "@/components/attendance/CopyMessageBox";
import { SkeletonRow } from "@/components/ui/Skeleton";
import { useMessageTemplate } from "@/lib/useMessageTemplate";
import { useAuth } from "@/lib/auth-context";
import { attendanceMarkedVars, renderTemplate } from "@/lib/messageTemplates";
import type { AttendanceStatus, Lecture, RosterEntry } from "@/lib/types";
import { formatDate as fmtDate, isFacultyWindowExpired } from "@/lib/format";

import { haptic } from "@/lib/haptics";
import { clearQuickActionQuery } from "@/lib/urlClean";
import { FaceVerifyModal } from "@/components/face/FaceVerifyModal";
import { PinEntryModal } from "@/components/attendance/PinEntryModal";
import type { InstituteGeofence } from "@/lib/types";

function getDistanceM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371e3;
  const φ1 = (lat1 * Math.PI) / 180;
  const φ2 = (lat2 * Math.PI) / 180;
  const Δφ = ((lat2 - lat1) * Math.PI) / 180;
  const Δλ = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(Δφ / 2) * Math.sin(Δφ / 2) + Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function fmtTime(d: string) {
  return new Date(d).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
}

interface Props {
  lecture: Lecture | null;
  onClose: () => void;
  onMarked: () => void;
}

export function MarkAttendanceModal({ lecture, onClose, onMarked }: Props) {
  const { user } = useAuth();
  const isFaculty = user?.role === "FACULTY";
  const windowHours = user?.institute?.facultyUpdateWindowHours ?? 48;
  const isExpired = isFaculty && lecture ? isFacultyWindowExpired(lecture.date, lecture.endTime, windowHours) : false;

  const [roster, setRoster] = useState<RosterEntry[] | null>(null);
  const [statuses, setStatuses] = useState<Record<string, AttendanceStatus>>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [search, setSearch] = useState("");
  const [fullyMarkedRoster, setFullyMarkedRoster] = useState<RosterEntry[] | null>(null);

  const template = useMessageTemplate(fullyMarkedRoster ? "ATTENDANCE_MARKED" : null);

  // Face verification gate (only for faculty, only when SuperAdmin enabled the
  // module and the institute turned it on). Everything below is inert otherwise.
  const faceModuleOn = !!user?.institute?.activeModules.includes("FACE_ATTENDANCE");
  const [faceRequired, setFaceRequired] = useState(false);
  const [faceEnrolled, setFaceEnrolled] = useState(true);
  const [faceBlocked, setFaceBlocked] = useState(false);
  const [selfEnrollAllowed, setSelfEnrollAllowed] = useState(false);
  const [faceNote, setFaceNote] = useState<string | null>(null);
  const [requireLiveness, setRequireLiveness] = useState(true);
  const [faceToken, setFaceToken] = useState<string | null>(null);
  const [showVerify, setShowVerify] = useState(false);

  // PIN verification
  const [pinRequired, setPinRequired] = useState(false);
  const [hasPin, setHasPin] = useState(false);
  const [pinToken, setPinToken] = useState<string | null>(null);
  const [showPinModal, setShowPinModal] = useState(false);

  // Geofencing
  const [geofenceRequired, setGeofenceRequired] = useState(false);
  const [geoOutOfZone, setGeoOutOfZone] = useState<boolean | null>(null);
  const [geoCoords, setGeoCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [geofenceReason, setGeofenceReason] = useState("");

  useEffect(() => {
    setFaceToken(null);
    setFaceNote(null);
    setPinToken(null);
    setGeoOutOfZone(null);
    setGeoCoords(null);
    setGeofenceReason("");
    if (!isFaculty || !faceModuleOn || !lecture) {
      setFaceRequired(false);
      setPinRequired(false);
      setGeofenceRequired(false);
      return;
    }
    apiFetch<{ required: boolean; pinRequired?: boolean; hasPin?: boolean; geofenceRequired?: boolean; requireLiveness: boolean; enrolled: boolean; blockUnenrolled: boolean; selfEnrollAllowed: boolean }>("/face/me")
      .then((r) => {
        setFaceRequired(r.required);
        setPinRequired(!!r.pinRequired);
        setHasPin(!!r.hasPin);
        setGeofenceRequired(!!r.geofenceRequired);
        setRequireLiveness(r.requireLiveness);
        setFaceEnrolled(r.enrolled);
        setFaceBlocked(r.required && !r.enrolled && r.blockUnenrolled);
        setSelfEnrollAllowed(r.selfEnrollAllowed);
      })
      .catch(() => {
        setFaceRequired(false);
        setPinRequired(false);
        setGeofenceRequired(false);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lecture?.id, isFaculty, faceModuleOn]);

  useEffect(() => {
    if (!isFaculty || !faceModuleOn || !geofenceRequired || !lecture || isExpired || lecture.cancelled) {
      setGeoOutOfZone(null);
      return;
    }

    async function checkGeofence() {
      const room = lecture?.room;
      let zones: Array<{ lat: number; lng: number; radiusM: number }> = [];

      if (room?.geoEnabled && room.geoLat != null && room.geoLng != null) {
        zones = [{ lat: room.geoLat, lng: room.geoLng, radiusM: room.geoRadiusM ?? 200 }];
      } else {
        try {
          const list = await apiFetch<InstituteGeofence[]>("/attendance/geofences");
          zones = (list || []).filter((z) => z.isActive).map((z) => ({ lat: z.lat, lng: z.lng, radiusM: z.radiusM }));
        } catch {
          zones = [];
        }
      }

      if (zones.length === 0) {
        setGeoOutOfZone(false);
        return;
      }

      if (!navigator.geolocation) {
        setGeoOutOfZone(true);
        return;
      }

      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const userLat = pos.coords.latitude;
          const userLng = pos.coords.longitude;
          setGeoCoords({ lat: userLat, lng: userLng });
          const inside = zones.some((z) => getDistanceM(userLat, userLng, z.lat, z.lng) <= z.radiusM);
          setGeoOutOfZone(!inside);
        },
        () => {
          setGeoCoords(null);
          setGeoOutOfZone(true);
        },
        { enableHighAccuracy: true, timeout: 8000 }
      );
    }

    checkGeofence();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lecture?.id, isFaculty, faceModuleOn, geofenceRequired]);

  function load(): Promise<RosterEntry[]> {
    if (!lecture) return Promise.resolve([]);
    setLoading(true);
    setError(null);
    return apiFetch<RosterEntry[]>(`/attendance/lectures/${lecture.id}/roster`)
      .then((data) => {
        const seen = new Set<string>();
        const unique = data.filter((r) => {
          if (seen.has(r.student.id)) return false;
          seen.add(r.student.id);
          return true;
        });
        setRoster(unique);
        // If students were scanned at a kiosk, everyone who hasn't scanned is
        // absent until staff say otherwise — defaulting them to present would
        // mark the whole class present on an unedited save.
        const kioskUsed = unique.some((r) => r.method === "KIOSK_FACE");
        setStatuses(
          Object.fromEntries(
            unique.map((r) => [r.student.id, (r.status as AttendanceStatus) || (kioskUsed ? "ABSENT" : "PRESENT")])
          )
        );
        return unique;
      })
      .catch((err) => {
        setError(err instanceof ApiClientError ? err.message : "Could not load the roster.");
        return [];
      })
      .finally(() => setLoading(false));
  }

  useEffect(() => {
    setRoster(null);
    setStatuses({});
    setSearch("");
    setFullyMarkedRoster(null);
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lecture?.id]);

  async function handleSave(faceTok?: string | null, pinTok?: string | null) {
    if (!lecture || !roster) return;
    const token = faceTok !== undefined ? faceTok : faceToken;
    const pin = pinTok !== undefined ? pinTok : pinToken;

    if (faceRequired && faceBlocked) {
      setError("Your face isn't registered yet, and this institute requires it. Ask an administrator to register you" + (selfEnrollAllowed ? ", or register yourself from your Profile page." : "."));
      return;
    }
    if (faceRequired && !token) {
      if (!faceEnrolled) {
        // No registered face and policy allows it: get a logged, admin-flagged pass instead of a camera step.
        try {
          const form = new FormData();
          form.append("lectureId", lecture.id);
          const res = await apiForm<{ faceToken: string }>("/face/verify", form);
          setFaceToken(res.faceToken);
          setFaceNote("Face verification skipped — your face isn't registered. This was reported to your administrator.");
          void handleSave(res.faceToken, pin);
        } catch (e) {
          setError(e instanceof ApiClientError ? e.message : "Could not continue.");
        }
        return;
      }
      setShowVerify(true);
      return;
    }

    if (pinRequired && !pin) {
      setShowPinModal(true);
      return;
    }

    if (geoOutOfZone === true && !geofenceReason.trim()) {
      setError("Please provide a reason for marking attendance outside the permitted zone.");
      return;
    }

    const records = roster.filter((r) => statuses[r.student.id]).map((r) => ({ studentId: r.student.id, status: statuses[r.student.id] }));
    if (records.length === 0) {
      haptic.warning();
      setError("Mark at least one student before saving.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await apiFetch(`/attendance/lectures/${lecture.id}/mark`, {
        method: "POST",
        body: JSON.stringify({
          records,
          geoLat: geoCoords?.lat,
          geoLng: geoCoords?.lng,
          geoOutOfZone: geoOutOfZone === true,
          geofenceReason: geoOutOfZone === true ? geofenceReason.trim() : undefined,
        }),
        headers: {
          ...(token ? { "x-face-token": token } : {}),
          ...(pin ? { "x-pin-token": pin } : {}),
        },
      });
      haptic.success();
      onMarked();
      const fresh = await load();
      if (fresh.length > 0 && fresh.every((r) => r.status !== null)) {
        setFullyMarkedRoster(fresh);
      } else {
        clearQuickActionQuery();
        onClose();
      }
    } catch (err) {
      haptic.warning();
      if (err instanceof ApiClientError && err.code === "FACE_VERIFICATION_REQUIRED") {
        setFaceToken(null);
        setShowVerify(true);
      } else if (err instanceof ApiClientError && err.code === "PIN_VERIFICATION_REQUIRED") {
        setPinToken(null);
        setShowPinModal(true);
      }
      setError(err instanceof ApiClientError ? err.message : "Could not save attendance.");
    } finally {
      setSubmitting(false);
    }
  }

  const markedCount = roster ? roster.filter((r) => statuses[r.student.id]).length : 0;
  const visibleRoster = roster
    ? roster.filter((r) => {
        const q = search.trim().toLowerCase();
        if (!q) return true;
        return r.student.name.toLowerCase().includes(q) || r.student.studentCode.toLowerCase().includes(q);
      })
    : [];

  if (fullyMarkedRoster && lecture) {
    return (
      <Modal
        open={!!lecture}
        onClose={onClose}
        title="Attendance saved"
        description="Everyone's marked. Share the summary with your group, or close this."
        width="md"
        footer={<Button onClick={onClose}>Done</Button>}
      >
        <div className="space-y-4">
          <div className="rounded-xl border border-success/30 bg-success-soft px-3.5 py-2.5 text-sm text-success">
            {fullyMarkedRoster.length} of {fullyMarkedRoster.length} students marked for {lecture.subject.name}.
          </div>
          {template && <CopyMessageBox message={renderTemplate(template, attendanceMarkedVars(lecture, fullyMarkedRoster))} />}
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      open={!!lecture}
      onClose={onClose}
      title={lecture ? `${lecture.subject.name} — ${lecture.batch.name}` : "Mark attendance"}
      description={lecture ? `${fmtDate(lecture.date)} · ${lecture.startTime}–${lecture.endTime} · ${lecture.faculty.fullName}` : undefined}
      width="lg"
      footer={
        isExpired ? (
          <Button onClick={onClose}>Close</Button>
        ) : (
          <div className="flex items-center justify-end gap-3 w-full">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              onClick={() => handleSave()}
              disabled={submitting || loading || (geoOutOfZone === true && !geofenceReason.trim())}
            >
              {submitting ? "Saving…" : "Save attendance"}
            </Button>
          </div>
        )
      }
    >
      {isExpired && (
        <div className="mb-4 rounded-xl border border-warning/30 bg-warning-soft px-3.5 py-2.5 text-sm font-medium text-warning">
          The attendance marking window for this lecture has expired ({windowHours} hours after lecture end). Contact an administrator to record backdated attendance.
        </div>
      )}

      {error && <div className="mb-4 rounded-xl border border-danger/30 bg-danger-soft px-3.5 py-2.5 text-sm text-danger">{error}</div>}

      {loading && (
        <div className="divide-y divide-border rounded-xl border border-border">
          {Array.from({ length: 6 }, (_, i) => (
            <SkeletonRow key={i} lines={2} />
          ))}
        </div>
      )}

      {!loading && roster && roster.length === 0 && (
        <p className="rounded-xl border border-dashed border-border px-3.5 py-6 text-center text-sm text-muted-foreground">
          No students enrolled in this batch on this date.
        </p>
      )}

      {!loading && roster && roster.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex-1">
              <Input
                placeholder="Search students…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <p className="shrink-0 text-xs text-muted-foreground">
              {markedCount} of {roster.length} marked
            </p>
          </div>
          {(faceNote || lecture?.faceVerification) && (
            <div className={`rounded-xl border px-3.5 py-2.5 text-sm ${faceNote?.startsWith("Face verification skipped") || lecture?.faceVerification?.result === "OVERRIDE" ? "border-warning/30 bg-warning-soft text-warning" : "border-success/30 bg-success-soft text-success"}`}>
              {faceNote ??
                (lecture?.faceVerification?.result === "PASSED"
                  ? `Faculty face-verified at ${fmtTime(lecture.faceVerification.at)}${lecture.faceVerification.score ? ` · ${(lecture.faceVerification.score * 100).toFixed(0)}% match` : ""}`
                  : "Faculty face verification was skipped for this lecture (not registered).")}
            </div>
          )}
          {geoOutOfZone === true && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-sm text-foreground space-y-2">
              <div className="flex items-center gap-2 font-medium text-amber-600 dark:text-amber-400">
                <span>📍</span>
                <span>You appear to be outside the classroom location zone.</span>
              </div>
              <p className="text-xs text-muted-foreground">
                An explanation is required to save attendance for this lecture.
              </p>
              <Input
                placeholder="Enter reason (e.g. Held in outdoor lab, temporary classroom change)..."
                value={geofenceReason}
                onChange={(e) => setGeofenceReason(e.target.value)}
                maxLength={300}
                required
              />
            </div>
          )}
          <div className="divide-y divide-border rounded-xl border border-border">
            {visibleRoster.map((r) => (
              <div key={r.student.id} className="flex flex-col gap-2 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-sm font-medium text-foreground">{r.student.name}</p>
                  <p className="text-xs text-muted-foreground">{r.student.studentCode}</p>
                  {r.method === "KIOSK_FACE" && (
                    <p className="text-xs text-primary">
                      Scanned at kiosk{r.markedAt ? ` · ${fmtTime(r.markedAt)}` : ""}{r.faceScore ? ` · ${(r.faceScore * 100).toFixed(0)}% match` : ""}
                    </p>
                  )}
                  {r.method === "FACULTY_FACE" && <p className="text-xs text-primary">Marked with face-verified faculty</p>}
                  {r.method === "AUTO_ABSENT" && <p className="text-xs text-muted-foreground">Auto-marked absent (did not scan)</p>}
                  {r.markedByName && r.markedAt && (
                    <p className="text-xs text-muted-foreground">
                      Marked by {r.markedByName} · {fmtTime(r.markedAt)}
                    </p>
                  )}
                </div>
                <AttendanceToggleGroup
                  value={statuses[r.student.id] ?? null}
                  disabled={isExpired}
                  onChange={(status) => setStatuses((prev) => ({ ...prev, [r.student.id]: status }))}
                />
              </div>
            ))}
            {visibleRoster.length === 0 && (
              <p className="px-3.5 py-6 text-center text-sm text-muted-foreground">No students match &quot;{search}&quot;.</p>
            )}
          </div>
        </div>
      )}
      {lecture && (
        <FaceVerifyModal
          open={showVerify}
          lectureId={lecture.id}
          requireLiveness={requireLiveness}
          onClose={() => setShowVerify(false)}
          onVerified={(t, score) => {
            setFaceToken(t);
            setFaceNote(`Face verified${score ? ` · ${(score * 100).toFixed(0)}% match` : ""}`);
            setShowVerify(false);
            void handleSave(t);
          }}
        />
      )}
      {lecture && (
        <PinEntryModal
          open={showPinModal}
          lectureId={lecture.id}
          hasPin={hasPin}
          onClose={() => setShowPinModal(false)}
          onVerified={(tok) => {
            setPinToken(tok);
            setShowPinModal(false);
            void handleSave(faceToken, tok);
          }}
        />
      )}
    </Modal>
  );
}
