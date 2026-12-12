import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { money } from "@/lib/api";

type Tokens = { input: number; output: number; cacheRead: number; cacheWrite: number };
type Stats = { tokens?: Tokens; cost?: number };
type Context = { percent: number | null; tokens: number | null; contextWindow: number };

export function ContextUsage({ usage, stats }: { usage?: Context; stats?: Stats }) {
  const percent = typeof usage?.percent === "number" ? Math.max(0, Math.min(100, usage.percent)) : null;
  const cost = typeof stats?.cost === "number" && stats.cost > 0 ? money(stats.cost) : null;
  if (percent === null && !cost && !stats?.tokens?.output) return null;
  const label = percent === null ? "Session usage" : `Context usage: ${percent.toFixed(0)} percent`;
  return <Popover>
    <PopoverTrigger asChild>
      <Button variant="ghost" aria-label={cost ? label + ", estimated cost " + cost : label} className="composer-trailing-control tabular-nums">
        {percent !== null && <>
          <svg viewBox="0 0 20 20" className="size-4 -rotate-90" aria-hidden="true">
            <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" opacity=".2" />
            <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray={`${percent * .44} 44`} strokeLinecap="round" />
          </svg>
          {percent.toFixed(0)}%
        </>}
        {cost ?? (percent === null ? "Usage" : null)}
      </Button>
    </PopoverTrigger>
    <PopoverContent align="end" className="w-80 rounded-2xl p-5">
      {percent !== null && usage && <>
        <h2 className="text-sm font-semibold">Context usage</h2>
        <p className="mt-1 text-xs text-muted-foreground">{percent.toFixed(1)}% of the model’s context window</p>
        <Progress value={percent} className="my-4 h-1.5" />
        <TokenRows values={{ Used: usage.tokens, Remaining: usage.tokens === null ? null : Math.max(0, usage.contextWindow - usage.tokens), "Window capacity": usage.contextWindow }} />
      </>}
      {stats?.tokens && <>
        <h3 className={percent !== null ? "mt-5 border-t border-border/60 pt-4 text-xs font-medium" : "text-sm font-semibold"}>Session usage</h3>
        <div className="my-3 flex justify-between text-xs"><span>Estimated cost</span><strong>{cost ?? "Free or unpriced"}</strong></div>
        <TokenRows values={{ Input: stats.tokens.input, Output: stats.tokens.output, "Cache read": stats.tokens.cacheRead, "Cache write": stats.tokens.cacheWrite }} />
        <p className="mt-4 text-[11px] leading-relaxed text-muted-foreground">Pi’s totals cover this session. Unpriced models and requests made outside the session can leave costs out.</p>
      </>}
    </PopoverContent>
  </Popover>;
}

function TokenRows({ values }: { values: Record<string, number | null> }) {
  return <dl className="space-y-2.5 text-xs">
    {Object.entries(values).map(([label, count]) => <div key={label} className="flex justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="tabular-nums">{typeof count === "number" ? count.toLocaleString() + " tokens" : "Unknown"}</dd>
    </div>)}
  </dl>;
}
