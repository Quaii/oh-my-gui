import { useState, useEffect, type ReactNode } from "react";
import "./skeleton-reveal.css";
import { prefersReducedMotion, timing } from "../../lib/motion";

/** Transitions.dev P14. Adapted to real fetch state; no artificial loading delay. */
export function SkeletonReveal({ loading, skeleton, children, className = "", label = "Loading" }: {
  loading: boolean; skeleton: ReactNode; children: ReactNode; className?: string; label?: string;
}) {
  // Keep the outgoing layer through the crossfade only. Content stays mounted for drafts and focus.
  const [leaving, setLeaving] = useState(loading);
  useEffect(() => {
    if (loading) { setLeaving(true); return; }
    if (!leaving) return;
    if (prefersReducedMotion()) { setLeaving(false); return; }
    // The fallback covers cached responses where the browser skips transitionend.
    const timeout = setTimeout(() => setLeaving(false), timing.panel * 1000);
    return () => clearTimeout(timeout);
  }, [loading, leaving]);
  return <div className={`t-skel omp-skeleton-reveal ${loading ? "" : "is-revealed"} ${className}`} aria-busy={loading}>
    {(loading || leaving) && <div className="t-skel-skeleton" aria-hidden="true" onTransitionEnd={event => {
      if (!loading && event.target === event.currentTarget && event.propertyName === "opacity") setLeaving(false);
    }}>{skeleton}</div>}
    <div className="t-skel-content" aria-hidden={loading || undefined} inert={loading}>{children}</div>
    {loading && <span role="status" className="sr-only">{label}</span>}
  </div>;
}
