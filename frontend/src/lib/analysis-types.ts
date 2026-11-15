export interface AnalysisMetrics {
  activeStudents: number; admissions: number; linkedAdmissions: number; directAdmissions: number;
  collections: string; otherIncome: string; payrollPaid: string; expenses: string; netCash: string | null;
  payrollEarned: string; payrollOutstanding: string;
  feeBilled: string; feePaid: string; outstandingFees: string; overdueFees: string;
  overdueStudents: number; overdueInstallments: number; feeCoverage: number | null;
  attendancePresent: number; attendanceTotal: number; attendanceRate: number | null; lowAttendanceStudents: number;
  testAttempts: number; testPercentSum: number; testAverage: number | null;
  assessedAttempts: number; passedAttempts: number; passRate: number | null;
  classesScheduled: number; classesCompleted: number; classesCancelled: number; upcomingClasses: number; missingResults: number;
}
export interface FunnelMetrics {
  enquiries: number; new: number; contacted: number; converted: number; lost: number; contactedEver: number;
  conversionsInRange: number; undatedConversions: number; openPipeline: number; overdueFollowUps: number;
  dueToday: number; missingFollowUp: number; conversionDaysSum: number; timedConversions: number;
  conversionRate: number | null; averageConversionDays: number | null;
}
export interface AnalysisBranch { id: string; name: string; code: string; isActive: boolean }
export interface BusinessAnalysis {
  range: { from: string; to: string }; previousRange: { from: string; to: string };
  snapshotDate: string; timezone: string;
  organization: { id: string; name: string } | null;
  availableBranches: AnalysisBranch[]; includeInactive: boolean;
  scope: { instituteIds: string[]; courseId: string | null; batchId: string | null; source: string | null; mixedCostScope: boolean };
  totals: AnalysisMetrics; previous: AnalysisMetrics;
  branches: (AnalysisBranch & { metrics: AnalysisMetrics; funnel: FunnelMetrics })[];
  courses: { id: string; name: string; code: string; instituteId: string; metrics: AnalysisMetrics }[];
  trend: { label: string; income: string; otherIncome: string; payroll: string; expenses: string; admissions: number; net: string | null }[];
  aging: { label: string; amount: string; installments: number }[];
  overdueStudents: { instituteId: string; studentId: string; name: string; studentCode: string; amount: string; oldestDueDate: string }[];
  expenseCategories: { name: string; kind: string; amount: string }[];
  funnel: { totals: FunnelMetrics; bySource: { source: string; metrics: FunnelMetrics }[]; byCourse: { course: { id: string; name: string; code: string; instituteId: string } | null; metrics: FunnelMetrics }[] };
  definitions: string[];
}
export interface AnalysisLookups {
  courses: { id: string; name: string; code: string; isActive: boolean }[];
  batches: { id: string; name: string; courseId: string; isActive: boolean }[];
}
export interface EnquiryAnalysisDetails {
  page: number; limit: number; total: number; mode: string;
  rows: { id: string; name: string; source: string; status: string; createdAt: string; nextFollowUpDate: string | null; convertedAt: string | null;
    course: { id: string; name: string } | null; institute: AnalysisBranch }[];
}
export interface EnquiryDrilldown { mode: "cohort" | "conversions" | "followups" | "missing-followup" | "open"; title: string; source?: string; status?: string; courseId?: string }
