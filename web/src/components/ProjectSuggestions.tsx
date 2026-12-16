import { localMessage, tr } from "@/lib/language";
import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { PromptSuggestions } from "./PromptSuggestions";
import { SlidingTabs } from "./ui/sliding-tabs";
import { Button } from "./ui/button";
import { Skeleton } from "./ui/skeleton";
import { Code2, ScanSearch, GitPullRequest } from "lucide-react";

type Suggestions = { eligible: boolean; suggestions: string[] };

export function ProjectSuggestions({ chatKey, sessionId, leafId, revision, running, empty, onSelect }: {
  chatKey: string; sessionId: string; leafId: string | null; revision: number; running: boolean; empty: boolean; onSelect: (prompt: string) => void;
}) {
  const [category, setCategory] = useState("build");
  const [result, setResult] = useState<Suggestions | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const mode = empty ? category : "next";
  useEffect(() => {
    request.current?.abort();
    request.current = null;
    setLoading(false);
    setResult(null);
    setError("");
    return () => { request.current?.abort(); };
  }, [chatKey, sessionId, leafId, revision, running, mode]);

  async function generate() {
    if (request.current || running) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    try {
      const data = await api<Suggestions>("/api/suggestions", { method: "POST",
        body: JSON.stringify({ key: chatKey, expectedSession: sessionId, expectedLeaf: leafId, mode, requested: true }), signal: controller.signal });
      if (!controller.signal.aborted) setResult(data);
    } catch (error) {
      if (!controller.signal.aborted) setError((error as Error).message);
    } finally {
      if (request.current === controller) {
        request.current = null;
        setLoading(false);
      }
    }
  }

  if (running) return null;
  return <section className="project-suggestions mb-3 space-y-3" aria-label={tr("Project suggestions")}>
    <div className="flex flex-wrap items-center gap-2">
      {empty && <SlidingTabs tabs={[
        { id: "build", label: "Build", icon: <Code2 className="size-4" /> },
        { id: "explore", label: "Explore", icon: <ScanSearch className="size-4" /> },
        { id: "review", label: "Review", icon: <GitPullRequest className="size-4" /> },
      ]} value={category} onChange={setCategory} label={tr("Suggestion type")} controls="context-suggestions" />}
      <Button variant="outline" size="sm" onClick={generate} disabled={loading}>
        {tr("Generate suggestions")}
      </Button>
      <span className="text-xs text-muted-foreground">
        {tr("Sends excerpts from this chat and project rules to your configured small model.")}
      </span>
    </div>
    <div id="context-suggestions">
      {error && <p role="alert" className="text-sm">{localMessage(error)}</p>}
      {loading ? <div aria-busy="true" aria-label={tr("Generating project suggestions")} className="flex flex-wrap gap-2">
        <Skeleton className="h-8 w-44 rounded-lg" /><Skeleton className="h-8 w-36 rounded-lg" />
      </div> : result?.suggestions.length ? <PromptSuggestions prompts={result.suggestions} onSelect={onSelect} /> :
        result && <p role="status" className="text-xs text-muted-foreground">{tr("No suggestions are available for this chat.")}</p>}
    </div>
  </section>;
}
