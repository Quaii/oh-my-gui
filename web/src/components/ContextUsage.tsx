import { useState } from "react";
import { tr, useLanguage } from "@/lib/language";
import { ChevronDown, FoldVertical, PieChart } from "lucide-react";
import { ComposerMenu } from "./ComposerMenu";
import { Button } from "./ui/button";
import { Progress } from "./ui/progress";
import { money } from "@/lib/api";

type Tokens = { input: number; output: number; cacheRead: number; cacheWrite: number };
type Stats = { tokens?: Tokens; cost?: number };
type Context = { percent: number | null; tokens: number | null; contextWindow: number };

export function ContextUsage({ usage, stats, disabled, compacting, onCompact }: {
  usage?: Context; stats?: Stats; disabled: boolean; compacting: boolean; onCompact: () => Promise<void>;
}) {
  const language = useLanguage();
  const [open, setOpen] = useState(false);
  const number = (value: number) => value.toLocaleString(language);
  const used = usage?.tokens;
  const capacity = usage?.contextWindow;
  const known = typeof used === "number" && Number.isFinite(used) && used >= 0;
  const total = typeof capacity === "number" && Number.isFinite(capacity) && capacity > 0;
  const raw = known && total ? used / capacity * 100 : usage?.percent;
  const percent = typeof raw === "number" && Number.isFinite(raw) ? Math.min(100, Math.max(0, raw)) : null;
  const cost = typeof stats?.cost === "number" && stats.cost > 0 ? money(stats.cost) : null;
  const tokens = stats?.tokens;
  if (percent === null && !total && !cost && !tokens) return null;
  const title = tr(total || percent !== null ? "Context window" : "Session usage");
  const percentage = percent === null ? "" : (percent / 100).toLocaleString(language, {
    style: "percent", maximumFractionDigits: 1,
  });
  const session = stats && <dl className="grid grid-cols-2 gap-2 px-2 py-2">
    {tokens && Object.entries({ Input: tokens.input, Output: tokens.output, "Cache read": tokens.cacheRead, "Cache write": tokens.cacheWrite })
      .map(([label, count]) => <div key={label} className="min-w-0">
        <dt className="text-muted-foreground">{tr(label)}</dt>
        <dd className="mt-0.5 font-medium">{Number.isFinite(count) ? number(count) : tr("Unknown")}</dd>
      </div>)}
    <div className="col-span-2 flex justify-between gap-2">
      <dt className="text-muted-foreground">{tr("Estimated cost")}</dt>
      <dd>{cost ?? tr("Free or unpriced")}</dd>
    </div>
  </dl>;
  return <ComposerMenu title={title} align="end" className="w-80 text-xs tabular-nums"
    open={open} onOpenChange={setOpen}
    trigger={<Button variant="ghost" aria-label={[title, percentage, cost].filter(Boolean).join(", ")} className="composer-trailing-control tabular-nums">
      {percent !== null && <>
        <svg viewBox="0 0 20 20" className="context-ring size-5 -rotate-90" aria-hidden="true">
          <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="2.25" opacity=".3" />
          <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="2.5"
            pathLength="100" strokeDasharray={percent + " 100"} strokeLinecap="round" />
        </svg>
        <span>{Math.round(percent)}%</span>
      </>}
      {cost && percent !== null && <span aria-hidden="true" className="opacity-60">·</span>}
      {cost ? <span>{cost}</span> : percent === null ? tr("Usage") : null}
    </Button>}>
    <h2 className="composer-menu-heading">
      <PieChart className="size-4" />{title}<span className="ms-auto">{percentage}</span>
    </h2>
    {total || percent !== null ? <>
      <div className="space-y-2 px-2 pb-3 pt-1">
        {percent !== null && <Progress aria-label={title} value={percent} className="h-1.5" />}
        <div className="flex flex-wrap justify-between gap-1 text-muted-foreground">
          <span>{known ? number(used) : tr("Unknown")}{total && " / " + number(capacity)} {tr("Tokens")}</span>
          {known && total && <span>{number(Math.max(0, capacity - used))} {tr("remaining")}</span>}
        </div>
      </div>
      {session && <details className="group border-t border-border/60">
        <summary className="flex cursor-pointer list-none items-center justify-between rounded-lg px-2 py-2.5 font-medium hover:bg-foreground/5">
          {tr("Session usage")}
          <ChevronDown aria-hidden className="size-3.5 text-muted-foreground transition-transform group-open:rotate-180" />
        </summary>
        {session}
      </details>}
      <Button variant="secondary" size="sm" className="mt-1 w-full" disabled={disabled || compacting || !known || !used}
        onClick={() => { setOpen(false); void onCompact(); }}>
        <FoldVertical />{tr(compacting ? "Compacting" : "Compact context")}
      </Button>
    </> : session}
  </ComposerMenu>;
}
