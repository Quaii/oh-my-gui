import { ChatHandoff, ImportHandoff } from "../ChatHandoff";
import { tr, localMessage } from "@/lib/language";
import { useState } from "react";
import type { ChatState } from "../../lib/store";
import { blockText } from "../../lib/store";
import { ProjectNotebook } from "./ProjectNotebook";
import { ScheduleTask } from "../ActivityCenter";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Copy, Download, CopyPlus } from "lucide-react";
import { flattenNativeTree } from "../../lib/native-tree";

type Command = (command: any) => Promise<any>;

export function SessionWorkflows({
  chat,
  cmd,
  queued,
}: {
  queued: boolean;
  chat: ChatState;
  cmd: Command;
}) {
  const [sources, setSources] = useState<any[]>([]);
  const locked = queued || chat.running || chat.state?.isStreaming || chat.state?.isSettled === false || !!chat.state?.pendingMessageCount;
  const hasReply = chat.messages.some(message => message.role === "assistant" && blockText(message.content).trim());
  const canRunShell = chat.state?.projectTrusted && !chat.state?.toolPolicy?.planning && chat.state?.toolPolicy?.mode !== "readOnly";
  const [entries, setEntries] = useState<any[]>([]),
    [entryId, setEntryId] = useState("");
  const [label, setLabel] = useState("");
  const [summarize, setSummarize] = useState(false);
  const [instructions, setInstructions] = useState("");
  const [shell, setShell] = useState(""),
    [exclude, setExclude] = useState(true),
    [shellOutput, setShellOutput] = useState("");
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(""),
    [result, setResult] = useState("");
  async function run(command: any, receive?: (data: any) => void) {
    if (busy && command.type !== "abort_bash") return;
    setError("");
    setResult("");
    setBusy(command.type);
    try {
      const response = await cmd({ ...command, expectedSession: chat.state?.sessionId });
      if (!response?.ok)
        throw new Error(response?.error || "Pi did not accept the command");
      if (response.data?.cancelled) return;
      if (["fork", "clone"].includes(command.type)) setSources([]);
      if (["fork", "clone", "navigate_tree", "compact"].includes(command.type)) {
        setEntries([]);
        setEntryId("");
      }
      await receive?.(response.data);
      return response.data;
    } catch (e: any) {
      setError(e.message);
      return null;
    } finally {
      if (command.type !== "abort_bash") setBusy("");
    }
  }
  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold">{tr("Conversation")}</h3>
      {chat.key && chat.state?.sessionId && <ProjectNotebook key={chat.state.sessionId} chatKey={chat.key} sessionId={chat.state.sessionId}/>}
      {chat.key && chat.state?.sessionId && !chat.state?.toolPolicy?.workerLimit && chat.state?.toolPolicy?.project && chat.state?.persistent && chat.state?.projectTrusted &&
        <ScheduleTask key={chat.state.sessionId} chatKey={chat.key} sessionId={chat.state.sessionId}
          provider={chat.state.model?.provider} model={chat.state.model?.id}/>}
      <div className="flex flex-wrap gap-2">
        {chat.key && <>
          <ChatHandoff chat={chat}/>
          <ImportHandoff chatKey={chat.key}/>
        </>}
        {hasReply && <Button size="sm" variant="secondary" disabled={!!busy || !!locked} onClick={() =>
          void run({type:"get_last_assistant_text"}, async data => {
            if (!data?.text) throw new Error(tr("No response to copy."));
            await navigator.clipboard.writeText(data.text);
            setResult(tr("Copied"));
          })}><Copy />{tr("Copy last response")}</Button>}
        <Button size="sm" variant="secondary" disabled={!!busy} onClick={() =>
          void run({type:"export_html"}, data => {
            if (!window.__OMP_DESKTOP__) {
              const anchor = document.createElement("a");
              anchor.href = data.downloadUrl;
              anchor.download = "conversation.html";
              anchor.click();
            }
            setResult(data.path ? tr("Export HTML") + " · " + data.path : tr("Export HTML"));
          })}><Download />{tr("Export HTML")}</Button>
        <Button size="sm" variant="secondary" disabled={!!busy || !!locked}
          onClick={() => void run({type:"clone"}, () => setResult(tr("Cloned the active branch into a new session.")))}>
          <CopyPlus />{tr("Clone session")}
        </Button>
        {chat.state?.isRetrying && <Button size="sm" variant="outline" disabled={!!busy}
          onClick={() => void run({type:"abort_retry"})}>{tr("Stop retry")}</Button>}
      </div>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {localMessage(error)}
        </p>
      )}
      {result && (
        <p
          role="status"
          className="whitespace-pre-wrap text-xs text-muted-foreground"
        >
          {result}
        </p>
      )}
      <details className="action-section">
        <summary>{tr("Branches and checkpoints")}</summary>
        <p className="pt-1 text-xs text-muted-foreground">{tr("A fork keeps the original chat. Both conversations share the same files.")}</p>
        {locked && <p className="text-xs text-muted-foreground">{tr("Finish the turn and queued messages before changing branches.")}</p>}
        <div className="space-y-3 py-4">
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                void run({ type: "get_tree" }, (data) =>
                  setEntries(flattenNativeTree(data.tree ?? [])),
                )
              }
            >
              {tr("Load branch tree")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                void run({ type: "get_entries" }, (data) =>
                  setEntries(data.entries ?? []),
                )
              }
            >
              {tr("Load all entries")}
            </Button>
          </div>
          {entries.length > 0 && (
            <>
              <Select value={entryId ? `entry:${entryId}` : "none"} onValueChange={value => setEntryId(value === "none" ? "" : value.slice(6))}>
                <SelectTrigger aria-label={tr("Session entry")} className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{tr("Choose a checkpoint…")}</SelectItem>
                  {entries.map((entry) => (
                    <SelectItem key={entry.id} value={`entry:${entry.id}`}>
                      {"　".repeat(Math.min(entry.depth ?? 0, 16))}{entry.id.slice(0, 8)} · {entry.type} ·{" "}
                      {entry.label || blockText(entry.message?.content).slice(0, 100) || entry.summary || ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                aria-label={tr("Branch label")}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder={tr("Label this checkpoint")}
              />
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={summarize}
                  onChange={(e) => setSummarize(e.target.checked)}
                />
                {tr("Summarize the abandoned branch (uses the session model)")}
              </label>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!entryId || !!busy || !!locked}
                  onClick={() => void run({ type: "navigate_tree", entryId, summarize, customInstructions: instructions || undefined })}
                >
                  {tr("Continue here")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!entryId || !!busy || !!locked || entries.find(item => item.id === entryId)?.message?.role !== "user"}
                  title={tr("Choose a user message to fork before it")}
                  onClick={() => void run({ type: "fork", entryId }, () => setResult("Forked the conversation."))}
                >
                  {tr("Fork here")}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!entryId || !!busy || !!locked}
                  onClick={() => void run({ type: "set_label", entryId, label: label || undefined })}
                >
                  {tr("Set label")}
                </Button>
              </div>
            </>
          )}
        </div>
      </details>
      <details className="action-section">
        <summary>{tr("Compact conversation")}</summary>
        <div className="space-y-3 pb-4 pt-1">
          <Textarea
            rows={2}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            aria-label={tr("Summary and compaction instructions")}
            placeholder={tr("Optional summary or compaction instructions")}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={!!busy || !!locked}
              onClick={() =>
                void run({
                  type: "compact",
                  customInstructions: instructions || undefined,
                })
              }
            >
              {instructions.trim() ? tr("Compact with instructions") : tr("Compact conversation")}
            </Button>
          </div>
        </div>
      </details>
      <h3 className="pt-3 text-sm font-semibold">{tr("Session settings")}</h3>
      <details className="action-section">
        <summary>{tr("Active settings")}</summary>
        <div className="grid gap-3 py-3 text-sm">
          <p className="text-xs text-muted-foreground">{tr("Settings edits change your global defaults. Trusted projects can override them. Reload to apply changes to this chat.")}</p>
          <Button size="sm" variant="outline" onClick={() => void run({ type: "get_session_preferences" }, setSources)}>{tr("Compare loaded settings")}</Button>
          {!!sources.length && <div className="overflow-auto"><table className="w-full text-left text-xs">
            <thead><tr>{["Setting", "Global", "Project", "Active"].map(name => <th className="p-2" key={name}>{tr(name)}</th>)}</tr></thead>
            <tbody>{sources.map(row => <tr key={row.key}>{["key", "global", "project", "current"].map(column =>
              <td className="p-2" key={column}>{String(row[column] ?? "—")}</td>)}</tr>)}</tbody>
          </table></div>}
          <p>{tr("Pi message delivery")}</p>
          <p className="text-xs text-muted-foreground">{tr("These settings apply here and become defaults for future chats. Pi delivers steering between tool calls and follow-ups after the turn. The editable desktop queue sends one at a time.")}</p>
          {(["steering", "follow_up"] as const).map(mode => <label key={mode} className="flex items-center justify-between gap-2">
            {mode === "steering" ? tr("Steering") : tr("Follow-ups")}
            <Select value={chat.state?.[mode === "steering" ? "steeringMode" : "followUpMode"] ?? "one-at-a-time"}
              onValueChange={value => void run({type: `set_${mode}_mode`, mode: value}, () => setSources([]))}>
              <SelectTrigger className="w-44"><SelectValue/></SelectTrigger>
              <SelectContent><SelectItem value="one-at-a-time">{tr("One at a time")}</SelectItem><SelectItem value="all">{tr("All waiting")}</SelectItem></SelectContent>
            </Select>
          </label>)}
        </div>
      </details>
      {canRunShell && <details className="action-section">
        <summary>{tr("Shell command")}</summary>
        <div className="space-y-3 pb-4 pt-1">
          <Textarea
            rows={2}
            value={shell}
            onChange={(e) => setShell(e.target.value)}
            aria-label={tr("Shell command")}
            placeholder={tr("Run a shell command in this session…")}
          />
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={exclude}
              onChange={(e) => setExclude(e.target.checked)}
            />
            {tr("Exclude command and output from model context")}
          </label>
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={!shell.trim() || !!busy || !!locked || !canRunShell}
              onClick={() =>
                void run(
                  { type: "bash", command: shell, excludeFromContext: exclude },
                  (data) =>
                    setShellOutput(
                      data.output ?? data.stdout ?? JSON.stringify(data),
                    ),
                )
              }
            >
              {tr("Run command")}
            </Button>
            {busy === "bash" && <Button
              size="sm"
              variant="outline"
              onClick={() => void run({ type: "abort_bash" })}
            >
              {tr("Stop command")}
            </Button>}
          </div>
          {shellOutput && (
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-xs">
              {shellOutput}
            </pre>
          )}
          <p className="text-xs text-muted-foreground">
            {tr("Commands run directly in the trusted working directory. File checkpoints do not cover shell changes.")}
          </p>
        </div>
      </details>}
    </div>
  );
}
