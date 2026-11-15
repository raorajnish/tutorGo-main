import Link from "next/link";
import { AppPreview } from "./AppPreview";
import { MarketingIcon } from "./MarketingIcon";

export function LandingHero() {
  return (
    <section className="landing-hero" aria-labelledby="hero-title">
      <div className="hero-grid landing-container">
        <div className="hero-copy">
          <span className="hero-kicker">
            <span className="status-dot" />THE CONNECTED INSTITUTE WORKSPACE
          </span>
          <h1 id="hero-title">
            Less admin.<br />More <span className="hero-title-accent">
              possibility.
              <svg viewBox="0 0 430 18" preserveAspectRatio="none" aria-hidden="true">
                <path d="M3 12C112 1 258 1 426 8" />
              </svg>
            </span>
          </h1>
          <p>Your people. Your classes. Your finances.<br />Finally, working together.</p>
          <p className="hero-description">
            One thoughtful workspace for everything your institute runs on.
            From the first enquiry to the next big milestone.
          </p>
          <div className="landing-actions">
            <Link className="landing-button button-accent" href="/login">
              Enter your workspace<MarketingIcon name="arrow" />
            </Link>
            <a className="landing-button button-text" href="#modules">
              <span className="play-icon" aria-hidden="true">▶</span>Explore TutorGO
            </a>
          </div>
          <div className="hero-assurances">
            <span><MarketingIcon name="check" width="14" height="14" />Your institute. Your data.</span>
            <span><MarketingIcon name="check" width="14" height="14" />Built around your team.</span>
          </div>
          <div className="hero-bottom-note">
            <span className="hero-note-line" /><span>LESS BUSYWORK. MORE ROOM TO GROW.</span>
          </div>
        </div>
        <div className="hero-art">
          <div className="hero-orbit orbit-one" aria-hidden="true" />
          <div className="hero-orbit orbit-two" aria-hidden="true" />
          <div className="hero-orbit orbit-three" aria-hidden="true" />
          <span className="hero-art-label">
            <MarketingIcon name="spark" width="15" height="15" />A little more connected.
          </span>
          <div className="hero-product"><AppPreview /></div>
          <div className="hero-floating floating-admission" aria-hidden="true">
            <span className="floating-icon"><MarketingIcon name="check" /></span>
            <div><strong>New student. All set.</strong><small>Admission → course → batch</small></div>
            <span className="floating-dot" />
          </div>
          <div className="hero-floating floating-fee" aria-hidden="true">
            <span className="floating-icon fee-icon"><MarketingIcon name="wallet" /></span>
            <div><small>One less thing to follow up.</small><strong>Payment received <span>↗</span></strong></div>
          </div>
          <div className="hero-art-caption">
            <span className="status-dot" />STAFF CONSOLE · ILLUSTRATIVE PREVIEW
          </div>
        </div>
      </div>
      <div className="audience-strip landing-container">
        <span>Built for the way<br /><strong>education works.</strong></span>
        <div><MarketingIcon name="book" />Coaching institutes</div>
        <div><MarketingIcon name="students" />Schools & academies</div>
        <div><MarketingIcon name="layers" />Colleges & campuses</div>
        <span className="audience-note">One campus or many.<br />A workspace for each.</span>
      </div>
    </section>
  );
}
