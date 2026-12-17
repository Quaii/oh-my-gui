import { localMessage } from "@/lib/language";
import {Search} from "lucide-react";
import {Input} from "@/components/ui/input";
export function SettingsFilter(props:React.ComponentProps<typeof Input>){
  return <div className="settings-filter"><Search aria-hidden/><Input {...props}/></div>;
}
import type { ReactNode } from "react";

export function SettingsHeading({ title, description, action, searchAnchor, level = "h2" }: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  searchAnchor?: string;
  level?: "h1" | "h2" | "h3";
}) {
  const Heading = level;
  return (
    <header className={level === "h1" ? "settings-heading settings-page-heading" : "settings-heading"}>
      <div className="settings-heading-copy">
        <Heading data-settings-target={searchAnchor} className="settings-heading-title">{localMessage(title)}</Heading>
        {description && <p className="settings-heading-description">{localMessage(description)}</p>}
      </div>
      {action && <div className="settings-heading-action">{action}</div>}
    </header>
  );
}
