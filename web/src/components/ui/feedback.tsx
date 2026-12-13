import { tr, localMessage } from "@/lib/language";
import type { ReactNode } from "react";
import { CircleAlert, Inbox, Info, RotateCcw, Search } from "lucide-react";
import { Button } from "./button";

type Action = { label: string; onClick: () => void };

export function Empty({
  title, children, action, compact, search,
}: {
  title?: string;
  children?: ReactNode;
  action?: Action;
  compact?: boolean;
  search?: boolean;
}) {
  const Icon = search ? Search : Inbox;
  return (
    <div className={`feedback-empty${compact ? " is-compact" : " settings-card"}`}>
      <Icon aria-hidden="true" className="feedback-icon"/>
      <div role="status">
        {title && <strong>{localMessage(title)}</strong>}
        {children && <div>{children}</div>}
      </div>
      {action && <Button type="button" size="sm" variant="outline" onClick={action.onClick}>{localMessage(action.label)}</Button>}
    </div>
  );
}

export function Notice({
  error, text, retry, title, action,
}: {
  error?: string | null;
  text?: string;
  retry?: () => void;
  title?: string;
  action?: Action;
}) {
  if (!error && !text) return null;
  const Icon = error ? CircleAlert : Info;
  return (
    <div className="settings-notice feedback-notice" role={error ? "alert" : "status"}>
      <Icon className="feedback-icon" aria-hidden="true"/>
      <div className="feedback-copy">
        {title && <strong>{localMessage(title)}</strong>}
        <div>{localMessage(error || text)}</div>
      </div>
      {error && retry ? (
        <Button type="button" variant="outline" size="sm" onClick={retry}>
          <RotateCcw aria-hidden="true"/>{tr("Retry")}
        </Button>
      ) : action && <Button type="button" variant="outline" size="sm" onClick={action.onClick}>{localMessage(action.label)}</Button>}
    </div>
  );
}
