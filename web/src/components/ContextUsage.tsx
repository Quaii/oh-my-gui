import { tr, useLanguage } from "@/lib/language";
import { ChevronDown } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { money } from "@/lib/api";

type Tokens = { input: number; output: number; cacheRead: number; cacheWrite: number };
type Stats = { tokens?: Tokens; cost?: number };
type Context = { percent: number | null; tokens: number | null; contextWindow: number };

export function ContextUsage({ usage, stats }: { usage?: Context; stats?: Stats }) {
  const language = useLanguage();
  const percent = typeof usage?.percent === "number" ? Math.max(0, Math.min(100, usage.percent)) : null;
  const cost = typeof stats?.cost === "number" && stats.cost > 0 ? money(stats.cost) : null;
  if (percent === null && !cost && !stats?.tokens?.output) return null;
  const title = percent === null ? tr("Session usage") : tr("Context usage");
  const percentage = percent === null ? "" : (percent / 100).toLocaleString(language, { style: "percent", maximumFractionDigits: 1 });
  const session = stats && <>
    <div className="flex flex-wrap justify-between gap-2">
      <span className="text-muted-foreground">{tr("Estimated cost")}</span>
      <span>{cost ?? tr("Free or unpriced")}</span>
    </div>
    {stats.tokens && <dl className="space-y-1.5">
      {Object.entries({ Input: stats.tokens.input, Output: stats.tokens.output, "Cache read": stats.tokens.cacheRead, "Cache write": stats.tokens.cacheWrite })
        .map(([label, count]) => <div key={label} className="flex justify-between gap-3">
          <dt className="text-muted-foreground">{tr(label)}</dt>
          <dd>{typeof count === "number" ? count.toLocaleString(language) : tr("Unknown")}</dd>
        </div>)}
    </dl>}
  </>;
  return <Popover>
    <PopoverTrigger asChild>
      <Button variant="ghost" aria-label={[title, percentage, cost && tr("Estimated cost") + ": " + cost].filter(Boolean).join(", ")} className="composer-trailing-control tabular-nums">
        {percent !== null && <>
          <svg viewBox="0 0 20 20" className="context-ring size-5 -rotate-90" aria-hidden="true">
            <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="2.25" opacity=".3" />
            <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="2.5" strokeDasharray={`${percent * .44} 44`} strokeLinecap="round" />
          </svg>
          <span>{percent.toFixed(0)}%</span>
        </>}
        {cost && percent !== null && <span aria-hidden="true" className="opacity-60">·</span>}
        {cost ? <span>{cost}</span> : percent === null ? tr("Usage") : null}
      </Button>
    </PopoverTrigger>
    <PopoverContent align="end" aria-label={title} className="w-72 max-h-(--radix-popover-content-available-height) space-y-3 overflow-y-auto rounded-2xl p-4 text-xs tabular-nums">
      <h2 className="flex items-center justify-between gap-2 text-sm font-semibold">
        {title}
        {percentage && <span>{percentage}</span>}
      </h2>
      {percent !== null && usage ? <>
        <Progress aria-label={title} value={percent} className="h-1.5" />
        <p className="text-muted-foreground">
          <span className="font-medium text-foreground">{usage.tokens?.toLocaleString(language) ?? tr("Unknown")}</span>
          {" / "}{usage.contextWindow.toLocaleString(language)} {tr("Tokens")}
        </p>
        {session && <details className="group border-t border-border/60 pt-3">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-medium">
            {tr("Session usage")}
            <ChevronDown aria-hidden="true" className="size-3.5 text-muted-foreground group-open:rotate-180" />
          </summary>
          <div className="mt-3 space-y-2">{session}</div>
        </details>}
      </> : session}
    </PopoverContent>
  </Popover>;
}
