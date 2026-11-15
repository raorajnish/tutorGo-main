"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch, ApiClientError } from "@/lib/api";
import { Badge } from "@/components/ui/Badge";
import { SkeletonRow } from "@/components/ui/Skeleton";

interface Row {
  id: string;
  name: string;
  code: string;
  organization: { id: string; name: string };
  features: { facultyVerify: boolean; studentFace: boolean; kiosk: boolean };
  enrolledStudents: number;
  enrolledFaculty: number;
  devices: number;
  activeDevices: number;
  lastDeviceSeen: string | null;
  kioskMarks: number;
  avgScore: number | null;
  verifications: number;
  verificationsFailed: number;
  overrides: number;
  unknown: number;
}
interface Usage {
  days: number;
  institutes: Row[];
  totals: { institutes: number; students: number; faculty: number; devices: number; kioskMarks: number; verifications: number; unknown: number };
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="font-display mt-1 text-2xl font-bold text-foreground">{value}</p>
    </div>
  );
}

export default function FaceUsagePage() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Usage | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    apiFetch<Usage>(`/platform/face-usage?days=${days}`)
      .then(setData)
      .catch((e) => setError(e instanceof ApiClientError ? e.message : "Could not load usage."));
  }, [days]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-bold text-foreground">Face attendance usage</h1>
          <p className="text-sm text-muted-foreground">Institutes with the module enabled.</p>
        </div>
        <select className="rounded-xl border border-border bg-card px-3 py-2.5 text-sm" value={days} onChange={(e) => setDays(Number(e.target.value))}>
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
      </div>

      {error && <p className="text-sm text-danger">{error}</p>}
      {!data && !error && <SkeletonRow lines={4} />}

      {data && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
            <Stat label="Institutes" value={data.totals.institutes} />
            <Stat label="Students registered" value={data.totals.students} />
            <Stat label="Faculty registered" value={data.totals.faculty} />
            <Stat label="Devices" value={data.totals.devices} />
            <Stat label="Kiosk marks" value={data.totals.kioskMarks} />
            <Stat label="Faculty checks" value={data.totals.verifications} />
            <Stat label="Unrecognised scans" value={data.totals.unknown} />
          </div>

          <div className="overflow-x-auto rounded-2xl border border-border bg-card">
            <table className="w-full min-w-[820px] text-left text-sm">
              <thead className="border-b border-border bg-muted/40 text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">Institute</th>
                  <th className="px-4 py-3">Features on</th>
                  <th className="px-4 py-3 text-right">Registered (S / F)</th>
                  <th className="px-4 py-3 text-right">Devices</th>
                  <th className="px-4 py-3 text-right">Kiosk marks</th>
                  <th className="px-4 py-3 text-right">Faculty checks</th>
                  <th className="px-4 py-3 text-right">Unrecognised</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.institutes.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3">
                      <Link href={`/platform/organizations/${r.organization.id}/institutes/${r.id}`} className="font-medium text-foreground hover:underline">
                        {r.name}
                      </Link>
                      <p className="text-xs text-muted-foreground">{r.organization.name}</p>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {r.features.facultyVerify && <Badge tone="success">Faculty</Badge>}
                        {r.features.studentFace && <Badge tone="success">Students</Badge>}
                        {r.features.kiosk && <Badge tone="success">Kiosk</Badge>}
                        {!r.features.facultyVerify && !r.features.studentFace && !r.features.kiosk && <Badge>None yet</Badge>}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      {r.enrolledStudents} / {r.enrolledFaculty}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {r.activeDevices}/{r.devices}
                      {r.lastDeviceSeen && <p className="text-xs text-muted-foreground">seen {new Date(r.lastDeviceSeen).toLocaleDateString("en-IN")}</p>}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {r.kioskMarks}
                      {r.avgScore != null && <p className="text-xs text-muted-foreground">avg {(r.avgScore * 100).toFixed(0)}%</p>}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {r.verifications}
                      {(r.verificationsFailed > 0 || r.overrides > 0) && (
                        <p className="text-xs text-muted-foreground">
                          {r.verificationsFailed} failed · {r.overrides} skipped
                        </p>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right">{r.unknown}</td>
                  </tr>
                ))}
                {data.institutes.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">
                      No institute has Face Attendance enabled yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
