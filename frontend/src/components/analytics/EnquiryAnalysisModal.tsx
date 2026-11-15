"use client";

import { useEffect, useState } from "react";
import { apiFetch, ApiClientError } from "@/lib/api";
import { Modal } from "@/components/ui/Modal";
import { Pagination } from "@/components/ui/Pagination";
import { SkeletonRow } from "@/components/ui/Skeleton";
import { AnalysisTable } from "./AnalysisPieces";
import { formatDate } from "@/lib/format";
import { ENQUIRY_SOURCE_LABELS, ENQUIRY_STATUS_LABELS, type EnquirySource, type EnquiryStatus } from "@/lib/types";
import type { EnquiryAnalysisDetails, EnquiryDrilldown } from "@/lib/analysis-types";

export function EnquiryAnalysisModal({ endpoint, params, target, onClose }: { endpoint: string; params: string; target: EnquiryDrilldown | null; onClose: () => void }) {
  const [page,setPage]=useState(1);
  const [data,setData]=useState<EnquiryAnalysisDetails|null>(null);
  const [error,setError]=useState<string|null>(null);
  const [loading,setLoading]=useState(false);
  useEffect(()=>{setPage(1);setData(null);},[target,params]);
  useEffect(()=>{
    if(!target)return;
    const controller=new AbortController();
    setLoading(true);setError(null);
    const query=new URLSearchParams(params);query.set('mode',target.mode);query.set('page',String(page));
    if(target.source)query.set('source',target.source);
    if(target.status)query.set('status',target.status);
    if(target.courseId)query.set('courseId',target.courseId);
    apiFetch<EnquiryAnalysisDetails>(`${endpoint}/enquiries?${query}`,{signal:controller.signal})
      .then(value=>{if(!controller.signal.aborted)setData(value);})
      .catch(err=>{if(!controller.signal.aborted)setError(err instanceof ApiClientError?err.message:'Could not load enquiries.');})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[endpoint,params,target,page]);
  return <Modal open={!!target} onClose={onClose} title={target?.title??'Enquiry details'} width="xl" description={target?.mode==='cohort'?'Enquiries created in the selected dates; statuses reflect their current state.':target?.mode==='conversions'?'First recorded conversion activity in the selected dates, including older enquiries.':'Current open enquiries; this action list is independent of the report period.'}>
    {error&&<p role="alert" className="mb-4 rounded-xl bg-danger-soft p-3 text-sm text-danger">{error}</p>}
    {loading?<SkeletonRow lines={6}/>:<AnalysisTable columns={['Enquiry','Source','Status','Created','Converted','Next follow-up']} rows={(data?.rows??[]).map(row=>({
      id:row.id,title:row.name,subtitle:`${row.institute.name} · ${row.course?.name??'No course assigned'}`,
      cells:[ENQUIRY_SOURCE_LABELS[row.source as EnquirySource]??row.source,ENQUIRY_STATUS_LABELS[row.status as EnquiryStatus]??row.status,formatDate(row.createdAt),formatDate(row.convertedAt),formatDate(row.nextFollowUpDate)],
    }))}/>}
    {data&&!loading&&<Pagination page={page} pageSize={data.limit} total={data.total} onPageChange={setPage}/>}
  </Modal>;
}
