import { tr } from "@/lib/language";
import { useEffect, useState } from "react";
import { isFiveHourWindow, type PlanUsageSnapshot } from "../../../shared/plan-usage";
import { api } from "../lib/api";
import { ChartNoAxesCombined } from "./NavigationIcons";
import { ProviderIcon } from "./ProviderIcon";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const providerNames: Record<string, string> = {
  "openai-codex": "ChatGPT (Codex)",
  "openai-codex-device": "ChatGPT (Codex)",
  anthropic: "Claude",
};
const percentage = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });
const resetTime = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });

export function PlanUsageMenu({provider}: {provider: string}) {
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<PlanUsageSnapshot>();

  useEffect(() => {
    const lifetime = new AbortController();
    let latest = 0;
    const refresh = async () => {
      const current = ++latest;
      try {
        const next = await api<PlanUsageSnapshot>("/api/plan-usage", {
          signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(30_000)]),
        });
        if (!lifetime.signal.aborted && latest === current) setSnapshot(next);
      } catch {
        if (!lifetime.signal.aborted && latest === current) setSnapshot(undefined);
      }
    };
    const visibleRefresh = () => { if (!document.hidden) void refresh(); };
    const timer = window.setInterval(visibleRefresh, open ? 15_000 : 60_000);
    document.addEventListener("visibilitychange", visibleRefresh);
    window.addEventListener("omp:limits-changed", visibleRefresh);
    void refresh();
    return () => {
      lifetime.abort();
      document.removeEventListener("visibilitychange", visibleRefresh);
      window.removeEventListener("omp:limits-changed", visibleRefresh);
      window.clearInterval(timer);
    };
  }, [open]);

  // A connected runtime or an authenticated provider alone does not imply a quota.
  if (!snapshot || snapshot.unavailable) return null;
  const currentAccounts = snapshot.accounts.filter(account => account.provider === provider && account.windows.length > 0);
  if (!currentAccounts.length) return null;
  const fiveHourWindows = currentAccounts.length === 1 ? currentAccounts[0].windows.filter(isFiveHourWindow) : [];
  const summary = fiveHourWindows.length
    ? percentage.format(Math.min(...fiveHourWindows.map(window => window.remaining)) / 100)
    : undefined;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              aria-label={summary ? `Provider limits, ${summary} left in the five-hour window` : tr("Provider limits")}
              className="floating-toolbar-button h-9 min-w-9 shrink-0 gap-1.5 px-2.5 text-xs text-muted-foreground"
            >
              <ChartNoAxesCombined className="size-4" />
              {summary && <span className="hidden tabular-nums sm:inline">5h · {summary}</span>}
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent sideOffset={6}>{tr("Provider limits")}</TooltipContent>
      </Tooltip>
      <PopoverContent
        align="start"
        sideOffset={8}
        aria-label={tr("Provider limits")}
        className="w-80 overflow-y-auto max-h-[min(460px,var(--radix-popover-content-available-height))]"
      >
        <h2 className="text-sm font-semibold">{tr("Provider limits")}</h2>
        {currentAccounts.map((account, index) => {
          const ordinal = index + 1;
          const multiple = currentAccounts.length > 1;
          return (
            <section key={`${account.provider}:${ordinal}`} className="mt-3 space-y-2 border-t pt-3">
              <h3 className="flex items-center gap-2 text-sm font-medium">
                <ProviderIcon provider={account.provider} />
                <span className="min-w-0 wrap-anywhere">{providerNames[account.provider] ?? account.provider}{multiple ? ` · Account ${ordinal}` : ""}</span>
                {account.plan && <span className="ml-auto text-xs capitalize text-muted-foreground">{account.plan}</span>}
              </h3>
              {[...account.windows].sort((a, b) => Number(isFiveHourWindow(b)) - Number(isFiveHourWindow(a))).map((window, i) => {
                const remaining = percentage.format(window.remaining / 100);
                return (
                  <div key={i} className="space-y-1 text-xs">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0 wrap-anywhere">{window.label}</span>
                      <span className="shrink-0 tabular-nums">{remaining} {tr("left")}</span>
                    </div>
                    <div role="meter" aria-label={window.label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={window.remaining}
                      aria-valuetext={`${remaining} ${tr("left")}`} className="h-1 overflow-hidden rounded-full bg-muted">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${window.remaining}%` }} />
                    </div>
                    {window.resetsAt !== undefined && (
                      <p className="text-xs text-muted-foreground">
                        {window.resetsAt > Date.now() ? tr("Resets") : tr("Last reported reset")} {resetTime.format(window.resetsAt)}
                      </p>
                    )}
                  </div>
                );
              })}
              {account.fetchedAt !== undefined && (
                <p className="text-xs text-muted-foreground">{tr("Last reported")} {resetTime.format(account.fetchedAt)}</p>
              )}
            </section>
          );
        })}
      </PopoverContent>
    </Popover>
  );
}
