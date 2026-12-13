import { tr } from "@/lib/language";
import { Component, type ReactNode } from "react";
export class ErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <div role="alert" className="settings-card m-6">
        <h2 className="settings-heading-title">{tr("This view couldn’t load")}</h2>
        <p className="my-3 text-sm text-muted-foreground">
          {tr("Retry this view first. Reloading the whole interface may discard unsaved drafts.")}
        </p>
        <button type="button" className="mr-4 rounded-lg bg-primary px-4 py-2 text-sm text-primary-foreground"
          onClick={() => this.setState({ failed: false })}
        >
          {tr("Retry")}
        </button>
        <button className="underline" onClick={() => location.reload()}>
          {tr("Reload interface")}
        </button>
      </div>
    ) : (
      this.props.children
    );
  }
}
