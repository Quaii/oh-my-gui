import { useState } from "react";
import type { ChatState } from "../../lib/store";
import { blockText } from "../../lib/store";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";
import { Group } from "./Controls";
import { flattenNativeTree } from "../../lib/native-tree";

type Command = (command: any) => Promise<any>;

/**
 * Advanced session diagnostics for the Pi surface: tree reads and navigation,
 * fork/clone, compaction, retry/model cycling and shell execution. Pi has no
 * native goals or side questions; those are extension territory.
 */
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
  const locked = queued || chat.running || chat.state?.isStreaming || !!chat.state?.pendingMessageCount;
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
    setError("");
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
      receive?.(response.data);
      return response.data;
    } catch (e: any) {
      setError(e.message);
      return null;
    } finally {
      setBusy("");
    }
  }
  return (
    <div className="settings-stack">
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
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
      <Group title="Branches and checkpoints">
        <p className="text-xs text-muted-foreground">A fork keeps the original chat. Both conversations use the same files. Choose Git review for a separate working directory.</p>
        {locked && <p className="text-xs text-muted-foreground">Finish the turn and queued messages before changing branches.</p>}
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
              Load branch tree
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
              Load all entries
            </Button>
          </div>
          {entries.length > 0 && (
            <>
              <Select value={entryId ? `entry:${entryId}` : "none"} onValueChange={value => setEntryId(value === "none" ? "" : value.slice(6))}>
                <SelectTrigger aria-label="Session entry" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Choose a checkpoint…</SelectItem>
                  {entries.map((entry) => (
                    <SelectItem key={entry.id} value={`entry:${entry.id}`}>
                      {"　".repeat(Math.min(entry.depth ?? 0, 16))}{entry.id.slice(0, 8)} · {entry.type} ·{" "}
                      {entry.label || blockText(entry.message?.content).slice(0, 100) || entry.summary || ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Input
                aria-label="Branch label"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Label this checkpoint"
              />
              <label className="flex items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={summarize}
                  onChange={(e) => setSummarize(e.target.checked)}
                />
                Summarize the abandoned branch (uses the session model)
              </label>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!entryId || !!busy || !!locked}
                  onClick={() => void run({ type: "navigate_tree", entryId, summarize, customInstructions: instructions || undefined })}
                >
                  Continue here
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!entryId || !!busy || !!locked || entries.find(item => item.id === entryId)?.message?.role !== "user"}
                  title="Choose a user message to fork before it"
                  onClick={() => void run({ type: "fork", entryId }, () => setResult("Forked the conversation."))}
                >
                  Fork here
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!entryId || !!busy || !!locked}
                  onClick={() => void run({ type: "set_label", entryId, label: label || undefined })}
                >
                  Set label
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!!busy || !!locked}
                  onClick={() => void run({ type: "clone" }, () => setResult("Cloned the active branch into a new session."))}
                >
                  Clone session
                </Button>
              </div>
            </>
          )}
          <Textarea
            rows={2}
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            aria-label="Summary and compaction instructions"
            placeholder="Optional summary or compaction instructions"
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
              Compact with instructions
            </Button>
            <Button size="sm" variant="ghost" disabled={!!busy} onClick={() =>
              void run({ type: "export_html" }, data => {
                if (!window.__OMP_DESKTOP__) {
                  const anchor = document.createElement("a");
                  anchor.href = data.downloadUrl;
                  anchor.download = "conversation.html";
                  anchor.click();
                }
                setResult("HTML saved to " + data.path);
              })}>Export HTML</Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                void run({ type: "get_last_assistant_text" }, (data) => {
                  if (data.text) void navigator.clipboard.writeText(data.text);
                })
              }
            >
              Copy last response
            </Button>
          </div>
        </div>
      </Group>
      <Group title="Active settings">
        <div className="grid gap-3 py-3 text-sm">
          <p className="text-xs text-muted-foreground">Settings edits change your global defaults. Trusted projects can override them. Reload to apply changes to this chat.</p>
          <Button size="sm" variant="outline" onClick={() => void run({ type: "get_session_preferences" }, setSources)}>Compare loaded settings</Button>
          {!!sources.length && <div className="overflow-auto"><table className="w-full text-left text-xs">
            <thead><tr>{["Setting", "Global", "Project", "Active"].map(name => <th className="p-2" key={name}>{name}</th>)}</tr></thead>
            <tbody>{sources.map(row => <tr key={row.key}>{["key", "global", "project", "current"].map(column =>
              <td className="p-2" key={column}>{String(row[column] ?? "—")}</td>)}</tr>)}</tbody>
          </table></div>}
          <p>Pi message delivery</p>
          <p className="text-xs text-muted-foreground">Steering runs between tool calls. Follow-ups run after the agent finishes. Pi can take one message or all waiting messages at each opportunity. The editable composer queue sends one at a time.</p>
          {(["steering", "follow_up"] as const).map(mode => <label key={mode} className="flex items-center justify-between gap-2">
            {mode === "steering" ? "Steering" : "Follow-ups"}
            <Select value={chat.state?.[mode === "steering" ? "steeringMode" : "followUpMode"] ?? "one-at-a-time"}
              onValueChange={value => void run({type: `set_${mode}_mode`, mode: value}, () => setSources([]))}>
              <SelectTrigger className="w-44"><SelectValue/></SelectTrigger>
              <SelectContent><SelectItem value="one-at-a-time">One at a time</SelectItem><SelectItem value="all">All waiting</SelectItem></SelectContent>
            </Select>
          </label>)}
        </div>
      </Group>
      <Group title="Session execution">
        <div className="space-y-3 py-4">
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => void run({ type: "abort_retry" })}
            >
              Stop retry
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void run({ type: "cycle_model" })}
            >
              Cycle model
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void run({ type: "cycle_thinking_level" })}
            >
              Cycle thinking
            </Button>
          </div>
          <Textarea
            rows={2}
            value={shell}
            onChange={(e) => setShell(e.target.value)}
            aria-label="Shell command"
            placeholder="Run a shell command in this session…"
          />
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={exclude}
              onChange={(e) => setExclude(e.target.checked)}
            />
            Exclude command and output from model context
          </label>
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={!shell.trim() || !!busy || !!locked || chat.state?.toolPolicy?.mode === "readOnly" || !chat.state?.projectTrusted || chat.state?.toolPolicy?.planning}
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
              Run command
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void run({ type: "abort_bash" })}
            >
              Stop command
            </Button>
          </div>
          {shellOutput && (
            <pre className="max-h-64 overflow-auto whitespace-pre-wrap text-xs">
              {shellOutput}
            </pre>
          )}
          <p className="text-xs text-muted-foreground">
            Commands run directly in the trusted working directory. File checkpoints do not cover shell changes.
          </p>
        </div>
      </Group>
    </div>
  );
}
