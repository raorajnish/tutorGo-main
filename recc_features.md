# TutorGO — Recommended SaaS Features

**Prepared:** 2026-10-04

**Status:** RF-08 and RF-10 implemented and verified for the date-based scope described below. Other recommendations await selection.

**Purpose:** Define why each recommendation is useful, what exists today, what a selected feature must deliver, and how existing functionality must be preserved.

This document is a planning and approval reference. Listing a feature here does **not** authorize implementation. The user will choose features by the IDs below. Before implementing a selected feature, confirm its business decisions and final scope against the then-current codebase.

## 1. Current baseline

TutorGO already has a substantial multi-tenant ERP foundation:

- Platform provisioning, institute plans, headcount limits, module entitlements, suspension history, maintenance windows, platform search, audit viewer, support tickets, and messaging-delivery health.
- Institute enquiries, admissions, students, courses, subjects, batches, attendance, lecture/test scheduling, fees, receipts, payroll, expenses, distribution, PTM, study resources, and communication settings.
- Student portal with timetable, attendance, results, fees, UPI payment-proof submission, resources, and notifications.
- CSV student/staff import with validation and preview, institute CSV export, printable receipts/payslips, WhatsApp/email integration, PWA support, session revocation, and MFA functionality.
- Role-aware landing routes: students go to `/portal`; staff go to `/dashboard`, which selects the appropriate staff view. Required onboarding steps still apply.
- Students no longer receive the staff Create / Quick Actions menu. Their sidebar and mobile bottom navigation remain available.
- Organization analytics, decision-focused institute reporting, and admission-funnel reporting are now available. See RF-08, RF-10, and the implementation record in Section 7.

The recommendations extend these capabilities rather than treating them as missing.

### Evidence and limitations

Current-state descriptions are based on the application source, Prisma schema, package scripts, and recent verification. Useful references include:

- `backend/prisma/schema.prisma`
- `backend/src/routes/platform.ts`, `organization.ts`, `org.ts`, `fees.ts`, `portal.ts`, `analytics.ts`, `enquiry.ts`, and `support.ts`
- `backend/src/services/studentNotify.ts`, `reminderScheduler.ts`, `ptmReminders.ts`, `whatsapp.ts`, and `instituteExport.ts`
- `frontend/src/app/platform/subscriptions/page.tsx`
- `frontend/src/lib/onboarding.ts`, `auth-context.tsx`, and `navigation.ts`
- `frontend/src/components/app-shell/ProtectedShell.tsx` and `AppShell.tsx`
- `FEATURES.md`, `progress.md`, and `handoff.md`

`PRODUCTION_READINESS.md` contains older claims that no longer match the implementation. For example, rate limiting, restricted CORS, Helmet, tracked migrations, database-aware health checks, and graceful shutdown already exist. Re-check source before using older documents as requirements.

Hosting-side backup policies, deployment pipelines outside this repository, and externally configured monitoring have not been verified. Their absence from this repository does not establish their absence from the hosting environment.

## 2. Selection register

Unselected items remain **Awaiting selection**. Implemented items are marked with their delivered scope. Priority is a recommendation, not implementation approval. Effort is relative and must be refined after scope selection.

| ID | Recommendation | Suggested priority | Relative effort | Approval status |
| --- | --- | --- | --- | --- |
| RF-01 | SaaS billing and subscription lifecycle | High | Large | Awaiting selection |
| RF-02 | Payment corrections, reversals, and refunds | High | Large | Awaiting selection |
| RF-03 | Automated fee reminders | High | Medium | Awaiting selection |
| RF-04 | Online payments and automatic reconciliation | High as volume grows | Large | Awaiting selection |
| RF-05 | Academic sessions and repeat enrollment | High for long-term customers | Large | Awaiting selection |
| RF-06 | Guided onboarding, trials, and activation tracking | High | Medium | Awaiting selection |
| RF-07 | Separate guardian accounts | Medium | Large | Awaiting selection |
| RF-08 | Organization-wide analytics | Medium; high for multi-branch customers | Medium | Implemented — date-based scope; session filter depends on RF-05 |
| RF-09 | Opening-balance and historical-payment migration | High for onboarding existing institutes | Large | Awaiting selection |
| RF-10 | Admission funnel analytics | Medium | Medium | Implemented |
| RF-11 | Flexible role permissions | Medium | Large | Awaiting selection |
| RF-12 | Actionable student alerts | Medium | Medium | Awaiting selection |
| RF-13 | Institute branding | Medium | Medium | Awaiting selection |
| RF-14 | Support assignment and escalation | Medium as customer count grows | Medium | Awaiting selection |
| RF-15 | Automated regression tests and CI | High | Medium, ongoing | Awaiting selection |
| RF-16 | Application error monitoring | High | Medium | Awaiting selection |
| RF-17 | Durable background jobs | High when expanding automation | Large | Awaiting selection |
| RF-18 | Backup-and-restore verification | High for paid production use | Medium | Awaiting selection |

## 3. Compatibility requirements for every selected feature

These are acceptance requirements, not a claim that regressions can be prevented by documentation alone. Implementation must demonstrate compatibility through migration checks, tests, and appropriate live verification.

### 3.1 Preserve authentication, roles, and navigation

- Continue using the central role-aware landing helper. Students must reach `/portal`; existing staff must reach their appropriate dashboard view.
- Preserve password-change, institute-setup, terms-acceptance, MFA, session-revocation, and live account/institute eligibility checks.
- Keep student/guardian surfaces separate from staff operations. Students must not regain the staff Create menu or its keyboard shortcuts.
- Keep module entitlements enforced by the API as well as reflected in navigation.
- New permissions or roles must update backend authorization, frontend guards, navigation, authentication responses, and relevant tests together.

### 3.2 Preserve tenant and student scoping

- Resolve institute scope from verified authentication context, not a client-supplied institute ID.
- Organization-level features must independently verify ownership and limit reads to the organization's institutes.
- Student/guardian access must resolve authorized student relationships server-side.
- Include negative tests for another institute's identifiers, another organization's branch, and another student's records.

### 3.3 Preserve financial correctness

- `applyPayment()` in `backend/src/routes/fees.ts` is the existing shared fee-payment writer. Manual payments and proof approvals already use it.
- Extend or extract that shared engine deliberately when needed; do not introduce competing payment-allocation rules for imports, gateway payments, or other channels.
- Retain Decimal money handling, allocation consistency, installment calculations, carry-forward behavior, snapshotted fee pricing, and per-institute receipt numbering.
- Preserve original financial history. Financial corrections must be explicit, traceable operations rather than hard deletion or silent edits to past records.
- Keep SaaS subscription billing distinct from institute student-fee collection and payroll.
- Add repeat-request protection where financial operations can be retried. Concurrency and partial-failure behavior must be tested.

### 3.4 Preserve existing data and APIs

- Use tracked Prisma migrations. Default new optional functionality to a compatible state for existing customers.
- Define backfills, preflight checks, and recovery procedures before changing financial or enrollment relationships.
- Avoid silently changing plan-limit snapshots, fee structures, existing record identities, receipt links, or historical course/batch associations.
- Preserve existing API contracts where practical. Update callers together when a contract must change.
- Reuse shared upload validation, CSV utilities, document components, and notification dispatch paths.
- New reporting or exports must reflect valid data, not placeholder totals.

### 3.5 Preserve usability and operations

- Support desktop tables and mobile layouts with loading, empty, error, and retry states.
- A feature being unconfigured or disabled must leave the previous working flow available unless the user explicitly approves a replacement.
- External provider failures must not roll back unrelated successful academic or financial operations.
- Rollout controls must be specific to the feature; introducing one feature must not enable all recommendations.
- Exercise existing flows affected by the change, not only the new happy path.

## 4. Detailed recommendations

### RF-01 — SaaS billing and subscription lifecycle

**Need and real-world use case**

An institute paying an annual subscription needs an invoice, renewal date, payment history, and clear service status. The platform operator needs to manage revenue without maintaining a separate spreadsheet.

**What exists currently**

- `Plan` defines headcount limits and is assigned per institute. Institute limits are snapshotted and can be customized.
- The Subscriptions screen displays plans, usage, modules, and active/inactive status.
- Institute module entitlements and suspension already work.
- The current schema has no dedicated SaaS invoice/payment/subscription-period models. Plan assignment is not yet a complete billing relationship.

**What it must have**

1. Billing-customer identity and an explicit relationship between the paying organization and its subscribed institutes.
2. Monthly/yearly prices, currency, billing periods, start/end dates, renewal rules, and cancellation effective dates.
3. Invoices with immutable issued amounts, invoice numbering, payment allocation, outstanding balances, and applicable billing details.
4. Manual payment recording and downloadable/printable invoices for the initial usable release.
5. Renewal notifications, overdue visibility, configurable grace periods, and an explicitly selected access policy.
6. Plan-change history and clear effective dates for upgrades/downgrades. Proration rules only after their calculation policy is agreed.
7. An owner-facing billing view and a platform collection/renewal view.
8. Cancellation/offboarding behavior that preserves customer data and defines export access.

**Existing functionality that must remain intact**

- Existing institutes without billing records must not unexpectedly expire or become suspended after migration.
- Current plan-limit snapshots must not change just because prices or plan definitions change.
- Billing changes must not modify student fee accounts, student receipts, expenses, or payroll.
- Any subscription-based access restriction must integrate with existing authentication/module gates and the selected export policy.

**Decisions and dependencies**

- Charge per organization, per institute, per active student, or a combination? Decide explicitly; existing entitlement assignment is per institute.
- Manual renewals or recurring provider payments? Which cancellation, grace-period, and downgrade rules?
- RF-17 supports reliable renewal reminders. RF-04's student-payment gateway scope must not be assumed to include SaaS autopay.

**Acceptance examples**

- Record an annual invoice, a partial payment, and a later settlement; balances and renewal dates remain consistent.
- Change a subscription without repricing existing student fees or altering customized institute limits.
- A legacy institute retains its previous access until deliberately enrolled into the new billing policy.

### RF-02 — Payment corrections, reversals, and refunds

**Need and real-world use case**

Reception may enter a payment twice, assign it to the wrong student, or record the wrong amount. A withdrawing student may require a partial refund. These are normal financial operations that need a supported workflow.

**What exists currently**

- Payments, installment allocations, receipt numbering, payment-proof approval, and carry-forward settlement exist.
- Payment rows include void-related fields, and receipts can represent a voided record.
- The payment-void endpoint is **disabled**: `/payments/:id/void` always rejects. The code explains that carry-forward can change other installments and those changes are not fully reversible today.
- Voiding-related schema fields or UI labels do not mean the end-to-end reversal workflow is available.

**What it must have**

1. Distinct operations for reversing an incorrect recorded payment, correcting an entry, and refunding money actually received.
2. Transactional reversal of all affected financial effects: allocations, paid balances, carry-forward changes, and any related entries identified during implementation analysis.
3. Sufficient payment-effect provenance or a deterministic correction/rebuild design. Restoring an old snapshot must not overwrite later legitimate payments.
4. Explicit handling of later transactions, installment repricing/waivers, and legacy payments lacking reversal provenance.
5. Refund records with amount, original-payment reference, reason, date, actor, and external reference/status when applicable.
6. Clear validation of refundable amount, repeated requests, partial refunds, and requested corrections exceeding available balances.
7. Traceable correction records and appropriate receipt/refund documents, with no reuse of original receipt numbers.
8. An authorized staff workflow with a preview of consequences and the approved confirmation/approval policy.

**Existing functionality that must remain intact**

- Do not re-enable the current endpoint with an allocation-only reversal; it must account for carry-forward effects.
- Preserve original payments and public receipt history. Never silently rewrite the original student or amount.
- Ordinary payments and proof approvals must continue using the same shared payment engine.
- Refunds must distinguish returning funds from cancelling fee liability; those are separate business decisions.
- Unsupported legacy correction cases must remain clearly explained until a safe correction path exists.

**Decisions and dependencies**

- Who can request/approve corrections? What happens to outstanding fees after a withdrawal refund?
- Select the reversal strategy and legacy-payment support before building UI.
- RF-15 financial regression tests are strongly recommended alongside this work. Provider refunds depend on RF-04 where relevant.

**Acceptance examples**

- Reverse a payment spanning multiple installments, including carry-forward, and reconcile every balance.
- Correct an earlier payment without erasing a later valid payment.
- Repeat a refund request without refunding twice; reject cross-institute requests.

### RF-03 — Automated fee reminders

**Need and real-world use case**

Staff should not have to open the defaulters screen each morning to contact every parent. Scheduled reminders can reduce repetitive work and improve collection.

**What exists currently**

- Fee due dates, derived outstanding balances, defaulters, fee reminder templates, WhatsApp dispatch, push, and portal notifications exist.
- Student notifications use shared dispatch helpers; parent WhatsApp communication can work independently of student portal availability.
- Staff-obligation reminders and PTM reminders have separate existing schedulers.
- An automatic fee-overdue sweep is explicitly deferred and is not provided by the staff-reminder system.

**What it must have**

1. Institute-configurable pre-due and overdue schedules, enabled channels, send times, and reminder frequency.
2. Eligibility checks against current outstanding amounts immediately before sending.
3. Suppression for settled/waived items and handling of rescheduled due dates, inactive students, suspended institutes, and applicable module/access state.
4. Stable deduplication keys and delivery history per obligation/reminder stage/channel.
5. Clear behavior for a payment proof awaiting review so parents are not repeatedly chased without staff awareness.
6. Preview/manual-send support, last-reminder visibility, delivery results, and retry handling.
7. Explicit timezone and missed-schedule catch-up behavior.

**Existing functionality that must remain intact**

- Preserve the manual defaulter workflow, existing templates, and parent notification routes.
- Do not conflate student fee reminders with staff obligations or PTM reminders.
- Reminder failure must not affect payment recording or change fee balances.
- Avoid a duplicate automated send after an equivalent manual send according to the selected suppression rule.

**Decisions and dependencies**

- Which due-day thresholds, maximum frequency, pending-proof policy, and eligible recipients?
- RF-17 is the preferred foundation for persistent retries; existing in-process scheduling must be assessed if delivering an earlier limited release.

**Acceptance examples**

- A paid or waived installment receives no overdue reminder; a rescheduled installment follows its new date.
- Restarting or running two workers does not create two logical reminders.
- A parent without a student portal login can still receive the configured WhatsApp reminder.

### RF-04 — Online payments and automatic reconciliation

**Need and real-world use case**

Parents paying after office hours should receive a confirmed receipt when the payment is genuinely verified. Staff should not need to approve every screenshot as transaction volume grows.

**What exists currently**

- Institute UPI configuration, generated QR codes, mobile tap-to-pay links, payment-proof submission, and staff approval exist.
- Proof approval routes through the shared payment writer.
- No student-fee payment gateway integration or provider settlement-reconciliation workflow was found.

**What it must have**

1. One initially selected gateway with a defined institute/provider-account and settlement model.
2. Server-created payment orders with authoritative student/account, amount, currency, and tenant binding.
3. Verified server-side provider events; browser success screens and screenshots must not establish successful payment.
4. Provider event/transaction deduplication, amount/account checks, out-of-order event handling, and recovery from interrupted processing.
5. Successful allocation through the shared fee-payment engine, receipt generation, and the existing notification paths.
6. Pending/failed/cancelled states, transaction references, and a staff reconciliation view.
7. Correct treatment of gross fee payment, gateway charges, settlement amount, and refund references.
8. A parent/student status view and provider reconciliation for missed or delayed webhooks.

**Existing functionality that must remain intact**

- Continue supporting manual fee recording and UPI-proof approval for institutes not using the gateway.
- Prevent one provider payment from being recorded through both gateway processing and proof approval.
- Preserve existing WhatsApp webhook signature verification and raw-body handling when adding another webhook.
- Keep student fees and SaaS subscription charges separate.
- Provider credentials/account selection must never allow funds or student balances to be attributed to another institute.

**Decisions and dependencies**

- Which provider? Do funds settle directly to each institute? Who bears charges?
- Determine excess-payment, pending-proof, and refund policies. Coordinate refunds with RF-02 and processing/reconciliation jobs with RF-17.

**Acceptance examples**

- Deliver the same success webhook repeatedly; exactly one payment and receipt are created.
- Reject a validly signed event with a mismatched amount/account binding.
- Gateway downtime leaves the existing manual/proof workflow usable.

### RF-05 — Academic sessions and repeat enrollment

**Need and real-world use case**

A student completing Class 11 and returning for Class 12 needs separate enrollment, fee, attendance, and result history. Institutes also need reliable year/session reporting.

**What exists currently**

- A student has one current `courseId`; there is one `FeeAccount` per student enforced by a unique relationship.
- Batch membership and subject enrollment history provide part of the academic history.
- Student portal eligibility is linked to the current course and the course for which credentials were issued.
- There is no dedicated academic-session and repeat-enrollment model in the reviewed schema.

**What it must have**

1. Academic sessions with clear dates, labels, and open/closed behavior.
2. A separation between enduring student identity and session/course enrollment.
3. Re-enrollment/promotion workflows retaining old records and snapshotting new fees.
4. Enrollment-aware fee accounts, batch/subject associations, results, attendance, and reporting.
5. Explicit handling of old outstanding fees after a new enrollment begins.
6. Session filters and historical views for staff and the portal.
7. A documented legacy-data backfill preserving identifiers and all financial/academic associations.
8. Concurrent multi-course enrollment only if selected, with a defined portal selection/aggregation model.

**Existing functionality that must remain intact**

- Existing students, student codes, logins, receipt links, fee history, and attendance must survive migration.
- Historical rosters must not be recalculated using only the student's new course/batch.
- Portal access must follow an explicitly approved enrollment-aware rule; the current eligibility check cannot simply be removed.
- Old fees must not disappear, become newly charged, or be silently merged into new-session fees.
- Distribution and study-resource access must remain tied to the correct enrollment/course.

**Decisions and dependencies**

- Academic year versus flexible course session? Multiple simultaneous enrollments? Promotion, withdrawal, and arrears rules?
- RF-07 guardian views, RF-09 migration, RF-08 analytics, and RF-12 alerts must be enrollment-aware if delivered after this change.

**Acceptance examples**

- Re-enroll a student with an unpaid previous-session balance; both sessions remain independently correct.
- Compare pre/post-migration record counts, balances, and historical attendance/results.
- Moving to a new enrollment does not expose another course's restricted resources.

### RF-06 — Guided onboarding, trials, and customer activation tracking

**Need and real-world use case**

An owner who signs in but never imports students is unlikely to get value. Guided setup and activation visibility help staff assist the institute at the right point.

**What exists currently**

- Invite/provisioning flows, password change, ADMIN institute setup, terms acceptance, and role-aware landing exist.
- Courses/batches, student/staff CSV imports, fee setup, and portal issuance provide the operational setup actions.
- Onboarding state exists, but there is no full operational checklist, trial-period model, or dedicated customer-activation dashboard.

**What it must have**

1. A role-appropriate checklist linking to existing setup workflows: academics, students/import, staff, fees, and optional portal/communication setup.
2. Completion derived from authoritative records, with explicit handling of optional and not-applicable steps.
3. Platform visibility into activation milestones such as first import, first attendance entry, and first valid receipt.
4. Trial dates, extension history, and conversion tracking if trials are selected.
5. Contextual help and actionable setup errors without duplicating existing forms.
6. If selected, an isolated sample-data/demo workspace that never mixes with live customer records or sends real messages.

**Existing functionality that must remain intact**

- Keep mandatory authentication/onboarding gates; an operational checklist must not unexpectedly block established customers.
- Students must still enter their simple portal instead of institute setup screens.
- Checklist completion must not change financial or academic records by itself.
- Trial expiry must not suspend existing customers without the approved RF-01 policy.

**Decisions and dependencies**

- Assisted or self-service trial onboarding? Trial duration? Which milestones define activation?
- Trial access lifecycle depends on RF-01. RF-16 can help identify technical blockers, but error monitoring and product-activation metrics remain distinct.

**Acceptance examples**

- An existing institute sees accurate completed setup tasks without repeating password/terms setup.
- A new institute resumes an interrupted import through the existing workflow.
- Sample data never affects live revenue analytics or student notifications.

### RF-07 — Separate guardian accounts

**Need and real-world use case**

A parent with two children should be able to switch between them through one account. Sharing one student's credentials is insufficient for multi-child access and separate notification preferences.

**What exists currently**

- Student portal logins and parent phone/name fields exist.
- Parents can use the student's login and receive WhatsApp messages.
- The current role set has no guardian role, and there is no guardian-to-student authorization model.

**What it must have**

1. Guardian identity with explicit, staff-verified relationships to one or more students.
2. Invitations, relationship management, revocation, and a defined account-recovery process.
3. Server-authorized child selection with fees, attendance, timetable, results, resources, and notifications as permitted.
4. Guardian-specific preferences and permitted payment/proof actions.
5. A role-aware home/navigation design with no staff Create menu.
6. Rules for multiple guardians and, if selected, children enrolled at different institutes.

**Existing functionality that must remain intact**

- Existing student logins and parent WhatsApp communication must continue during rollout.
- A matching phone number/email must not automatically grant a relationship to a student.
- Cross-institute child access requires independently verified relationships; shared guardian identity must not weaken tenant isolation.
- Revoking one relationship must leave other valid relationships correct.

**Decisions and dependencies**

- Is guardian access controlled by the same course portal entitlement? Which actions are allowed? Cross-institute identity support?
- Coordinate with RF-05 enrollment-aware access and RF-11 permission infrastructure if those are selected.

**Acceptance examples**

- One guardian can switch between two linked children and cannot request an unlinked child's records.
- Removing a link takes effect on the next protected request without breaking the student's own login.

### RF-08 — Organization-wide analytics

**Implementation status:** Implemented and verified on 2026-10-04. Date-based reporting is delivered; academic-session filters remain dependent on RF-05, which is not selected or implemented by this release.

**Need and real-world use case**

An owner with several branches needs one view of admissions, collections, overdue fees, attendance, and operating performance, plus comparisons between branches.

**What exists currently**

- Organizations own multiple institutes, and owners can enter an institute.
- Owner-only `/organization/analytics` now provides cross-branch business and admissions reporting without entering each institute to aggregate data.
- Organization analytics is linked from owner navigation and the organization dashboard. An owner opening `/analytics` without institute context sees organization reporting.
- Institute `/analytics` retains institute/student analysis and adds an Admissions funnel tab. Existing institute/student API contracts remain available.
- A shared, read-only reporting engine drives branch totals, institute totals, previous-period comparisons, course breakdowns, and selected-report CSV export.

**What it must have**

1. Owner-authorized organization aggregation without repeatedly switching institute sessions.
2. Date/session filters, selected-branch filters, drill-down links, and clear scope labels.
3. Combined collections, overdue balances, admissions, attendance, and agreed payroll/expense metrics.
4. Branch comparisons with meaningful weighted ratios; combined attendance must use counts, not an average of branch percentages.
5. Explicit treatment of inactive branches, refunds/voids, opening balances, and date semantics.
6. Efficient aggregate queries and export of the selected report.

**Existing functionality that must remain intact**

- Preserve institute-specific analytics and existing owner enter/exit behavior.
- Another organization's branches must be excluded even when their IDs are supplied.
- Course/batch filters must respect branch-specific definitions; payroll/expense scope must remain clearly labeled.

**Decisions and dependencies**

- Which metrics and collection-versus-accrual definitions? Include suspended branches in historical reporting?
- Reconcile metrics with RF-02 corrections, RF-05 sessions, and RF-09 imported opening balances where applicable.

**Decisions used in the implemented release**

- Date windows are inclusive calendar dates; enquiry event timestamps are interpreted on the IST calendar. Quick presets cover this month, last month, 30/90 days, and this year.
- Active branches are included by default. Owners can explicitly include inactive branches for historical reporting. Their drill-down action remains unavailable while suspended; reporting does not reactivate them.
- Collections use non-voided student payments by payment date. Payroll cash uses non-voided payout dates, including advances. Expense-category entries are costs; income-category entries are separate inflows.
- Net recorded cash is collections plus other income minus payroll payouts and recorded expenses. It is not formal accounting profit.
- Current active enrollment, outstanding fees, arrears aging and open follow-ups are explicitly labeled snapshots. Historical arrears are not reconstructed from today's mutable balances.
- Attendance excludes holidays/cancelled sessions, counts late as present, and aggregates numerators/denominators. Test results use their own session dates; pass rates exclude attempts with no passing threshold.
- Course/batch filters belong to institute reporting. Costs remain institute-wide, so net cash is unavailable when comparing course-filtered collections with full-institute costs. Source filters apply to funnel metrics only.
- CSV exports contain the selected scope, branch/course labels, metrics, monthly trends, funnel breakdowns, and definitions. Previous-period exports omit unavailable historical snapshot metrics.
- Reporting adds no financial correction/refund workflow, academic-session model, or legacy opening-balance importer. Those RF items remain separate.

**Acceptance examples**

- Organization collection totals equal the sum of equivalent branch reports for the same period and rules.
- Branch attendance percentages with different roster sizes aggregate correctly.

### RF-09 — Opening-balance and historical-payment migration

**Need and real-world use case**

An institute joining midway through a year already has outstanding installments, discounts, and payments in Excel or another system. Importing students alone is insufficient to start using the fee ledger accurately.

**What exists currently**

- Student/staff CSV imports already offer validation, dry-run preview, duplicate handling, templates, and row-level results.
- Fee accounts, installment creation, and manual payments exist.
- Institute exports provide several CSVs, but they are not a complete financial migration/import or database restore format.

**What it must have**

1. Financial import templates with stable student mapping, cutover date, outstanding installments, and an explicit historical-payment/opening-balance mode.
2. A decision on importing full history versus opening balances. Prevent the same money from being counted in both.
3. Dry-run validation and reconciliation summaries: receivable, paid, waived/discounted, and remaining totals.
4. Validation of tenant ownership, dates, duplicates, supported amounts, and existing account conflicts.
5. Import-batch provenance, external references, repeat-import protection, and downloadable row-level reports.
6. Centralized financial writing consistent with the shared payment engine; historical mode must define receipt and notification semantics explicitly.
7. Controlled recovery for an interrupted or incorrect import. Reversal must respect later live transactions.

**Existing functionality that must remain intact**

- Existing student/staff imports must continue with their current templates and behavior.
- Do not overwrite active fee accounts, change current fees, or duplicate already-recorded payments.
- Imported opening balances must not inflate current-period collections or create unexpected parent notifications.
- Preserve legacy receipt references without colliding with TutorGO receipt counters or public links.

**Decisions and dependencies**

- Initial scope: opening balances, full history, or both? Which cutover and matching rules?
- RF-02 supports corrections; RF-05 changes enrollment mapping; RF-15 supplies reconciliation tests.

**Acceptance examples**

- Import a legacy ledger and match the source closing balance exactly.
- Re-import the same file without duplicating fees/payments.
- Source errors are reported before writes, and a different institute's student code is rejected.

### RF-10 — Admission funnel analytics

**Implementation status:** Implemented and verified on 2026-10-04 for institute and organization reporting.

**Need and real-world use case**

An owner should know whether social-media enquiries convert better than walk-ins, how long conversion takes, and how many enquiries have missed follow-ups.

**What exists currently**

- Enquiry sources, NEW/CONTACTED/CONVERTED/LOST states, next-follow-up dates, activities, and admission conversion exist.
- Institute and organization analysis now provide enquiry creation cohorts, current-status distributions, source/course conversion breakdowns, recorded period conversions, time to convert, and current follow-up work.
- Paginated, filter-matched enquiry drill-downs are available for the cohort, status/source/course subsets, recorded conversions, overdue follow-ups, unplanned follow-ups, and the open pipeline.
- Selected-report CSV exports include the same aggregate funnel figures and their definitions.

**What it must have**

1. Funnel counts, conversion rates, source/course breakdowns, and overdue-follow-up visibility.
2. Explicit distinction between enquiries created in a period and conversions occurring in a period.
3. Defined conversion-time metrics using available timestamps; add event data only where existing history is insufficient.
4. Drill-down to matching existing enquiry lists and date-filtered exports.
5. Optional staff attribution only after assignment/ownership and historical attribution rules are defined.

**Existing functionality that must remain intact**

- Analytics must not change enquiry statuses or create admissions.
- Existing source values, follow-up dates, and conversion workflows must keep their meaning.
- Missing historical timestamps must not become fabricated conversions or misleading time metrics.

**Decisions and dependencies**

- Which cohort definition and attribution window? Is campaign-cost tracking needed later?
- Reuse RF-08 patterns if organization-wide funnel reporting is selected.

**Decisions used in the implemented release**

- A creation cohort consists of enquiries created in the selected IST dates. Its conversion rate uses the enquiries' current statuses; later conversions can therefore improve an older cohort's rate.
- Period conversions use each enquiry's first recorded CONVERTED activity timestamp, including enquiries created before the period. These events are not substituted with an admission date.
- Conversion time uses valid creation/first-conversion timestamp pairs for converted enquiries in the creation cohort. Undated conversions are counted separately and excluded from dated event/time metrics.
- Direct and enquiry-linked admissions are reported independently using student admission dates.
- Open/overdue/missing-date follow-ups are current work queues across all creation dates matching the branch/course/source scope.
- Source/course attribution uses the current enquiry profile. No historical attribution timestamps or campaign costs are fabricated.
- Source recommendations show sample sizes and only compare leading conversion rates among sources with at least five enquiries. These are conversion comparisons, not advertising ROI.
- Staff attribution and campaign-spend ROI remain outside the delivered scope until their data and business definitions are selected.

**Acceptance examples**

- An enquiry created last month and converted this month is counted correctly under both supported report definitions.
- Report drill-downs reconcile with the enquiry records.

### RF-11 — Flexible role permissions

**Need and real-world use case**

Staff responsibilities differ between institutes. One institute may need an accountant to manage fees; another may give a senior faculty member limited scheduling authority.

**What exists currently**

- Fixed roles, backend `requireRoles` checks, frontend `RoleRoute`, role-specific navigation, and module gates exist.
- Permissions are currently coarse role lists. For example, the current Fees navigation excludes ACCOUNTANT; payroll includes it.
- There is no general custom-role/permission-override model.

**What it must have**

1. A named permission catalog distinguishing read, create, update, approve, export, and sensitive financial actions.
2. Existing roles as compatible default templates; custom role bundles or scoped user overrides as selected.
3. One effective-permission resolution model used by backend checks and reflected in frontend navigation/actions.
4. Authorized permission management, change audit, and prompt session-level re-evaluation/revocation.
5. Defined handling of institute membership, cross-institute owners, module availability, and payee/plan capacity.
6. A clear view of effective permissions and an easy return to defaults.

**Existing functionality that must remain intact**

- Default effective permissions must initially reproduce today's behavior.
- A permission must not bypass module subscription, tenant isolation, course teaching constraints, or student scoping.
- Student/guardian identities must not receive staff permissions through overrides.
- Staff plan headcount limits must remain tied to an explicit, compatible role/category model.

**Decisions and dependencies**

- Custom roles, user overrides, or both? Who can grant permissions and which permissions remain restricted?
- Requires an authorization inventory and comprehensive RF-15 tests before rollout.

**Acceptance examples**

- A fee-read-only staff member can view allowed records but cannot record, waive, approve, refund, or export without those permissions.
- Removing permission affects subsequent API calls and navigation consistently.

### RF-12 — Actionable student alerts

**Need and real-world use case**

Staff can intervene sooner when repeated absences, declining marks, and outstanding fees are surfaced together instead of requiring three separate reports.

**What exists currently**

- Attendance, marks, fee balances, analytics, and event-driven student notifications exist.
- No unified configurable alert/case workflow was found for combining these signals into staff follow-up work.

**What it must have**

1. Configurable, understandable rules for consecutive absences, attendance thresholds, result trends, and fee aging.
2. Evidence and time windows shown for every triggered alert.
3. A staff queue with acknowledge, assign, follow-up notes, resolve, and reevaluation behavior.
4. Deduplication/cooldowns so the same condition does not generate a new case each day.
5. Optional parent notifications with explicitly selected thresholds and channels.
6. Correct treatment of holidays, leave, cancellations, missing marks, and insufficient history.

**Existing functionality that must remain intact**

- Alerts must not modify attendance, marks, enrollment, or fees.
- Preserve existing attendance-rate and present/late/holiday semantics.
- Restrict financial alert details to authorized staff; faculty access must follow the selected permission policy.
- Existing event notifications must not become duplicated alert messages.

**Decisions and dependencies**

- Which thresholds, responsible roles, parent-notification rules, and resolution semantics?
- RF-05 determines enrollment scope; RF-17 supports scheduled evaluation; RF-11 can provide granular visibility.

**Acceptance examples**

- A cancelled lecture does not contribute an absence alert.
- Resolving an alert preserves its history and follows the chosen rule for recurrence.

### RF-13 — Institute branding

**Need and real-world use case**

An institute wants parents to recognize its identity on receipts, reports, and portal screens. This can also support a premium plan offering.

**What exists currently**

- Institute names/contact details are used in the app and documents.
- Shared receipt/payslip document layouts and TutorGO brand assets already exist.
- No dedicated configurable institute logo/accent branding model was found in the reviewed schema.

**What it must have**

1. Authorized per-institute logo, display name, and an approved limited accent-color configuration.
2. Shared branding resolution for selected portal/document surfaces with TutorGO/default fallbacks.
3. Validated uploads through the existing upload service, including replacement/deletion handling.
4. Preview of desktop, mobile, print, and dark-mode appearance.
5. Clear entitlement and ownership rules if branding is sold as a paid feature.

**Existing functionality that must remain intact**

- Missing or invalid branding must not break receipts, public receipt links, portal pages, or print layout.
- Keep established TutorGO identity assets intact and preserve readable contrast.
- One institute's assets/configuration must not appear for another institute.
- Existing WhatsApp templates/provider identities must not be renamed automatically by a logo change.

**Decisions and dependencies**

- Which surfaces are branded? Keep a TutorGO attribution? Organization defaults with branch overrides?
- Custom domains and unrestricted CSS are separate future scopes, not implicit requirements here.

**Acceptance examples**

- Branded and unbranded institutes both produce usable mobile/printed receipts.
- A revoked public receipt link remains revoked after branding changes.

### RF-14 — Support assignment and escalation

**Need and real-world use case**

As customers increase, support needs clear ownership and reminders for unanswered tickets. An oldest-first list alone does not establish responsibility.

**What exists currently**

- Organization-scoped threaded tickets with category and OPEN/IN_PROGRESS/RESOLVED status exist.
- Platform triage, replies, and support email notifications exist.
- Ticket models have no assignee, priority, response deadline, or SLA/escalation history.

**What it must have**

1. Assignment to an eligible support operator and filters for assigned/unassigned work.
2. Priority and response/resolution targets with explicit business-hours/timezone rules.
3. First-response and last-customer-message tracking; stale-ticket reminders and deduplicated escalation.
4. Assignment/status history and workload visibility.
5. Explicit behavior for customer replies to resolved tickets and paused/waiting-for-customer time.

**Existing functionality that must remain intact**

- Preserve organization scoping and optional institute context; an owner can still open a ticket before entering a branch.
- Existing threads and reply-driven state transitions must remain compatible.
- Students must not acquire platform-support access by the new staff assignment controls.
- Existing support email delivery remains available even when no new assignment rules are configured.

**Decisions and dependencies**

- Are all operators SUPERADMIN, or is a new platform-support role required? Which working hours and targets?
- RF-17 supports scheduled escalations; RF-11 applies only if expanded platform permissions are explicitly selected.

**Acceptance examples**

- Reassignment preserves thread history and stops the old assignment's pending escalation.
- A customer reply reopens a resolved ticket according to the existing/approved transition rule.

### RF-15 — Automated regression tests and CI

**Need and real-world use case**

A redirect or fee-engine change should be checked automatically before it reaches customers. The recent student login issue is a concrete example of a regression worth making repeatable.

**What exists currently**

- Typechecking/lint commands and documented manual/live verification practices exist.
- Recent browser and isolated routing checks were run from temporary tooling outside the repository.
- No committed automated regression suite or `.github` CI workflow was found. The application Tests module is an academic feature, not a software test suite.
- A full frontend typecheck currently reports an existing tab-label type error in `frontend/src/app/students/page.tsx`; track/fix this explicitly when establishing a clean CI baseline.

**What it must have**

1. Committed test commands and a reproducible, isolated test database/fixtures.
2. Integration coverage for tenant isolation, role permissions, authentication/onboarding, and portal eligibility.
3. Financial tests for allocations, carry-forward, proof approval, receipt numbering, repeated requests, and concurrency.
4. Browser smoke coverage for student/staff login, homepage redirects, password-reset/MFA completion, and absence of staff Create actions in the portal.
5. CI checks for backend/frontend typechecks, scoped or project lint, tests, and migration validation.
6. Useful failure artifacts and a documented local workflow.

**Existing functionality that must remain intact**

- Tests must not use production data, send actual messages, change real passwords, or reset the developer's working database.
- Build verification must not run `next build` against the same `.next` directory as an active development server.
- Resolve baseline failures visibly rather than hiding them by disabling checks.
- Financial integration tests must exercise real transaction behavior; mocks alone are insufficient.

**Decisions and dependencies**

- Select test runner, browser tooling, and CI host. Start with high-value regressions and grow coverage with selected features.
- No requirement to implement unrelated product recommendations to establish CI.

**Acceptance examples**

- Reintroducing a student-to-staff-dashboard redirect causes a test failure.
- A cross-tenant record read or duplicated financial write fails its integration test.
- A clean checkout can run the documented checks against an isolated environment.

### RF-16 — Application error monitoring

**Need and real-world use case**

When an institute encounters a failing screen or API, the platform should identify the failure and affected workflow without waiting for a detailed customer complaint.

**What exists currently**

- Central error handling, console logging, a database-aware health endpoint, and messaging-delivery aggregation exist.
- Platform health currently emphasizes WhatsApp/email outcomes.
- No application error-monitoring integration was found in the reviewed repository. External hosting monitoring remains to be checked.

**What it must have**

1. Backend exception capture, frontend error capture, release identifiers, and request correlation IDs.
2. Controlled tenant/role/route context sufficient to diagnose impact.
3. Alerts for actionable failures, deduplication/grouping, and noise controls for expected validation/authorization responses.
4. Structured logs for key workflows and monitoring of provider failures and failed jobs.
5. A practical support workflow for associating a ticket with an error/request identifier.
6. Sanitization of credentials, bearer tokens, MFA/OTP values, payment screenshots, and unnecessary student information.

**Existing functionality that must remain intact**

- Preserve API error codes/shapes, especially maintenance handling and authentication failures.
- Monitoring outages must not cause application requests to fail.
- Keep the existing messaging health dashboard and database health probe working.

**Decisions and dependencies**

- Hosted or self-hosted monitoring? Alert recipients, retention, sampling, and acceptable collection cost?
- Coordinate job visibility with RF-17 and issue correlation with RF-14.

**Acceptance examples**

- A simulated API/frontend failure produces a useful event without capturing tokens or sensitive payloads.
- Disconnecting the monitoring provider does not change successful application behavior.

### RF-17 — Durable background jobs

**Need and real-world use case**

Reminder delivery, renewal notices, reconciliations, and large exports need recoverable processing when an application instance restarts or an external provider temporarily fails.

**What exists currently**

- Staff reminders and PTM reminders use in-process tickers started by `server.ts`.
- Staff reminders persist schedule/cursor state and use an atomic claim; the documented claim-before-delivery tradeoff can lose a notification if the process crashes afterward.
- WhatsApp creates a QUEUED log row and sends in the same call. That log status is not a durable job worker.
- No general persistent queue with worker leases, retries, and failed-job recovery was found.

**What it must have**

1. A selected persistent job/outbox mechanism with typed payloads, tenant context, and stable deduplication identifiers.
2. Worker claiming/leases, crash recovery, bounded retries with backoff, failed-job storage, and authorized replay.
3. Idempotent handlers that re-check current eligibility before side effects.
4. Transactional enqueue/outbox handling where a committed business event must reliably produce follow-up work.
5. Job state, attempts, last error, and operational visibility.
6. A staged migration of existing schedulers with one active scheduling/dispatch owner during cutover.
7. Defined handling of delayed/stale jobs, worker shutdown, and provider timeouts.

**Existing functionality that must remain intact**

- Preserve current reminder categories, schedules, recipients, manual Send now, and PTM notification behavior.
- Do not run old and new dispatch paths simultaneously for the same event.
- Retries must not create duplicate payments, receipts, logical notifications, or import results. Do not claim exactly-once external delivery when the provider cannot support it.
- Use existing dispatch/template builders instead of creating divergent messages in workers.

**Decisions and dependencies**

- Database-backed jobs/outbox or Redis-backed queue? Worker deployment and retry/retention policy?
- Supports RF-01, RF-03, RF-04, RF-12, and RF-14. Existing low-volume manual flows should remain usable during adoption.

**Acceptance examples**

- A worker interrupted after claiming a job recovers according to the lease policy.
- Two workers handling a replayed event do not produce two logical financial/notification records.
- Switching reminder processing preserves upcoming schedules and previously completed stages.

### RF-18 — Backup-and-restore verification

**Need and real-world use case**

The platform needs a tested way to recover institute records after accidental data changes or a storage failure. Customer CSV export supports portability but is not a full recovery mechanism.

**What exists currently**

- Owner/admin and platform institute exports produce student, fee-installment, payment, attendance, and payroll-payment CSVs.
- Tracked database migrations exist. Uploads use Cloudinary or a local fallback; encrypted configuration also depends on appropriate secret/key recovery.
- No repository-level documented full restore drill was found. Existing hosting backups and retention must be verified before deciding what to add.

**What it must have**

1. An inventory of database backup/PITR capabilities, retention, frequency, and object-storage coverage.
2. Agreed recovery point and recovery time targets.
3. A documented restore procedure into an isolated environment, including schema/client versions, necessary keys, and asset references.
4. Scheduled restore drills with record-count, relationship, and financial-balance reconciliation.
5. Verification of student/staff login behavior, receipt links, file access, and encryption-dependent configurations after recovery.
6. Explicit rules for full-platform restoration versus an individual institute's recovery.
7. A controlled cutover procedure reconciling restored records with provider payments/messages that occurred after the backup point.

**Existing functionality that must remain intact**

- Keep the existing self-service CSV export; it serves a different purpose.
- Restore exercises must not overwrite the active developer or production database.
- Disable outgoing notifications, scheduled jobs, and provider side effects in the recovery rehearsal environment.
- Do not reset plan limits, revoke valid data relationships, or assume CSVs contain every schema record.

**Decisions and dependencies**

- Hosting provider capabilities, retention targets, acceptable downtime, and who performs a recovery?
- RF-15 supports automated post-restore checks. RF-17 and RF-04 require careful job/provider reconciliation during recovery.

**Acceptance examples**

- Restore a known backup into a separate environment and reconcile fee/payroll balances and academic records.
- Open protected files and existing receipt links under the restored configuration.
- Measure recovery time and verify that rehearsal sends no real reminders or payments.

## 5. Recommended delivery sequence

The sequence should follow selected customer needs, not require every item to be built.

### Foundation for a paid rollout

1. **RF-02:** Supported financial corrections/reversals; define refund policy and legacy limitations.
2. **RF-01:** Manual SaaS invoices, payment recording, and renewal tracking before optional automatic billing.
3. **RF-15 / RF-16 / RF-18:** Regression checks, actionable errors, and verified recovery alongside product work.
4. **RF-17 + RF-03:** Reliable automation for fee reminders, with a scoped durable-job foundation.
5. **RF-06 / RF-09:** Reduce setup and migration friction for existing institutes.

### Growth and longer-term retention

- **RF-04:** Gateway payments as transaction volume justifies them.
- **RF-05:** Sessions/re-enrollment before long-term customers need their next academic cycle.
- **RF-07 / RF-08:** Guardian and multi-branch views according to customer demand.
- **RF-10 / RF-12:** Better admissions conversion and student follow-up.
- **RF-11 / RF-13 / RF-14:** Flexible staffing, branding, and scaled support.

Some foundations can be delivered in parallel within an approved implementation plan. Financial and enrollment changes need coordinated data-contract decisions before dependent features are built.

## 6. Approval and implementation worksheet

Use the stable feature IDs to select work, for example: **“Implement RF-03 and RF-15; plan RF-01 but keep gateway payments for later.”** A selection should define whether it approves planning only or implementation as well.

For each selected feature, record:

| Field | To be filled before implementation |
| --- | --- |
| Feature ID / selected scope | Initial release boundaries and explicitly deferred extensions |
| Business decisions | Answers to that feature's decision questions |
| Existing behavior affected | Routes, roles, tables, notifications, documents, and reports |
| Dependencies | Selected prerequisites or agreed compatible interim approach |
| Data changes | Migration, backfill, reconciliation, and recovery plan |
| Acceptance checks | New behavior and affected existing-flow regression tests |
| Rollout | Legacy defaults, enabling strategy, and deployment dependencies |
| Completion evidence | Commands/results, live scenarios, migration checks, and known limitations |

### Definition of done for a selected feature

- Approved requirements and decisions are implemented end to end.
- Required migration/backfill succeeds against representative existing data, with reconciliation evidence.
- Backend authorization, frontend visibility, and role-aware navigation remain consistent.
- Applicable checks in Section 3 and the feature's own acceptance examples pass.
- Existing impacted flows work on desktop and mobile and under failed/repeated requests where relevant.
- Provider-unconfigured/feature-disabled behavior is usable and documented.
- Known limitations are stated explicitly; partial scaffolding is not reported as a completed feature.
- Relevant feature documentation is updated after verification.

**Next action:** The user selects additional RF items to plan or implement. RF-08 and RF-10 are delivered with the scope recorded above; unselected items remain a recommendation backlog.

## 7. Implementation and verification record — 2026-10-04

### Delivered analytics surfaces

- **Owner organization analysis:** `/organization/analytics`, available to OWNER only, with selected-branch reporting, optional inactive history, sortable branch comparisons, date presets, and branch drill-down retaining date filters.
- **Institute analysis:** `/analytics`, with financial/academic KPIs, equal-length preceding-period comparisons, current arrears buckets, largest overdue balances, course comparisons, recorded cash trends, payroll liabilities, and teaching/result completeness.
- **Admission funnel:** Institute Admissions funnel tab and organization Admissions funnel view, with creation-cohort/event distinctions, source/course breakdowns, current follow-up queues, paginated detail modals, and CSV export.
- **Business prompts:** Evidence-based suggestions for overdue collection, low/missing attendance, pending marks, negative recorded cash movement, falling admissions, and missed enquiry follow-ups. These are reporting prompts, not the persistent alert/assignment system described in RF-12.
- **Mobile layout:** Stacked filters/KPIs, labeled comparison cards in place of wide tables, responsive detail modals, and mobile student-analysis cards.

### Companion fixes requested during implementation

- Fixed the analytics page's document overflow by establishing positioned shell/scroll containment and allowing the flex content area to shrink. The report scrolls inside `main`; the window, header, and sidebar remain in place.
- SuperAdmin institute detail now lists the organization owner and every institute staff role: ADMIN, ACCOUNTANT, FACULTY, and RECEPTION, including inactive accounts. Existing admin/accountant response fields and account actions are retained. Student accounts are not classified as staff.
- Added a shared `DateTimePicker` composed of the existing `DatePicker` and `TimePicker`. `Input` now dispatches `datetime-local` controls to it, covering both global and institute maintenance forms.
- Maintenance selection is explicitly labeled IST and converted to an ISO instant independently of the browser timezone. Partial values cannot enable scheduling; existing backend ordering/overlap validation remains authoritative.
- Picker dialogs now support nested Escape without dismissing the parent form, explicit dialog labels, and bounded mobile height. The calendar grid adapts to narrow screens.
- Audited other date/time fields: normal `Input` date/time controls already delegate to the shared picker components. No duplicate native date/time widgets were introduced.
- Corrected legacy analytics calculations for holiday/cancelled attendance, session-scoped test results, passing-threshold denominators, actual payroll payout dates, and expense-category classification while retaining response shapes.
- Corrected an existing student-tab label type annotation so the full frontend typecheck passes; its runtime behavior is unchanged.

### Implementation references

- `backend/src/services/analysis.ts`: shared grouped reporting, weighted aggregation, Decimal cash totals, explicit definitions, and CSV serialization.
- `backend/src/routes/analysis.ts`: owner/institute scope validation, report/export endpoints, academic lookups, and paginated enquiry details.
- Existing `backend/src/routes/analytics.ts`: compatible institute/student endpoints with corrected calculations.
- `frontend/src/components/analytics/BusinessAnalytics.tsx`, `BusinessOverview.tsx`, `AdmissionsFunnel.tsx`, and `EnquiryAnalysisModal.tsx`: reporting UI and drill-downs.
- `frontend/src/lib/analysis-types.ts`: reporting response types.
- `frontend/src/components/ui/DateTimePicker.tsx` and `frontend/src/lib/format.ts`: combined pickers and IST maintenance conversion.

### Verification performed

1. Backend TypeScript check passed.
2. Full frontend TypeScript check passed.
3. Targeted ESLint checks passed without errors or warnings for changed frontend files.
4. Five automated unit checks passed for valid/inclusive date windows, equal-length preceding periods, weighted ratios, cent-preserving aggregation, empty reports/CSV snapshot semantics, and maintenance datetime validation/conversion.
5. The opt-in database-backed analytics integration suite passed earlier in implementation using uniquely named temporary fixtures, then removed those fixtures. It checked weighted attendance across different branch sizes, cash/income classification, waived/voided financial handling, creation-cohort versus conversion-event timing, IST end-day boundaries, CSV output, unauthorized branches, course/batch ownership, and owner enter/exit compatibility.
6. After the user's instruction not to onboard anyone, subsequent checks used existing accounts and read-only database operations. Current report totals reconciled with independent payment/payroll/expense/attendance/result reads; unauthorized role, branch, and export requests were rejected.
7. Browser verification covered owner/institute overview and funnel views, CSV download, enquiry detail modals, date-preserving branch drill-down, student analysis, and 375px mobile layouts without horizontal page overflow.
8. Browser scrolling verification confirmed document height equals viewport height and only report content scrolls while the window/header stay in place.
9. SuperAdmin team results reconciled with existing database accounts. Both maintenance picker flows were exercised on desktop, at 375px and 320px mobile widths, and in a browser set to America/New_York. Calendar/time dialogs had no horizontal overflow and stayed within the viewport. Schedule submissions were intercepted for payload checks; no maintenance window was saved.
10. Existing onboarding gates were bypassed only in the isolated browser's user-response fixture when needed to inspect an owner's UI. No password, terms, institute onboarding state, or customer records were changed. The final existing-data check found seven users, one organization, and one institute.

### Repeatable test commands

From `backend/`:

```bash
npm run typecheck
npm run test:analytics
npm run test:maintenance-time
```

From `frontend/`:

```bash
npx tsc --noEmit --incremental false
```

The integration command is **opt-in** and creates isolated temporary verification records, not customer onboarding. Run it only against an appropriate development/test database when that test-data creation is permitted:

```bash
RUN_ANALYTICS_INTEGRATION=1 npm run test:analytics:integration
```

No database schema migration is required for this release. It reads existing data and preserves existing financial/academic write paths. RF-05 session filters, RF-02 refund/correction workflows, RF-09 opening-balance imports, and the broader RF-15 CI rollout remain unimplemented.
