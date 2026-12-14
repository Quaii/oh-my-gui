import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/collapsible";

/** Keep historical reports in their turn. Mount the actual report only on demand. */
export function TurnReport({ className, icon, label, totals, children }: {
  className: string;
  icon: ReactNode;
  label: string;
  totals?: ReactNode;
  children: ReactNode;
}) {
  return <Collapsible className={className + " workspace-floating-surface min-w-0 p-1"}>
    <CollapsibleTrigger className="group/report flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-muted-foreground hover:bg-foreground/5 hover:text-foreground">
      {icon}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {totals}
      <ChevronRight className="size-3 shrink-0 transition-transform group-data-[state=open]/report:rotate-90" />
    </CollapsibleTrigger>
    <CollapsibleContent className="min-w-0">{children}</CollapsibleContent>
  </Collapsible>;
}
