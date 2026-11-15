import { Prisma } from "../generated/prisma/client.js";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../lib/http.js";
import { addDays, daysBetween, subtractDays, todayDateOnly } from "../lib/dateOnly.js";
import { toCsv } from "../lib/csv.js";

export interface AnalysisBranch { id: string; name: string; code: string; isActive: boolean }
export interface AnalysisScope { courseId?: string; batchId?: string; source?: string }
export interface AnalysisRange { from: Date; to: Date }
const DAY_MS = 86_400_000;
const IST_MS = 5.5 * 60 * 60_000;

export function analysisRange(from?: string, to?: string): AnalysisRange {
  function date(value: string): Date {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
      throw ApiError.badRequest("Use valid calendar dates in YYYY-MM-DD format");
    }
    return parsed;
  }
  const end = to ? date(to) : todayDateOnly();
  const start = from ? date(from) : subtractDays(end, 89);
  if (start > end) throw ApiError.badRequest("From date must not be after To date");
  if (daysBetween(start, end) > 730) throw ApiError.badRequest("Select a date range of no more than two years");
  return { from: start, to: end };
}

export function precedingRange(range: AnalysisRange): AnalysisRange {
  const days = daysBetween(range.from, range.to) + 1;
  return { from: subtractDays(range.from, days), to: subtractDays(range.from, 1) };
}

export function analysisPercent(numerator: number, denominator: number): number | null {
  return denominator > 0 ? Math.round(numerator / denominator * 1000) / 10 : null;
}

function money(value: string | number | Prisma.Decimal = 0) { return new Prisma.Decimal(value).toFixed(2); }
function plus(a: string, b: string | number | Prisma.Decimal) { return new Prisma.Decimal(a).plus(b).toFixed(2); }

export function emptyMetrics() {
  return {
    activeStudents: 0, admissions: 0, linkedAdmissions: 0, directAdmissions: 0,
    collections: "0.00", otherIncome: "0.00", payrollPaid: "0.00", expenses: "0.00", netCash: null as string | null,
    payrollEarned: "0.00", payrollOutstanding: "0.00",
    feeBilled: "0.00", feePaid: "0.00", outstandingFees: "0.00", overdueFees: "0.00",
    overdueStudents: 0, overdueInstallments: 0, feeCoverage: null as number | null,
    attendancePresent: 0, attendanceTotal: 0, attendanceRate: null as number | null, lowAttendanceStudents: 0,
    testAttempts: 0, testPercentSum: 0, testAverage: null as number | null,
    assessedAttempts: 0, passedAttempts: 0, passRate: null as number | null,
    classesScheduled: 0, classesCompleted: 0, classesCancelled: 0, upcomingClasses: 0, missingResults: 0,
  };
}
export type AnalysisMetrics = ReturnType<typeof emptyMetrics>;
const MONEY_FIELDS = ["collections", "otherIncome", "payrollPaid", "expenses", "payrollEarned", "payrollOutstanding", "feeBilled", "feePaid", "outstandingFees", "overdueFees"] as const;
const COUNT_FIELDS = ["activeStudents", "admissions", "linkedAdmissions", "directAdmissions", "overdueStudents", "overdueInstallments", "attendancePresent", "attendanceTotal", "lowAttendanceStudents", "testAttempts", "testPercentSum", "assessedAttempts", "passedAttempts", "classesScheduled", "classesCompleted", "classesCancelled", "upcomingClasses", "missingResults"] as const;

/** Recompute ratios from their numerators/denominators, never average branch percentages. */
export function combineMetrics(rows: AnalysisMetrics[], mixedScope = false): AnalysisMetrics {
  const result = emptyMetrics();
  for (const row of rows) {
    for (const field of MONEY_FIELDS) result[field] = plus(result[field], row[field]);
    for (const field of COUNT_FIELDS) result[field] += row[field];
  }
  result.attendanceRate = analysisPercent(result.attendancePresent, result.attendanceTotal);
  result.passRate = analysisPercent(result.passedAttempts, result.assessedAttempts);
  result.testAverage = result.testAttempts ? Math.round(result.testPercentSum / result.testAttempts * 10) / 10 : null;
  result.feeCoverage = analysisPercent(Number(result.feePaid), Number(result.feeBilled));
  result.netCash = mixedScope ? null : new Prisma.Decimal(result.collections).plus(result.otherIncome).minus(result.payrollPaid).minus(result.expenses).toFixed(2);
  return result;
}

function emptyFunnel() {
  return { enquiries: 0, new: 0, contacted: 0, converted: 0, lost: 0, contactedEver: 0,
    conversionsInRange: 0, undatedConversions: 0, openPipeline: 0, overdueFollowUps: 0, dueToday: 0, missingFollowUp: 0,
    conversionDaysSum: 0, timedConversions: 0, conversionRate: null as number | null, averageConversionDays: null as number | null };
}
export type FunnelMetrics = ReturnType<typeof emptyFunnel>;
const FUNNEL_COUNTS = ["enquiries", "new", "contacted", "converted", "lost", "contactedEver", "conversionsInRange", "undatedConversions", "openPipeline", "overdueFollowUps", "dueToday", "missingFollowUp", "conversionDaysSum", "timedConversions"] as const;
function combineFunnel(rows: FunnelMetrics[]) {
  const result = emptyFunnel();
  for (const row of rows) for (const field of FUNNEL_COUNTS) result[field] += row[field];
  result.conversionRate = analysisPercent(result.converted, result.enquiries);
  result.averageConversionDays = result.timedConversions ? Math.round(result.conversionDaysSum / result.timedConversions * 10) / 10 : null;
  return result;
}

type GroupRow = { instituteId: string; courseId: string | null };
type Count = number | bigint;
type Amount = Prisma.Decimal;
type PeriodRow = GroupRow & { period: string; month: string; amount: Amount };
const AGING_LABELS = ["1–7 days", "8–30 days", "31–60 days", "61+ days"];

/** Fixed-count grouped queries over authorized branches; no request/query per branch.
 * Read-only repeatable-read snapshot: opening the report does not generate fee/payroll rows. */
export async function buildAnalysisReport(branches: AnalysisBranch[], range: AnalysisRange, scope: AnalysisScope = {}) {
  const previousRange = precedingRange(range);
  const today = todayDateOnly();
  const ids = branches.map(b => b.id);
  const mixedScope = Boolean(scope.courseId || scope.batchId);
  const branchMetrics = new Map(ids.map(id => [id, emptyMetrics()]));
  const branchPrevious = new Map(ids.map(id => [id, emptyMetrics()]));
  const courseMetrics = new Map<string, AnalysisMetrics>();
  const trend = new Map<string, { label: string; income: string; otherIncome: string; payroll: string; expenses: string; admissions: number; net: string | null }>();
  for (let date = new Date(range.from); date <= range.to; date = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1))) {
    const label = date.toISOString().slice(0, 7);
    trend.set(label, { label, income: "0.00", otherIncome: "0.00", payroll: "0.00", expenses: "0.00", admissions: 0, net: mixedScope ? null : "0.00" });
  }
  const aging = AGING_LABELS.map(label => ({ label, amount: "0.00", installments: 0 }));
  let overdueStudents: { instituteId: string; studentId: string; name: string; studentCode: string; amount: string; oldestDueDate: string }[] = [];
  let courses: { id: string; name: string; code: string; instituteId: string }[] = [];
  let funnelRows: (GroupRow & { source: string; metrics: FunnelMetrics })[] = [];
  let expenseCategories: { name: string; kind: string; amount: string }[] = [];

  if (ids.length) await prisma.$transaction(async tx => {
    const instituteIds = Prisma.join(ids);
    const studentScope = Prisma.sql`
      AND (${scope.courseId ?? null}::text IS NULL OR st."courseId" = ${scope.courseId ?? null})
      AND (${scope.batchId ?? null}::text IS NULL OR EXISTS (SELECT 1 FROM student_batches sb WHERE sb."studentId" = st.id AND sb."batchId" = ${scope.batchId ?? null} AND sb."leftAt" IS NULL))`;
    const lectureScope = Prisma.sql`
      AND (${scope.courseId ?? null}::text IS NULL OR b."courseId" = ${scope.courseId ?? null})
      AND (${scope.batchId ?? null}::text IS NULL OR l."batchId" = ${scope.batchId ?? null})`;
    const istFrom = new Date(range.from.getTime() - IST_MS);
    const istEnd = new Date(addDays(range.to, 1).getTime() - IST_MS);
    const previousFrom = previousRange.from;
    const end = addDays(range.to, 1);
    const timeNow = new Date(Date.now() + IST_MS).toISOString().slice(11, 19);
    const completed = Prisma.sql`(l.date < ${today}::date OR (l.date = ${today}::date AND l."endTime" <= ${timeNow}::time))`;

    const [studentRows, admissionTrendRows, feeRows, paymentRows, attendanceRows, riskRows, resultRows, classRows, payrollRows, liabilityRows, expenseRows, leadRows, topOverdue, courseRows] = await Promise.all([
      tx.$queryRaw<(GroupRow & { active: Count; admissions: Count; previousAdmissions: Count; linked: Count; previousLinked: Count })[]>`
        SELECT st."instituteId", st."courseId", count(*) FILTER (WHERE st."isActive") AS active,
          count(*) FILTER (WHERE st."admissionDate" BETWEEN ${range.from} AND ${range.to}) AS admissions,
          count(*) FILTER (WHERE st."admissionDate" BETWEEN ${previousFrom} AND ${previousRange.to}) AS "previousAdmissions",
          count(*) FILTER (WHERE st."admissionDate" BETWEEN ${range.from} AND ${range.to} AND st."enquiryId" IS NOT NULL) AS linked,
          count(*) FILTER (WHERE st."admissionDate" BETWEEN ${previousFrom} AND ${previousRange.to} AND st."enquiryId" IS NOT NULL) AS "previousLinked"
        FROM students st WHERE st."instituteId" IN (${instituteIds}) ${studentScope} GROUP BY st."instituteId", st."courseId"`,
      tx.$queryRaw<{ month: string; count: Count }[]>`
        SELECT to_char(st."admissionDate",'YYYY-MM') AS month,count(*) FROM students st
        WHERE st."instituteId" IN (${instituteIds}) AND st."admissionDate" BETWEEN ${range.from} AND ${range.to} ${studentScope}
        GROUP BY month`,
      tx.$queryRaw<(GroupRow & { billed: Amount; paid: Amount; outstanding: Amount; overdue: Amount; students: Count; installments: Count; a0: Amount; a1: Amount; a2: Amount; a3: Amount; n0: Count; n1: Count; n2: Count; n3: Count })[]>`
        SELECT st."instituteId", st."courseId",
          sum(fi.amount - CASE WHEN fi.waived THEN greatest(fi.amount-fi."paidAmount",0) ELSE 0 END) AS billed,
          sum(fi."paidAmount") AS paid,
          sum(CASE WHEN NOT fi.waived THEN greatest(fi.amount-fi."paidAmount",0) ELSE 0 END) AS outstanding,
          coalesce(sum(fi.amount-fi."paidAmount") FILTER (WHERE NOT fi.waived AND fi."dueDate" < ${today} AND fi.amount > fi."paidAmount"),0) AS overdue,
          count(DISTINCT st.id) FILTER (WHERE NOT fi.waived AND fi."dueDate" < ${today} AND fi.amount > fi."paidAmount") AS students,
          count(*) FILTER (WHERE NOT fi.waived AND fi."dueDate" < ${today} AND fi.amount > fi."paidAmount") AS installments,
          coalesce(sum(fi.amount-fi."paidAmount") FILTER (WHERE NOT fi.waived AND fi.amount > fi."paidAmount" AND ${today}::date-fi."dueDate" BETWEEN 1 AND 7),0) AS a0,
          coalesce(sum(fi.amount-fi."paidAmount") FILTER (WHERE NOT fi.waived AND fi.amount > fi."paidAmount" AND ${today}::date-fi."dueDate" BETWEEN 8 AND 30),0) AS a1,
          coalesce(sum(fi.amount-fi."paidAmount") FILTER (WHERE NOT fi.waived AND fi.amount > fi."paidAmount" AND ${today}::date-fi."dueDate" BETWEEN 31 AND 60),0) AS a2,
          coalesce(sum(fi.amount-fi."paidAmount") FILTER (WHERE NOT fi.waived AND fi.amount > fi."paidAmount" AND ${today}::date-fi."dueDate" > 60),0) AS a3,
          count(*) FILTER (WHERE NOT fi.waived AND fi.amount > fi."paidAmount" AND ${today}::date-fi."dueDate" BETWEEN 1 AND 7) AS n0,
          count(*) FILTER (WHERE NOT fi.waived AND fi.amount > fi."paidAmount" AND ${today}::date-fi."dueDate" BETWEEN 8 AND 30) AS n1,
          count(*) FILTER (WHERE NOT fi.waived AND fi.amount > fi."paidAmount" AND ${today}::date-fi."dueDate" BETWEEN 31 AND 60) AS n2,
          count(*) FILTER (WHERE NOT fi.waived AND fi.amount > fi."paidAmount" AND ${today}::date-fi."dueDate" > 60) AS n3
        FROM fee_installments fi JOIN fee_accounts fa ON fa.id=fi."feeAccountId" JOIN students st ON st.id=fa."studentId"
        WHERE fa."instituteId" IN (${instituteIds}) AND st."instituteId"=fa."instituteId" AND fa.status='ACTIVE' ${studentScope}
        GROUP BY st."instituteId", st."courseId"`,
      tx.$queryRaw<PeriodRow[]>`
        SELECT p."instituteId", st."courseId", CASE WHEN p."paidOn" < ${range.from} THEN 'previous' ELSE 'current' END AS period,
          to_char(p."paidOn",'YYYY-MM') AS month, sum(p.amount) AS amount
        FROM payments p JOIN fee_accounts fa ON fa.id=p."feeAccountId" JOIN students st ON st.id=fa."studentId"
        WHERE p."instituteId" IN (${instituteIds}) AND fa."instituteId"=p."instituteId" AND st."instituteId"=p."instituteId"
          AND p."voidedAt" IS NULL AND p."paidOn" >= ${previousFrom} AND p."paidOn" < ${end} ${studentScope}
        GROUP BY p."instituteId", st."courseId", period, month`,
      tx.$queryRaw<(GroupRow & { period: string; present: Count; total: Count })[]>`
        SELECT l."instituteId", b."courseId", CASE WHEN l.date < ${range.from} THEN 'previous' ELSE 'current' END AS period,
          count(*) FILTER (WHERE ar.status IN ('PRESENT','PRESENT_BIOMETRIC','LATE')) AS present, count(*) AS total
        FROM attendance_records ar JOIN lectures l ON l.id=ar."lectureId" JOIN batches b ON b.id=l."batchId"
        WHERE l."instituteId" IN (${instituteIds}) AND l."cancelledAt" IS NULL AND ar.status <> 'HOLIDAY'
          AND l.date >= ${previousFrom} AND l.date < ${end} ${lectureScope}
        GROUP BY l."instituteId", b."courseId", period`,
      tx.$queryRaw<(GroupRow & { count: Count })[]>`
        SELECT r."instituteId", r."courseId", count(DISTINCT r."studentId") AS count FROM (
          SELECT l."instituteId", b."courseId", ar."studentId" FROM attendance_records ar
          JOIN lectures l ON l.id=ar."lectureId" JOIN batches b ON b.id=l."batchId"
          WHERE l."instituteId" IN (${instituteIds}) AND l."cancelledAt" IS NULL AND ar.status <> 'HOLIDAY'
            AND l.date BETWEEN ${range.from} AND ${range.to} ${lectureScope}
          GROUP BY l."instituteId", b."courseId", ar."studentId"
          HAVING count(*) FILTER (WHERE ar.status IN ('PRESENT','PRESENT_BIOMETRIC','LATE'))::numeric / count(*) < 0.75
        ) r GROUP BY GROUPING SETS ((r."instituteId",r."courseId"),(r."instituteId"))`,
      tx.$queryRaw<(GroupRow & { period: string; attempts: Count; percentSum: Amount; assessed: Count; passed: Count })[]>`
        SELECT l."instituteId", b."courseId", CASE WHEN l.date < ${range.from} THEN 'previous' ELSE 'current' END AS period,
          count(*) AS attempts, sum(tr."marksObtained" / nullif(t."totalMarks",0) * 100) AS "percentSum",
          count(*) FILTER (WHERE t."passingMarks" IS NOT NULL) AS assessed,
          count(*) FILTER (WHERE t."passingMarks" IS NOT NULL AND tr."marksObtained" >= t."passingMarks") AS passed
        FROM test_results tr JOIN tests t ON t.id=tr."testId" JOIN lectures l ON l.id=tr."lectureId" JOIN batches b ON b.id=l."batchId"
        WHERE l."instituteId" IN (${instituteIds}) AND t."instituteId"=l."instituteId" AND l."cancelledAt" IS NULL
          AND t."totalMarks">0 AND l.date >= ${previousFrom} AND l.date < ${end} ${lectureScope}
        GROUP BY l."instituteId", b."courseId", period`,
      tx.$queryRaw<(GroupRow & { scheduled: Count; completed: Count; cancelled: Count; upcoming: Count; missing: Count })[]>`
        SELECT l."instituteId", b."courseId", count(*) FILTER (WHERE l.kind='LECTURE') AS scheduled,
          count(*) FILTER (WHERE l.kind='LECTURE' AND l."cancelledAt" IS NULL AND ${completed}) AS completed,
          count(*) FILTER (WHERE l.kind='LECTURE' AND l."cancelledAt" IS NOT NULL) AS cancelled,
          count(*) FILTER (WHERE l.kind='LECTURE' AND l."cancelledAt" IS NULL AND NOT ${completed}) AS upcoming,
          coalesce(sum((SELECT count(*) FROM attendance_records ar WHERE ar."lectureId"=l.id
            AND ar.status IN ('PRESENT','PRESENT_BIOMETRIC','LATE') AND NOT EXISTS (SELECT 1 FROM test_results tr WHERE tr."lectureId"=l.id AND tr."studentId"=ar."studentId")))
            FILTER (WHERE l.kind='TEST' AND l."cancelledAt" IS NULL AND ${completed}),0) AS missing
        FROM lectures l JOIN batches b ON b.id=l."batchId"
        WHERE l."instituteId" IN (${instituteIds}) AND l.date BETWEEN ${range.from} AND ${range.to} ${lectureScope}
        GROUP BY l."instituteId",b."courseId"`,
      tx.$queryRaw<(Omit<PeriodRow, 'courseId'>)[]>`
        SELECT pp."instituteId", CASE WHEN pp."paidOn" < ${range.from} THEN 'previous' ELSE 'current' END AS period,
          to_char(pp."paidOn",'YYYY-MM') AS month, sum(pp.amount) AS amount FROM payroll_payments pp
        WHERE pp."instituteId" IN (${instituteIds}) AND pp."voidedAt" IS NULL AND pp."paidOn">=${previousFrom} AND pp."paidOn"<${end}
        GROUP BY pp."instituteId",period,month`,
      tx.$queryRaw<{ instituteId: string; earned: Amount; outstanding: Amount }[]>`
        SELECT sp."instituteId", sum(li.amount) AS earned, sum(greatest(li.amount-li."paidAmount",0)) AS outstanding
        FROM payroll_line_items li JOIN salary_profiles sp ON sp.id=li."salaryProfileId"
        WHERE sp."instituteId" IN (${instituteIds}) AND li."periodMonth" BETWEEN ${range.from.toISOString().slice(0, 7)} AND ${range.to.toISOString().slice(0, 7)}
        GROUP BY sp."instituteId"`,
      tx.$queryRaw<(Omit<PeriodRow, 'courseId'> & { kind: string; category: string })[]>`
        SELECT e."instituteId", CASE WHEN e.date < ${range.from} THEN 'previous' ELSE 'current' END AS period,
          to_char(e.date,'YYYY-MM') AS month, ec.kind, ec.name AS category, sum(e.amount) AS amount
        FROM expenses e JOIN expense_categories ec ON ec.id=e."categoryId"
        WHERE e."instituteId" IN (${instituteIds}) AND e.date>=${previousFrom} AND e.date<${end}
        GROUP BY e."instituteId",period,month,ec.kind,ec.name`,
      tx.$queryRaw<(GroupRow & { source: string; enquiries: Count; new: Count; contacted: Count; converted: Count; lost: Count; contactedEver: Count; conversionsInRange: Count; undatedConversions: Count; openPipeline: Count; overdueFollowUps: Count; dueToday: Count; missingFollowUp: Count; conversionDaysSum: Amount; timedConversions: Count })[]>`
        WITH leads AS (
          SELECT e.*, a."contactedAt", a."convertedAt" FROM enquiries e
          LEFT JOIN LATERAL (SELECT min(ea."createdAt") FILTER (WHERE ea.type='CONTACTED') AS "contactedAt",
            min(ea."createdAt") FILTER (WHERE ea.type='CONVERTED') AS "convertedAt" FROM enquiry_activities ea WHERE ea."enquiryId"=e.id) a ON true
          WHERE e."instituteId" IN (${instituteIds}) AND (${scope.courseId ?? null}::text IS NULL OR e."courseId"=${scope.courseId ?? null})
            AND (${scope.source ?? null}::text IS NULL OR e.source::text=${scope.source ?? null})
            AND (${scope.batchId ?? null}::text IS NULL OR EXISTS (SELECT 1 FROM students st JOIN student_batches sb ON sb."studentId"=st.id
              WHERE st."enquiryId"=e.id AND sb."batchId"=${scope.batchId ?? null} AND sb."leftAt" IS NULL))
        )
        SELECT "instituteId", "courseId", source,
          count(*) FILTER (WHERE "createdAt">=${istFrom} AND "createdAt"<${istEnd}) AS enquiries,
          count(*) FILTER (WHERE "createdAt">=${istFrom} AND "createdAt"<${istEnd} AND status='NEW') AS new,
          count(*) FILTER (WHERE "createdAt">=${istFrom} AND "createdAt"<${istEnd} AND status='CONTACTED') AS contacted,
          count(*) FILTER (WHERE "createdAt">=${istFrom} AND "createdAt"<${istEnd} AND status='CONVERTED') AS converted,
          count(*) FILTER (WHERE "createdAt">=${istFrom} AND "createdAt"<${istEnd} AND status='LOST') AS lost,
          count(*) FILTER (WHERE "createdAt">=${istFrom} AND "createdAt"<${istEnd} AND ("contactedAt" IS NOT NULL OR status='CONTACTED')) AS "contactedEver",
          count(*) FILTER (WHERE "convertedAt">=${istFrom} AND "convertedAt"<${istEnd}) AS "conversionsInRange",
          count(*) FILTER (WHERE "createdAt">=${istFrom} AND "createdAt"<${istEnd} AND status='CONVERTED' AND "convertedAt" IS NULL) AS "undatedConversions",
          count(*) FILTER (WHERE status IN ('NEW','CONTACTED')) AS "openPipeline",
          count(*) FILTER (WHERE status IN ('NEW','CONTACTED') AND "nextFollowUpDate"<${today}) AS "overdueFollowUps",
          count(*) FILTER (WHERE status IN ('NEW','CONTACTED') AND "nextFollowUpDate"=${today}) AS "dueToday",
          count(*) FILTER (WHERE status IN ('NEW','CONTACTED') AND "nextFollowUpDate" IS NULL) AS "missingFollowUp",
          coalesce(sum(extract(epoch FROM ("convertedAt"-"createdAt"))/${DAY_MS / 1000}) FILTER (WHERE "createdAt">=${istFrom} AND "createdAt"<${istEnd} AND status='CONVERTED' AND "convertedAt">="createdAt"),0) AS "conversionDaysSum",
          count(*) FILTER (WHERE "createdAt">=${istFrom} AND "createdAt"<${istEnd} AND status='CONVERTED' AND "convertedAt">="createdAt") AS "timedConversions"
        FROM leads GROUP BY "instituteId","courseId",source`,
      tx.$queryRaw<{ instituteId: string; studentId: string; name: string; studentCode: string; amount: Amount; oldestDueDate: Date }[]>`
        SELECT st."instituteId", st.id AS "studentId", st.name, st."studentCode", sum(fi.amount-fi."paidAmount") AS amount, min(fi."dueDate") AS "oldestDueDate"
        FROM fee_installments fi JOIN fee_accounts fa ON fa.id=fi."feeAccountId" JOIN students st ON st.id=fa."studentId"
        WHERE fa."instituteId" IN (${instituteIds}) AND st."instituteId"=fa."instituteId" AND fa.status='ACTIVE'
          AND NOT fi.waived AND fi."dueDate"<${today} AND fi.amount>fi."paidAmount" ${studentScope}
        GROUP BY st."instituteId",st.id,st.name,st."studentCode" ORDER BY amount DESC,st.id LIMIT 10`,
      tx.course.findMany({ where: { instituteId: { in: ids }, ...(scope.courseId ? { id: scope.courseId } : {}) }, select: { id: true, name: true, code: true, instituteId: true }, orderBy: { name: "asc" } }),
    ]);

    function course(id: string | null) {
      if (!id) return null;
      if (!courseMetrics.has(id)) courseMetrics.set(id, emptyMetrics());
      return courseMetrics.get(id)!;
    }
    function update(row: GroupRow, fn: (metrics: AnalysisMetrics) => void, previous = false) {
      const branch = (previous ? branchPrevious : branchMetrics).get(row.instituteId)!;
      fn(branch);
      if (!previous) { const c = course(row.courseId); if (c) fn(c); }
    }
    for (const r of studentRows) {
      update(r, m => { m.activeStudents += Number(r.active); m.admissions += Number(r.admissions); m.linkedAdmissions += Number(r.linked); m.directAdmissions += Number(r.admissions)-Number(r.linked); });
      update(r, m => { m.admissions += Number(r.previousAdmissions); m.linkedAdmissions += Number(r.previousLinked); m.directAdmissions += Number(r.previousAdmissions)-Number(r.previousLinked); }, true);
    }
    for (const r of admissionTrendRows) trend.get(r.month)!.admissions=Number(r.count);
    for (const r of feeRows) {
      update(r, m => { m.feeBilled=plus(m.feeBilled,r.billed); m.feePaid=plus(m.feePaid,r.paid); m.outstandingFees=plus(m.outstandingFees,r.outstanding); m.overdueFees=plus(m.overdueFees,r.overdue); m.overdueStudents+=Number(r.students); m.overdueInstallments+=Number(r.installments); });
      [r.a0,r.a1,r.a2,r.a3].forEach((amount,i) => { const bucket=aging[i]!; bucket.amount=plus(bucket.amount,amount); bucket.installments += Number([r.n0,r.n1,r.n2,r.n3][i]); });
    }
    for (const r of paymentRows) {
      update(r, m => { m.collections=plus(m.collections,r.amount); }, r.period==='previous');
      if (r.period==='current') trend.get(r.month)!.income=plus(trend.get(r.month)!.income,r.amount);
    }
    for (const r of attendanceRows) update(r, m => { m.attendancePresent+=Number(r.present); m.attendanceTotal+=Number(r.total); }, r.period==='previous');
    for (const r of riskRows) {
      if (r.courseId === null) branchMetrics.get(r.instituteId)!.lowAttendanceStudents = Number(r.count);
      else { const c = course(r.courseId); if (c) c.lowAttendanceStudents = Number(r.count); }
    }
    for (const r of resultRows) update(r, m => { m.testAttempts+=Number(r.attempts); m.testPercentSum+=Number(r.percentSum ?? 0); m.assessedAttempts+=Number(r.assessed); m.passedAttempts+=Number(r.passed); }, r.period==='previous');
    for (const r of classRows) update(r, m => { m.classesScheduled+=Number(r.scheduled); m.classesCompleted+=Number(r.completed); m.classesCancelled+=Number(r.cancelled); m.upcomingClasses+=Number(r.upcoming); m.missingResults+=Number(r.missing); });
    for (const r of payrollRows) {
      const m=(r.period==='previous'?branchPrevious:branchMetrics).get(r.instituteId)!;
      m.payrollPaid=plus(m.payrollPaid,r.amount);
      if (r.period==='current') trend.get(r.month)!.payroll=plus(trend.get(r.month)!.payroll,r.amount);
    }
    for (const r of liabilityRows) { const m=branchMetrics.get(r.instituteId)!; m.payrollEarned=money(r.earned); m.payrollOutstanding=money(r.outstanding); }
    const categories = new Map<string,{ name: string; kind: string; amount: string }>();
    for (const r of expenseRows) {
      const m=(r.period==='previous'?branchPrevious:branchMetrics).get(r.instituteId)!;
      const field=r.kind==='INCOME'?'otherIncome':'expenses'; m[field]=plus(m[field],r.amount);
      if(r.period==='current') {
        const t=trend.get(r.month)!; t[field]=plus(t[field],r.amount);
        const key=`${r.kind}:${r.category}`; const c=categories.get(key)??{name:r.category,kind:r.kind,amount:'0.00'};
        c.amount=plus(c.amount,r.amount); categories.set(key,c);
      }
    }
    expenseCategories=[...categories.values()].sort((a,b)=>new Prisma.Decimal(b.amount).comparedTo(a.amount));
    funnelRows=leadRows.map(r=>{
      const metrics=emptyFunnel(); for(const field of FUNNEL_COUNTS) metrics[field]=Number(r[field]);
      return {instituteId:r.instituteId,courseId:r.courseId,source:r.source,metrics:combineFunnel([metrics])};
    });
    overdueStudents=topOverdue.map(r=>({...r,amount:money(r.amount),oldestDueDate:r.oldestDueDate.toISOString().slice(0,10)}));
    courses=courseRows;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, timeout: 30_000 });

  for (const t of trend.values()) if (!mixedScope) t.net=new Prisma.Decimal(t.income).plus(t.otherIncome).minus(t.payroll).minus(t.expenses).toFixed(2);
  const totals=combineMetrics([...branchMetrics.values()],mixedScope);
  const previous=combineMetrics([...branchPrevious.values()],mixedScope);
  const branchRows=branches.map(branch=>({...branch,metrics:combineMetrics([branchMetrics.get(branch.id)!],mixedScope),funnel:combineFunnel(funnelRows.filter(r=>r.instituteId===branch.id).map(r=>r.metrics))}));
  const sourceNames=["WALK_IN","REFERRAL","SOCIAL","PHONE","OTHER"];
  return {
    range:{from:range.from.toISOString().slice(0,10),to:range.to.toISOString().slice(0,10)},
    previousRange:{from:previousRange.from.toISOString().slice(0,10),to:previousRange.to.toISOString().slice(0,10)},
    snapshotDate:today.toISOString().slice(0,10), timezone:"Asia/Kolkata",
    scope:{instituteIds:ids,courseId:scope.courseId??null,batchId:scope.batchId??null,source:scope.source??null,mixedCostScope:mixedScope},
    totals,previous,branches:branchRows,
    courses:courses.map(c=>({...c,metrics:combineMetrics([courseMetrics.get(c.id)??emptyMetrics()],true)})),
    trend:[...trend.values()],aging,overdueStudents,expenseCategories,
    funnel:{totals:combineFunnel(funnelRows.map(r=>r.metrics)),
      bySource:sourceNames.filter(source=>!scope.source||scope.source===source).map(source=>({source,metrics:combineFunnel(funnelRows.filter(r=>r.source===source).map(r=>r.metrics))})),
      byCourse:[...new Set(funnelRows.map(r=>r.courseId))].map(id=>({course: courses.find(c=>c.id===id)??null, metrics:combineFunnel(funnelRows.filter(r=>r.courseId===id).map(r=>r.metrics))})),
    },
    definitions:[
      "Collections are non-voided fee payments by paidOn; payroll cash uses non-voided payout dates, including advances. Recorded expenses and other income use their entry dates. Net is a recorded cash movement, not accounting profit.",
      "Active students, fee coverage, outstanding fees, overdue aging and open follow-ups are current snapshots. Fee snapshots include active fee accounts, even for inactive students; waived unpaid amounts are excluded. They are not historical balances at the range end.",
      "Attendance excludes HOLIDAY records and cancelled sessions; LATE counts as present. Rates are weighted by attendance marks. No records means unavailable, not zero percent.",
      "Test results use their own non-cancelled session dates. Pass rate includes only attempts with a configured passing mark. Completed classes use scheduled end times, not proof the class actually ran.",
      "Funnel cohort = enquiries created in the selected IST dates, with their current statuses. Period conversions = first recorded CONVERTED activity in the dates, including older enquiries. Undated conversions are not assigned an invented date. Conversion time uses recorded activity timestamps.",
      "Payroll earnings/outstanding are recorded line items for calendar months touched by the range; analytics does not generate missing line items. Payroll and expense costs remain branch-wide under course/batch filters, so scoped net is unavailable.",
      "Student/fee course and batch filters use current enrollment mappings; attendance/results use their scheduled batch/course. Enquiry source/course uses its current profile. Low-attendance counts identify students below 75% in at least one course and deduplicate each student within a branch.",
      "Inactive branches are excluded by default and included only when selected. Financial corrections/refunds, academic-session models and legacy opening-balance imports are not added by this report; future implementations must extend these definitions explicitly.",
    ],
  };

}

export type AnalysisReport = Awaited<ReturnType<typeof buildAnalysisReport>>;

/** The CSV uses exactly the same scoped report as the screen. */
export function analysisCsv(report: AnalysisReport): string {
  const text = (value: string) => /^[=+\-@]/.test(value) ? `'${value}` : value;
  const rows: string[][] = [["Section","Scope","Metric","Value"]];
  rows.push(["Filters","Selected report","From",report.range.from],["Filters","Selected report","To",report.range.to],
    ["Filters","Selected report","Previous period from",report.previousRange.from],
    ["Filters","Selected report","Previous period to",report.previousRange.to],
    ["Filters","Selected report","Current snapshot date",report.snapshotDate],
    ["Filters","Selected report","Course",report.scope.courseId??"All"],
    ["Filters","Selected report","Batch",report.scope.batchId??"All"],
    ["Filters","Selected report","Source",report.scope.source??"All"],
    ["Filters","Selected report","Selected branch IDs",report.scope.instituteIds.join("; ")]);
  const periodFields = new Set(["admissions","linkedAdmissions","directAdmissions","collections","otherIncome","payrollPaid","expenses","netCash","attendancePresent","attendanceTotal","attendanceRate","testAttempts","testAverage","assessedAttempts","passedAttempts","passRate"]);
  function metrics(label: string, data: AnalysisMetrics, periodOnly = false) {
    for (const [key,value] of Object.entries(data)) if (key!=="testPercentSum" && (!periodOnly || periodFields.has(key))) rows.push(["Metrics",text(label),key,value===null?"Unavailable":String(value)]);
  }
  metrics("Selected branches total",report.totals);
  metrics("Previous equal-length period",report.previous,true);
  for(const branch of report.branches) metrics(`${branch.name} (${branch.code})${branch.isActive?'':' [inactive]'}`,branch.metrics);
  for(const course of report.courses) {
    for(const key of ["activeStudents","admissions","collections","overdueFees","attendanceRate","testAverage","passRate"] as const)
      rows.push(["Course",text(`${report.branches.find(b=>b.id===course.instituteId)?.name??course.instituteId} / ${course.name} (${course.code})`),key,course.metrics[key]===null?"Unavailable":String(course.metrics[key])]);
  }
  for(const [key,value] of Object.entries(report.funnel.totals)) if(key!=="conversionDaysSum") rows.push(["Funnel","Selected branches total",key,value===null?"Unavailable":String(value)]);
  for(const source of report.funnel.bySource) for(const key of ["enquiries","converted","conversionRate","lost","conversionsInRange","overdueFollowUps","averageConversionDays"] as const)
    rows.push(["Funnel source",source.source,key,source.metrics[key]===null?"Unavailable":String(source.metrics[key])]);
  for(const course of report.funnel.byCourse) for(const key of ["enquiries","converted","conversionRate","conversionsInRange","openPipeline","overdueFollowUps"] as const)
    rows.push(["Funnel course",text(course.course?`${report.branches.find(b=>b.id===course.course!.instituteId)?.name??course.course.instituteId} / ${course.course.name}`:"No course assigned"),key,course.metrics[key]===null?"Unavailable":String(course.metrics[key])]);
  for(const bucket of report.aging) rows.push(["Current overdue aging",bucket.label,"Amount",bucket.amount],["Current overdue aging",bucket.label,"Installments",String(bucket.installments)]);
  for(const item of report.trend) for(const [key,value] of Object.entries(item)) if(key!=="label") rows.push(["Monthly trend",item.label,key,value===null?"Unavailable":String(value)]);
  for(const category of report.expenseCategories) rows.push(["Recorded category",text(category.name),category.kind,category.amount]);
  for(const definition of report.definitions) rows.push(["Definition","Selected report","",definition]);
  return toCsv(rows);
}
