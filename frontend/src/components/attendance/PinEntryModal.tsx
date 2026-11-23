"use client";

import { useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { apiFetch, ApiClientError } from "@/lib/api";

interface Props {
  open: boolean;
  lectureId: string;
  hasPin: boolean;
  onClose: () => void;
  onVerified: (pinToken: string) => void;
}

export function PinEntryModal({ open, lectureId, hasPin, onClose, onVerified }: Props) {
  const [pin, setPin] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{4,8}$/.test(pin)) {
      setError("Please enter a valid 4–8 digit PIN.");
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const res = await apiFetch<{ pinToken: string }>("/face/verify-attendance-pin", {
        method: "POST",
        body: JSON.stringify({ lectureId, pin }),
      });
      setPin("");
      onVerified(res.pinToken);
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "PIN_NOT_SET") {
        setError("Your PIN is not configured. Please contact an administrator to set up your PIN in Settings.");
      } else if (err instanceof ApiClientError && err.code === "PIN_VERIFY_FAILED") {
        setError("Incorrect PIN. Please try again.");
      } else {
        setError(err instanceof ApiClientError ? err.message : "Failed to verify PIN.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Enter Faculty PIN"
      description="Enter your 4–8 digit attendance verification PIN to confirm and save attendance."
      width="sm"
    >
      {!hasPin ? (
        <div className="space-y-4">
          <div className="rounded-xl border border-warning/30 bg-warning-soft p-3 text-sm text-warning">
            Your attendance PIN is not set yet. Please ask an institute administrator to configure your PIN in Settings → Face Attendance.
          </div>
          <div className="flex justify-end">
            <Button variant="secondary" onClick={onClose}>
              Close
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && <div className="rounded-xl border border-danger/30 bg-danger-soft p-3 text-sm text-danger">{error}</div>}

          <div>
            <label className="block text-xs font-medium text-foreground">Attendance PIN</label>
            <Input
              type="password"
              inputMode="numeric"
              maxLength={8}
              placeholder="••••"
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
              className="mt-1 tracking-widest text-center text-lg font-mono"
              autoFocus
              required
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={onClose} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || !/^\d{4,8}$/.test(pin)}>
              {submitting ? "Verifying…" : "Confirm PIN"}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
