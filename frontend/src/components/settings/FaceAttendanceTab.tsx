"use client";

import { useCallback, useEffect, useState } from "react";
import { apiDownload, apiFetch, ApiClientError } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";
import { Toggle } from "@/components/ui/Toggle";
import { Modal } from "@/components/ui/Modal";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { SkeletonRow } from "@/components/ui/Skeleton";
import { FaceEnrollModal } from "@/components/face/FaceEnrollModal";
import { PendingApprovals } from "@/components/face/PendingApprovals";
import type { InstituteGeofence } from "@/lib/types";

interface FaceConfig {
  facultyVerifyEnabled: boolean;
  studentFaceEnabled: boolean;
  kioskEnabled: boolean;
  requireLiveness: boolean;
  blockUnenrolled: boolean;
  lateAfterMinutes: number;
  autoAbsentEnabled: boolean;
  autoAbsentGraceMinutes: number;
  checkRetentionDays: number;
  facultySelfEnroll: boolean;
  facultyPinEnabled: boolean;
  geofenceEnabled: boolean;
}
interface Person {
  id: string;
  name: string;
  code: string;
  photoUrl: string | null;
  templates: number;
  pending?: boolean;
  pendingEnrollmentId?: string | null;
  stale?: boolean;
}
interface Device {
  id: string;
  name: string;
  mode: "STUDENT" | "FACULTY" | "BOTH";
  isActive: boolean;
  lastSeenAt: string | null;
  paired: boolean;
  hasPin: boolean;
  pairingPending: boolean;
}
interface Check {
  id: string;
  at: string;
  name: string | null;
  result: "PASSED" | "FAILED" | "OVERRIDE";
  score: number | null;
  reason: string | null;
  device: string | null;
}

const errMsg = (e: unknown, fallback: string) => (e instanceof ApiClientError ? e.message : fallback);

// ---------------------------------------------------------------------------
// Section wrapper
// ---------------------------------------------------------------------------
function Section({ icon, title, description, action, children }: {
  icon: React.ReactNode;
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-border bg-card shadow-sm">
      <div className="flex flex-col gap-3 border-b border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
            {icon}
          </div>
          <div>
            <p className="font-semibold text-foreground">{title}</p>
            {description && <p className="text-xs text-muted-foreground">{description}</p>}
          </div>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Toggle row (settings rows inside a section)
// ---------------------------------------------------------------------------
function SettingRow({ title, hint, children, border = true }: {
  title: string;
  hint: React.ReactNode;
  children: React.ReactNode;
  border?: boolean;
}) {
  return (
    <div className={`flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6 ${border ? "border-b border-border last:border-0" : ""}`}>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-foreground">{title}</p>
        <p className="mt-0.5 text-xs text-muted-foreground leading-relaxed">{hint}</p>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Avatar
// ---------------------------------------------------------------------------
function Avatar({ p }: { p: Person }) {
  return p.photoUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={p.photoUrl} alt="" className="h-9 w-9 rounded-full object-cover ring-2 ring-border" />
  ) : (
    <div className="flex h-9 w-9 items-center justify-center rounded-full bg-primary/10 text-sm font-semibold text-primary">
      {p.name.slice(0, 1).toUpperCase()}
    </div>
  );
}

// ---------------------------------------------------------------------------
// SVG Icons
// ---------------------------------------------------------------------------
function IconShield() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>;
}
function IconUsers() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>;
}
function IconMapPin() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>;
}
function IconMonitor() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>;
}
function IconBarChart() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>;
}
function IconActivity() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/></svg>;
}
function IconChevronDown({ open }: { open: boolean }) {
  return (
    <svg
      width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round"
      className={`transition-transform duration-200 ${open ? "rotate-180" : ""}`}
    >
      <polyline points="6 9 12 15 18 9"/>
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Main tab
// ---------------------------------------------------------------------------
export function FaceAttendanceTab() {
  const [config, setConfig] = useState<FaceConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    apiFetch<FaceConfig>("/face/config").then(setConfig).catch((e) => setError(errMsg(e, "Could not load settings.")));
  }, []);
  useEffect(load, [load]);

  async function patch(change: Partial<FaceConfig>) {
    if (!config) return;
    const prev = config;
    setConfig({ ...config, ...change });
    setSaving(true);
    setError(null);
    try {
      setConfig(await apiFetch<FaceConfig>("/face/config", { method: "PUT", body: JSON.stringify(change) }));
    } catch (e) {
      setConfig(prev);
      setError(errMsg(e, "Could not save."));
    } finally {
      setSaving(false);
    }
  }

  if (!config) {
    return (
      <div className="space-y-4">
        {error
          ? <p className="rounded-xl border border-danger/30 bg-danger-soft p-4 text-sm text-danger">{error}</p>
          : <SkeletonRow lines={6} />}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {error && <p className="rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger">{error}</p>}

      {/* ── Verification policies ── */}
      <Section
        icon={<IconShield />}
        title="Verification policies"
        description="Control how faculty identity is confirmed when marking attendance."
      >
        <div className="divide-y divide-border">
          <SettingRow
            title="Faculty face verification"
            hint="Faculty must scan and blink before saving a lecture's attendance. Admins and reception are unaffected."
          >
            <Toggle checked={config.facultyVerifyEnabled} onChange={(v) => patch({ facultyVerifyEnabled: v })} disabled={saving} label="Face verification" />
          </SettingRow>

          <SettingRow
            title="Faculty attendance PIN"
            hint="Faculty must enter their personal 4–8 digit PIN before saving attendance — works independently or alongside face verification."
          >
            <Toggle checked={config.facultyPinEnabled} onChange={(v) => patch({ facultyPinEnabled: v })} disabled={saving} label="PIN verification" />
          </SettingRow>

          <SettingRow
            title="Require location check (geofencing)"
            hint="Faculty marking attendance outside configured classroom zones must submit a reason before saving."
          >
            <Toggle checked={config.geofenceEnabled} onChange={(v) => patch({ geofenceEnabled: v })} disabled={saving} label="Geofencing" />
          </SettingRow>

          <SettingRow
            title="Block unregistered faculty"
            hint="Off: unregistered faculty can still mark attendance (logged). On: they must register their face first."
          >
            <Toggle checked={config.blockUnenrolled} onChange={(v) => patch({ blockUnenrolled: v })} disabled={saving} label="Block unregistered" />
          </SettingRow>

          <SettingRow
            title="Require blink check"
            hint="Asks faculty to blink during face verification to reject a held-up photo."
            border={false}
          >
            <Toggle checked={config.requireLiveness} onChange={(v) => patch({ requireLiveness: v })} disabled={saving} label="Blink check" />
          </SettingRow>
        </div>
      </Section>

      {/* ── Student kiosk attendance ── */}
      <Section
        icon={<IconMonitor />}
        title="Student kiosk attendance"
        description="Students scan their face at a tablet running the kiosk page."
      >
        <div className="divide-y divide-border">
          <SettingRow
            title="Student face attendance"
            hint="Students can be marked present by scanning their face at a kiosk device."
          >
            <Toggle checked={config.studentFaceEnabled} onChange={(v) => patch({ studentFaceEnabled: v })} disabled={saving} label="Student face attendance" />
          </SettingRow>

          <SettingRow
            title="Kiosk mode"
            hint="Allow paired devices to run the kiosk scan page at /kiosk."
          >
            <Toggle checked={config.kioskEnabled} onChange={(v) => patch({ kioskEnabled: v })} disabled={saving} label="Kiosk mode" />
          </SettingRow>

          <SettingRow
            title="Allow faculty self-registration"
            hint="Faculty can register their own face from their Profile page. You are notified each time for review."
          >
            <Toggle checked={config.facultySelfEnroll} onChange={(v) => patch({ facultySelfEnroll: v })} disabled={saving} label="Faculty self-registration" />
          </SettingRow>

          <SettingRow
            title="Auto-mark absent after lecture"
            hint="When a lecture ends, students who never scanned are marked absent — only if at least one student scanned and staff haven't manually saved the roster yet."
          >
            <Toggle checked={config.autoAbsentEnabled} onChange={(v) => patch({ autoAbsentEnabled: v })} disabled={saving || !config.studentFaceEnabled} label="Auto-absent" />
          </SettingRow>

          <SettingRow
            title="Thresholds & retention"
            hint="Tune timing and data-retention settings."
            border={false}
          >
            <div className="flex flex-wrap items-center gap-4">
              <div className="text-right">
                <p className="text-xs text-muted-foreground mb-1">Late after (mins)</p>
                <Input
                  type="number" min="0" max="120"
                  defaultValue={config.lateAfterMinutes}
                  className="w-20 text-center"
                  onBlur={(e) => {
                    const v = Math.round(Number(e.target.value));
                    if (v >= 0 && v <= 120 && v !== config.lateAfterMinutes) patch({ lateAfterMinutes: v });
                  }}
                />
              </div>
              <div className="text-right">
                <p className="text-xs text-muted-foreground mb-1">Grace period (mins)</p>
                <Input
                  type="number" min="0" max="60"
                  defaultValue={config.autoAbsentGraceMinutes}
                  className="w-20 text-center"
                  onBlur={(e) => { const v = Math.round(Number(e.target.value)); if (v >= 0 && v <= 60 && v !== config.autoAbsentGraceMinutes) patch({ autoAbsentGraceMinutes: v }); }}
                />
              </div>
              <div className="text-right">
                <p className="text-xs text-muted-foreground mb-1">Keep logs (days)</p>
                <Input
                  type="number" min="30" max="730"
                  defaultValue={config.checkRetentionDays}
                  className="w-20 text-center"
                  onBlur={(e) => { const v = Math.round(Number(e.target.value)); if (v >= 30 && v <= 730 && v !== config.checkRetentionDays) patch({ checkRetentionDays: v }); }}
                />
              </div>
            </div>
          </SettingRow>
        </div>
      </Section>

      {/* ── Face registration ── */}
      <PendingApprovals />
      <Enrollment />

      {/* ── Location zones ── */}
      <Geofences />

      {/* ── Scan devices ── */}
      <Kiosks />

      {/* ── Analytics ── */}
      <Reports />
      <Checks />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Enrollment
// ---------------------------------------------------------------------------

function Enrollment() {
  const [subject, setSubject] = useState<"STUDENT" | "FACULTY">("FACULTY");
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "yes" | "no">("all");
  const [people, setPeople] = useState<Person[] | null>(null);
  const [enrolling, setEnrolling] = useState<Person | null>(null);
  const [removing, setRemoving] = useState<Person | null>(null);
  const [dataFor, setDataFor] = useState<Person | null>(null);
  const [erasing, setErasing] = useState(false);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pinFor, setPinFor] = useState<Person | null>(null);
  const [pinValue, setPinValue] = useState("");
  const [savingPin, setSavingPin] = useState(false);
  const [pinSuccess, setPinSuccess] = useState<string | null>(null);

  const load = useCallback(() => {
    const params = new URLSearchParams({ subject, enrolled: filter });
    if (q.trim()) params.set("q", q.trim());
    apiFetch<Person[]>(`/face/people?${params}`).then(setPeople).catch((e) => setError(errMsg(e, "Could not load people.")));
  }, [subject, q, filter]);

  async function handleApprove(p: Person) {
    if (!p.pendingEnrollmentId) return;
    setApprovingId(p.id);
    setError(null);
    try {
      await apiFetch(`/face/enrollments/${p.pendingEnrollmentId}/approve`, { method: "POST" });
      load();
    } catch (e) {
      setError(errMsg(e, "Could not approve registration."));
    } finally {
      setApprovingId(null);
    }
  }

  async function handleSavePin() {
    if (!pinFor) return;
    if (!/^\d{4,8}$/.test(pinValue)) {
      setError("PIN must be 4 to 8 digits.");
      return;
    }
    setSavingPin(true);
    setError(null);
    try {
      await apiFetch("/face/attendance-pin", {
        method: "POST",
        body: JSON.stringify({ facultyId: pinFor.id, pin: pinValue }),
      });
      setPinSuccess(`PIN updated for ${pinFor.name}`);
      setTimeout(() => {
        setPinFor(null);
        setPinSuccess(null);
      }, 1200);
    } catch (e) {
      setError(errMsg(e, "Could not set PIN."));
    } finally {
      setSavingPin(false);
    }
  }

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  const enrolled = people?.filter((p) => p.templates > 0).length ?? 0;
  const total = people?.length ?? 0;

  return (
    <Section
      icon={<IconUsers />}
      title="Face registration"
      description="Register faces for identity verification. Only encrypted face signatures are stored — not photos."
      action={
        <div className="flex items-center gap-2">
          {([["STUDENT", "Students"], ["FACULTY", "Faculty"]] as const).map(([s, l]) => (
            <Button key={s} variant={subject === s ? "primary" : "secondary"} onClick={() => setSubject(s)}>
              {l}
            </Button>
          ))}
        </div>
      }
    >
      {/* Filter bar */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex-1 min-w-48">
          <Input placeholder="Search name or code…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select
          className="rounded-xl border border-border bg-card px-3 py-2.5 text-sm text-foreground"
          value={filter}
          onChange={(e) => setFilter(e.target.value as typeof filter)}
        >
          <option value="all">All</option>
          <option value="no">Not registered</option>
          <option value="yes">Registered</option>
        </select>
        {people && (
          <span className="text-xs text-muted-foreground whitespace-nowrap">
            {enrolled} / {total} registered
          </span>
        )}
      </div>

      {error && <p className="mb-3 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}

      <div className="divide-y divide-border rounded-xl border border-border">
        {people === null && <div className="p-4"><SkeletonRow lines={3} /></div>}
        {people?.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">Nobody matches.</p>}
        {people?.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
            <Avatar p={p} />
            <div className="min-w-0 flex-1 basis-40">
              <p className="truncate text-sm font-medium text-foreground">{p.name}</p>
              <p className="truncate text-xs text-muted-foreground">{p.code}</p>
            </div>
            <Badge tone={p.templates > 0 ? "success" : p.pending || p.stale ? "warning" : "neutral"}>
              {p.templates > 0 ? "Registered" : p.pending ? "Awaiting approval" : p.stale ? "Needs re-registration" : "Not registered"}
            </Badge>
            <div className="flex flex-wrap items-center gap-1.5">
              {p.pending && p.pendingEnrollmentId && (
                <Button variant="primary" disabled={approvingId === p.id} onClick={() => handleApprove(p)}>
                  {approvingId === p.id ? "Approving…" : "Approve"}
                </Button>
              )}
              <Button variant="secondary" onClick={() => setEnrolling(p)}>
                {p.templates > 0 ? "Re-register" : "Register"}
              </Button>
              {subject === "FACULTY" && (
                <Button variant="secondary" title="Set attendance PIN" onClick={() => { setPinFor(p); setPinValue(""); setError(null); }}>
                  Set PIN
                </Button>
              )}
              {(p.templates > 0 || p.pending) && (
                <Button variant="ghost" onClick={() => setRemoving(p)}>Reset</Button>
              )}
              <Button variant="ghost" onClick={() => setDataFor(p)}>Data</Button>
            </div>
          </div>
        ))}
      </div>

      {/* Data modal */}
      <Modal
        open={!!dataFor}
        onClose={() => setDataFor(null)}
        title={`Face data — ${dataFor?.name ?? ""}`}
        description="Export or erase all stored face data for this person."
        footer={<Button variant="secondary" onClick={() => setDataFor(null)}>Close</Button>}
      >
        <div className="space-y-3">
          <Button
            variant="secondary"
            className="w-full"
            onClick={async () => {
              if (!dataFor) return;
              try {
                await apiDownload(`/face/person/${subject}/${dataFor.id}/export`, `face-data-${dataFor.code}.json`);
              } catch (e) {
                setError(errMsg(e, "Export failed."));
              }
            }}
          >
            Export stored data (JSON)
          </Button>
          <Button variant="destructive" className="w-full" onClick={() => setErasing(true)}>
            Erase all face data…
          </Button>
          <p className="text-xs text-muted-foreground">
            Erasing deletes the face signatures and withdraws consent. Attendance records themselves are kept.
          </p>
        </div>
      </Modal>

      <ConfirmModal
        open={erasing}
        onClose={() => setErasing(false)}
        title="Erase all face data?"
        description={`${dataFor?.name ?? ""}'s face data and consent will be permanently removed. This can't be undone.`}
        confirmLabel="Erase"
        destructive
        onConfirm={async () => {
          if (!dataFor) return;
          await apiFetch(`/face/person/${subject}/${dataFor.id}/data`, { method: "DELETE" });
          setErasing(false);
          setDataFor(null);
          load();
        }}
      />

      <FaceEnrollModal open={!!enrolling} onClose={() => setEnrolling(null)} subject={subject} person={enrolling} onDone={load} />

      <ConfirmModal
        open={!!removing}
        onClose={() => setRemoving(null)}
        title="Reset face registration?"
        description={`This will clear all face signatures and pending registrations for ${removing?.name ?? ""}. They must register again to be verified.`}
        confirmLabel="Reset face"
        destructive
        onConfirm={async () => {
          if (!removing) return;
          await apiFetch(`/face/enroll/${subject}/${removing.id}`, { method: "DELETE" });
          setRemoving(null);
          load();
        }}
      />

      {/* Set faculty PIN modal */}
      <Modal
        open={!!pinFor}
        onClose={() => setPinFor(null)}
        title={`Attendance PIN — ${pinFor?.name ?? ""}`}
        description="Set a 4–8 digit PIN this faculty member will enter when marking attendance."
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" onClick={() => setPinFor(null)} disabled={savingPin}>Cancel</Button>
            <Button onClick={handleSavePin} disabled={savingPin || !/^\d{4,8}$/.test(pinValue)}>
              {savingPin ? "Saving…" : "Save PIN"}
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          {pinSuccess && <p className="rounded-lg border border-success/30 bg-success-soft px-3 py-2 text-sm text-success">{pinSuccess}</p>}
          <Input
            label="Attendance PIN (4–8 digits)"
            type="password"
            inputMode="numeric"
            maxLength={8}
            placeholder="e.g. 1234"
            value={pinValue}
            onChange={(e) => setPinValue(e.target.value.replace(/\D/g, ""))}
            autoFocus
          />
          <p className="text-xs text-muted-foreground">
            The faculty member will be asked to enter this PIN to confirm their identity before saving attendance.
          </p>
        </div>
      </Modal>
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Geofences
// ---------------------------------------------------------------------------

function Geofences() {
  const [geofences, setGeofences] = useState<InstituteGeofence[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("");
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [radiusM, setRadiusM] = useState(200);
  const [locating, setLocating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const load = useCallback(() => {
    apiFetch<InstituteGeofence[]>("/attendance/geofences?includeInactive=true")
      .then(setGeofences)
      .catch((e) => setError(errMsg(e, "Could not load location zones.")));
  }, []);
  useEffect(load, [load]);

  const getCurrentLocation = () => {
    if (!navigator.geolocation) {
      setError("Geolocation is not supported by your browser.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLat(pos.coords.latitude.toFixed(6));
        setLng(pos.coords.longitude.toFixed(6));
        setLocating(false);
      },
      (err) => {
        setError(`Could not get location: ${err.message}`);
        setLocating(false);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleCreate = async () => {
    const latNum = parseFloat(lat);
    const lngNum = parseFloat(lng);
    if (!label.trim()) { setError("Please enter a zone name."); return; }
    if (isNaN(latNum) || isNaN(lngNum)) { setError("Please provide valid coordinates."); return; }
    if (radiusM < 50 || radiusM > 5000) { setError("Radius must be 50–5000 metres."); return; }

    setSaving(true);
    setError(null);
    try {
      await apiFetch("/attendance/geofences", {
        method: "POST",
        body: JSON.stringify({ label: label.trim(), lat: latNum, lng: lngNum, radiusM }),
      });
      setAdding(false);
      setLabel(""); setLat(""); setLng(""); setRadiusM(200);
      load();
    } catch (e) {
      setError(errMsg(e, "Could not create zone."));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await apiFetch(`/attendance/geofences/${id}`, { method: "DELETE" });
      load();
    } catch (e) {
      setError(errMsg(e, "Could not delete zone."));
    } finally {
      setDeletingId(null);
    }
  };

  const handleToggle = async (geo: InstituteGeofence) => {
    try {
      await apiFetch(`/attendance/geofences/${geo.id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive: !geo.isActive }),
      });
      load();
    } catch (e) {
      setError(errMsg(e, "Could not update zone."));
    }
  };

  const activeCount = geofences?.filter((g) => g.isActive).length ?? 0;

  return (
    <Section
      icon={<IconMapPin />}
      title="Location zones"
      description="Authorised areas where faculty can mark attendance without providing a reason."
      action={
        <Button onClick={() => { setAdding(true); setError(null); }}>
          Add zone
        </Button>
      }
    >
      {error && <p className="mb-3 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}

      {geofences !== null && geofences.length > 0 && (
        <p className="mb-3 text-xs text-muted-foreground">
          {activeCount} of {geofences.length} zone{geofences.length !== 1 ? "s" : ""} active
        </p>
      )}

      <div className="divide-y divide-border rounded-xl border border-border">
        {geofences === null && <div className="p-4"><SkeletonRow lines={3} /></div>}
        {geofences?.length === 0 && (
          <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <IconMapPin />
            </div>
            <p className="text-sm font-medium text-foreground">No location zones yet</p>
            <p className="text-xs text-muted-foreground">Add your institute campus or classroom coordinates.</p>
          </div>
        )}
        {geofences?.map((g) => (
          <div key={g.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <p className="text-sm font-medium text-foreground">{g.label}</p>
                <Badge tone={g.isActive ? "success" : "neutral"}>{g.isActive ? "Active" : "Inactive"}</Badge>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {g.lat.toFixed(5)}, {g.lng.toFixed(5)} · <span className="font-medium text-foreground">{g.radiusM} m</span> radius
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button variant="ghost" className="px-3 py-1.5 text-xs" onClick={() => handleToggle(g)}>
                {g.isActive ? "Deactivate" : "Activate"}
              </Button>
              <Button
                variant="ghost"
                className="px-3 py-1.5 text-xs text-danger hover:bg-danger-soft hover:text-danger"
                disabled={deletingId === g.id}
                onClick={() => handleDelete(g.id)}
              >
                {deletingId === g.id ? "Deleting…" : "Delete"}
              </Button>
            </div>
          </div>
        ))}
      </div>

      <Modal
        open={adding}
        onClose={() => setAdding(false)}
        title="Add location zone"
        description="Define an authorised area for attendance marking."
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" onClick={() => setAdding(false)} disabled={saving}>Cancel</Button>
            <Button onClick={handleCreate} disabled={saving || !label.trim() || !lat || !lng}>
              {saving ? "Saving…" : "Save zone"}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <Input
            label="Zone name"
            placeholder="e.g. Main Campus, Physics Block"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />

          <div className="rounded-xl border border-border bg-secondary/30 p-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-sm font-medium text-foreground">Coordinates</p>
                <p className="text-xs text-muted-foreground">Latitude and longitude of the zone centre</p>
              </div>
              <Button variant="secondary" className="px-3 py-1.5 text-xs shrink-0" onClick={getCurrentLocation} disabled={locating}>
                {locating ? "Locating…" : "📍 Use my location"}
              </Button>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <Input label="Latitude" type="number" step="any" placeholder="e.g. 19.0760" value={lat} onChange={(e) => setLat(e.target.value)} />
              <Input label="Longitude" type="number" step="any" placeholder="e.g. 72.8777" value={lng} onChange={(e) => setLng(e.target.value)} />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-sm font-medium text-foreground">Radius (metres)</label>
              <span className="text-xs font-semibold text-primary">{radiusM} m</span>
            </div>
            <Input
              type="number" min={50} max={5000} step={10}
              value={radiusM}
              onChange={(e) => setRadiusM(Math.max(50, Math.min(5000, Number(e.target.value) || 200)))}
            />
            <p className="mt-1 text-xs text-muted-foreground">Allowed distance from centre (50–5000 m, default 200 m).</p>
          </div>
        </div>
      </Modal>
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Kiosks
// ---------------------------------------------------------------------------

function Kiosks() {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [mode, setMode] = useState<Device["mode"]>("STUDENT");
  const [pin, setPin] = useState("");
  const [pinFor, setPinFor] = useState<Device | null>(null);
  const [newPin, setNewPin] = useState("");
  const [code, setCode] = useState<{ name: string; code: string } | null>(null);
  const [removing, setRemoving] = useState<Device | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    apiFetch<Device[]>("/face/devices").then(setDevices).catch((e) => setError(errMsg(e, "Could not load devices.")));
  }, []);
  useEffect(load, [load]);

  async function create() {
    setError(null);
    try {
      const d = await apiFetch<Device & { pairingCode: string }>("/face/devices", { method: "POST", body: JSON.stringify({ name, mode, pin }) });
      setAdding(false);
      setName(""); setPin("");
      setCode({ name: d.name, code: d.pairingCode });
      load();
    } catch (e) {
      setError(errMsg(e, "Could not add the device."));
    }
  }

  async function repair(d: Device) {
    const r = await apiFetch<{ pairingCode: string }>(`/face/devices/${d.id}/pairing-code`, { method: "POST" });
    setCode({ name: d.name, code: r.pairingCode });
    load();
  }

  const pairedCount = devices?.filter((d) => d.paired && d.isActive).length ?? 0;

  return (
    <Section
      icon={<IconMonitor />}
      title="Scan devices"
      description="A tablet or PC at the entrance runs the kiosk scan page. Open /kiosk on it and enter a pairing code."
      action={<Button onClick={() => setAdding(true)}>Add device</Button>}
    >
      {error && <p className="mb-3 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}

      {devices !== null && devices.length > 0 && (
        <p className="mb-3 text-xs text-muted-foreground">{pairedCount} of {devices.length} device{devices.length !== 1 ? "s" : ""} active & paired</p>
      )}

      <div className="divide-y divide-border rounded-xl border border-border">
        {devices === null && <div className="p-4"><SkeletonRow lines={2} /></div>}
        {devices?.length === 0 && (
          <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground"><IconMonitor /></div>
            <p className="text-sm font-medium text-foreground">No scan devices yet</p>
            <p className="text-xs text-muted-foreground">Add a tablet or PC to run the kiosk scan page.</p>
          </div>
        )}
        {devices?.map((d) => (
          <div key={d.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <p className="text-sm font-medium text-foreground">{d.name}</p>
                {!d.hasPin && <Badge tone="warning">No PIN</Badge>}
                <Badge tone={!d.isActive ? "danger" : d.paired ? "success" : "warning"}>
                  {!d.isActive ? "Disabled" : d.paired ? "Paired" : d.pairingPending ? "Waiting to pair" : "Code expired"}
                </Badge>
              </div>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {d.mode === "BOTH" ? "Students & faculty" : d.mode === "STUDENT" ? "Students" : "Faculty"}
                {d.lastSeenAt ? ` · Last seen ${new Date(d.lastSeenAt).toLocaleString("en-IN")}` : " · Never connected"}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button variant="secondary" onClick={() => repair(d)}>New pairing code</Button>
              <Button variant="ghost" onClick={() => { setPinFor(d); setNewPin(""); }}>
                {d.hasPin ? "Change PIN" : "Set PIN"}
              </Button>
              <Button
                variant="ghost"
                onClick={async () => {
                  await apiFetch(`/face/devices/${d.id}`, { method: "PATCH", body: JSON.stringify({ isActive: !d.isActive }) });
                  load();
                }}
              >
                {d.isActive ? "Disable" : "Enable"}
              </Button>
              <Button variant="ghost" onClick={() => setRemoving(d)}>Remove</Button>
            </div>
          </div>
        ))}
      </div>

      {/* Add device */}
      <Modal
        open={adding}
        onClose={() => setAdding(false)}
        title="Add scan device"
        description="Register a new tablet or PC to run the kiosk."
        footer={
          <>
            <Button variant="secondary" onClick={() => setAdding(false)}>Cancel</Button>
            <Button onClick={create} disabled={!name.trim() || !/^\d{4,8}$/.test(pin)}>Create</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input label="Device name" placeholder="e.g. Front desk tablet" value={name} onChange={(e) => setName(e.target.value)} />
          <div>
            <label className="mb-1 block text-sm font-medium text-foreground">Who scans here</label>
            <select
              className="w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm text-foreground"
              value={mode}
              onChange={(e) => setMode(e.target.value as Device["mode"])}
            >
              <option value="STUDENT">Students only</option>
              <option value="FACULTY">Faculty only</option>
              <option value="BOTH">Students and faculty</option>
            </select>
          </div>
          <Input
            label="Device PIN (4–8 digits)"
            type="password"
            inputMode="numeric"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))}
          />
          <p className="text-xs text-muted-foreground">The device PIN locks the kiosk settings so students can&apos;t unregister or reconfigure the device.</p>
        </div>
      </Modal>

      {/* Change device PIN */}
      <Modal
        open={!!pinFor}
        onClose={() => { setPinFor(null); setNewPin(""); }}
        title={`Change PIN — ${pinFor?.name ?? ""}`}
        width="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => { setPinFor(null); setNewPin(""); }}>Cancel</Button>
            <Button
              disabled={!/^\d{4,8}$/.test(newPin)}
              onClick={async () => {
                if (!pinFor) return;
                await apiFetch(`/face/devices/${pinFor.id}`, { method: "PATCH", body: JSON.stringify({ pin: newPin }) });
                setPinFor(null);
                setNewPin("");
                load();
              }}
            >
              Save PIN
            </Button>
          </>
        }
      >
        <Input label="New PIN (4–8 digits)" type="password" inputMode="numeric" value={newPin} onChange={(e) => setNewPin(e.target.value.replace(/\D/g, "").slice(0, 8))} />
      </Modal>

      {/* Pairing code */}
      <Modal
        open={!!code}
        onClose={() => setCode(null)}
        title={`Pairing code — ${code?.name ?? ""}`}
        description="Enter this on the device at /kiosk within 15 minutes. It is shown only once."
        footer={<Button onClick={() => setCode(null)}>Done</Button>}
      >
        <p className="rounded-xl bg-secondary py-6 text-center font-mono text-4xl font-bold tracking-[0.3em] text-foreground select-all">
          {code?.code}
        </p>
        <p className="mt-2 text-center text-xs text-muted-foreground">Tap to select · Code expires in 15 minutes</p>
      </Modal>

      {/* Remove device */}
      <ConfirmModal
        open={!!removing}
        onClose={() => setRemoving(null)}
        title="Remove device?"
        description={`"${removing?.name ?? ""}" will be signed out and unable to scan until paired again.`}
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          if (!removing) return;
          await apiFetch(`/face/devices/${removing.id}`, { method: "DELETE" });
          setRemoving(null);
          load();
        }}
      />
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Verification activity log (collapsible)
// ---------------------------------------------------------------------------

function Checks() {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Check[] | null>(null);
  useEffect(() => {
    if (open && !rows) apiFetch<Check[]>("/face/checks").then(setRows).catch(() => setRows([]));
  }, [open, rows]);

  return (
    <Section icon={<IconActivity />} title="Verification activity">
      <button
        className="flex w-full items-center justify-between gap-2 text-sm font-medium text-foreground"
        onClick={() => setOpen(!open)}
      >
        <span className="text-muted-foreground">{open ? "Hide recent checks" : "Show recent verification checks"}</span>
        <IconChevronDown open={open} />
      </button>
      {open && (
        <div className="mt-3 divide-y divide-border rounded-xl border border-border text-sm">
          {rows === null && <div className="p-4"><SkeletonRow lines={3} /></div>}
          {rows?.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">No verification checks yet.</p>}
          {rows?.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5">
              <span className="text-xs text-muted-foreground sm:w-44 shrink-0">{new Date(r.at).toLocaleString("en-IN")}</span>
              <span className="min-w-0 flex-1 truncate font-medium">{r.name ?? "—"}{r.device ? <span className="font-normal text-muted-foreground"> · {r.device}</span> : ""}</span>
              {r.reason && <span className="text-xs text-muted-foreground">{r.reason}</span>}
              {r.score != null && <span className="text-xs text-muted-foreground">{(r.score * 100).toFixed(0)}%</span>}
              <Badge tone={r.result === "PASSED" ? "success" : r.result === "FAILED" ? "danger" : "warning"}>{r.result}</Badge>
            </div>
          ))}
        </div>
      )}
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Analytics report
// ---------------------------------------------------------------------------

interface Report {
  days: number;
  coverage: { students: number; enrolledStudents: number; staleStudents: number; faculty: number; enrolledFaculty: number };
  kiosk: { marks: number; avgScore: number | null; autoAbsent: number; borderlineBelow: number; devices: { id: string; name: string; scans: number; avgScore: number | null; unknown: number }[] };
  borderline: { student: string; code: string; subject: string; score: number | null; at: string; device: string | null }[];
  faculty: { passed: number; failed: number; overridden: number; overrideRate: number; topFailures: { name: string; failures: number }[] };
}

function StatCard({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="rounded-xl border border-border bg-secondary/30 p-3.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="font-display mt-0.5 text-2xl font-bold text-foreground">{value}</p>
      {sub && <p className="mt-0.5 text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

function Reports() {
  const [days, setDays] = useState(30);
  const [r, setR] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setR(null);
    apiFetch<Report>(`/face/report?days=${days}`).then(setR).catch((e) => setError(errMsg(e, "Could not load report.")));
  }, [days]);
  const pct = (v: number | null) => (v == null ? "—" : `${(v * 100).toFixed(0)}%`);

  return (
    <Section
      icon={<IconBarChart />}
      title="Verification analytics"
      description="Performance overview of face attendance across your institute."
      action={
        <select
          className="rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground"
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
        >
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
      }
    >
      {error && <p className="mb-3 text-sm text-danger">{error}</p>}
      {!r && !error && <SkeletonRow lines={3} />}
      {r && (
        <div className="space-y-6">
          {/* Coverage + summary stats */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <StatCard
              label="Students registered"
              value={`${r.coverage.enrolledStudents}/${r.coverage.students}`}
              sub={r.coverage.staleStudents ? `${r.coverage.staleStudents} need re-registration` : undefined}
            />
            <StatCard label="Faculty registered" value={`${r.coverage.enrolledFaculty}/${r.coverage.faculty}`} />
            <StatCard label="Kiosk marks" value={r.kiosk.marks} sub={`avg match ${pct(r.kiosk.avgScore)}`} />
            <StatCard label="Auto-marked absent" value={r.kiosk.autoAbsent} />
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <StatCard label="Faculty checks passed" value={r.faculty.passed} />
            <StatCard label="Faculty checks failed" value={r.faculty.failed} />
            <StatCard label="Verification skipped" value={r.faculty.overridden} sub={`${(r.faculty.overrideRate * 100).toFixed(0)}% of checks`} />
          </div>

          {/* Per device table */}
          <div>
            <p className="mb-2 text-sm font-semibold text-foreground">Per device</p>
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full min-w-[420px] text-left text-sm">
                <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2.5">Device</th>
                    <th className="px-4 py-2.5 text-right">Marks</th>
                    <th className="px-4 py-2.5 text-right">Avg match</th>
                    <th className="px-4 py-2.5 text-right">Unrecognised</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {r.kiosk.devices.map((d) => (
                    <tr key={d.id}>
                      <td className="px-4 py-2.5 font-medium text-foreground">{d.name}</td>
                      <td className="px-4 py-2.5 text-right text-muted-foreground">{d.scans}</td>
                      <td className="px-4 py-2.5 text-right text-muted-foreground">{pct(d.avgScore)}</td>
                      <td className={`px-4 py-2.5 text-right font-medium ${d.unknown >= 20 ? "text-danger" : "text-muted-foreground"}`}>{d.unknown}</td>
                    </tr>
                  ))}
                  {r.kiosk.devices.length === 0 && (
                    <tr><td colSpan={4} className="px-4 py-6 text-center text-sm text-muted-foreground">No devices with data yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Low-confidence matches */}
          <div>
            <p className="text-sm font-semibold text-foreground">Low-confidence matches</p>
            <p className="mb-2 text-xs text-muted-foreground">Kiosk marks scoring below {pct(r.kiosk.borderlineBelow)} — close to the acceptance threshold.</p>
            <div className="divide-y divide-border rounded-xl border border-border text-sm">
              {r.borderline.map((b, i) => (
                <div key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
                  <span className="min-w-0 flex-1 basis-40 truncate font-medium text-foreground">
                    {b.student} <span className="font-normal text-muted-foreground">{b.code}</span>
                  </span>
                  <span className="text-xs text-muted-foreground">{b.subject}{b.device ? ` · ${b.device}` : ""}</span>
                  <span className="text-xs text-muted-foreground">{new Date(b.at).toLocaleString("en-IN")}</span>
                  <Badge tone="warning">{pct(b.score)}</Badge>
                </div>
              ))}
              {r.borderline.length === 0 && <p className="px-4 py-6 text-center text-sm text-muted-foreground">No low-confidence matches in this period.</p>}
            </div>
          </div>

          {/* Top faculty failures */}
          {r.faculty.topFailures.length > 0 && (
            <div>
              <p className="mb-2 text-sm font-semibold text-foreground">Faculty with most failed checks</p>
              <div className="divide-y divide-border rounded-xl border border-border text-sm">
                {r.faculty.topFailures.map((f, i) => (
                  <div key={i} className="flex items-center justify-between px-4 py-2.5">
                    <span className="font-medium text-foreground">{f.name}</span>
                    <Badge tone="danger">{f.failures} failed</Badge>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Section>
  );
}
