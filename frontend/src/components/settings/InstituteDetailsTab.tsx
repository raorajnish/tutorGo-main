"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useAuth } from "@/lib/auth-context";
import { apiFetch, ApiClientError } from "@/lib/api";
import { Input } from "@/components/ui/Input";
import { Dropdown } from "@/components/ui/Dropdown";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import type { InstituteProfile } from "@/lib/types";
import { INDIAN_STATE_OPTIONS } from "@/lib/indianStates";

export function InstituteDetailsTab() {
  const { refresh } = useAuth();
  const [profile, setProfile] = useState<InstituteProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [website, setWebsite] = useState("");
  const [registrationNo, setRegistrationNo] = useState("");
  const [footerNote, setFooterNote] = useState("");
  const [facultyUpdateWindowHours, setFacultyUpdateWindowHours] = useState(48);
  const [logo, setLogo] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<InstituteProfile>("/org")
      .then((p) => {
        setProfile(p);
        setName(p.name);
        setEmail(p.email ?? "");
        setPhone(p.phone ?? "");
        setAddress(p.address ?? "");
        setCity(p.city ?? "");
        setState(p.state ?? "");
        setWebsite(p.website ?? "");
        setRegistrationNo(p.registrationNo ?? "");
        setFooterNote(p.receiptFooterNote ?? "");
        setFacultyUpdateWindowHours(p.facultyUpdateWindowHours ?? 48);
        setLogo(p.logoDataUrl);
      })
      .catch(() => setError("Could not load institute details."));
  }, []);

  /** Downscale to <=320px and re-encode so the stored data URL stays well
   * under the API's 100kb JSON limit; PNG keeps transparency, falls back to
   * JPEG/WebP when a PNG is still too large. */
  async function handleLogoFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    try {
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 320 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const candidates = [canvas.toDataURL("image/png"), canvas.toDataURL("image/webp", 0.85), canvas.toDataURL("image/jpeg", 0.85)];
      const fit = candidates.find((c) => c.length <= 85_000 && /^data:image\/(png|webp|jpeg)/.test(c));
      if (!fit) throw new Error("too large");
      setLogo(fit);
      setSaved(false);
    } catch {
      setError("Could not use that image. Try a simpler PNG or JPEG logo.");
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      await apiFetch("/org", {
        method: "PATCH",
        body: JSON.stringify({
          name,
          email: email || undefined,
          phone: phone || undefined,
          address: address || undefined,
          city: city || undefined,
          state: state || undefined,
          website: website || null,
          registrationNo: registrationNo || null,
          receiptFooterNote: footerNote || null,
          facultyUpdateWindowHours: Number(facultyUpdateWindowHours) || 48,
          logoDataUrl: logo,
        }),
      });
      await refresh().catch(() => {});
      setSaved(true);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not save changes.");
    } finally {
      setSaving(false);
    }
  }



  if (!profile) {
    return error ? (
      <div className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</div>
    ) : (
      <p className="text-sm text-muted-foreground">Loading…</p>
    );
  }

  return (
    <div className="w-full space-y-6">
      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="flex items-center gap-2">
          <Badge tone="primary">{profile.code}</Badge>
          <Badge tone={profile.isActive ? "success" : "danger"}>{profile.isActive ? "Active" : "Inactive"}</Badge>
          {profile.planName && <Badge tone="accent">{profile.planName} plan</Badge>}
        </div>

        <div className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-(--shadow-card)">
          <p className="text-sm font-semibold text-foreground">Institute profile</p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Input label="Institute name" required value={name} onChange={(e) => setName(e.target.value)} />
            <Input label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <Input label="Phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
            <Input label="City" value={city} onChange={(e) => setCity(e.target.value)} />
            <Dropdown label="State" value={state} onChange={setState} options={INDIAN_STATE_OPTIONS} placeholder="Select state…" />
            <Input label="Address" value={address} onChange={(e) => setAddress(e.target.value)} />
          </div>
        </div>

        <div className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-(--shadow-card)">
          <div>
            <p className="text-sm font-semibold text-foreground">Receipt &amp; document branding</p>
            <p className="text-xs text-muted-foreground">Shown on fee receipts, payslips and the receipts you email or WhatsApp.</p>
          </div>
          <div className="flex items-center gap-4">
            {logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logo} alt="Institute logo" className="h-16 w-16 rounded-md border border-border object-contain" />
            ) : (
              <div className="flex h-16 w-16 items-center justify-center rounded-md border border-dashed border-border text-[11px] text-muted-foreground">No logo</div>
            )}
            <div className="flex flex-wrap gap-2">
              <label className="cursor-pointer rounded-xl bg-secondary px-3.5 py-2 text-sm font-medium text-secondary-foreground hover:bg-secondary/70">
                {logo ? "Replace logo" : "Upload logo"}
                <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { handleLogoFile(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
              {logo && (
                <button type="button" onClick={() => setLogo(null)} className="rounded-xl px-3.5 py-2 text-sm font-medium text-danger hover:bg-danger-soft">
                  Remove
                </button>
              )}
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Input label="Website" placeholder="www.example.com" value={website} onChange={(e) => setWebsite(e.target.value)} />
            <Input label="GSTIN / registration no." placeholder="e.g. GSTIN 27ABCDE1234F1Z5" value={registrationNo} onChange={(e) => setRegistrationNo(e.target.value)} />
            <div className="sm:col-span-2 lg:col-span-1">
              <Input label="Receipt footer note" placeholder="e.g. Fees once paid are non-refundable." value={footerNote} onChange={(e) => setFooterNote(e.target.value)} />
            </div>
          </div>
          {(!logo || !address || !phone) && (
            <p className="text-xs text-warning">
              Printed documents look best with a {[!logo && "logo", !address && "address", !phone && "phone number"].filter(Boolean).join(", ")} — add {(!logo ? 1 : 0) + (!address ? 1 : 0) + (!phone ? 1 : 0) > 1 ? "them" : "it"} here.
            </p>
          )}
        </div>

        <div className="space-y-4 rounded-xl border border-border bg-card p-5 shadow-(--shadow-card)">
          <div>
            <p className="text-sm font-semibold text-foreground">Faculty Attendance &amp; Lecture Update Window</p>
            <p className="text-xs text-muted-foreground">Time limit in hours after a lecture ends during which faculty can create, update, or cancel lectures and mark student attendance.</p>
          </div>
          <div className="max-w-xs">
            <Input
              label="Faculty update window (hours)"
              type="number"
              min={1}
              max={720}
              required
              value={facultyUpdateWindowHours}
              onChange={(e) => setFacultyUpdateWindowHours(Math.max(1, Math.min(720, parseInt(e.target.value, 10) || 1)))}
            />
            <p className="mt-1 text-xs text-muted-foreground">Default: 48 hours (2 days). Range: 1 to 720 hours (up to 30 days).</p>
          </div>
        </div>

        {error && <div className="rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</div>}
        {saved && <div className="rounded-md border border-success/30 bg-success-soft px-3 py-2 text-sm text-success">Saved.</div>}

        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save changes"}
        </Button>
      </form>
    </div>
  );
}
