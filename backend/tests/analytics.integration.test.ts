import "dotenv/config";
import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { prisma } from "../src/lib/prisma.js";
import { app } from "../src/app.js";
import { signToken } from "../src/lib/jwt.js";
import type { AnalysisReport } from "../src/services/analysis.js";

/** Explicit opt-in. Creates only uniquely named fixture organizations and removes
 * them in finally; never resets or changes existing customer records. */
test("real reporting API reconciles branches, cash dates, cohort/event funnels and access boundaries", {skip:process.env.RUN_ANALYTICS_INTEGRATION!=="1",timeout:120_000},async()=>{
  if(process.env.NODE_ENV==='production') throw new Error("Run analytics fixtures only against a development/test database");
  const key=randomUUID().replaceAll('-','').slice(0,10);
  const orgIds:string[]=[]; const userIds:string[]=[];
  const server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  const address=server.address(); assert.ok(address&&typeof address!=='string');
  const base=`http://127.0.0.1:${address.port}/api`;
  const date=(day:string)=>new Date(`${day}T00:00:00Z`);
  try{
    const owner=await prisma.user.create({data:{email:`analysis-owner-${key}@example.test`,fullName:'Analytics fixture owner',role:'OWNER',passwordHash:'test-only-no-login',termsAcceptedAt:new Date()}}); userIds.push(owner.id);
    const org=await prisma.organization.create({data:{code:`AO${key}`,name:'Analytics fixtures',ownerId:owner.id}});orgIds.push(org.id);
    const foreign=await prisma.organization.create({data:{code:`AX${key}`,name:'Foreign analytics fixtures'}});orgIds.push(foreign.id);
    const branches=await Promise.all([
      prisma.institute.create({data:{code:`A${key}`,name:'Small fixture branch',organizationId:org.id,onboardingDone:true}}),
      prisma.institute.create({data:{code:`B${key}`,name:'Large fixture branch',organizationId:org.id,onboardingDone:true}}),
      prisma.institute.create({data:{code:`I${key}`,name:'Inactive fixture branch',organizationId:org.id,isActive:false}}),
      prisma.institute.create({data:{code:`X${key}`,name:'Foreign fixture branch',organizationId:foreign.id}}),
    ]);
    const [a,b,inactive,outsider]=branches;
    const admin=await prisma.user.create({data:{email:`analysis-admin-${key}@example.test`,fullName:'Fixture admin',role:'ADMIN',passwordHash:'test-only-no-login',instituteId:a.id,termsAcceptedAt:new Date()}});userIds.push(admin.id);
    const faculty=await prisma.user.create({data:{email:`analysis-faculty-${key}@example.test`,fullName:'Fixture faculty',role:'FACULTY',passwordHash:'test-only-no-login',instituteId:a.id}});userIds.push(faculty.id);
    const courses=await Promise.all([a,b,outsider].map(branch=>prisma.course.create({data:{instituteId:branch.id,code:'FIX',name:'Fixture course'}})));
    const subjects=await Promise.all([a,b].map(branch=>prisma.subject.create({data:{instituteId:branch.id,name:'Fixture subject',shortCode:'FX'}})));
    const batches=await Promise.all([a,b].map((branch,i)=>prisma.batch.create({data:{instituteId:branch.id,courseId:courses[i].id,name:'Fixture batch',startDate:date('2026-07-01')}})));
    const students=await Promise.all([a,b].map(async(branch,i)=>{
      await prisma.student.createMany({data:Array.from({length:i===0?10:90},(_,n)=>({instituteId:branch.id,courseId:courses[i].id,name:`Fixture student ${i}-${n}`,studentCode:`AF-${key}-${i}-${n}`,email:`af-${key}-${i}-${n}@example.test`,admissionDate:date('2026-07-02')}))});
      return prisma.student.findMany({where:{instituteId:branch.id},orderBy:{studentCode:'asc'}});
    }));
    await prisma.studentBatch.createMany({data:students.flatMap((group,i)=>group.map(st=>({studentId:st.id,batchId:batches[i].id,joinedAt:date('2026-07-02')})))});
    const lectures=await Promise.all([a,b].map((branch,i)=>prisma.lecture.create({data:{instituteId:branch.id,batchId:batches[i].id,subjectId:subjects[i].id,facultyId:i===0?faculty.id:admin.id,date:date('2026-07-10'),startTime:new Date('1970-01-01T09:00:00Z'),endTime:new Date('1970-01-01T10:00:00Z')}})));
    await prisma.attendanceRecord.createMany({data:students.flatMap((group,i)=>group.map((st,n)=>({studentId:st.id,lectureId:lectures[i].id,status:n<(i===0?8:27)?'PRESENT' as const:'ABSENT' as const,markedById:admin.id})))});
    const cancelled=await prisma.lecture.create({data:{instituteId:a.id,batchId:batches[0].id,subjectId:subjects[0].id,facultyId:faculty.id,date:date('2026-07-11'),startTime:new Date('1970-01-01T09:00:00Z'),endTime:new Date('1970-01-01T10:00:00Z'),cancelledAt:new Date()}});
    const holiday=await prisma.lecture.create({data:{instituteId:a.id,batchId:batches[0].id,subjectId:subjects[0].id,facultyId:faculty.id,date:date('2026-07-12'),startTime:new Date('1970-01-01T09:00:00Z'),endTime:new Date('1970-01-01T10:00:00Z')}});
    await prisma.attendanceRecord.createMany({data:[{studentId:students[0][0].id,lectureId:cancelled.id,status:'ABSENT',markedById:admin.id},{studentId:students[0][0].id,lectureId:holiday.id,status:'HOLIDAY',markedById:admin.id}]});
    const accounts=await Promise.all([a,b].map((branch,i)=>prisma.feeAccount.create({data:{instituteId:branch.id,studentId:students[i][0].id,planType:'ONE_TIME',courseFee:1000,finalFee:1000,installmentCount:1}})));
    await prisma.feeInstallment.createMany({data:[
      {feeAccountId:accounts[0].id,seq:1,dueDate:date('2026-07-01'),amount:700,paidAmount:'200.50'},
      {feeAccountId:accounts[0].id,seq:2,dueDate:date('2026-07-01'),amount:300,paidAmount:50,waived:true},
      {feeAccountId:accounts[1].id,seq:1,dueDate:date('2026-07-01'),amount:1000,paidAmount:'800.25'},
    ]});
    await prisma.payment.createMany({data:[
      {instituteId:a.id,feeAccountId:accounts[0].id,amount:'250.50',mode:'UPI',paidOn:date('2026-07-20'),receiptNumber:'FIX-A'},
      {instituteId:b.id,feeAccountId:accounts[1].id,amount:'800.25',mode:'UPI',paidOn:date('2026-07-20'),receiptNumber:'FIX-B'},
      {instituteId:a.id,feeAccountId:accounts[0].id,amount:900,mode:'CASH',paidOn:date('2026-07-20'),receiptNumber:'FIX-VOID',voidedAt:new Date()},
    ]});
    const salary=await prisma.salaryProfile.create({data:{instituteId:a.id,externalName:'Fixture payee',salaryType:'FIXED',monthlyRate:1000}});
    await prisma.payrollLineItem.create({data:{salaryProfileId:salary.id,kind:'SALARY',periodMonth:'2026-07',label:'Fixture earnings',amount:1000,paidAmount:300}});
    await prisma.payrollPayment.createMany({data:[{instituteId:a.id,salaryProfileId:salary.id,amount:600,mode:'BANK_TRANSFER',paidOn:date('2026-07-21')},{instituteId:a.id,salaryProfileId:salary.id,amount:200,mode:'BANK_TRANSFER',paidOn:date('2026-06-21')}]});
    const costs=await prisma.expenseCategory.create({data:{instituteId:a.id,name:'Fixture costs',kind:'EXPENSE'}});
    const income=await prisma.expenseCategory.create({data:{instituteId:a.id,name:'Fixture other income',kind:'INCOME'}});
    await prisma.expense.createMany({data:[{instituteId:a.id,categoryId:costs.id,title:'Fixture cost',amount:100,date:date('2026-07-31'),mode:'CASH',createdByUserId:admin.id},{instituteId:a.id,categoryId:income.id,title:'Fixture income',amount:50,date:date('2026-07-31'),mode:'CASH',createdByUserId:admin.id}]});
    const oldLead=await prisma.enquiry.create({data:{instituteId:a.id,courseId:courses[0].id,name:'Old enquiry converted in July',phone:'fixture',source:'REFERRAL',status:'CONVERTED',createdAt:new Date('2026-06-01T06:00:00Z'),activities:{create:{type:'CONVERTED',createdAt:new Date('2026-07-05T06:00:00Z')}}}});
    await prisma.student.update({where:{id:students[0][0].id},data:{enquiryId:oldLead.id}});
    await prisma.enquiry.create({data:{instituteId:a.id,courseId:courses[0].id,name:'July enquiry converted in August',phone:'fixture',source:'SOCIAL',status:'CONVERTED',createdAt:new Date('2026-07-10T06:00:00Z'),activities:{create:{type:'CONVERTED',createdAt:new Date('2026-08-10T06:00:00Z')}}}});
    await prisma.enquiry.createMany({data:[
      {instituteId:a.id,courseId:courses[0].id,name:'Overdue July followup',phone:'fixture',source:'SOCIAL',createdAt:new Date('2026-07-11T06:00:00Z'),nextFollowUpDate:date('2026-07-15')},
      {instituteId:a.id,name:'IST end of July',phone:'fixture',source:'PHONE',createdAt:new Date('2026-07-31T18:29:00Z')},
      {instituteId:a.id,name:'IST first day of August',phone:'fixture',source:'PHONE',createdAt:new Date('2026-07-31T19:00:00Z')},
    ]});
    const ownerToken=signToken({sub:owner.id,role:'OWNER',instituteId:null,organizationId:org.id,tokenVersion:owner.tokenVersion});
    const adminToken=signToken({sub:admin.id,role:'ADMIN',instituteId:a.id,organizationId:org.id,tokenVersion:admin.tokenVersion});
    const facultyToken=signToken({sub:faculty.id,role:'FACULTY',instituteId:a.id,organizationId:org.id,tokenVersion:faculty.tokenVersion});
    const qs='from=2026-07-01&to=2026-07-31';
    async function get(path:string,token=ownerToken){return fetch(`${base}${path}`,{headers:{Authorization:`Bearer ${token}`}});}
    const orgResponse=await get(`/analytics/organization?${qs}`);assert.equal(orgResponse.status,200,await orgResponse.clone().text());
    const report=await orgResponse.json() as AnalysisReport;
    assert.equal(report.branches.length,2);assert.equal(report.totals.attendanceRate,35);
    assert.equal(report.totals.collections,'1050.75');assert.equal(report.totals.payrollPaid,'600.00');
    assert.equal(report.totals.expenses,'100.00');assert.equal(report.totals.otherIncome,'50.00');assert.equal(report.totals.netCash,'400.75');
    assert.equal(report.totals.feeBilled,'1750.00');assert.equal(report.totals.overdueFees,'699.25');
    assert.equal(report.totals.admissions,100);assert.equal(report.totals.linkedAdmissions,1);
    assert.equal(report.funnel.totals.enquiries,3);assert.equal(report.funnel.totals.converted,1);assert.equal(report.funnel.totals.conversionsInRange,1);
    const sum=report.branches.reduce((n,r)=>n+Number(r.metrics.collections),0);assert.equal(sum,Number(report.totals.collections));
    const institute=await get(`/analytics/overview?${qs}`,adminToken);assert.equal(institute.status,200);
    const instituteReport=await institute.json() as AnalysisReport;assert.equal(instituteReport.totals.collections,report.branches.find(r=>r.id===a.id)!.metrics.collections);
    assert.equal(instituteReport.totals.attendanceRate,80);
    assert.equal((await get(`/analytics/organization?${qs}&includeInactive=true`)).status,200);
    assert.equal((await (await get(`/analytics/organization?${qs}&includeInactive=true`)).json()).branches.length,3);
    assert.equal((await get(`/analytics/organization?${qs}&instituteIds=${inactive.id}`)).status,400);
    for(const suffix of ['','/export.csv','/enquiries']) assert.equal((await get(`/analytics/organization${suffix}?${qs}&instituteIds=${outsider.id}`)).status,403);
    assert.equal((await get(`/analytics/organization?${qs}`,adminToken)).status,403);
    assert.equal((await get(`/analytics/overview?${qs}`,facultyToken)).status,403);
    assert.equal((await get(`/analytics/overview?${qs}&courseId=${courses[2].id}`,adminToken)).status,400);
    assert.equal((await get(`/analytics/overview?${qs}&courseId=${courses[0].id}&batchId=${batches[1].id}`,adminToken)).status,400);
    const filtered=await (await get(`/analytics/overview?${qs}&courseId=${courses[0].id}`,adminToken)).json();assert.equal(filtered.totals.netCash,null);assert.equal(filtered.totals.payrollPaid,'600.00');
    const events=await (await get(`/analytics/organization/enquiries?${qs}&mode=conversions`)).json();assert.equal(events.total,1);assert.equal(events.rows[0].name,'Old enquiry converted in July');
    const cohort=await (await get(`/analytics/organization/enquiries?${qs}&source=SOCIAL&status=CONVERTED`)).json();assert.equal(cohort.total,1);assert.equal(cohort.rows[0].name,'July enquiry converted in August');
    const csv=await get(`/analytics/organization/export.csv?${qs}`);assert.equal(csv.status,200);assert.match(await csv.text(),/1050.75/);
    assert.equal((await get('/analytics/organization?from=2026-08-01&to=2026-07-01')).status,400);
    const legacy=await get(`/analytics/institute?${qs}`,adminToken);assert.equal(legacy.status,200);assert.ok((await legacy.json()).enrollment);
    const entered=await fetch(`${base}/auth/enter-institute`,{method:'POST',headers:{Authorization:`Bearer ${ownerToken}`,'Content-Type':'application/json'},body:JSON.stringify({instituteId:a.id})});assert.equal(entered.status,200);
    const enteredToken=(await entered.json()).token;
    assert.equal((await get(`/analytics/organization?${qs}`,enteredToken)).status,200);
    assert.equal((await fetch(`${base}/auth/exit-institute`,{method:'POST',headers:{Authorization:`Bearer ${enteredToken}`}})).status,200);
  }finally{
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    for(const id of orgIds.reverse()) await prisma.organization.delete({where:{id}});
    await prisma.user.deleteMany({where:{id:{in:userIds}}});
    await prisma.$disconnect();
  }
});
