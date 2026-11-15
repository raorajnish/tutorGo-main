"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { PhotoModal } from "./PhotoModal";
import { FaceEnrollModal } from "./FaceEnrollModal";

interface FaceMe {
  required: boolean;
  enrolled: boolean;
  pendingReview?: boolean;
  selfEnrollAllowed: boolean;
  blockUnenrolled: boolean;
}

/** Profile photo + (for faculty, when the institute uses it) face registration status. */
export function MyPhotoCard() {
  const { user } = useAuth();
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [face, setFace] = useState<FaceMe | null>(null);

  const inInstitute = !!user?.institute && user.role !== "SUPERADMIN" && user.role !== "STUDENT";
  const faceOn = user?.role === "FACULTY" && !!user.institute?.activeModules.includes("FACE_ATTENDANCE");

  const load = useCallback(() => {
    if (!user || !inInstitute) return;
    apiFetch<{ photoUrl: string | null }>(`/photos/user/${user.id}`).then((r) => setPhotoUrl(r.photoUrl)).catch(() => {});
    if (faceOn) apiFetch<FaceMe>("/face/me").then(setFace).catch(() => setFace(null));
  }, [user, inInstitute, faceOn]);

  useEffect(load, [load]);

  if (!user || !inInstitute) return null;

  return (
    <div className="rounded-xl border border-border bg-card p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-4">
        <button type="button" onClick={() => setPhotoOpen(true)} className="h-16 w-16 shrink-0 overflow-hidden rounded-full bg-secondary" title="Change photo">
          {photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={photoUrl} alt="" className="h-full w-full object-cover" />
          ) : (
            <span className="text-xl font-semibold text-muted-foreground">{user.fullName.charAt(0).toUpperCase()}</span>
          )}
        </button>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-foreground">Profile photo</p>
          <p className="text-xs text-muted-foreground">Upload one or take it with your camera.</p>
        </div>
        <Button variant="secondary" onClick={() => setPhotoOpen(true)}>
          {photoUrl ? "Change" : "Add photo"}
        </Button>
      </div>

      {faceOn && face && (
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-border pt-4">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-foreground">Face verification</p>
            <p className="text-xs text-muted-foreground">
              {face.enrolled
                ? "Your face is registered. You'll be asked to verify it before marking attendance."
                : face.pendingReview
                  ? "Submitted - waiting for an administrator to approve it. It becomes active once they do."
                  : face.selfEnrollAllowed
                  ? "Register your face once so you can mark attendance."
                  : "Your face isn't registered. Ask an administrator to register it."}
            </p>
          </div>
          <Badge tone={face.enrolled ? "success" : "warning"}>{face.enrolled ? "Registered" : face.pendingReview ? "Awaiting approval" : "Not registered"}</Badge>
          {face.selfEnrollAllowed && <Button onClick={() => setEnrollOpen(true)}>Register my face</Button>}
        </div>
      )}

      <PhotoModal open={photoOpen} onClose={() => setPhotoOpen(false)} kind="user" id={user.id} name={user.fullName} currentUrl={photoUrl} onChanged={load} />
      <FaceEnrollModal open={enrollOpen} onClose={() => setEnrollOpen(false)} subject="FACULTY" person={{ id: user.id, name: user.fullName }} onDone={load} selfMode />
    </div>
  );
}
