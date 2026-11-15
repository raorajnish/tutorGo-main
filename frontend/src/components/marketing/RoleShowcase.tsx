"use client";

import { useState } from "react";
import { MarketingIcon } from "./MarketingIcon";

const ROLES = [
  { name: "Owner", initials: "PR", title: "The whole picture. Without the chase.", description: "A clear view of your institute, its people, and its finances. Make decisions with everything in one place.", tasks: ["Institute overview & analytics", "Team, modules & configuration", "Fees, payroll & expenses"], greeting: "Your institute, at a glance.", stats: ["Enrollment", "Collections", "Performance"] },
  { name: "Admin", initials: "AS", title: "Keep every part of the day in sync.", description: "Bring students, schedules, staff, and institute settings together in one practical workspace.", tasks: ["Student records & admissions", "Courses, batches & schedules", "Staff records & institute settings"], greeting: "A smoother day starts here.", stats: ["Students", "Schedules", "Team"] },
  { name: "Faculty", initials: "RV", title: "More time for what you teach.", description: "Your batches, your lectures, and your students’ progress. A focused workspace for the work that matters.", tasks: ["Assigned lectures & attendance", "Tests, results & marks entry", "Course notes & study material"], greeting: "Ready for your next class?", stats: ["My batches", "Lectures", "Results"] },
  { name: "Reception", initials: "MG", title: "A front desk that stays one step ahead.", description: "Move from the first conversation to a completed admission without passing records between registers.", tasks: ["Enquiries & follow-ups", "Admissions & student records", "Front-desk fee collection"], greeting: "Make every first impression count.", stats: ["Enquiries", "Follow-ups", "Admissions"] },
  { name: "Accountant", initials: "SK", title: "Every rupee, with a clear trail.", description: "Keep collections, expenses, and payroll organised, with records that make month-end easier to explain.", tasks: ["Fee collections & receipts", "Salary profiles & payroll runs", "Expense ledger & financial reports"], greeting: "Everything adds up.", stats: ["Fees", "Payroll", "Expenses"] },
  { name: "Student", initials: "AM", title: "Their learning. Their own little space.", description: "A separate student portal brings their timetable, attendance, results, and fees into a personal view.", tasks: ["Personal timetable & attendance", "Results & course study material", "Fee balance, UPI & receipts"], greeting: "Aarav, you’re right on track.", stats: ["Attendance", "Timetable", "My results"] },
];

export function RoleShowcase() {
  const [selected, setSelected] = useState(0);
  const role = ROLES[selected];
  return (
    <div className="role-showcase">
      <div className="role-picker" aria-label="Explore workspace roles">{ROLES.map((r, i) => <button type="button" key={r.name} aria-pressed={selected === i} onClick={() => setSelected(i)}>{r.name}{selected === i && <MarketingIcon name="arrow" width="15" height="15" />}</button>)}</div>
      <div className="role-detail" key={role.name}>
        <div className="role-copy"><span className="landing-eyebrow">THE {role.name.toUpperCase()} WORKSPACE</span><h3>{role.title}</h3><p>{role.description}</p><ul>{role.tasks.map(t => <li key={t}><MarketingIcon name="check" width="16" height="16" />{t}</li>)}</ul></div>
        <div className="role-workspace" aria-label={`${role.name} workspace illustration`}><div className="role-window-top"><span className="role-user-avatar">{role.initials}</span><div><strong>{role.name} workspace</strong><small>Just what you need. Nothing in the way.</small></div><MarketingIcon name="lock" width="16" height="16" /></div><h4>{role.greeting}</h4><div className="role-mini-grid">{role.stats.map((s, i) => <div key={s}><MarketingIcon name={i === 0 ? "chart" : i === 1 ? "calendar" : "layers"} /><strong>{s}</strong><span className="role-mini-line" /><span className="role-mini-line short" /></div>)}</div><div className="role-access-note"><MarketingIcon name="shield" width="17" height="17" /><span>Role-based access. Enforced server-side.</span><MarketingIcon name="check" width="14" height="14" /></div></div>
      </div>
    </div>
  );
}
