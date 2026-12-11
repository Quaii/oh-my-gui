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
}: {
  chat: ChatState;
  cmd: Command;
}) {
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
      const response = await cmd(command);
      if (!response?.ok)
        throw new Error(response?.error || "Pi did not accept the command");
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
              Append history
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
                  disabled={!entryId || !!busy}
                  onClick={() => void run({ type: "navigate_tree", entryId, summarize, customInstructions: instructions || undefined })}
                >
                  Continue here
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!entryId || !!busy}
                  onClick={() => void run({ type: "fork", entryId })}
                >
                  Fork here
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!entryId || !!busy}
                  onClick={() => void run({ type: "set_label", entryId, label: label || undefined })}
                >
                  Set label
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!!busy}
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
              disabled={!!busy}
              onClick={() =>
                void run({
                  type: "compact",
                  customInstructions: instructions || undefined,
                })
              }
            >
              Compact with instructions
            </Button>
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
              disabled={!shell.trim() || busy === "bash"}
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
            Cache warming, steering and follow-up delivery are Pi settings; manage them in All settings.
          </p>
        </div>
      </Group>
    </div>
  );
}
