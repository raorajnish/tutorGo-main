"use client";

import { useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { Dropdown } from "@/components/ui/Dropdown";
import { AnalysisSection, AnalysisTable, MetricCard, comparison, percent } from "./AnalysisPieces";
import { FinanceChart } from "./FinanceChart";
import { TrendChart } from "@/components/dashboard/TrendChart";
import { formatMoney } from "@/lib/money";
import { formatDate } from "@/lib/format";
import type { AnalysisBranch, BusinessAnalysis } from "@/lib/analysis-types";

export function BusinessOverview({ data, organization, onOpenBranch, entering, onFunnel }: {
  data: BusinessAnalysis; organization: boolean; onOpenBranch: (branch: AnalysisBranch) => void; entering: string | null; onFunnel: () => void;
}) {
  const [sort,setSort]=useState('overdue');
  const m=data.totals;const p=data.previous;
  const insights:{title:string;body:string;tone:'warning'|'danger'|'primary';action?:React.ReactNode}[]=[];
  if(Number(m.overdueFees)>0)insights.push({title:'Prioritize overdue fee collection',body:`${formatMoney(m.overdueFees)} is overdue across ${m.overdueStudents} students and ${m.overdueInstallments} installments. ${formatMoney(data.aging[3].amount)} is more than 60 days overdue. Start with the largest balances below.`,tone:'warning'});
  if(m.attendanceRate!==null&&m.attendanceRate<75)insights.push({title:'Attendance needs attention',body:`Presence is ${percent(m.attendanceRate)} across ${m.attendanceTotal} non-holiday marks. Review student attendance and course comparisons before deciding which batches need follow-up.`,tone:'danger',action:!organization?<Link href={`/analytics?tab=students&from=${data.range.from}&to=${data.range.to}`} className="text-sm font-medium underline underline-offset-4">Review student analysis</Link>:undefined});
  if(m.classesCompleted>0&&m.attendanceTotal===0)insights.push({title:'Attendance evidence is missing',body:`${m.classesCompleted} classes have passed their scheduled end, but no eligible attendance marks are recorded in this range. A missing rate is not zero attendance.`,tone:'warning'});
  if(m.missingResults>0)insights.push({title:'Complete pending test results',body:`${m.missingResults} present test attendees still have no marks in completed test sessions. Published performance only represents recorded results.`,tone:'warning'});
  if(m.netCash!==null&&Number(m.netCash)<0)insights.push({title:'Recorded outflows exceed inflows',body:`Recorded cash movement is ${formatMoney(m.netCash)}. Compare payroll payouts and expense categories with fee collections and other income. This is not an accounting profit/loss figure.`,tone:'danger'});
  if(p.admissions>0&&m.admissions<p.admissions)insights.push({title:'Admissions are below the previous period',body:`${m.admissions} admissions versus ${p.admissions} in the preceding equal-length period. Review enquiry sources, conversion and missed follow-ups; seasonality can also affect the comparison.`,tone:'primary',action:<Button variant="ghost" onClick={onFunnel}>Review admissions funnel</Button>});
  if(data.funnel.totals.overdueFollowUps>0&&!data.scope.batchId)insights.push({title:'Enquiry follow-ups are overdue',body:`${data.funnel.totals.overdueFollowUps} current open enquiries have missed their next follow-up date. These are actionable leads, independent of the selected reporting period.`,tone:'warning',action:<Button variant="ghost" onClick={onFunnel}>Review follow-up work</Button>});
  const branches=[...data.branches].sort((a,b)=>sort==='admissions'?b.metrics.admissions-a.metrics.admissions:sort==='attendance'?(a.metrics.attendanceRate??101)-(b.metrics.attendanceRate??101):sort==='cash'?Number(a.metrics.netCash??0)-Number(b.metrics.netCash??0):Number(b.metrics.overdueFees)-Number(a.metrics.overdueFees));

  return <div className="space-y-8">
    <AnalysisSection title="Performance at a glance" description={`Period activity: ${formatDate(data.range.from)} – ${formatDate(data.range.to)}. Comparisons use ${formatDate(data.previousRange.from)} – ${formatDate(data.previousRange.to)}, an equal number of days.`}>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <MetricCard label="Fee collections" value={formatMoney(m.collections)} note="Actual non-voided fee payments in the period." change={comparison(Number(m.collections),Number(p.collections),true)} good={Number(m.collections)>=Number(p.collections)}/>
        <MetricCard label="Admissions" value={m.admissions} note={`${m.linkedAdmissions} enquiry-linked · ${m.directAdmissions} direct admissions.`} change={comparison(m.admissions,p.admissions)} good={m.admissions>=p.admissions}/>
        <MetricCard label="Attendance" value={percent(m.attendanceRate)} note={`${m.attendancePresent} present/late of ${m.attendanceTotal} eligible marks.`} change={m.attendanceRate!==null&&p.attendanceRate!==null?`${m.attendanceRate-p.attendanceRate>=0?'+':''}${Math.round((m.attendanceRate-p.attendanceRate)*10)/10} percentage points vs previous period`:undefined} good={m.attendanceRate!==null&&p.attendanceRate!==null?m.attendanceRate>=p.attendanceRate:undefined}/>
        <MetricCard label="Net recorded cash" value={m.netCash===null?'—':formatMoney(m.netCash)} note={data.scope.mixedCostScope?'Unavailable: course/batch fees and branch-wide costs have different scopes.':'Fee collections + other income − payroll payouts − recorded expenses.'} change={m.netCash!==null&&p.netCash!==null?comparison(Number(m.netCash),Number(p.netCash),true):undefined} good={m.netCash!==null?Number(m.netCash)>=0:undefined}/>
      </div>
    </AnalysisSection>

    <AnalysisSection title="Decision focus" description="Evidence-based prompts from your records. These do not automatically change fees, attendance or enquiry statuses.">
      {insights.length?<div className="grid gap-3 lg:grid-cols-2">{insights.slice(0,6).map(insight=><article key={insight.title} className={`rounded-xl border p-4 ${insight.tone==='danger'?'border-danger/25 bg-danger-soft':insight.tone==='warning'?'border-warning/25 bg-warning-soft':'border-border bg-card'}`}>
        <h3 className="font-semibold text-foreground">{insight.title}</h3><p className="mt-2 text-sm leading-relaxed text-muted-foreground">{insight.body}</p>{insight.action&&<div className="mt-3">{insight.action}</div>}
      </article>)}</div>:<p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">No attention flags from the available data. Review sample sizes and collection/teaching records below; a quiet report does not prove every workflow is complete.</p>}
    </AnalysisSection>

    {organization&&<AnalysisSection title="Which branches need attention?" description="Current arrears are separate from period collections. Attendance uses weighted marks; inactive branches included in the report are labeled." action={<div className="w-full sm:w-56"><Dropdown label="Sort branches" value={sort} onChange={setSort} options={[{value:'overdue',label:'Largest overdue balance'},{value:'cash',label:'Lowest net recorded cash'},{value:'attendance',label:'Lowest attendance'},{value:'admissions',label:'Most admissions'}]}/></div>}>
      <AnalysisTable columns={['Branch','Admissions','Collections','Current overdue','Attendance','Net cash']} rows={branches.map(branch=>({
        id:branch.id,title:branch.name,subtitle:`${branch.code} · ${branch.metrics.activeStudents} active students${branch.isActive?'':' · Inactive / history only'}`,
        cells:[branch.metrics.admissions,formatMoney(branch.metrics.collections),formatMoney(branch.metrics.overdueFees),percent(branch.metrics.attendanceRate),branch.metrics.netCash===null?'—':formatMoney(branch.metrics.netCash)],
        action:<Button variant="secondary" disabled={!branch.isActive||!!entering} onClick={()=>onOpenBranch(branch)}>{entering===branch.id?'Opening…':branch.isActive?'Open branch analysis':'History only'}</Button>,
      }))} empty="No branches selected or no eligible branches exist yet."/>
    </AnalysisSection>}

    <AnalysisSection title="Cash movement and cost mix" description={data.scope.mixedCostScope?'Fee collections are course/batch-filtered. Payroll, other income and expenses remain branch-wide; do not interpret the lines as course profitability.':'Cash movement uses payout/payment dates. Other-income categories are inflows, not expenses. Payroll earnings are reported separately below.'}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCard label="Payroll payouts" value={formatMoney(m.payrollPaid)} note="Non-voided payouts by paid date, including advances."/>
        <MetricCard label="Recorded expenses" value={formatMoney(m.expenses)} note="Expense-category entries in the selected dates."/>
        <MetricCard label="Other income" value={formatMoney(m.otherIncome)} note="Income-category entries; separate from student fees."/>
        <MetricCard label="Payroll still payable" value={formatMoney(m.payrollOutstanding)} note={`${formatMoney(m.payrollEarned)} recorded earnings in calendar months touched by the range. Missing line items are not generated here.`}/>
      </div>
      <div className="min-w-0 rounded-xl border border-border bg-card p-3 sm:p-5"><FinanceChart showNet={!data.scope.mixedCostScope} data={data.trend.map(t=>({label:t.label,income:Number(t.income),otherIncome:Number(t.otherIncome),payroll:Number(t.payroll),expenses:Number(t.expenses),net:Number(t.net??0)}))}/></div>
      <AnalysisTable columns={['Category','Type','Recorded amount']} rows={data.expenseCategories.map(c=>({id:`${c.kind}:${c.name}`,title:c.name,cells:[c.kind==='INCOME'?'Other income':'Expense',formatMoney(c.amount)]}))}/>
    </AnalysisSection>

    <AnalysisSection title="Current fee exposure" description={`Snapshot as of ${formatDate(data.snapshotDate)} for active fee accounts, including accounts of inactive students. Waived unpaid amounts are excluded. Changing the period does not reconstruct historical arrears.`}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCard label="Active students now" value={m.activeStudents} note="Current active enrollment in the selected scope."/>
        <MetricCard label="Outstanding fees" value={formatMoney(m.outstandingFees)} note="All unpaid, non-waived active-account installments, including future dues."/>
        <MetricCard label="Overdue fees" value={formatMoney(m.overdueFees)} note={`${m.overdueStudents} students · ${m.overdueInstallments} installments past due.`}/>
        <MetricCard label="Fee coverage" value={percent(m.feeCoverage)} note={`${formatMoney(m.feePaid)} paid against ${formatMoney(m.feeBilled)} adjusted active-account charges.`}/>
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{data.aging.map(bucket=><MetricCard key={bucket.label} label={bucket.label} value={formatMoney(bucket.amount)} note={`${bucket.installments} overdue installments`}/>)}</div>
      <AnalysisTable columns={['Largest overdue balances','Outstanding overdue','Oldest due date']} rows={data.overdueStudents.map(st=>({id:st.studentId,title:st.name,subtitle:`${st.studentCode}${organization?` · ${data.availableBranches.find(b=>b.id===st.instituteId)?.name??''}`:''}`,cells:[formatMoney(st.amount),formatDate(st.oldestDueDate)]}))} empty="No overdue balances in the selected scope."/>
    </AnalysisSection>

    <AnalysisSection title="Enrollment and teaching quality" description="Use recorded outcomes and sample sizes to identify where follow-up or teaching support is needed. A missing rate means there is no eligible data.">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <MetricCard label="Classes completed" value={m.classesCompleted} note={`${m.classesScheduled} scheduled · ${m.upcomingClasses} upcoming; completion uses scheduled end time.`}/>
        <MetricCard label="Cancelled classes" value={m.classesCancelled} note={`${percent(m.classesScheduled?Math.round(m.classesCancelled/m.classesScheduled*1000)/10:null)} of scheduled classes in the range.`}/>
        <MetricCard label="Average test score" value={percent(m.testAverage)} note={`Attempt-weighted percentage across ${m.testAttempts} recorded results.`}/>
        <MetricCard label="Test pass rate" value={percent(m.passRate)} note={`${m.passedAttempts} passed of ${m.assessedAttempts} attempts with passing marks set; ${m.missingResults} results pending.`}/>
      </div>
      <div className="min-w-0"><TrendChart title="Admissions by month" data={data.trend.map(t=>({label:t.label,value:t.admissions}))}/></div>
      <AnalysisTable columns={['Course','Active now','Admissions','Collections','Current overdue','Attendance','Test average']} rows={data.courses.map(c=>({
        id:c.id,title:c.name,subtitle:organization?`${data.availableBranches.find(b=>b.id===c.instituteId)?.name??''} · ${c.code}`:c.code,
        cells:[c.metrics.activeStudents,c.metrics.admissions,formatMoney(c.metrics.collections),formatMoney(c.metrics.overdueFees),percent(c.metrics.attendanceRate),percent(c.metrics.testAverage)],
      }))}/>
    </AnalysisSection>
  </div>;
}
