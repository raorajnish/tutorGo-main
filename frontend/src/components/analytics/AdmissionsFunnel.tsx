"use client";

import { Button } from "@/components/ui/Button";
import { AnalysisSection, AnalysisTable, MetricCard, percent } from "./AnalysisPieces";
import { ENQUIRY_SOURCE_LABELS, type EnquirySource } from "@/lib/types";
import type { BusinessAnalysis, EnquiryDrilldown } from "@/lib/analysis-types";

export function AdmissionsFunnel({ data, organization, onDrilldown }: { data: BusinessAnalysis; organization: boolean; onDrilldown: (target: EnquiryDrilldown) => void }) {
  const f=data.funnel.totals;
  const sources=data.funnel.bySource.filter(row=>row.metrics.enquiries>0);
  const strongest=[...sources].filter(row=>row.metrics.enquiries>=5).sort((a,b)=>(b.metrics.conversionRate??0)-(a.metrics.conversionRate??0))[0];
  return <div className="space-y-8">
    <AnalysisSection title="Admissions funnel" description="Separate new-enquiry quality from conversion activity. A June enquiry converted in July is a July conversion, but not a new July enquiry.">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <MetricCard label="New enquiries" value={f.enquiries} note="Created in the selected dates (IST)."/>
        <MetricCard label="Cohort conversion" value={percent(f.conversionRate)} note={`${f.converted} of these enquiries are converted now. This cohort can continue converting later.`}/>
        <MetricCard label="Conversions in period" value={f.conversionsInRange} note="First recorded conversion events, including enquiries created earlier."/>
        <MetricCard label="Time to convert" value={f.averageConversionDays===null?'—':`${f.averageConversionDays} days`} note={`Average for ${f.timedConversions} dated conversions in the creation cohort.`}/>
      </div>
      <div className="flex flex-wrap gap-2"><Button variant="secondary" onClick={()=>onDrilldown({mode:'cohort',title:'New-enquiry cohort'})}>View new enquiries</Button><Button variant="secondary" onClick={()=>onDrilldown({mode:'conversions',title:'Conversions recorded in period'})}>View period conversions</Button></div>
      {f.undatedConversions>0&&<p className="rounded-xl bg-warning-soft p-3 text-sm text-warning">{f.undatedConversions} converted cohort enquiries have no recorded conversion timestamp. They count toward cohort conversion, not dated conversion activity or conversion time.</p>}
    </AnalysisSection>

    <AnalysisSection title="Where the cohort stands now" description="These are mutually exclusive current statuses, not assumed sequential stages. A direct conversion does not imply a recorded contact attempt.">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{([['NEW','New',f.new],['CONTACTED','Contacted',f.contacted],['CONVERTED','Converted',f.converted],['LOST','Lost',f.lost]] as const).map(([status,label,count])=><button key={status} onClick={()=>onDrilldown({mode:'cohort',status,title:`${label} enquiries in the cohort`})} className="rounded-xl border border-border bg-card p-4 text-left transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <span className="text-xs text-muted-foreground">{label}</span><span className="font-display mt-2 block text-2xl font-semibold text-foreground">{count}</span><span className="mt-2 block text-xs text-muted-foreground">{percent(f.enquiries?Math.round(count/f.enquiries*1000)/10:null)} of cohort · View</span>
      </button>)}</div>
      <p className="text-xs text-muted-foreground">{f.contactedEver} cohort enquiries have a recorded contact attempt/current contacted status. Direct admissions: {data.totals.directAdmissions}; enquiry-linked admissions: {data.totals.linkedAdmissions}, based on admission dates.</p>
    </AnalysisSection>

    <AnalysisSection title="Follow-up work to prioritize" description={`Current open pipeline as of ${data.snapshotDate}, across all enquiry creation dates matching the branch/course/source filters.`}>
      <div className="grid gap-3 sm:grid-cols-3">
        <MetricCard label="Overdue follow-ups" value={f.overdueFollowUps} note="Open enquiries with a follow-up date before today."/>
        <MetricCard label="Due today" value={f.dueToday} note="Open enquiries due for follow-up today."/>
        <MetricCard label="No next follow-up" value={f.missingFollowUp} note="Open enquiries without a planned follow-up date."/>
      </div>
      <div className="flex flex-wrap gap-2"><Button variant="secondary" onClick={()=>onDrilldown({mode:'followups',title:'Overdue enquiry follow-ups'})}>Review overdue follow-ups</Button><Button variant="secondary" onClick={()=>onDrilldown({mode:'missing-followup',title:'Open enquiries without follow-up dates'})}>Review unplanned follow-ups</Button><Button variant="ghost" onClick={()=>onDrilldown({mode:'open',title:'All current open enquiries'})}>Open pipeline ({f.openPipeline})</Button></div>
    </AnalysisSection>

    <AnalysisSection title="Which sources produce admissions?" description="Compare both volume and conversion. This is conversion effectiveness, not advertising ROI: campaign costs are not recorded.">
      {strongest&&<p className="rounded-xl border border-success/25 bg-success-soft p-4 text-sm text-success">Among sources with at least 5 enquiries, {ENQUIRY_SOURCE_LABELS[strongest.source as EnquirySource]} has the highest current cohort conversion ({percent(strongest.metrics.conversionRate)} from {strongest.metrics.enquiries} enquiries). Compare cohort age and volume before reallocating spend.</p>}
      <AnalysisTable columns={['Source','Enquiries','Converted','Conversion','Lost','Overdue follow-ups']} rows={data.funnel.bySource.map(row=>({
        id:row.source,title:ENQUIRY_SOURCE_LABELS[row.source as EnquirySource]??row.source,
        subtitle:row.metrics.enquiries<5?'Small sample: interpret conversion cautiously.':undefined,
        cells:[row.metrics.enquiries,row.metrics.converted,percent(row.metrics.conversionRate),row.metrics.lost,row.metrics.overdueFollowUps],
        action:<Button variant="ghost" onClick={()=>onDrilldown({mode:'cohort',source:row.source,title:`${ENQUIRY_SOURCE_LABELS[row.source as EnquirySource]} enquiry cohort`})}>View enquiries</Button>,
      }))}/>
    </AnalysisSection>

    <AnalysisSection title="Course demand and conversion" description="Identify courses attracting enquiries but not admissions. Unassigned enquiries remain visible instead of disappearing from totals.">
      <AnalysisTable columns={['Course','Enquiries','Converted','Conversion','Period conversions','Open pipeline']} rows={data.funnel.byCourse.map(row=>({
        id:row.course?.id??'unassigned',title:row.course?.name??'No course assigned',subtitle:organization&&row.course?data.availableBranches.find(b=>b.id===row.course!.instituteId)?.name:row.course?.code,
        cells:[row.metrics.enquiries,row.metrics.converted,percent(row.metrics.conversionRate),row.metrics.conversionsInRange,row.metrics.openPipeline],
        action:!organization&&row.course?<Button variant="ghost" onClick={()=>onDrilldown({mode:'cohort',courseId:row.course!.id,title:`${row.course!.name} enquiry cohort`})}>View enquiries</Button>:undefined,
      }))}/>
    </AnalysisSection>
  </div>;
}
