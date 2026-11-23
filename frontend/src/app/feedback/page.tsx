"use client";

import { useEffect, useState, useCallback } from "react";
import { apiFetch, ApiClientError } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { SkeletonRow } from "@/components/ui/Skeleton";
import { formatDate } from "@/lib/format";
import type { InstituteFeedback } from "@/lib/types";

export default function AdminFeedbackPage() {
  const [feedbackList, setFeedbackList] = useState<InstituteFeedback[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [filterReviewed, setFilterReviewed] = useState<"all" | "unreviewed" | "reviewed">("all");
  const [filterCategory, setFilterCategory] = useState<string>("all");

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (filterReviewed === "reviewed") params.set("reviewed", "true");
      if (filterReviewed === "unreviewed") params.set("reviewed", "false");
      if (filterCategory !== "all") params.set("category", filterCategory);

      const qs = params.toString();
      const res = await apiFetch<InstituteFeedback[]>(`/feedback${qs ? `?${qs}` : ""}`);
      setFeedbackList(res);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not load feedback.");
    }
  }, [filterReviewed, filterCategory]);

  useEffect(() => {
    load();
  }, [load]);

  const handleMarkReview = async (id: string) => {
    setReviewingId(id);
    try {
      await apiFetch(`/feedback/${id}/review`, { method: "PATCH" });
      load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to update feedback.");
    } finally {
      setReviewingId(null);
    }
  };

  const CATEGORY_LABELS: Record<string, string> = {
    TEACHING: "Teaching & Academics",
    FACILITIES: "Facilities",
    ADMIN: "Administration",
    OTHER: "Other",
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">Student Feedback</h1>
          <p className="text-sm text-muted-foreground">
            Review thoughts and suggestions submitted by enrolled students.
          </p>
        </div>
        <Button variant="secondary" onClick={() => load()}>
          Refresh
        </Button>
      </div>

      {error && <div className="rounded-xl border border-danger/30 bg-danger-soft p-3 text-sm text-danger">{error}</div>}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card p-3 sm:p-4">
        <div className="flex items-center gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">Status:</span>
          <select
            value={filterReviewed}
            onChange={(e) => setFilterReviewed(e.target.value as typeof filterReviewed)}
            className="rounded-xl border border-border bg-background px-3 py-1.5 text-xs text-foreground focus:outline-none"
          >
            <option value="all">All</option>
            <option value="unreviewed">Unreviewed</option>
            <option value="reviewed">Reviewed</option>
          </select>
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-xs font-medium text-muted-foreground">Category:</span>
          <select
            value={filterCategory}
            onChange={(e) => setFilterCategory(e.target.value)}
            className="rounded-xl border border-border bg-background px-3 py-1.5 text-xs text-foreground focus:outline-none"
          >
            <option value="all">All Categories</option>
            <option value="TEACHING">Teaching & Academics</option>
            <option value="FACILITIES">Facilities</option>
            <option value="ADMIN">Administration</option>
            <option value="OTHER">Other</option>
          </select>
        </div>
      </div>

      {/* List */}
      <div className="space-y-3">
        {feedbackList === null ? (
          <div className="divide-y divide-border rounded-2xl border border-border bg-card p-4">
            <SkeletonRow lines={4} />
          </div>
        ) : feedbackList.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border bg-card p-12 text-center">
            <p className="font-display text-base font-semibold text-foreground">No feedback found</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {filterReviewed !== "all" || filterCategory !== "all"
                ? "Try clearing filters to see more results."
                : "No students have submitted feedback yet."}
            </p>
          </div>
        ) : (
          feedbackList.map((item) => (
            <div
              key={item.id}
              className="rounded-2xl border border-border bg-card p-4 sm:p-5 shadow-(--shadow-card) transition hover:border-border/80"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {item.rating ? (
                    <div className="flex items-center gap-1 rounded-lg bg-amber-500/10 px-2 py-0.5 text-xs font-semibold text-amber-500">
                      <span>★</span>
                      <span>{item.rating}/5</span>
                    </div>
                  ) : null}

                  {item.category && (
                    <Badge tone="accent">
                      {CATEGORY_LABELS[item.category] || item.category}
                    </Badge>
                  )}

                  {item.isAnonymous ? (
                    <Badge tone="neutral">Anonymous</Badge>
                  ) : item.student ? (
                    <span className="text-xs font-medium text-foreground">
                      {item.student.name} <span className="text-muted-foreground">({item.student.studentCode})</span>
                    </span>
                  ) : null}

                  <span className="text-xs text-muted-foreground">· {formatDate(item.createdAt)}</span>
                </div>

                <div>
                  {item.reviewedAt ? (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-success">
                      ✓ Reviewed
                    </span>
                  ) : (
                    <Button
                      variant="secondary"
                      className="px-3 py-1 text-xs"
                      disabled={reviewingId === item.id}
                      onClick={() => handleMarkReview(item.id)}
                    >
                      {reviewingId === item.id ? "Saving..." : "Mark as reviewed"}
                    </Button>
                  )}
                </div>
              </div>

              <p className="mt-3 whitespace-pre-wrap text-sm text-foreground leading-relaxed">{item.message}</p>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
