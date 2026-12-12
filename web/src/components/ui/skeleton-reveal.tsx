import { useState, useEffect, type ReactNode } from "react";
import "./skeleton-reveal.css";
import { Skeleton } from "./skeleton";

/** Transitions.dev P14. Adapted to real fetch state; no artificial loading delay. */
export function SkeletonReveal({ loading, skeleton, children, className = "", label = "Loading" }: {
  loading: boolean; skeleton: ReactNode; children: ReactNode; className?: string; label?: string;
}) {
  // Keep the outgoing layer through the crossfade only. Content stays mounted for drafts and focus.
  const [leaving, setLeaving] = useState(loading);
  useEffect(() => {
    if (loading) { setLeaving(true); return; }
    if (!leaving) return;
    const timeout = setTimeout(() => setLeaving(false), 220);
    return () => clearTimeout(timeout);
  }, [loading, leaving]);
  return <div className={`t-skel omp-skeleton-reveal ${loading ? "" : "is-revealed"} ${className}`} aria-busy={loading}>
    {(loading || leaving) && <div className="t-skel-skeleton" aria-hidden="true">{skeleton}</div>}
    <div className="t-skel-content" aria-hidden={loading || undefined} inert={loading}>{children}</div>
    {loading && <span role="status" className="sr-only">{label}</span>}
  </div>;
}

export function SettingsSkeleton({ rows = 4 }: { rows?: number }) {
  return <div className="settings-skeleton">{Array.from({ length: rows }, (_, i) => <div className="settings-skeleton-row loading-surface" key={i}><Skeleton className="size-9 shrink-0 rounded-lg" /><div><Skeleton className="h-3 rounded-md" style={{ width: `${44 + i % 3 * 15}%` }} /><Skeleton className="h-2.5 rounded-md" style={{ width: `${70 - i % 2 * 18}%` }} /></div><Skeleton className="h-5 w-9 shrink-0 rounded-full" /></div>)}</div>;
}
