"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { apiFetch, ApiClientError } from "@/lib/api";
import { Input } from "@/components/ui/Input";
import { Dropdown } from "@/components/ui/Dropdown";
import { Button } from "@/components/ui/Button";
import { Tabs } from "@/components/ui/Tabs";
import { ExportButton } from "@/components/ui/ExportButton";
import { SkeletonRow } from "@/components/ui/Skeleton";
import { todayInput } from "@/lib/format";
import { ENQUIRY_SOURCE_LABELS, type EnquirySource } from "@/lib/types";
import { BusinessOverview } from "./BusinessOverview";
import { AdmissionsFunnel } from "./AdmissionsFunnel";
import { EnquiryAnalysisModal } from "./EnquiryAnalysisModal";
import type { AnalysisBranch, AnalysisLookups, BusinessAnalysis, EnquiryDrilldown } from "@/lib/analysis-types";

function relativeDate(day:string,offset:number){const date=new Date(`${day}T00:00:00Z`);date.setUTCDate(date.getUTCDate()+offset);return date.toISOString().slice(0,10);}

export function BusinessAnalytics({ kind, funnelOnly=false }: { kind: "institute" | "organization"; funnelOnly?: boolean }) {
  const organization=kind==='organization';
  const {user,enterInstitute}=useAuth();const router=useRouter();const search=useSearchParams();
  const [from,setFrom]=useState('');const [to,setTo]=useState('');
  const [courseId,setCourseId]=useState('');const [batchId,setBatchId]=useState('');const [source,setSource]=useState('');
  const [includeInactive,setIncludeInactive]=useState(false);const [selectedIds,setSelectedIds]=useState<string[]|null>(null);
  const [available,setAvailable]=useState<AnalysisBranch[]>([]);const [lookups,setLookups]=useState<AnalysisLookups>({courses:[],batches:[]});
  const [data,setData]=useState<BusinessAnalysis|null>(null);const [error,setError]=useState<string|null>(null);const [lookupError,setLookupError]=useState<string|null>(null);
  const [loading,setLoading]=useState(true);const [reload,setReload]=useState(0);const [panel,setPanel]=useState('overview');
  const [entering,setEntering]=useState<string|null>(null);const [drilldown,setDrilldown]=useState<EnquiryDrilldown|null>(null);
  const showingFunnel=funnelOnly||panel==='admissions';
  const endpoint=organization?'/analytics/organization':'/analytics/overview';
  const params=new URLSearchParams({from,to});
  if(courseId&&!organization)params.set('courseId',courseId);
  if(batchId&&!organization&&!showingFunnel)params.set('batchId',batchId);
  if(source&&showingFunnel)params.set('source',source);
  if(organization){params.set('includeInactive',String(includeInactive));if(selectedIds?.length)params.set('instituteIds',selectedIds.join(','));}
  const query=params.toString();
  const validation=!from||!to?'Choose both From and To dates.':from>to?'From date must not be after To date.':organization&&selectedIds?.length===0?'Select at least one branch.':null;

  useEffect(()=>{const today=todayInput();setFrom(search.get('from')??relativeDate(today,-89));setTo(search.get('to')??today);setCourseId(search.get('courseId')??'');setBatchId('');},[search]);
  useEffect(()=>{
    if(organization)return;
    const controller=new AbortController();setLookupError(null);
    apiFetch<AnalysisLookups>('/analytics/lookups',{signal:controller.signal}).then(value=>{if(!controller.signal.aborted)setLookups(value);})
      .catch(err=>{if(!controller.signal.aborted)setLookupError(err instanceof ApiClientError?err.message:'Course filters could not be loaded.');});
    return ()=>controller.abort();
  },[organization,user?.currentInstituteId,reload]);
  useEffect(()=>{
    if(validation){setLoading(false);return;}
    const controller=new AbortController();setLoading(true);setError(null);setDrilldown(null);
    apiFetch<BusinessAnalysis>(`${endpoint}?${query}`,{signal:controller.signal})
      .then(value=>{if(!controller.signal.aborted){setData(value);setAvailable(value.availableBranches);}})
      .catch(err=>{if(!controller.signal.aborted)setError(err instanceof ApiClientError?err.message:'Could not load analysis.');})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[endpoint,query,validation,reload]);

  function preset(value:string){const today=todayInput();if(value==='month'){setFrom(`${today.slice(0,7)}-01`);setTo(today);}else if(value==='last-month'){const d=new Date(`${today.slice(0,7)}-01T00:00:00Z`);d.setUTCDate(0);setFrom(`${d.toISOString().slice(0,7)}-01`);setTo(d.toISOString().slice(0,10));}else if(value==='year'){setFrom(`${today.slice(0,4)}-01-01`);setTo(today);}else{setFrom(relativeDate(today,value==='30'?-29:-89));setTo(today);}}
  async function openBranch(branch:AnalysisBranch){if(!branch.isActive)return;setEntering(branch.id);setError(null);try{await enterInstitute(branch.id);router.push(`/analytics?${new URLSearchParams({from,to,tab:'institute'})}`);}catch(err){setError(err instanceof ApiClientError?err.message:'Could not open branch.');}finally{setEntering(null);}}

  return <div className="min-w-0 space-y-6">
    {organization&&<div><p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{user?.organization?.name??'Organization'}</p><h1 className="font-display mt-1 text-3xl font-bold text-foreground">Organization analytics</h1><p className="mt-2 text-sm text-muted-foreground">Compare branches, prioritize collections, and see where admissions and teaching need attention.</p></div>}
    {organization&&<Tabs tabs={[{id:'overview',label:'Business overview'},{id:'admissions',label:'Admissions funnel'}]} activeId={panel} onChange={setPanel}/>}
    <div className="space-y-4 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap gap-2">{[['month','This month'],['last-month','Last month'],['30','Last 30 days'],['90','Last 90 days'],['year','This year']].map(([value,label])=><button key={value} type="button" onClick={()=>preset(value)} className="rounded-full border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-secondary">{label}</button>)}</div>
      <div className="grid min-w-0 grid-cols-2 items-end gap-3 lg:grid-cols-4">
        <Input id={`${kind}-analysis-from`} label="From" type="date" value={from} onChange={e=>setFrom(e.target.value)}/><Input id={`${kind}-analysis-to`} label="To" type="date" value={to} onChange={e=>setTo(e.target.value)}/>
        {!organization&&<Dropdown label="Course" value={courseId} onChange={value=>{setCourseId(value);setBatchId('');}} options={[{value:'',label:'All courses'},...lookups.courses.map(c=>({value:c.id,label:`${c.name} (${c.code})${c.isActive?'':' · Archived'}`}))]}/>}
        {!organization&&courseId&&!showingFunnel&&<Dropdown label="Batch" value={batchId} onChange={setBatchId} options={[{value:'',label:'All batches'},...lookups.batches.filter(b=>b.courseId===courseId).map(b=>({value:b.id,label:`${b.name}${b.isActive?'':' · Archived'}`}))]}/>}
        {showingFunnel&&<Dropdown label="Enquiry source" value={source} onChange={setSource} options={[{value:'',label:'All sources'},...Object.entries(ENQUIRY_SOURCE_LABELS).map(([value,label])=>({value,label}))]}/>}
        <div className="col-span-2 flex items-center gap-2 lg:col-span-1"><Button variant="secondary" onClick={()=>setReload(n=>n+1)} disabled={loading||!!validation}>Refresh</Button>{!validation&&<ExportButton path={`${endpoint}/export.csv?${query}`} filename={`${kind}-analysis-${from}-${to}.csv`} title="Export selected analysis as CSV"/>}</div>
      </div>
      {organization&&<div className="space-y-3 border-t border-border pt-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><label className="flex items-center gap-2 text-sm text-foreground"><input type="checkbox" checked={includeInactive} onChange={e=>{setIncludeInactive(e.target.checked);setSelectedIds(null);}} className="h-4 w-4 accent-primary"/>Include inactive branches (history)</label><button type="button" onClick={()=>setSelectedIds(null)} className="text-sm font-medium text-primary underline underline-offset-4">Select all eligible branches</button></div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{available.filter(b=>includeInactive||b.isActive).map(branch=><label key={branch.id} className="flex min-w-0 items-center gap-2 rounded-lg border border-border p-2.5 text-sm text-foreground"><input type="checkbox" checked={selectedIds===null||selectedIds.includes(branch.id)} onChange={e=>{const current=selectedIds??available.filter(b=>includeInactive||b.isActive).map(b=>b.id);setSelectedIds(e.target.checked?[...current,branch.id]:current.filter(id=>id!==branch.id));}} className="h-4 w-4 shrink-0 accent-primary"/><span className="min-w-0 break-words">{branch.name}{!branch.isActive&&' · Inactive'}</span></label>)}</div>
      </div>}
      <p className="text-xs leading-relaxed text-muted-foreground">Dates are inclusive. Enquiry timestamps use IST. Academic-session filters will require session records (RF-05). {showingFunnel?'Source filtering applies to enquiry metrics; direct admission counts remain scoped by branch/course and admission date.':'Current balances and enrollment are labeled separately from period activity.'}</p>
      {lookupError&&<p role="alert" className="text-sm text-warning">{lookupError}</p>}
    </div>
    {(error||validation)&&<div role="alert" className="rounded-xl border border-danger/30 bg-danger-soft p-4 text-sm text-danger">{error??validation}{error&&<button type="button" onClick={()=>setReload(n=>n+1)} className="ml-3 font-semibold underline">Retry</button>}</div>}
    {loading?<div aria-label="Loading analysis" className="space-y-4"><SkeletonRow lines={4}/><SkeletonRow lines={6}/></div>:!error&&!validation&&data?<>
      <div className="rounded-xl bg-secondary/50 px-4 py-3 text-xs leading-relaxed text-muted-foreground">Scope: {organization?`${data.branches.length} selected branch${data.branches.length===1?'':'es'}${includeInactive?' (inactive history included)':' (active only)'}`:user?.institute?.name??'Current institute'}{courseId&&!organization?` · ${lookups.courses.find(c=>c.id===courseId)?.name??'Selected course'}`:''}{batchId&&!showingFunnel?` · ${lookups.batches.find(b=>b.id===batchId)?.name??'Selected batch'}`:''}{source&&showingFunnel?` · ${ENQUIRY_SOURCE_LABELS[source as EnquirySource]}`:''}. Current snapshots: {data.snapshotDate}.</div>
      {showingFunnel?<AdmissionsFunnel data={data} organization={organization} onDrilldown={setDrilldown}/>:<BusinessOverview data={data} organization={organization} entering={entering} onOpenBranch={openBranch} onFunnel={()=>{if(organization)setPanel('admissions');else router.push(`/analytics?${new URLSearchParams({from,to,tab:'admissions',...(courseId?{courseId}:{})})}`);}}/>}
      <details className="rounded-xl border border-border bg-card p-4"><summary className="cursor-pointer text-sm font-semibold text-foreground">How these figures are calculated</summary><ul className="mt-3 list-disc space-y-2 pl-5 text-xs leading-relaxed text-muted-foreground">{data.definitions.map(item=><li key={item}>{item}</li>)}</ul></details>
    </>:null}
    <EnquiryAnalysisModal endpoint={endpoint} params={query} target={drilldown} onClose={()=>setDrilldown(null)}/>
  </div>;
}
