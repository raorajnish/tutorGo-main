"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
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

function Row({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
      <div>
        <p className="text-sm font-medium text-foreground">{title}</p>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      {children}
    </div>
  );
}

function Avatar({ p }: { p: Person }) {
  return p.photoUrl ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={p.photoUrl} alt="" className="h-9 w-9 rounded-full object-cover" />
  ) : (
    <div className="flex h-9 w-9 items-center justify-center rounded-full bg-secondary text-xs font-semibold text-secondary-foreground">
      {p.name.slice(0, 1).toUpperCase()}
    </div>
  );
}

export function FaceAttendanceTab() {
  const [config, setConfig] = useState<FaceConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    apiFetch<FaceConfig>("/face/config").then(setConfig).catch((e) => setError(errMsg(e, "Could not load face settings.")));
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

  if (!config) return <div className="p-4">{error ? <p className="text-sm text-danger">{error}</p> : <SkeletonRow lines={5} />}</div>;

  return (
    <div className="space-y-8">
      {error && <p className="rounded-lg bg-danger-soft p-3 text-sm text-danger">{error}</p>}

      <section className="rounded-2xl border border-border bg-card p-4 sm:p-5">
        <h2 className="font-display text-lg font-semibold text-foreground">Face attendance</h2>
        <p className="text-sm text-muted-foreground">Everything here is optional and off by default. Nothing changes for anyone until a toggle is turned on.</p>
        <div className="mt-2 divide-y divide-border">
          <Row title="Verify faculty before marking attendance" hint="Faculty scan their face (and blink) before they can save a lecture's attendance. Admins and reception are not affected.">
            <Toggle checked={config.facultyVerifyEnabled} onChange={(v) => patch({ facultyVerifyEnabled: v })} disabled={saving} label="Faculty verification" />
          </Row>
          <Row title="Student face attendance" hint="Students can be marked present by scanning their face at a kiosk device.">
            <Toggle checked={config.studentFaceEnabled} onChange={(v) => patch({ studentFaceEnabled: v })} disabled={saving} label="Student face attendance" />
          </Row>
          <Row title="Kiosk mode" hint="Allow paired devices to run the scan page (/kiosk).">
            <Toggle checked={config.kioskEnabled} onChange={(v) => patch({ kioskEnabled: v })} disabled={saving} label="Kiosk mode" />
          </Row>
          <Row title="Require blink check" hint="Asks faculty to blink during verification, to reject a held-up photo.">
            <Toggle checked={config.requireLiveness} onChange={(v) => patch({ requireLiveness: v })} disabled={saving} label="Blink check" />
          </Row>
          <Row title="Block faculty with no registered face" hint="Off: unregistered faculty can still mark attendance (the check is logged). On: they must be registered first.">
            <Toggle checked={config.blockUnenrolled} onChange={(v) => patch({ blockUnenrolled: v })} disabled={saving} label="Block unenrolled faculty" />
          </Row>
          <Row title="Mark late after (minutes)" hint="Kiosk scans after this many minutes from lecture start are marked LATE.">
            <div className="w-24">
              <Input
                type="number"
                min="0"
                max="120"
                defaultValue={config.lateAfterMinutes}
                onBlur={(e) => {
                  const v = Math.round(Number(e.target.value));
                  if (v >= 0 && v <= 120 && v !== config.lateAfterMinutes) patch({ lateAfterMinutes: v });
                }}
              />
            </div>
          </Row>
          <Row title="Mark unscanned students absent after the lecture" hint="When a lecture ends, students who never scanned are marked absent — only if at least one student scanned (so a dead kiosk can't mark a class absent) and staff haven't already saved the roster.">
            <Toggle checked={config.autoAbsentEnabled} onChange={(v) => patch({ autoAbsentEnabled: v })} disabled={saving || !config.studentFaceEnabled} label="Auto-absent" />
          </Row>
          <Row title="Wait this many minutes after the lecture ends" hint="Grace period before unscanned students are marked absent.">
            <div className="w-24">
              <Input type="number" min="0" max="60" defaultValue={config.autoAbsentGraceMinutes} onBlur={(e) => { const v = Math.round(Number(e.target.value)); if (v >= 0 && v <= 60 && v !== config.autoAbsentGraceMinutes) patch({ autoAbsentGraceMinutes: v }); }} />
            </div>
          </Row>
          <Row title="Let faculty register their own face" hint="Faculty can register themselves from their Profile page (once). You're notified each time so you can check it's really them. Off: only admins register faces.">
            <Toggle checked={config.facultySelfEnroll} onChange={(v) => patch({ facultySelfEnroll: v })} disabled={saving} label="Faculty self-registration" />
          </Row>
          <Row title="Keep face-check logs for (days)" hint="Older verification and unrecognised-scan records are deleted automatically. 30–730 days.">
            <div className="w-24">
              <Input type="number" min="30" max="730" defaultValue={config.checkRetentionDays} onBlur={(e) => { const v = Math.round(Number(e.target.value)); if (v >= 30 && v <= 730 && v !== config.checkRetentionDays) patch({ checkRetentionDays: v }); }} />
            </div>
          </Row>
        </div>
      </section>

      <Reports />
      <PendingApprovals />
      <Enrollment />
      <Kiosks />
      <Checks />
    </div>
  );
}

// ---------------------------------------------------------------------------

function Enrollment() {
  const [subject, setSubject] = useState<"STUDENT" | "FACULTY">("STUDENT");
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "yes" | "no">("all");
  const [people, setPeople] = useState<Person[] | null>(null);
  const [enrolling, setEnrolling] = useState<Person | null>(null);
  const [removing, setRemoving] = useState<Person | null>(null);
  const [dataFor, setDataFor] = useState<Person | null>(null);
  const [erasing, setErasing] = useState(false);
  const [approvingId, setApprovingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  useEffect(() => {
    const t = setTimeout(load, 250);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <section className="rounded-2xl border border-border bg-card p-4 sm:p-5">
      <h2 className="font-display text-lg font-semibold text-foreground">Register faces</h2>
      <p className="text-sm text-muted-foreground">One short capture per person. Only encrypted face signatures are stored — not the capture itself.</p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {(["STUDENT", "FACULTY"] as const).map((s) => (
          <Button key={s} variant={subject === s ? "primary" : "secondary"} onClick={() => setSubject(s)}>
            {s === "STUDENT" ? "Students" : "Faculty"}
          </Button>
        ))}
        <div className="min-w-0 basis-full flex-1 sm:basis-48">
          <Input placeholder="Search name or code" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select className="rounded-xl border border-border bg-card px-3 py-2.5 text-sm" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
          <option value="all">All</option>
          <option value="no">Not registered</option>
          <option value="yes">Registered</option>
        </select>
      </div>
      {error && <p className="mt-3 text-sm text-danger">{error}</p>}
      <div className="mt-4 divide-y divide-border rounded-xl border border-border">
        {people === null && <div className="p-4"><SkeletonRow lines={3} /></div>}
        {people?.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">Nobody matches.</p>}
        {people?.map((p) => (
          <div key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-3">
            <Avatar p={p} />
            <div className="min-w-0 flex-1 basis-40">
              <p className="truncate text-sm font-medium text-foreground">{p.name}</p>
              <p className="truncate text-xs text-muted-foreground">{p.code}</p>
            </div>
            <Badge tone={p.templates > 0 ? "success" : p.pending || p.stale ? "warning" : "neutral"}>{p.templates > 0 ? "Registered" : p.pending ? "Awaiting approval" : p.stale ? "Needs re-registration" : "Not registered"}</Badge>
            {p.pending && p.pendingEnrollmentId && (
              <Button
                variant="primary"
                disabled={approvingId === p.id}
                onClick={() => handleApprove(p)}
              >
                {approvingId === p.id ? "Approving…" : "Approve"}
              </Button>
            )}
            <Button variant="secondary" onClick={() => setEnrolling(p)}>
              {p.templates > 0 ? "Re-register" : "Register"}
            </Button>
            {(p.templates > 0 || p.pending) && (
              <Button variant="ghost" onClick={() => setRemoving(p)}>
                Reset
              </Button>
            )}
            <Button variant="ghost" onClick={() => setDataFor(p)}>
              Data
            </Button>
          </div>
        ))}
      </div>

      <Modal
        open={!!dataFor}
        onClose={() => setDataFor(null)}
        title={`Face data — ${dataFor?.name ?? ""}`}
        description="Export what is stored about this person, or erase all of it."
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
            Erasing deletes the face signatures, withdraws recorded consent{subject === "FACULTY" ? ", and deletes their verification history" : ", and removes match scores from attendance"}. Attendance itself is kept.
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
        description={`This will clear all face signatures and pending registrations for ${removing?.name ?? ""}. They will no longer be verified by face until registered again.`}
        confirmLabel="Reset face"
        destructive
        onConfirm={async () => {
          if (!removing) return;
          await apiFetch(`/face/enroll/${subject}/${removing.id}`, { method: "DELETE" });
          setRemoving(null);
          load();
        }}
      />
    </section>
  );
}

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
      setName("");
      setPin("");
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

  return (
    <section className="rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">Scan devices</h2>
          <p className="text-sm text-muted-foreground">
            A tablet or PC at the entrance runs the scan page. Open <Link href="/kiosk" target="_blank" className="font-medium text-accent underline">/kiosk</Link> on it and enter a pairing code.
          </p>
        </div>
        <Button onClick={() => setAdding(true)}>Add device</Button>
      </div>
      {error && <p className="mt-3 text-sm text-danger">{error}</p>}
      <div className="mt-4 divide-y divide-border rounded-xl border border-border">
        {devices === null && <div className="p-4"><SkeletonRow lines={2} /></div>}
        {devices?.length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">No devices yet.</p>}
        {devices?.map((d) => (
          <div key={d.id} className="flex flex-wrap items-center gap-3 px-3.5 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-foreground">{d.name}</p>
              <p className="text-xs text-muted-foreground">
                {d.mode === "BOTH" ? "Students & faculty" : d.mode === "STUDENT" ? "Students" : "Faculty"} ·{" "}
                {d.lastSeenAt ? `last seen ${new Date(d.lastSeenAt).toLocaleString("en-IN")}` : "never connected"}
              </p>
            </div>
            {!d.hasPin && <Badge tone="warning">No PIN</Badge>}
            <Badge tone={!d.isActive ? "danger" : d.paired ? "success" : "warning"}>{!d.isActive ? "Disabled" : d.paired ? "Paired" : d.pairingPending ? "Waiting for pairing" : "Code expired"}</Badge>
            <Button variant="secondary" onClick={() => repair(d)}>New pairing code</Button>
            <Button variant="ghost" onClick={() => setPinFor(d)}>{d.hasPin ? "Change PIN" : "Set PIN"}</Button>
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
        ))}
      </div>

      <Modal
        open={adding}
        onClose={() => setAdding(false)}
        title="Add scan device"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAdding(false)}>Cancel</Button>
            <Button onClick={create} disabled={!name.trim() || !/^\d{4,8}$/.test(pin)}>Create</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input label="Device name" placeholder="Front desk tablet" value={name} onChange={(e) => setName(e.target.value)} />
          <label className="block text-sm font-medium text-foreground">
            Who scans here
            <select className="mt-1 w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm" value={mode} onChange={(e) => setMode(e.target.value as Device["mode"])}>
              <option value="STUDENT">Students</option>
              <option value="FACULTY">Faculty</option>
              <option value="BOTH">Students and faculty</option>
            </select>
          </label>
          <Input
            label="Device PIN (4–8 digits)"
            type="password"
            inputMode="numeric"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 8))}
          />
          <p className="text-xs text-muted-foreground">Needed on the device to open its settings or unpair it, so students can&apos;t sign it out.</p>
        </div>
      </Modal>

      <Modal
        open={!!pinFor}
        onClose={() => { setPinFor(null); setNewPin(""); }}
        title={`Set PIN — ${pinFor?.name ?? ""}`}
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

      <Modal open={!!code} onClose={() => setCode(null)} title={`Pairing code — ${code?.name ?? ""}`} description="Enter this on the device at /kiosk within 15 minutes. It is shown only once." footer={<Button onClick={() => setCode(null)}>Done</Button>}>
        <p className="rounded-xl bg-secondary py-6 text-center font-mono text-3xl font-bold tracking-[0.3em] text-foreground">{code?.code}</p>
      </Modal>

      <ConfirmModal
        open={!!removing}
        onClose={() => setRemoving(null)}
        title="Remove device?"
        description="The device is signed out and can't scan until paired again."
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          if (!removing) return;
          await apiFetch(`/face/devices/${removing.id}`, { method: "DELETE" });
          setRemoving(null);
          load();
        }}
      />
    </section>
  );
}

// ---------------------------------------------------------------------------

function Checks() {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Check[] | null>(null);
  useEffect(() => {
    if (open && !rows) apiFetch<Check[]>("/face/checks").then(setRows).catch(() => setRows([]));
  }, [open, rows]);
  return (
    <section className="rounded-2xl border border-border bg-card p-4 sm:p-5">
      <button className="flex w-full items-center justify-between text-left" onClick={() => setOpen(!open)}>
        <span className="font-display text-lg font-semibold text-foreground">Recent face checks</span>
        <span className="text-sm text-muted-foreground">{open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <div className="mt-3 divide-y divide-border rounded-xl border border-border text-sm">
          {rows === null && <div className="p-4"><SkeletonRow lines={3} /></div>}
          {rows?.length === 0 && <p className="p-6 text-center text-muted-foreground">No checks yet.</p>}
          {rows?.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-3 px-3.5 py-2.5">
              <span className="text-xs text-muted-foreground sm:w-40">{new Date(r.at).toLocaleString("en-IN")}</span>
              <span className="min-w-0 flex-1 truncate">{r.name ?? "—"}{r.device ? ` · ${r.device}` : ""}</span>
              <span className="text-xs text-muted-foreground">{r.reason ?? ""}</span>
              {r.score != null && <span className="text-xs text-muted-foreground">{r.score.toFixed(2)}</span>}
              <Badge tone={r.result === "PASSED" ? "success" : r.result === "FAILED" ? "danger" : "warning"}>{r.result}</Badge>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------

interface Report {
  days: number;
  coverage: { students: number; enrolledStudents: number; staleStudents: number; faculty: number; enrolledFaculty: number };
  kiosk: { marks: number; avgScore: number | null; autoAbsent: number; borderlineBelow: number; devices: { id: string; name: string; scans: number; avgScore: number | null; unknown: number }[] };
  borderline: { student: string; code: string; subject: string; score: number | null; at: string; device: string | null }[];
  faculty: { passed: number; failed: number; overridden: number; overrideRate: number; topFailures: { name: string; failures: number }[] };
}

function Stat({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="rounded-xl border border-border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="font-display mt-0.5 text-xl font-bold text-foreground">{value}</p>
      {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}

function Reports() {
  const [days, setDays] = useState(30);
  const [r, setR] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setR(null);
    apiFetch<Report>(`/face/report?days=${days}`).then(setR).catch((e) => setError(errMsg(e, "Could not load the report.")));
  }, [days]);
  const pct = (v: number | null) => (v == null ? "—" : `${(v * 100).toFixed(0)}%`);

  return (
    <section className="rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">Report</h2>
          <p className="text-sm text-muted-foreground">How face attendance is performing.</p>
        </div>
        <select className="rounded-xl border border-border bg-card px-3 py-2.5 text-sm" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
      </div>
      {error && <p className="mt-3 text-sm text-danger">{error}</p>}
      {!r && !error && <div className="mt-4"><SkeletonRow lines={3} /></div>}
      {r && (
        <div className="mt-4 space-y-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Students registered" value={`${r.coverage.enrolledStudents}/${r.coverage.students}`} sub={r.coverage.staleStudents ? `${r.coverage.staleStudents} need re-registration` : undefined} />
            <Stat label="Faculty registered" value={`${r.coverage.enrolledFaculty}/${r.coverage.faculty}`} />
            <Stat label="Kiosk marks" value={r.kiosk.marks} sub={`avg match ${pct(r.kiosk.avgScore)}`} />
            <Stat label="Auto-marked absent" value={r.kiosk.autoAbsent} />
            <Stat label="Faculty checks passed" value={r.faculty.passed} />
            <Stat label="Faculty checks failed" value={r.faculty.failed} />
            <Stat label="Verification skipped" value={r.faculty.overridden} sub={`${(r.faculty.overrideRate * 100).toFixed(0)}% of checks`} />
          </div>

          <div>
            <p className="mb-2 text-sm font-medium text-foreground">Per device</p>
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full min-w-[420px] text-left text-sm">
                <thead className="bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                  <tr><th className="px-3 py-2">Device</th><th className="px-3 py-2 text-right">Marks</th><th className="px-3 py-2 text-right">Avg match</th><th className="px-3 py-2 text-right">Unrecognised</th></tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {r.kiosk.devices.map((d) => (
                    <tr key={d.id}><td className="px-3 py-2">{d.name}</td><td className="px-3 py-2 text-right">{d.scans}</td><td className="px-3 py-2 text-right">{pct(d.avgScore)}</td><td className={`px-3 py-2 text-right ${d.unknown >= 20 ? "font-semibold text-danger" : ""}`}>{d.unknown}</td></tr>
                  ))}
                  {r.kiosk.devices.length === 0 && <tr><td colSpan={4} className="px-3 py-4 text-center text-muted-foreground">No devices.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>

          <div>
            <p className="text-sm font-medium text-foreground">Low-confidence matches</p>
            <p className="mb-2 text-xs text-muted-foreground">Kiosk marks scoring below {pct(r.kiosk.borderlineBelow)} — close to the acceptance line, so worth a glance.</p>
            <div className="divide-y divide-border rounded-xl border border-border text-sm">
              {r.borderline.map((b, i) => (
                <div key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                  <span className="min-w-0 flex-1 basis-40 truncate font-medium">{b.student} <span className="font-normal text-muted-foreground">{b.code}</span></span>
                  <span className="text-xs text-muted-foreground">{b.subject}{b.device ? ` · ${b.device}` : ""}</span>
                  <span className="text-xs text-muted-foreground">{new Date(b.at).toLocaleString("en-IN")}</span>
                  <Badge tone="warning">{pct(b.score)}</Badge>
                </div>
              ))}
              {r.borderline.length === 0 && <p className="px-3 py-4 text-center text-muted-foreground">None in this period.</p>}
            </div>
          </div>

          {r.faculty.topFailures.length > 0 && (
            <div>
              <p className="mb-2 text-sm font-medium text-foreground">Faculty with most failed checks</p>
              <div className="divide-y divide-border rounded-xl border border-border text-sm">
                {r.faculty.topFailures.map((f, i) => (
                  <div key={i} className="flex items-center justify-between px-3 py-2"><span>{f.name}</span><Badge tone="danger">{f.failures}</Badge></div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
