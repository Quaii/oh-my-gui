import { Button } from "./ui/button";
import { UsersRound } from "lucide-react";
import { tr } from "@/lib/language";
import { TraceRow } from "./ui/ai-trace";
import CodeBlock from "./ui/code-block";
import type { ToolRunView } from "./ToolCard";

type Assignment = { task: string; agent?: string };

function assignment(item: unknown): Assignment[] {
  if (typeof item === "string" && item.trim()) return [{ task: item }];
  if (!item || typeof item !== "object") return [];
  const { task, agent } = item as Record<string, unknown>;
  return typeof task === "string" ? [{ task, agent: typeof agent === "string" ? agent : undefined }] : [];
}

// The bundled delegate returns one ordered text block per task, including failures.
// Third-party tools can supply their own output schema. Keep it together unless we
// can unambiguously pair tasks with the bundled delegate's answers.
export function DelegatedWork({ run, running, compact, text }: {
  run: ToolRunView; running: boolean; compact?: boolean; text: string;
}) {
  const local = run.name === "delegate_task";
  const inputs = run.args?.tasks ?? run.args?.chain;
  const tasks: Assignment[] = Array.isArray(inputs) ? inputs.flatMap(assignment) : assignment(run.args);
  const blocks = run.result?.content;
  const details = (run.result ?? run.partial)?.details;
  const progress = local && Array.isArray(details?.progress) ? details.progress : [];
  const children = !local && Array.isArray(details?.results) ? details.results : [];
  const paired = local && !run.isError && details?.tasks === tasks.length && tasks.length > 0 &&
    Array.isArray(blocks) && blocks.length === tasks.length &&
    blocks.every(block => block?.type === "text" && typeof block.text === "string");
  const failed = paired && Number.isInteger(details.failed) ? details.failed : 0;
  const countsMatch = paired && blocks.filter((block: {text: string}) => block.text.startsWith("Task failed. ")).length === failed;
  const label = local ? run.args?.review ? tr("Delegated review") : tr("Delegated work") : tr("Subagent");
  const status = running ? tr("In progress") : run.isError ? tr("Failed") :
    paired ? [tasks.length - failed + " " + tr("completed"), failed ? failed + " " + tr("failed") : ""].filter(Boolean).join(" · ") :
    run.result ? tr("Result available") : tr("No recorded result");
  return <div data-activity={run.isError || failed ? "failure" : "other"}>
    <TraceRow running={running} compact={compact} error={!!run.isError || failed > 0}
      title={label + " · " + status} icon={<UsersRound className="size-3.5"/>}>
      <div className="space-y-2">
        {tasks.map(({ task, agent }, index) => {
          const output = paired ? blocks[index].text as string : undefined;
          const error = countsMatch && failed > 0 && output?.startsWith("Task failed. ");
          const live = progress[index];
          return <section key={index} className="space-y-2 rounded-xl bg-muted p-3">
            <div className="flex items-center justify-between gap-2 text-xs">
              <strong className="truncate">{agent || tr("Task")} · {index + 1}</strong>
              {live && <span className="flex items-center gap-2 text-muted-foreground">
                {tr(String(live.status))}{live.ended > 0 && " · " + Math.round((live.ended - live.started) / 1000) + "s"}
                {running && live.status === "running" && <Button size="xs" variant="outline"
                  onClick={() => window.dispatchEvent(new CustomEvent("omp:stop-delegate", {detail:live.id}))}>{tr("Stop")}</Button>}
              </span>}
              {!live && paired && (countsMatch || !failed) && <span className={error ? "text-destructive" : "text-muted-foreground"}>
                {error ? tr("Failed") : tr("Completed")}</span>}
            </div>
            <p className="max-h-32 select-text overflow-auto whitespace-pre-wrap break-words text-muted-foreground">{task}</p>
            {typeof live?.model === "string" && <div className="text-xs text-muted-foreground">
              {live.model}
              {Number.isFinite(live.tokens) && " · " + live.tokens.toLocaleString() + " " + tr("tokens")}
              {Number.isFinite(live.cost) && live.cost > 0 && " · ≈ $" + live.cost.toFixed(4)}
            </div>}
            {output !== undefined && <CodeBlock code={output || tr("No output")} language="text" showLineNumbers={false} className="max-h-80 overflow-auto"/>}
          </section>;
        })}
        {children.map((child:any, index:number) => {
          if (!child || typeof child !== "object") return null;
          const output = typeof child.output === "string" ? child.output : Array.isArray(child.messages)
            ? child.messages.filter((entry:any) => entry?.role === "assistant").map((entry:any) =>
                Array.isArray(entry.content) ? entry.content.filter((part:any) => part?.type === "text").map((part:any) => part.text).join("") : entry.content
              ).filter((value:any) => typeof value === "string").join("\n") : "";
          return <details key={index} className="rounded-xl bg-muted p-3">
            <summary className="cursor-pointer text-sm">{typeof child.agent === "string" ? child.agent : tr("Subagent") + " " + (index + 1)}
              {Number.isInteger(child.exitCode) && " · " + tr("Exit") + " " + child.exitCode}</summary>
            {typeof child.task === "string" && <p className="my-2 text-xs text-muted-foreground">{child.task}</p>}
            {output && <pre className="max-h-64 select-text overflow-auto whitespace-pre-wrap text-xs">{output}</pre>}
          </details>;
        })}
        {!paired && <>
          <details><summary className="cursor-pointer text-xs text-muted-foreground">{tr("Tool input")}</summary>
            <CodeBlock code={JSON.stringify(run.args ?? {}, null, 2)} language="json" className="mt-2 max-h-64 overflow-auto"/>
          </details>
          {text && <CodeBlock code={text} language="text" className="max-h-80 overflow-auto"/>}
        </>}
      </div>
    </TraceRow>
  </div>;
}
