import { Router, type Request } from "express";
import { z } from "zod";
import { prisma } from "../lib/prisma.js";
import { ApiError } from "../lib/http.js";
import { authenticate, requireInstitute, requireOrganization, requireRoles } from "../middleware/auth.js";
import { analysisRange, analysisCsv, buildAnalysisReport, type AnalysisBranch, type AnalysisScope } from "../services/analysis.js";
import { addDays, todayDateOnly } from "../lib/dateOnly.js";
import type { Prisma } from "../generated/prisma/client.js";

export const analysisReportsRouter = Router();
const reportQuery = z.object({
  from: z.string().optional(), to: z.string().optional(), courseId: z.string().min(1).optional(), batchId: z.string().min(1).optional(),
  source: z.enum(["WALK_IN","REFERRAL","SOCIAL","PHONE","OTHER"]).optional(),
  instituteIds: z.string().min(1).optional(), includeInactive: z.enum(["true","false"]).default("false"),
});
const detailsQuery = reportQuery.extend({
  mode: z.enum(["cohort","conversions","followups","missing-followup","open"]).default("cohort"),
  status: z.enum(["NEW","CONTACTED","CONVERTED","LOST"]).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
type Query = z.infer<typeof reportQuery>;

async function validateAcademicScope(ids: string[], scope: AnalysisScope) {
  if (scope.courseId) {
    const course = await prisma.course.findFirst({ where: { id: scope.courseId, instituteId: { in: ids } }, select: { id: true } });
    if (!course) throw ApiError.badRequest("Course is not available in the selected institute");
  }
  if (scope.batchId) {
    const batch = await prisma.batch.findFirst({ where: { id: scope.batchId, instituteId: { in: ids }, ...(scope.courseId ? { courseId: scope.courseId } : {}) }, select: { id: true, courseId: true } });
    if (!batch) throw ApiError.badRequest("Batch does not belong to the selected institute/course");
    scope.courseId ??= batch.courseId;
  }
}

async function instituteContext(req: Request, query: Query) {
  if (query.instituteIds) throw ApiError.badRequest("Institute reports use the current authenticated workspace");
  const branch = await prisma.institute.findUniqueOrThrow({ where: { id: req.tenantId! }, select: { id: true, name: true, code: true, isActive: true } });
  const scope: AnalysisScope = { courseId: query.courseId, batchId: query.batchId, source: query.source };
  await validateAcademicScope([branch.id], scope);
  return { selected: [branch], available: [branch], scope, organization: null as { id: string; name: string } | null };
}

async function organizationContext(req: Request, query: Query) {
  const organization = await prisma.organization.findFirst({
    where: { id: req.organizationId!, ownerId: req.user!.id }, select: { id: true, name: true },
  });
  if (!organization) throw ApiError.forbidden("This organization is not owned by your account");
  const available = await prisma.institute.findMany({ where: { organizationId: organization.id }, select: { id: true, name: true, code: true, isActive: true }, orderBy: { name: "asc" } });
  const requested = query.instituteIds ? [...new Set(query.instituteIds.split(","))] : null;
  if (requested?.some(id => !available.some(b => b.id===id))) throw ApiError.forbidden("One or more selected branches are not available to your organization");
  const eligible = available.filter(b => query.includeInactive==='true'||b.isActive);
  if (requested?.some(id => !eligible.some(b => b.id===id))) throw ApiError.badRequest("Enable Include inactive branches to report on an inactive branch");
  const selected = requested ? eligible.filter(b=>requested.includes(b.id)) : eligible;
  const scope: AnalysisScope = { source: query.source };
  if (query.courseId || query.batchId) throw ApiError.badRequest("Course and batch filters belong to institute analysis; open a branch drill-down first");
  return { selected, available, scope, organization };
}

const instituteAuth = [authenticate, requireRoles("OWNER","ADMIN"), requireInstitute];
const organizationAuth = [authenticate, requireRoles("OWNER"), requireOrganization];

for (const kind of ["overview","organization"] as const) {
  const auth = kind==='organization'?organizationAuth:instituteAuth;
  const resolveContext = kind==='organization'?organizationContext:instituteContext;
  for (const exportCsv of [false,true]) {
    analysisReportsRouter.get(`/${kind}${exportCsv?'/export.csv':''}`, ...auth, async (req,res,next) => {
      try {
        const query=reportQuery.parse(req.query);
        const range=analysisRange(query.from,query.to);
        const context=await resolveContext(req,query);
        const report=await buildAnalysisReport(context.selected,range,context.scope);
        if(exportCsv) {
          res.setHeader("Content-Type","text/csv; charset=utf-8");
          res.setHeader("Content-Disposition",`attachment; filename="${kind}-analysis.csv"`);
          return res.send(analysisCsv(report));
        }
        res.json({...report,organization:context.organization,availableBranches:context.available,includeInactive:query.includeInactive==='true'});
      } catch(error) { next(error); }
    });
  }
  analysisReportsRouter.get(`/${kind}/enquiries`,...auth,async (req,res,next)=>{
    try {
      const query=detailsQuery.parse(req.query);
      const range=analysisRange(query.from,query.to);
      const context=await resolveContext(req,query);
      res.json(await enquiryDetails(context.selected,range,context.scope,query));
    } catch(error) { next(error); }
  });
}

analysisReportsRouter.get("/lookups",...instituteAuth,async(req,res,next)=>{
  try {
    const [courses,batches]=await Promise.all([
      prisma.course.findMany({where:{instituteId:req.tenantId!},select:{id:true,name:true,code:true,isActive:true},orderBy:{name:'asc'}}),
      prisma.batch.findMany({where:{instituteId:req.tenantId!},select:{id:true,name:true,courseId:true,isActive:true},orderBy:{name:'asc'}}),
    ]);
    res.json({courses,batches});
  }catch(error){next(error);}
});

async function enquiryDetails(branches: AnalysisBranch[],range: ReturnType<typeof analysisRange>,scope: AnalysisScope,query:z.infer<typeof detailsQuery>) {
  const start=new Date(range.from.getTime()-5.5*60*60_000);
  const end=new Date(addDays(range.to,1).getTime()-5.5*60*60_000);
  const where:Prisma.EnquiryWhereInput={instituteId:{in:branches.map(b=>b.id)},courseId:scope.courseId,source:query.source,status:query.status};
  if(scope.batchId) where.student={batches:{some:{batchId:scope.batchId,leftAt:null}}};
  if(query.mode==='cohort') where.createdAt={gte:start,lt:end};
  if(query.mode==='conversions') where.activities={some:{type:'CONVERTED',createdAt:{gte:start,lt:end}}};
  if(['followups','missing-followup','open'].includes(query.mode)) {
    where.status={in:['NEW','CONTACTED']};
    if(query.status&& !['NEW','CONTACTED'].includes(query.status)) throw ApiError.badRequest("Open follow-up lists support only NEW or CONTACTED status");
    if(query.status) where.status=query.status;
    if(query.mode==='followups') where.nextFollowUpDate={lt:todayDateOnly()};
    if(query.mode==='missing-followup') where.nextFollowUpDate=null;
  }
  // Earliest conversion is canonical. Do not count an arbitrary later activity
  // as a first conversion when a legacy record has duplicate transition rows.
  if(query.mode==='conversions') where.AND=[{activities:{none:{type:'CONVERTED',createdAt:{lt:start}}}}];
  const [total,rows]=await prisma.$transaction([
    prisma.enquiry.count({where}),
    prisma.enquiry.findMany({where,orderBy:query.mode==='followups'?[{nextFollowUpDate:'asc'},{id:'asc'}]:[{createdAt:'desc'},{id:'asc'}],
      skip:(query.page-1)*query.limit,take:query.limit,
      select:{id:true,name:true,instituteId:true,source:true,status:true,createdAt:true,nextFollowUpDate:true,
        course:{select:{id:true,name:true}},activities:{where:{type:'CONVERTED'},orderBy:{createdAt:'asc'},take:1,select:{createdAt:true}}},
    }),
  ],{isolationLevel:'RepeatableRead'});
  return {page:query.page,limit:query.limit,total,mode:query.mode,rows:rows.map(row=>({
    id:row.id,name:row.name,source:row.source,status:row.status,createdAt:row.createdAt,nextFollowUpDate:row.nextFollowUpDate,
    course:row.course,institute:branches.find(b=>b.id===row.instituteId)!,convertedAt:row.activities[0]?.createdAt??null,
  }))};
}
