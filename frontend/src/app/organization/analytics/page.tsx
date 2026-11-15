import { Suspense } from "react";
import { BusinessAnalytics } from "@/components/analytics/BusinessAnalytics";
import { SkeletonRow } from "@/components/ui/Skeleton";

export default function OrganizationAnalyticsPage() {
  return <Suspense fallback={<SkeletonRow lines={6} />}><BusinessAnalytics kind="organization" /></Suspense>;
}
