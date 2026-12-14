import { useId, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { tr } from "@/lib/language";

type Props = {
  title: string;
  icon: ReactNode;
  status?: ReactNode;
  children: ReactNode;
  footer: ReactNode;
  page?: number;
};

export function ComposerPanel({ title, icon, status, children, footer, page }: Props) {
  const [collapsed, setCollapsed] = useState(false);
  const titleId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  return (
    <section aria-labelledby={titleId} className="composer-panel"
      onKeyDown={event => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        setCollapsed(true);
        toggle.current?.focus({ preventScroll: true });
      }}>
      <div className="request-scroll" key={page}>
      <button type="button" ref={toggle} className="composer-panel-toggle" aria-expanded={!collapsed}
        onClick={() => setCollapsed(previous => !previous)}>
        {icon}
        <span id={titleId} className="min-w-0 flex-1 text-left font-medium" aria-live="polite">
          {title}
        </span>
        {status && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{status}</span>}
        {collapsed ? <ChevronUp aria-label={tr("Expand")} /> : <ChevronDown aria-label={tr("Collapse")} />}
      </button>
      {!collapsed && <div className="composer-panel-body">{children}</div>}
      </div>
      {!collapsed && <div className="composer-panel-footer">{footer}</div>}
    </section>
  );
}
