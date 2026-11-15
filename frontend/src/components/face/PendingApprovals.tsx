"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch, getToken, ApiClientError } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Badge } from "@/components/ui/Badge";

interface Pending {
  id: string;
  subject: "STUDENT" | "FACULTY";
  name: string;
  code: string | null;
  profilePhotoUrl: string | null;
  hasSnapshot: boolean;
  submittedBy: string;
  selfSubmitted: boolean;
  submittedAt: string;
  canReview: boolean;
}

/** The snapshot endpoint needs the bearer token, which <img src> can't send, so fetch it as a blob. */
function useSnapshot(id: string, enabled: boolean) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let revoked: string | null = null;
    let cancelled = false;
    const token = getToken();
    fetch(`/api/face/enrollments/${id}/snapshot`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
      .then((r) => (r.ok ? r.blob() : null))
      .then((b) => {
        if (!b || cancelled) return;
        revoked = URL.createObjectURL(b);
        setUrl(revoked);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (revoked) URL.revokeObjectURL(revoked);
    };
  }, [id, enabled]);
  return url;
}

function Item({ p, onDone, onError }: { p: Pending; onDone: () => void; onError: (m: string) => void }) {
  const snap = useSnapshot(p.id, p.hasSnapshot);
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");

  async function act(action: "approve" | "reject") {
    setBusy(true);
    try {
      await apiFetch(`/face/enrollments/${p.id}/${action}`, { method: "POST", body: JSON.stringify(action === "reject" ? { reason } : {}) });
      onDone();
    } catch (e) {
      onError(e instanceof ApiClientError ? e.message : "Could not save the decision.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3 p-3.5">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
          {p.name} <span className="text-xs font-normal text-muted-foreground">{p.code ?? (p.subject === "FACULTY" ? "Faculty" : "")}</span>
        </p>
        <Badge tone={p.selfSubmitted ? "warning" : "neutral"}>{p.selfSubmitted ? "Registered by themselves" : `By ${p.submittedBy}`}</Badge>
      </div>
      <div className="flex flex-wrap gap-4">
        <figure className="space-y-1">
          <div className="h-36 w-28 overflow-hidden rounded-lg bg-muted">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {snap ? <img src={snap} alt="Captured face" className="h-full w-full object-cover" /> : <span className="flex h-full items-center justify-center text-xs text-muted-foreground">No photo</span>}
          </div>
          <figcaption className="text-xs text-muted-foreground">Captured now</figcaption>
        </figure>
        <figure className="space-y-1">
          <div className="h-36 w-28 overflow-hidden rounded-lg bg-muted">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {p.profilePhotoUrl ? <img src={p.profilePhotoUrl} alt="Photo on file" className="h-full w-full object-cover" /> : <span className="flex h-full items-center justify-center p-2 text-center text-xs text-muted-foreground">No photo on file</span>}
          </div>
          <figcaption className="text-xs text-muted-foreground">On file</figcaption>
        </figure>
      </div>
      <p className="text-xs text-muted-foreground">Check the capture is really {p.name}. The photo is deleted as soon as you decide.</p>
      {!p.canReview ? (
        <p className="text-xs text-warning">Another administrator has to review this one.</p>
      ) : rejecting ? (
        <div className="flex flex-wrap items-center gap-2">
          <div className="min-w-0 flex-1 basis-48">
            <Input placeholder="Reason (shown to the submitter)" value={reason} onChange={(e) => setReason(e.target.value)} />
          </div>
          <Button variant="secondary" onClick={() => setRejecting(false)} disabled={busy}>Cancel</Button>
          <Button onClick={() => act("reject")} disabled={busy || reason.trim().length < 3}>Reject</Button>
        </div>
      ) : (
        <div className="flex gap-2">
          <Button onClick={() => act("approve")} disabled={busy}>Approve</Button>
          <Button variant="secondary" onClick={() => setRejecting(true)} disabled={busy}>Reject…</Button>
        </div>
      )}
    </div>
  );
}

export function PendingApprovals({ onChanged }: { onChanged?: () => void }) {
  const [rows, setRows] = useState<Pending[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    apiFetch<Pending[]>("/face/enrollments?status=PENDING").then(setRows).catch(() => setRows([]));
  }, []);
  useEffect(load, [load]);

  if (!rows?.length) return null;
  return (
    <section className="rounded-2xl border border-warning/40 bg-card p-4 sm:p-5">
      <h2 className="font-display text-lg font-semibold text-foreground">Pending approvals ({rows.length})</h2>
      <p className="text-sm text-muted-foreground">These faces are not active until an administrator confirms they belong to the right person.</p>
      {error && <p className="mt-3 text-sm text-danger">{error}</p>}
      <div className="mt-4 divide-y divide-border rounded-xl border border-border">
        {rows.map((p) => (
          <Item key={p.id} p={p} onError={setError} onDone={() => { setError(null); load(); onChanged?.(); }} />
        ))}
      </div>
    </section>
  );
}
