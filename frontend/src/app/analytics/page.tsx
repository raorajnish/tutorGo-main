"use client";

import dynamic from "next/dynamic";
import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { BusinessAnalytics } from "@/components/analytics/BusinessAnalytics";
import { Tabs } from "@/components/ui/Tabs";
import { SkeletonRow } from "@/components/ui/Skeleton";

const InstituteAnalyticsTab = dynamic(
  () => import("@/components/analytics/InstituteAnalyticsTab").then((m) => m.InstituteAnalyticsTab),
  { loading: () => <div className="p-4"><SkeletonRow lines={6} /></div> }
);
const StudentAnalyticsTab = dynamic(
  () => import("@/components/analytics/StudentAnalyticsTab").then((m) => m.StudentAnalyticsTab),
  { loading: () => <div className="p-4"><SkeletonRow lines={6} /></div> }
);

const TABS = [
  { id: "institute", label: "Institute" },
  { id: "students", label: "Students" },
  { id: "admissions", label: "Admissions funnel" },
];

export default function AnalyticsPage() {
  return <Suspense fallback={<SkeletonRow lines={6} />}><AnalyticsContent /></Suspense>;
}

function AnalyticsContent() {
  const { user } = useAuth();
  const search = useSearchParams();
  const router = useRouter();
  const tab = TABS.some(item => item.id === search.get("tab")) ? search.get("tab")! : "institute";
  if (user?.role === "OWNER" && !user.currentInstituteId) return <BusinessAnalytics kind="organization" />;
  function setTab(value: string) {
    const params = new URLSearchParams(search.toString());
    params.set("tab", value);
    router.replace(`/analytics?${params}`, { scroll: false });
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Institute</p>
        <h1 className="font-display mt-1 text-3xl font-bold text-foreground">Analytics</h1>
        <p className="mt-1 text-sm text-muted-foreground">
           Turn collections, admissions, attendance and results into practical follow-up decisions.
        </p>
      </div>

      <Tabs tabs={TABS} activeId={tab} onChange={setTab} />

      {tab === "institute" ? <InstituteAnalyticsTab /> : tab === "admissions" ? <BusinessAnalytics kind="institute" funnelOnly /> : <StudentAnalyticsTab />}
    </div>
  );
}
