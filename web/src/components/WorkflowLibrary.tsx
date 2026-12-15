import { useState } from "react";
import { Workflow as WorkflowIcon } from "lucide-react";
import { tr } from "@/lib/language";
import { changeWorkflow, fillWorkflow, loadWorkflows, workflowFields, type Workflow } from "@/lib/workflows";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "./ui/dialog";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";

type Props = {
  target?: "draft" | "task";
  text?: string;
  disabled?: boolean;
  onInsert?: (value: string, steps?: string[]) => void;
};

export function WorkflowLibrary({ target, text = "", disabled, onInsert }: Props) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Workflow[]>([]);
  const [active, setActive] = useState<Workflow>();
  const [editor, setEditor] = useState<Workflow>();
  const [values, setValues] = useState(new Map<string, string>());
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");

  function select(item?: Workflow) {
    setActive(item);
    setEditor(undefined);
    setValues(new Map());
    setConfirm(false);
    setError("");
  }
  function toggle(next: boolean) {
    setOpen(next);
    select();
    if (!next) return;
    try { setItems(loadWorkflows()); }
    catch (e) { setItems([]); setError((e as Error).message); }
  }
  function save(draft?: Workflow) {
    try {
      const item = draft && { ...draft, id: draft.id || crypto.randomUUID(), name: draft.name.trim() };
      setItems(changeWorkflow(active, item));
      select(item);
    } catch (e) { setError((e as Error).message); }
  }
  const source = [active?.prompt ?? "", ...active?.steps ?? []];
  const fields = workflowFields(source.join("\n"));
  const filled = source.map(step => fillWorkflow(step, values));
  const prompt = filled.join("\n\n");
  const combined = text ? text + "\n\n" + prompt : prompt;
  const tooLong = target === "task" && combined.length > 8000;
  return <Dialog open={open} onOpenChange={toggle}>
    <DialogTrigger asChild>
      <Button type="button" size={target === "draft" ? "icon-sm" : "sm"} variant="ghost"
        disabled={disabled} title={tr("Workflows")} aria-label={tr("Workflows")}>
        <WorkflowIcon className="size-4"/>{target !== "draft" && tr("Workflows")}
      </Button>
    </DialogTrigger>
    <DialogContent className="max-h-[85vh] overflow-y-auto" onKeyDown={e => e.stopPropagation()}>
      <DialogHeader>
        <DialogTitle>{tr("Workflows")}</DialogTitle>
        <DialogDescription>{tr("Templates are saved locally across projects. Existing scheduled tasks keep their original text.")}</DialogDescription>
      </DialogHeader>
      {editor ? <>
        <Input aria-label={tr("Workflow name")} placeholder={tr("Workflow name")} maxLength={100}
          value={editor.name} onChange={e => setEditor({ ...editor, name: e.target.value })}/>
        <StepEditor steps={[editor.prompt, ...editor.steps ?? []]}
          change={([prompt,...steps]) => setEditor({ ...editor, prompt, steps })}/>
        <p className="text-xs text-muted-foreground">{tr("Use {{topic}} for a required input. Repeated names share one value. Leave out secrets.")}</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => select(active)}>{tr("Cancel")}</Button>
          <Button type="button" disabled={!editor.name.trim() || !editor.prompt.trim() || editor.prompt.length > 8000 || editor.steps?.some(v => !v.trim())}
            onClick={() => save(editor)}>{tr("Save workflow")}</Button>
        </div>
      </> : active ? <>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={() => select()}>{tr("Back")}</Button>
          <strong className="min-w-0 flex-1 truncate text-sm">{active.name}</strong>
          <Button type="button" size="sm" variant="outline" onClick={() => { setConfirm(false); setEditor(active); }}>{tr("Edit")}</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => confirm ? save() : setConfirm(true)}>
            {tr(confirm ? "Confirm delete" : "Delete")}
          </Button>
        </div>
        {fields.map(name => <label key={name} className="grid gap-1 break-all text-sm">{name}
          <Input value={values.get(name) ?? ""} maxLength={8000}
            onChange={e => setValues(new Map(values).set(name, e.target.value))}/>
        </label>)}
        <div className="max-h-56 select-text overflow-auto whitespace-pre-wrap rounded-xl bg-secondary p-3 text-sm [overflow-wrap:anywhere]">{filled.map((v,i) => <p key={i} className="mb-2 last:mb-0">{filled.length > 1 && <strong>{i+1}. </strong>}{v}</p>)}</div>
        <p className="text-xs text-muted-foreground">{tr(tooLong ? "The resulting task exceeds 8,000 characters."
          : target === "draft" ? "In chat, steps are combined into one prompt. Use Schedule a task to run them separately."
          : target === "task" ? "Choose a time and review the task before authorizing a run."
          : "Use Workflows in a chat composer or under Schedule a task to run this template.")}</p>
        {onInsert && <Button type="button" disabled={disabled || tooLong || fields.some(name => !values.get(name)?.trim())}
          onClick={() => { if (target === "task") onInsert(text ? text + "\n\n" + filled[0] : filled[0], filled.slice(1));
            else onInsert(combined);
            toggle(false); }}>
          {tr(target === "task" ? "Add to task" : "Add to draft")}
        </Button>}
      </> : <>
        <div className="grid max-h-72 gap-1 overflow-auto">
          {items.map(item => <button key={item.id} type="button" onClick={() => select(item)}
            className="grid min-w-0 gap-1 rounded-xl p-3 text-left text-sm hover:bg-secondary">
            <strong className="truncate">{item.name}</strong>
            <span className="truncate text-xs text-muted-foreground">{item.prompt}</span>
          </button>)}
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          {text.trim() && text.length <= 8000 && <Button type="button" variant="outline"
            onClick={() => setEditor({ id: "", name: "", prompt: text })}>{tr("Use current text")}</Button>}
          <Button type="button" onClick={() => setEditor({ id: "", name: "", prompt: "" })}>{tr("New workflow")}</Button>
        </div>
      </>}
      {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
    </DialogContent>
  </Dialog>;
}

export function StepEditor({ steps, change, disabled }: {
  steps: string[]; change: (steps: string[]) => void; disabled?: boolean;
}) {
  const size = steps.join("").length;
  function move(i: number, j: number) {
    const next = [...steps];
    [next[i], next[j]] = [next[j], next[i]];
    change(next);
  }
  return <div className="grid gap-2">
    {steps.map((step,i) => <div key={i} className="grid gap-1">
      {steps.length > 1 && <div className="flex items-center gap-1 text-xs">
        <span className="mr-auto">{tr("Step")} {i+1}</span>
        <Button type="button" size="sm" variant="ghost" aria-label={tr("Move up")} disabled={disabled || !i} onClick={() => move(i,i-1)}>↑</Button>
        <Button type="button" size="sm" variant="ghost" aria-label={tr("Move down")} disabled={disabled || i === steps.length-1} onClick={() => move(i,i+1)}>↓</Button>
        <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => change(steps.filter((_,j) => j !== i))}>{tr("Remove")}</Button>
      </div>}
      <Textarea value={step} disabled={disabled} aria-label={tr("Step")+" "+(i+1)}
        placeholder={tr("Describe the task…")} maxLength={Math.max(0,8000-size+step.length)}
        onChange={event => change(steps.map((v,j) => i === j ? event.target.value : v))}/>
    </div>)}
    <div className="flex items-center justify-between text-xs text-muted-foreground">
      <Button type="button" variant="secondary" size="sm" disabled={disabled || steps.length >= 6 || size >= 8000}
        onClick={() => change([...steps,""])}>{tr("Add step")}</Button>
      <span>{size} / 8000</span>
    </div>
    {steps.length > 1 && <p className="text-xs text-muted-foreground">{tr("Automatic runs start a separate read-only subagent for each step after the previous one finishes successfully. Replies stay in each chat. Each step may incur costs.")}</p>}
  </div>;
}
