"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { homeRoute } from "@/lib/onboarding";
import { FaqItem } from "@/components/marketing/FaqItem";
import { FeatureVisual } from "@/components/marketing/FeatureVisual";
import { LandingNav } from "@/components/marketing/LandingNav";
import { LandingHero } from "@/components/marketing/LandingHero";
import { LandingFooter } from "@/components/marketing/LandingFooter";
import { Logo } from "@/components/marketing/Logo";
import { MarketingIcon, type MarketingIconName } from "@/components/marketing/MarketingIcon";
import { ModuleShowcase } from "@/components/marketing/ModuleShowcase";
import { PhoneMock } from "@/components/marketing/PhoneMock";
import { RoleShowcase } from "@/components/marketing/RoleShowcase";
import "./landing.css";

const FEATURES: { title: string; description: string; icon: MarketingIconName; kind: Parameters<typeof FeatureVisual>[0]["kind"]; tag: string }[] = [
  { title: "First hello to first class.", description: "Capture enquiries, stay on top of follow-ups, and turn a lead into an enrolled student. Enter it once. Keep it connected.", icon: "students", kind: "admissions", tag: "ENQUIRIES & ADMISSIONS" },
  { title: "Give learning a structure.", description: "Courses, subjects, batches, and tests. Build the academic foundation that keeps everyone on the same page.", icon: "book", kind: "academics", tag: "ACADEMICS & TESTS" },
  { title: "Every class. Every student.", description: "Conflict-aware schedules, quick roster marking, and biometric support. Attendance, without the paper trail.", icon: "calendar", kind: "attendance", tag: "SCHEDULES & ATTENDANCE" },
  { title: "Collections, made clear.", description: "Flexible installments, UPI payment links, proof approvals, and shareable receipts. Know what’s paid and what’s due.", icon: "wallet", kind: "fees", tag: "FEES & PAYMENTS" },
  { title: "A calmer month-end.", description: "Fixed or per-lecture salaries, approved payroll runs, itemised payslips, and expenses. Close the loop on your finances.", icon: "layers", kind: "payroll", tag: "PAYROLL & EXPENSES" },
  { title: "Clarity you can act on.", description: "Connect enrollment, attendance, results, and financial reports. Find the story behind the numbers, in one view.", icon: "chart", kind: "analytics", tag: "REPORTS & ANALYTICS" },
];

const EXTRAS: { icon: MarketingIconName; title: string; description: string }[] = [
  { icon: "message", title: "WhatsApp & email", description: "Keep the right people in the loop." },
  { icon: "file", title: "Study materials", description: "Notes, papers, and links, all together." },
  { icon: "calendar", title: "Parent-teacher meetings", description: "Plan conversations that matter." },
  { icon: "box", title: "Distribution tracking", description: "Books, kits, and every handover." },
  { icon: "bell", title: "Staff reminders", description: "The little things, remembered." },
  { icon: "globe", title: "Multiple branches", description: "Separate workspaces. One organisation." },
];

const FAQS = [
  { question: "Who is TutorGO built for?", answer: "TutorGO is built for coaching institutes, schools, and colleges that want to bring admissions, academics, attendance, fees, and payroll into one connected workspace. It’s especially useful when your team is managing the same information across registers and spreadsheets." },
  { question: "Can we start with just a few modules?", answer: "Yes. Enquiry, admission, attendance, fees, payroll, and expense modules are enabled per institute by the platform team. Start with the tools your team needs today and add more as your operations grow. Your staff only see the modules enabled for your institute." },
  { question: "Does it support multiple branches?", answer: "Yes. An organisation can have several institutes or branches underneath it. Each institute has its own workspace, staff, students, data, and enabled modules, so day-to-day operations stay separate." },
  { question: "What can students access?", answer: "Once staff issue a portal login, students can view their own attendance, timetable, upcoming tests, results, fees, receipts, notifications, and course study material. The portal is separate from the staff console, and access is scoped to the signed-in student." },
  { question: "How do UPI payments work?", answer: "Your institute configures its own UPI ID. The student portal generates a QR code and a mobile tap-to-pay link with the amount due. Students can submit a payment screenshot for staff to review. An approved payment creates a receipt in the same fee system used by your front desk." },
  { question: "How do we get our institute set up?", answer: "The TutorGO platform team provisions your institute and owner account. Once you’ve received your credentials, sign in, set up your courses and batches, and invite your team. CSV import is available for student and staff lists. There is no self-service registration required." },
];

function SectionIntro({ number, label, title, description }: { number: string; label: string; title: React.ReactNode; description?: string }) {
  return <div className="section-intro" data-reveal><div><span className="landing-eyebrow"><span>{number} /</span> {label}</span><h2>{title}</h2></div>{description && <p>{description}</p>}</div>;
}

export default function RootPage() {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && user) router.replace(homeRoute(user));
  }, [loading, user, router]);

  useEffect(() => {
    if (loading || user) return;
    document.documentElement.classList.add("landing-scroll");
    const elements = document.querySelectorAll<HTMLElement>(".landing [data-reveal]");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion || !("IntersectionObserver" in window)) return () => document.documentElement.classList.remove("landing-scroll");
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          (entry.target as HTMLElement).dataset.visible = "true";
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.08 });
    elements.forEach(element => {
      if (element.getBoundingClientRect().top >= window.innerHeight) element.dataset.visible = "false";
      observer.observe(element);
    });
    return () => { observer.disconnect(); document.documentElement.classList.remove("landing-scroll"); };
  }, [loading, user]);

  if (loading || user) return <div className="landing-loading" role="status"><Logo className="h-12 w-12" /><span>Opening TutorGO…</span></div>;

  return (
    <div className="landing" id="top">
      <a href="#main-content" className="landing-skip">Skip to content</a>
      <LandingNav />
      <main id="main-content">
        <LandingHero />

        <section className="landing-section connection-section">
          <div className="landing-container">
            <SectionIntro number="01" label="A BETTER EVERYDAY" title={<>Great teaching deserves<br />a <span className="serif-word">smoother</span> operation.</>} description="The best part of a connected system? Things simply flow. No re-entering records. No switching between six spreadsheets. No chasing the missing piece." />
            <div className="connection-flow" data-reveal>{[
              { icon: "students" as const, title: "Welcome them in.", text: "An enquiry becomes an admission. Course and batch, already assigned.", label: "ENQUIRY → ADMISSION" },
              { icon: "book" as const, title: "Keep them moving.", text: "Schedules, attendance, and results stay connected to the same student.", label: "CLASSROOM → PROGRESS" },
              { icon: "wallet" as const, title: "Close the loop.", text: "Fees, receipts, and the student portal all tell the same story.", label: "PAYMENT → PEACE OF MIND" },
            ].map((step, i) => <div className="flow-step" key={step.title}><div className="flow-icon-row"><span className="flow-icon"><MarketingIcon name={step.icon} width="24" height="24" /></span><span className="flow-number">0{i + 1}</span>{i < 2 && <MarketingIcon name="arrow" className="flow-arrow" />}</div><h3>{step.title}</h3><p>{step.text}</p><span className="flow-label">{step.label}</span></div>)}</div>
          </div>
        </section>

        <section className="landing-section features-section" id="features">
          <div className="landing-container">
            <SectionIntro number="02" label="THE WHOLE TOOLKIT" title={<>All the moving parts.<br /><span className="serif-word">One</span> beautiful system.</>} description="Start with what you need. Add what comes next. Purpose-built modules that work better together, and grow with your institute." />
            <div className="feature-bento">{FEATURES.map(f => <article className={`landing-feature feature-${f.kind}`} key={f.kind} data-reveal><div className="feature-top"><span className="feature-icon"><MarketingIcon name={f.icon} /></span><span>{f.tag}</span><MarketingIcon name="arrow-up" className="feature-corner" width="17" height="17" /></div><h3>{f.title}</h3><p>{f.description}</p><FeatureVisual kind={f.kind} /></article>)}</div>
            <div className="extras-heading" data-reveal><span>And all the little things that make a big difference.</span><span className="extras-heading-line" /></div>
            <div className="extras-grid" data-reveal>{EXTRAS.map(e => <div key={e.title}><MarketingIcon name={e.icon} /><h3>{e.title}</h3><p>{e.description}</p></div>)}</div>
          </div>
        </section>

        <section className="landing-section modules-section" id="modules">
          <div className="landing-container">
            <SectionIntro number="03" label="TAKE A CLOSER LOOK" title={<>Made for the work.<br />And the people <span className="serif-word">doing it.</span></>} description="A practical look at your team’s next everyday workspace. Explore the modules and see how the details connect." />
            <div className="module-showcase-wrap" data-reveal><ModuleShowcase /><p className="preview-disclaimer"><span className="status-dot" />PRODUCT PREVIEWS · SAMPLE DATA FOR ILLUSTRATION</p></div>
          </div>
        </section>

        <section className="landing-section portal-section" id="portal">
          <div className="landing-container portal-panel" data-reveal>
            <div className="portal-copy"><span className="landing-eyebrow"><span>04 /</span> THE STUDENT SIDE</span><h2>Less “what’s next?”<br />More <span className="serif-word">“I’ve got this.”</span></h2><p>A personal portal that keeps students in the know and your front desk free to focus. Their day, their progress, their payments. Right where they need them.</p><div className="portal-benefits">{[{ icon: "calendar" as const, title: "A day with direction", text: "Timetables, attendance, and upcoming tests." }, { icon: "chart" as const, title: "Progress they can see", text: "Results, course notes, and study material." }, { icon: "wallet" as const, title: "Fees without the guesswork", text: "Installments, UPI payments, and receipts." }].map(b => <div key={b.title}><span><MarketingIcon name={b.icon} /></span><div><h3>{b.title}</h3><p>{b.text}</p></div></div>)}</div><Link className="portal-link" href="/login">Open your student portal <MarketingIcon name="arrow" /></Link><small className="portal-login-note">Portal logins are issued by your institute.</small></div>
            <div className="portal-art"><div className="portal-orbit" aria-hidden="true" /><div className="portal-phone-back"><PhoneMock screen="fees" /></div><div className="portal-phone-front"><PhoneMock screen="home" /></div><span className="portal-floating-note"><MarketingIcon name="shield" width="17" height="17" />Their records. Only theirs.</span><span className="portal-art-caption">ONE INSTITUTE. TWO CONNECTED EXPERIENCES.</span></div>
          </div>
        </section>

        <section className="landing-section roles-section" id="roles"><div className="landing-container"><SectionIntro number="05" label="ROOM FOR EVERY ROLE" title={<>One team.<br />Six <span className="serif-word">points of view.</span></>} description="The owner sees the bigger picture. Faculty focus on teaching. Reception keeps things moving. Everyone gets the right tools, with the right access." /><div data-reveal><RoleShowcase /></div></div></section>

        <section className="landing-section security-section" id="security"><div className="landing-container security-grid"><div data-reveal><span className="landing-eyebrow"><span>06 /</span> TRUST, BUILT IN</span><h2>Your institute.<br />Your space.<br /><span className="serif-word">Your peace of mind.</span></h2><p>Good software should feel dependable. Separate institute workspaces, thoughtful permissions, and traceable records keep the foundations solid.</p><a href="#faq" className="landing-inline-link">A few more details <MarketingIcon name="arrow" width="17" height="17" /></a></div><div className="security-cards" data-reveal>{[{ icon: "layers" as const, title: "Separate by design", text: "Each institute’s records are scoped to its authenticated workspace. Your branches keep their own data." }, { icon: "lock" as const, title: "The right access, every time", text: "Server-side role permissions and optional two-factor authentication for every staff role." }, { icon: "file" as const, title: "A trail you can follow", text: "Numbered receipts, payroll approval history, and audit logs make records easier to account for." }].map(s => <article key={s.title}><span><MarketingIcon name={s.icon} width="22" height="22" /></span><div><h3>{s.title}</h3><p>{s.text}</p></div><MarketingIcon name="check" width="17" height="17" /></article>)}</div></div></section>

        <section className="landing-section faq-section" id="faq"><div className="landing-container faq-grid"><div data-reveal><span className="landing-eyebrow"><span>07 /</span> GOOD QUESTIONS</span><h2>A little clarity.<br /><span className="serif-word">Before you begin.</span></h2><p>The things institutes usually ask us first.</p><span className="faq-decor" aria-hidden="true">?</span></div><div className="landing-faq-list" data-reveal>{FAQS.map(f => <FaqItem key={f.question} {...f} />)}</div></div></section>

        <section className="closing-section"><div className="landing-container"><div className="closing-panel" data-reveal><span className="landing-eyebrow"><MarketingIcon name="spark" width="16" height="16" /> MAKE ROOM FOR WHAT MATTERS</span><h2>Your next chapter.<br /><span className="serif-word">Better connected.</span></h2><p>Bring your team, your students, and your everyday operations together. A little less admin starts here.</p><Link href="/login" className="landing-button button-accent">Let&apos;s get to work <MarketingIcon name="arrow" /></Link><span className="closing-note">Already have a workspace? You&apos;re one sign-in away.</span><div className="closing-orbit" aria-hidden="true" /><span className="closing-spark" aria-hidden="true"><MarketingIcon name="spark" width="80" height="80" /></span></div></div></section>
      </main>

      <LandingFooter />
    </div>
  );
}
