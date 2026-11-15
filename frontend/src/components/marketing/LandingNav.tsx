"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useTheme } from "@/lib/theme-context";
import { Logo } from "./Logo";
import { MarketingIcon } from "./MarketingIcon";

const NAV_LINKS = [
  { href: "#features", label: "The workspace" },
  { href: "#modules", label: "Explore modules" },
  { href: "#portal", label: "Student portal" },
  { href: "#faq", label: "FAQs" },
];

function ThemeToggle() {
  const { theme, toggleTheme } = useTheme();
  return <button type="button" onClick={toggleTheme} className="landing-theme-toggle" aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">{theme === "light" ? <path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8Z" strokeLinecap="round" strokeLinejoin="round" /> : <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" strokeLinecap="round" /></>}</svg></button>;
}

export function LandingNav() {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [active, setActive] = useState("");
  const headerRef = useRef<HTMLElement>(null);
  const menuRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let scheduled = false;
    const update = () => {
      setScrolled(window.scrollY > 15);
      let current = "";
      NAV_LINKS.forEach(link => {
        const section = document.querySelector(link.href);
        if (section && section.getBoundingClientRect().top <= 180) current = link.href;
      });
      setActive(current);
      scheduled = false;
    };
    const onScroll = () => { if (!scheduled) { scheduled = true; window.requestAnimationFrame(update); } };
    const onResize = () => { if (window.innerWidth >= 1024) setOpen(false); };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onResize);
    return () => { window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", onResize); };
  }, []);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const firstLink = headerRef.current?.querySelector<HTMLAnchorElement>("#landing-mobile-menu a");
    firstLink?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setOpen(false); menuRef.current?.focus(); }
      if (event.key === "Tab") {
        const controls = Array.from(headerRef.current?.querySelectorAll<HTMLElement>("a, button") ?? []).filter(element => element.getClientRects().length > 0);
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => { document.body.style.overflow = previousOverflow; document.removeEventListener("keydown", onKeyDown); };
  }, [open]);

  return <header ref={headerRef} className={`landing-nav ${scrolled ? "is-scrolled" : ""} ${open ? "is-open" : ""}`}><div className="landing-container landing-nav-inner"><Link href="/" className="landing-brand" aria-label="TutorGO home"><Logo /><span>TutorGO<span className="brand-dot">.</span></span></Link><nav className="desktop-nav" aria-label="Main navigation">{NAV_LINKS.map(link => <a href={link.href} key={link.href} aria-current={active === link.href ? "location" : undefined}>{link.label}</a>)}</nav><div className="landing-nav-actions"><ThemeToggle /><Link href="/login" className="nav-login">Sign in</Link><Link href="/login" className="landing-button button-accent nav-cta">Your workspace<MarketingIcon name="arrow-up" width="14" height="14" /></Link><button ref={menuRef} type="button" onClick={() => setOpen(v => !v)} className="landing-menu-toggle" aria-label={open ? "Close menu" : "Open menu"} aria-expanded={open} aria-controls="landing-mobile-menu"><svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">{open ? <path d="m6 6 12 12M6 18 18 6" strokeLinecap="round" /> : <path d="M4 8h16M4 16h16" strokeLinecap="round" />}</svg></button></div></div>{open && <nav id="landing-mobile-menu" className="landing-mobile-nav" aria-label="Mobile navigation">{NAV_LINKS.map(link => <a href={link.href} onClick={() => setOpen(false)} key={link.href}>{link.label}<MarketingIcon name="arrow-up" /></a>)}<div className="mobile-nav-actions"><Link href="/login" className="landing-button button-accent" onClick={() => setOpen(false)}>Your workspace<MarketingIcon name="arrow" width="16" height="16" /></Link><Link href="/login" className="landing-button button-text" onClick={() => setOpen(false)}>Sign in</Link></div></nav>}</header>;
}
