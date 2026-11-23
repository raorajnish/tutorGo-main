"use client";

import { useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { Toggle } from "@/components/ui/Toggle";
import { apiFetch, ApiClientError } from "@/lib/api";

interface Props {
  open: boolean;
  onClose: () => void;
  onSubmitted?: () => void;
}

export function FeedbackModal({ open, onClose, onSubmitted }: Props) {
  const [rating, setRating] = useState<number | null>(null);
  const [category, setCategory] = useState<string>("TEACHING");
  const [message, setMessage] = useState("");
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const reset = () => {
    setRating(null);
    setCategory("TEACHING");
    setMessage("");
    setIsAnonymous(false);
    setError(null);
    setSuccess(false);
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!message.trim() || message.trim().length < 5) {
      setError("Please write at least 5 characters of feedback.");
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      await apiFetch("/feedback", {
        method: "POST",
        body: JSON.stringify({
          isAnonymous,
          rating,
          category,
          message: message.trim(),
        }),
      });

      setSuccess(true);
      onSubmitted?.();
      setTimeout(() => {
        handleClose();
      }, 1500);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to submit feedback.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Give Institute Feedback"
      description="Help us improve your learning experience. Your opinion matters to us."
    >
      {success ? (
        <div className="py-8 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-success-soft text-success">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M20 6L9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </div>
          <h3 className="font-display text-lg font-semibold text-foreground">Thank you!</h3>
          <p className="mt-1 text-sm text-muted-foreground">Your feedback has been submitted successfully.</p>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          {error && <div className="rounded-xl border border-danger/30 bg-danger-soft p-3 text-sm text-danger">{error}</div>}

          {/* Rating Stars */}
          <div>
            <label className="block text-xs font-medium text-foreground">Overall Rating</label>
            <div className="mt-1.5 flex items-center gap-1.5">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  type="button"
                  key={star}
                  onClick={() => setRating(star === rating ? null : star)}
                  className="rounded-lg p-1 text-2xl transition hover:scale-110 focus:outline-none"
                  aria-label={`${star} star`}
                >
                  <span className={rating !== null && star <= rating ? "text-amber-400" : "text-muted"}>★</span>
                </button>
              ))}
              {rating !== null && <span className="ml-2 text-xs font-semibold text-foreground">{rating}/5</span>}
            </div>
          </div>

          {/* Category Dropdown */}
          <div>
            <label htmlFor="feedback-cat" className="block text-xs font-medium text-foreground">
              Category
            </label>
            <select
              id="feedback-cat"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-border bg-card px-3 py-2 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary"
            >
              <option value="TEACHING">Teaching & Academics</option>
              <option value="FACILITIES">Campus & Facilities</option>
              <option value="ADMIN">Administration & Support</option>
              <option value="OTHER">Other Suggestions</option>
            </select>
          </div>

          {/* Message textarea */}
          <div>
            <label htmlFor="feedback-msg" className="block text-xs font-medium text-foreground">
              Your Feedback <span className="text-danger">*</span>
            </label>
            <textarea
              id="feedback-msg"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={1000}
              rows={4}
              placeholder="Tell us what's working well or what could be improved..."
              className="mt-1.5 w-full rounded-xl border border-border bg-card p-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary"
              required
            />
            <div className="mt-1 flex justify-end">
              <span className="text-xs text-muted-foreground">{message.length}/1000</span>
            </div>
          </div>

          {/* Anonymous toggle */}
          <div className="rounded-xl border border-border bg-secondary/30 p-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium text-foreground">Submit anonymously</p>
                <p className="text-xs text-muted-foreground">
                  {isAnonymous
                    ? "Your name and student details will be hidden from administrators."
                    : "Administrators will see your student profile with this feedback."}
                </p>
              </div>
              <Toggle checked={isAnonymous} onChange={setIsAnonymous} label="Anonymous" />
            </div>
          </div>

          {/* Action buttons */}
          <div className="flex items-center justify-end gap-2.5 pt-2">
            <Button type="button" variant="ghost" onClick={handleClose} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || !message.trim()}>
              {submitting ? "Submitting..." : "Submit Feedback"}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
