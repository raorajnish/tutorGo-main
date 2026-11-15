import { Logo } from "./Logo";
import { MarketingIcon, type MarketingIconName } from "./MarketingIcon";

const NAV: { label: string; icon: MarketingIconName }[] = [
  { label: "Overview", icon: "grid" }, { label: "Students", icon: "students" },
  { label: "Academics", icon: "book" }, { label: "Attendance", icon: "calendar" },
  { label: "Fees & payments", icon: "wallet" }, { label: "Payroll", icon: "layers" },
];

/** Original, theme-aware product artwork. All figures are illustrative sample data. */
export function AppPreview() {
  return (
    <div className="product-preview" aria-hidden="true">
      <div className="preview-chrome"><span className="preview-dots"><i /><i /><i /></span><span><MarketingIcon name="lock" width="10" height="10" /> TutorGO / your workspace</span><MarketingIcon name="layers" width="13" height="13" /></div>
      <div className="preview-layout">
        <div className="preview-sidebar">
          <div className="preview-brand"><Logo className="h-6 w-6" /><strong>TutorGO<span>.</span></strong></div>
          <div className="preview-institute"><span>S</span><div><strong>Sunrise Academy</strong><small>Institute workspace</small></div></div>
          <small className="preview-nav-label">WORKSPACE</small>
          {NAV.map(({ label, icon }, i) => <div className={`preview-nav-item ${i === 0 ? "is-selected" : ""}`} key={label}><MarketingIcon name={icon} width="14" height="14" />{label}{i === 0 && <i />}</div>)}
          <div className="preview-sidebar-bottom"><MarketingIcon name="shield" width="14" height="14" /><span>Your data. Your space.</span></div>
        </div>
        <div className="preview-content">
          <div className="preview-topline"><span>INSTITUTE OVERVIEW</span><span className="preview-avatar">PR</span></div>
          <div className="preview-greeting"><div><h3>A good day to grow.</h3><p>Here&apos;s your institute at a glance.</p></div><span className="preview-add">+ Admission</span></div>
          <div className="preview-metrics">
            <div><span><MarketingIcon name="students" width="13" height="13" />Active students</span><strong>1,248</strong><small>Across 24 batches <b>↗ 64</b></small></div>
            <div><span><MarketingIcon name="wallet" width="13" height="13" />Fees collected</span><strong>₹8.4L</strong><small>This month <b>↗ 12%</b></small></div>
            <div><span><MarketingIcon name="calendar" width="13" height="13" />Attendance</span><strong>92<span>%</span></strong><small>Today <b>On track</b></small></div>
          </div>
          <div className="preview-chart">
            <div className="preview-chart-heading"><div><strong>Little steps. Steady growth.</strong><small>Fee collections overview</small></div><span>Last 6 months ⌄</span></div>
            <div className="preview-chart-body"><div className="preview-y-axis"><span>₹9L</span><span>₹6L</span><span>₹3L</span></div><div className="preview-plot"><div className="preview-chart-rules"><i /><i /><i /></div><svg viewBox="0 0 450 110" preserveAspectRatio="none"><defs><linearGradient id="collection-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--accent)" stopOpacity=".22" /><stop offset="100%" stopColor="var(--accent)" stopOpacity="0" /></linearGradient></defs><path d="M0 94C30 94 35 64 75 69S120 90 150 58 195 68 225 42 280 53 300 26 350 40 375 18 420 23 450 6V110H0Z" fill="url(#collection-fill)" /><path className="preview-chart-line" d="M0 94C30 94 35 64 75 69S120 90 150 58 195 68 225 42 280 53 300 26 350 40 375 18 420 23 450 6" fill="none" stroke="var(--accent)" strokeWidth="3" /></svg><div className="preview-x-axis">{["Apr", "May", "Jun", "Jul", "Aug", "Sep"].map(m => <span key={m}>{m}</span>)}</div></div></div>
          </div>
          <div className="preview-bottom"><div><strong>Today&apos;s schedule</strong><span className="preview-lesson"><i>09:00</i><span><b>Physics · JEE Advanced</b><small>Batch B2 · Rahul Verma</small></span><em>Upcoming</em></span><span className="preview-lesson"><i>11:30</i><span><b>Chemistry · NEET</b><small>Batch A1 · Sneha Iyer</small></span><em>Upcoming</em></span></div><div className="preview-ring-card"><div className="preview-ring"><strong>92<small>%</small></strong></div><span>Showing up. Moving ahead.</span></div></div>
        </div>
      </div>
    </div>
  );
}
