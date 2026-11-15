import Link from "next/link";
import { Logo } from "./Logo";
import { MarketingIcon } from "./MarketingIcon";

const PRODUCT_LINKS = [
  { href: "#features", label: "Features" },
  { href: "#modules", label: "Explore modules" },
  { href: "#portal", label: "Student portal" },
  { href: "#roles", label: "Built for your team" },
];

export function LandingFooter() {
  return (
    <footer className="landing-footer">
      <div className="landing-container">
        <div className="footer-top">
          <div className="footer-brand-block">
            <a href="#top" className="landing-brand" aria-label="TutorGO, back to top">
              <Logo /><span>TutorGO<span className="brand-dot">.</span></span>
            </a>
            <p>For the people<br />behind the possibility.</p>
            <span>A connected workspace for education businesses.<br />Thoughtfully built. Ready for your everyday.</span>
            <div className="footer-brand-note">
              <span className="status-dot" />LESS ADMIN. MORE EDUCATION.
            </div>
          </div>
          <nav className="footer-link-group" aria-label="Product links">
            <h3>THE WORKSPACE</h3>
            {PRODUCT_LINKS.map((link, index) => (
              <a href={link.href} key={link.href}>
                {link.label}
                {index === 0 && <MarketingIcon name="arrow-up" width="13" height="13" />}
              </a>
            ))}
          </nav>
          <nav className="footer-link-group" aria-label="Resources and sign in">
            <h3>THE ESSENTIALS</h3>
            <a href="#security">Security & access</a>
            <a href="#faq">Your questions</a>
            <Link href="/login">Staff sign in <MarketingIcon name="arrow-up" width="13" height="13" /></Link>
            <Link href="/login">Student sign in</Link>
          </nav>
          <a href="#top" className="footer-back-top" aria-label="Back to top">
            <MarketingIcon name="arrow-up" width="23" height="23" /><span>BACK TO TOP</span>
          </a>
        </div>
        <div className="footer-wordmark" aria-hidden="true">
          Tutor<span>GO</span><span className="footer-wordmark-dot">.</span><MarketingIcon name="spark" />
        </div>
        <div className="footer-bottom">
          <p>© {new Date().getFullYear()} TutorGO. All rights reserved.</p>
          <span>One workspace. A world of possibility.<MarketingIcon name="spark" width="14" height="14" /></span>
        </div>
      </div>
    </footer>
  );
}
