import { createPortal } from "react-dom";
import { ComposerRequest } from "./ComposerRequest";
import { clearRequestDraft } from "@/lib/request-drafts";
import { ComposerPanel } from "./ComposerPanel";
import { tr } from "@/lib/language";
import { useEffect, useRef, useState } from "react";
import type { ChatState, DialogRequest } from "../lib/store";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ChevronLeft, ChevronRight, MessageCircleQuestion, X } from "lucide-react";
import { AuthLinkActions } from "./RuntimeOutput";
import {
  dialogDeadline,
} from "../lib/native-dialog";

function inComposer(d: DialogRequest) {
  return !d.authProvider && !d.secret && !d.projectTrust;
}

export function DialogHost({
  dialogs,
  sessionId,
  persistent = false,
  anchor,
  authLinks = [],
  onRespond,
  onReconnect,
  reconnectAvailable,
}: {
  dialogs: DialogRequest[];
  sessionId?: string;
  persistent?: boolean;
  anchor: HTMLDivElement | null;
  authLinks?: ChatState["authLinks"];
  onRespond: (d: DialogRequest, response: any) => unknown;
  onReconnect?: () => void;
  reconnectAvailable?: boolean;
}) {
  const [selectedId, select] = useState<string>();
  const current = dialogs.find(d => d.id === selectedId) ?? dialogs[0];
  if (!current) return null;
  const index = dialogs.indexOf(current);
  // Keep each request keyed and mounted while paging so its draft and deadline survive.
  return <>
    {anchor && inComposer(current) && dialogs.length > 1 && createPortal(
      <nav className="request-navigation" aria-label={tr("Pending requests")}>
        <Button size="icon-xs" variant="ghost" aria-label={tr("Previous request")}
          onClick={() => select(dialogs[(index + dialogs.length - 1) % dialogs.length].id)}><ChevronLeft/></Button>
        <span aria-live="polite">{tr("Request")} {index + 1} / {dialogs.length}</span>
        <Button size="icon-xs" variant="ghost" aria-label={tr("Next request")}
          onClick={() => select(dialogs[(index + 1) % dialogs.length].id)}><ChevronRight/></Button>
      </nav>, anchor)}
    {dialogs.map(d => (d === current || inComposer(d)) && (
      <NativeDialog
        key={d.id}
        sessionId={sessionId}
        persistent={persistent}
        anchor={d === current ? anchor : null}
        d={d}
        authLink={d.authProvider ? authLinks.find(link => link.authProvider === d.authProvider) : undefined}
        onRespond={onRespond}
        onReconnect={onReconnect}
        reconnectAvailable={reconnectAvailable}
      />
    ))}
  </>;
}
function NativeDialog({
  d,
  sessionId,
  persistent,
  anchor,
  authLink,
  onRespond,
  onReconnect,
  reconnectAvailable,
}: {
  d: DialogRequest;
  sessionId?: string;
  persistent: boolean;
  anchor: HTMLDivElement | null;
  authLink?: ChatState["authLinks"][number];
  onRespond: (d: DialogRequest, response: any) => unknown;
  onReconnect?: () => void;
  reconnectAvailable?: boolean;
}) {
  const [value, setValue] = useState(d.prefill ?? "");
  const [selected, setSelected] = useState(
    Math.max(0, Math.min(d.initialIndex ?? 0, (d.options?.length ?? 1) - 1)),
  );
  const [pending, setPending] = useState(false);
  const [deliveryError, setDeliveryError] = useState("");
  const docked = inComposer(d);
  const initialOption = useRef<HTMLButtonElement>(null);
  const sent = useRef(false);
  const responder = useRef(onRespond);
  responder.current = onRespond;
  const respond = (response: any) => {
    if (sent.current) return;
    sent.current = true;
    setPending(true);
    setDeliveryError("");
    function failed() {
      sent.current = false;
      setPending(false);
      setDeliveryError(tr("Could not confirm your reply. Check the connection before trying again."));
    }
    void Promise.resolve().then(() => responder.current(d, response))
      .then(accepted => { if (accepted === false) failed(); else clearRequestDraft(d.id); })
      .catch(failed);
  };
  useEffect(() => {
    const deadline = dialogDeadline(d);
    if (deadline === null) return;
    const timer = window.setTimeout(
      () => respond({ cancelled: true, timedOut: true }),
      Math.max(0, deadline - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [d.id]);
  const cancel = () => respond({ cancelled: true });
  const checkbox = d.selectionMarker === "checkbox";
  if (docked && (d.method === "confirm" || d.method === "ask")) {
    return <ComposerRequest key={sessionId} sessionId={sessionId} persistent={persistent} request={d} anchor={anchor} pending={pending}
      error={deliveryError} respond={respond} />;
  }
  const submit = () => respond(d.method === "confirm" ? { confirmed: true } :
    d.method === "select" ? { value: d.options?.[selected] } : { value });
  const content = (
    <div
      className={docked ? "space-y-2 outline-none" : "max-h-[60vh] space-y-4 overflow-auto p-5 outline-none"}
      onKeyDown={(e) => {
        if (
          e.key === "Enter" &&
          !e.shiftKey &&
          (d.method === "input" || ((e.metaKey || e.ctrlKey) && d.method === "editor")) &&
          !e.nativeEvent.isComposing
        ) {
          e.preventDefault();
          submit();
        }
      }}
    >
      {docked && d.message && <p className="whitespace-pre-wrap px-2 text-sm text-muted-foreground [overflow-wrap:anywhere]">{d.message}</p>}
      {d.method === "select" && (
        <div
          role={checkbox ? "group" : "radiogroup"}
          aria-label={d.title}
          className="space-y-1"
        >
          {(d.options ?? []).map((option, index) => {
            const marked = index < (d.markableCount ?? d.options!.length);
            const checked = checkbox
              ? !!d.checkedIndices?.includes(index)
              : selected === index;
            return (
              <button
                ref={index === selected ? initialOption : undefined}
                key={index}
                disabled={pending}
                role={
                  marked ? (checkbox ? "checkbox" : "radio") : undefined
                }
                aria-checked={marked ? checked : undefined}
                onClick={() =>
                  checkbox ? respond({ value: option }) : setSelected(index)
                }
                onDoubleClick={() =>
                  !checkbox && respond({ value: option })
                }
                onKeyDown={(e) => {
                  if (!["ArrowDown", "ArrowUp"].includes(e.key)) return;
                  e.preventDefault();
                  const options = Array.from(
                    e.currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>(
                      "button",
                    ),
                  );
                  const next =
                    (index +
                      (e.key === "ArrowDown" ? 1 : -1) +
                      options.length) %
                    options.length;
                  if (!checkbox) setSelected(next);
                  options[next]?.focus();
                }}
                className={docked ? "request-row" : `flex w-full items-start gap-3 rounded-md p-3 text-left text-sm hover:bg-muted ${checked ? "bg-primary/10" : ""}`}
              >
                {marked && (
                  <span aria-hidden className="w-4 shrink-0 text-primary">
                    {docked && !checkbox ? (index + 1) + "." : checked ? "✓" : checkbox ? "□" : "○"}
                  </span>
                )}
                <span className="min-w-0 whitespace-pre-wrap">
                  {option}
                  {d.optionDetails?.[index]?.description && (
                    <span className="mt-1 block text-xs text-muted-foreground">
                      {d.optionDetails[index].description}
                    </span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {d.method === "input" && (
        <Input
          autoFocus={!docked}
          type={d.secret ? "password" : "text"}
          autoComplete="off"
          value={value}
          placeholder={d.placeholder}
          aria-label={d.title || tr("Answer")}
          disabled={pending}
          onChange={(e) => setValue(e.target.value)}
        />
      )}
      {d.method === "editor" && (
        <Textarea
          autoFocus={!docked}
          rows={docked ? 5 : 10}
          disabled={pending}
          value={value}
          aria-label={d.title || tr("Answer")}
          onChange={(e) => setValue(e.target.value)}
          className={d.promptStyle ? "" : "font-mono text-xs"}
        />
      )}
      {d.method === "confirm" && !docked && (
        <p className="whitespace-pre-wrap text-sm">
          {d.title || tr("Allow this action?")}
        </p>
      )}
    </div>
  );
  const actions = (
    <>
      {deliveryError && <span role="alert" className="text-xs text-destructive">{deliveryError}</span>}
      <Button variant="ghost" size="sm" disabled={pending}
        onClick={d.method === "confirm" ? () => respond({ confirmed: false }) : cancel}>
        {tr(d.method === "confirm" ? "Deny" : "Cancel")}
      </Button>
      {!checkbox && <Button size="sm" disabled={pending || (d.method === "select" && !d.options?.length)} onClick={submit}>
        {tr(d.method === "confirm" ? "Approve" : "Submit")}
      </Button>}
    </>
  );
  if (docked) {
    if (!anchor) return null;
    return createPortal(
      <ComposerPanel title={d.title || tr("A question from Pi")} icon={<MessageCircleQuestion />} footer={actions}>
        {content}
      </ComposerPanel>, anchor);
  }
  return (
    <Dialog open onOpenChange={open => !open && cancel()}>
      <DialogContent
        onOpenAutoFocus={event => {
          if (d.method === "select" && initialOption.current) {
            event.preventDefault();
            initialOption.current.focus();
          }
        }}
        className="max-w-lg gap-0 overflow-x-hidden overflow-y-auto p-0"
        showCloseButton={false}
      >
        <DialogHeader className="border-b border-border px-5 py-4">
          <DialogTitle className="whitespace-pre-wrap text-sm">
            {d.authProvider ? tr("Complete provider sign-in") : d.title || tr("Permission requested")}
          </DialogTitle>
          <DialogDescription className="max-h-[38vh] overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] text-xs">
            {d.message || (d.authProvider ? tr("The extension uses the callback to complete sign-in.") : tr("Your response is sent to the running agent."))}
          </DialogDescription>
          {authLink && <AuthLinkActions link={authLink} />}
        </DialogHeader>
        {content}
        <DialogFooter className="flex-row flex-wrap justify-end gap-2 border-t border-border px-5 py-4">
          {onReconnect && (reconnectAvailable || deliveryError) && <Button variant="outline" size="sm" onClick={onReconnect}>{tr("Reconnect")}</Button>}
          {actions}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function Toasts({
  chat,
  onDismiss,
}: {
  chat: ChatState;
  onDismiss: (id: string) => void;
}) {
  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-40 flex w-80 flex-col gap-2">
      {chat.toasts.map((t) => (
        <div
          key={t.id}
          onClick={() => onDismiss(t.id)}
          className={`fade-up pointer-events-auto flex items-start gap-2 rounded-lg border px-3 py-2 text-[12px] shadow-xl backdrop-blur ${
            t.kind === "error"
              ? "border-destructive/40 bg-destructive/15 text-rose-200"
              : t.kind === "warning"
                ? "border-transparent bg-primary/10 text-primary"
                : t.kind === "success"
                  ? "border-ok/40 bg-ok/10 text-ok"
                  : "border-border bg-card/95 text-fog-200"
          }`}
        >
          <span className="min-w-0 flex-1 leading-relaxed">{t.text}</span>
          <X className="mt-0.5 size-3 shrink-0 opacity-50" />
        </div>
      ))}
    </div>
  );
}
