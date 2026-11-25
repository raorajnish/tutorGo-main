"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import { apiFetch, ApiClientError } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Dropdown } from "@/components/ui/Dropdown";
import { StatCard } from "@/components/ui/StatCard";
import { SkeletonRow } from "@/components/ui/Skeleton";
import { EmptyState } from "@/components/ui/EmptyState";
import { Pagination, useClientPagination } from "@/components/ui/Pagination";
import { formatDate } from "@/lib/format";
import type { InstituteFeedback } from "@/lib/types";

const STATUS_FILTERS = [
  { id: "all", label: "All" },
  { id: "unreviewed", label: "Unreviewed" },
  { id: "reviewed", label: "Reviewed" },
] as const;

const CATEGORY_OPTIONS = [
  { value: "all", label: "All Categories" },
  { value: "TEACHING", label: "Teaching & Academics" },
  { value: "FACILITIES", label: "Facilities" },
  { value: "ADMIN", label: "Administration" },
  { value: "OTHER", label: "Other" },
];

const CATEGORY_LABELS: Record<string, string> = {
  TEACHING: "Teaching & Academics",
  FACILITIES: "Facilities",
  ADMIN: "Administration",
  OTHER: "Other",
};

export default function AdminFeedbackPage() {
  const [feedbackList, setFeedbackList] = useState<InstituteFeedback[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [filterReviewed, setFilterReviewed] = useState<(typeof STATUS_FILTERS)[number]["id"]>("all");
  const [filterCategory, setFilterCategory] = useState<string>("all");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (filterReviewed === "reviewed") params.set("reviewed", "true");
      if (filterReviewed === "unreviewed") params.set("reviewed", "false");
      if (filterCategory !== "all") params.set("category", filterCategory);

      const qs = params.toString();
      const res = await apiFetch<InstituteFeedback[]>(`/feedback${qs ? `?${qs}` : ""}`);
      setFeedbackList(res);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Could not load feedback.");
      setFeedbackList([]);
    } finally {
      setLoading(false);
    }
  }, [filterReviewed, filterCategory]);

  useEffect(() => {
    load();
  }, [load]);

  const handleMarkReview = async (id: string) => {
    setReviewingId(id);
    try {
      await apiFetch(`/feedback/${id}/review`, { method: "PATCH" });
      await load();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Failed to update feedback.");
    } finally {
      setReviewingId(null);
    }
  };

  // Compute stats from current data
  const stats = useMemo(() => {
    const list = feedbackList || [];
    const total = list.length;
    const unreviewed = list.filter((f) => !f.reviewedAt).length;
    const reviewed = list.filter((f) => !!f.reviewedAt).length;
    const rated = list.filter((f) => typeof f.rating === "number" && f.rating > 0);
    const avgRating = rated.length > 0
      ? (rated.reduce((sum, f) => sum + (f.rating || 0), 0) / rated.length).toFixed(1)
      : "—";

    return { total, unreviewed, reviewed, avgRating };
  }, [feedbackList]);

  const listItems = useMemo(() => feedbackList || [], [feedbackList]);
  const { paginatedItems, paginationProps } = useClientPagination(listItems, 10);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Institute</p>
          <h1 className="font-display mt-1 text-3xl font-bold text-foreground">Student Feedback</h1>
          <p className="mt-1 text-sm text-muted-foreground hidden sm:block">
            Review thoughts and suggestions submitted by enrolled students.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" onClick={() => load()}>
            Refresh
          </Button>
        </div>
      </div>

      {/* Summary KPI Stat Cards */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:gap-4">
        <StatCard label="Total feedback" value={stats.total} tone="primary" />
        <StatCard label="Unreviewed" value={stats.unreviewed} tone="warning" />
        <StatCard label="Reviewed" value={stats.reviewed} tone="success" />
        <StatCard
          label="Average rating"
          value={stats.avgRating !== "—" ? `${stats.avgRating} ★` : "—"}
          tone="accent"
        />
      </div>

      {/* Filter and Content Container */}
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        {/* Filters Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-3 sm:p-4">
          <div className="flex flex-wrap items-center gap-1.5">
            {STATUS_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilterReviewed(f.id)}
                className={`rounded-full px-3.5 py-1.5 text-xs sm:text-sm font-medium transition-colors ${
                  filterReviewed === f.id
                    ? "bg-primary text-primary-foreground"
                    : "bg-muted text-muted-foreground hover:bg-secondary"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <div className="w-48 sm:w-56">
            <Dropdown
              value={filterCategory}
              onChange={setFilterCategory}
              options={CATEGORY_OPTIONS}
              placeholder="All Categories"
            />
          </div>
        </div>

        {/* Error message */}
        {error && (
          <div className="border-b border-border bg-danger-soft px-4 py-2.5 text-sm text-danger flex items-center justify-between">
            <span>{error}</span>
            <button type="button" onClick={() => load()} className="text-xs underline hover:text-foreground">
              Retry
            </button>
          </div>
        )}

        {/* Feedback List */}
        <div className="divide-y divide-border">
          {loading && (
            <div className="p-4">
              <SkeletonRow lines={4} />
            </div>
          )}

          {!loading && paginatedItems.length === 0 && (
            <div className="p-8">
              <EmptyState
                message={
                  filterReviewed !== "all" || filterCategory !== "all"
                    ? "No feedback matching the selected filters."
                    : "No feedback submitted yet."
                }
                actionLabel={
                  filterReviewed !== "all" || filterCategory !== "all" ? "Reset filters" : undefined
                }
                onAction={() => {
                  setFilterReviewed("all");
                  setFilterCategory("all");
                }}
              />
            </div>
          )}

          {!loading &&
            paginatedItems.map((item) => (
              <div
                key={item.id}
                className="p-4 sm:p-5 hover:bg-muted/40 transition-colors space-y-2.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {item.rating ? (
                      <div className="flex items-center gap-1 rounded-md bg-amber-500/10 px-2 py-0.5 text-xs font-semibold text-amber-500">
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
                        {item.student.name}{" "}
                        <span className="text-muted-foreground">({item.student.studentCode})</span>
                      </span>
                    ) : null}

                    <span className="text-xs text-muted-foreground">
                      · {formatDate(item.createdAt)}
                    </span>
                  </div>

                  <div>
                    {item.reviewedAt ? (
                      <Badge tone="success">Reviewed</Badge>
                    ) : (
                      <Button
                        variant="secondary"
                        className="px-3 py-1 text-xs"
                        disabled={reviewingId === item.id}
                        onClick={() => handleMarkReview(item.id)}
                      >
                        {reviewingId === item.id ? "Saving…" : "Mark reviewed"}
                      </Button>
                    )}
                  </div>
                </div>

                <p className="whitespace-pre-wrap text-sm text-foreground leading-relaxed">
                  {item.message}
                </p>
              </div>
            ))}
        </div>

        {/* Pagination */}
        {!loading && listItems.length > 10 && (
          <Pagination
            {...paginationProps}
            pageSizeOptions={[10, 20, 50]}
            className="border-t border-border bg-card/50"
          />
        )}
      </div>
    </div>
  );
}
