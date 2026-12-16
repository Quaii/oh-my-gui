import { memo, useMemo } from "react";
import { ChevronRight, Files, Folder, PanelRightOpen } from "lucide-react";
import { tr } from "@/lib/language";
import { useOpenFile } from "../lib/file-workspace";
import { FileIcon } from "./FileIcon";
import { TurnReport } from "./TurnReport";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/collapsible";
import CodeBlock from "./ui/code-block";
import type { FileChange } from "@/lib/file-changes";
import { fileChangeTree, type FileChangeNode } from "../lib/file-change-tree";

export { FileIcon } from "./FileIcon";

type ReportProps = { files: FileChange[]; cwd: string; projectRoot?: string };

function LineCounts({ added, removed }: { added: number; removed: number }) {
  return <span className="inline-flex shrink-0 gap-2 font-mono text-xs tabular-nums">
    <span className="text-ok">+{added}</span>
    <span className="text-destructive">−{removed}</span>
  </span>;
}

export function ChangeTotals({ files }: Pick<ReportProps, "files">) {
  let added = 0, removed = 0;
  for (const file of files) {
    // Writes without a diff are still changes. Avoid presenting a partial total.
    if (file.added === null || file.removed === null) return null;
    added += file.added;
    removed += file.removed;
  }
  return <LineCounts added={added} removed={removed} />;
}

const rowStyle = "group/entry flex min-w-0 items-center gap-2 rounded-lg p-1.5 text-left text-xs hover:bg-foreground/5";
const arrowStyle = "size-3 shrink-0 text-muted-foreground transition-transform group-data-[state=open]/entry:rotate-90";

function FileRow({ name, file }: { name: string; file: FileChange }) {
  const openFile = useOpenFile();
  const openLabel = tr("Open file") + " " + file.path;
  return <Collapsible>
    <div className="flex items-center gap-1">
      <CollapsibleTrigger className={rowStyle + " flex-1"} title={file.path}>
        <ChevronRight className={arrowStyle} />
        <FileIcon path={file.path} />
        <span className="min-w-0 flex-1 truncate">{name}</span>
        {file.added !== null && file.removed !== null
          ? <LineCounts added={file.added} removed={file.removed} />
          : <span className="text-muted-foreground">{tr("updated")}</span>}
      </CollapsibleTrigger>
      <button type="button" className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs text-muted-foreground hover:bg-foreground/5 hover:text-foreground"
        title={openLabel} aria-label={openLabel} onClick={() => openFile(file.path)}>
        <PanelRightOpen className="size-3.5" aria-hidden="true" /><span className="hidden sm:inline">{tr("Open file")}</span>
      </button>
    </div>
    <CollapsibleContent className="min-w-0 px-1 pb-2">
      {file.diff ? <>
        <p className="px-1 py-1 text-xs text-muted-foreground">{tr("Latest reported diff")}</p>
        <CodeBlock code={file.diff} language="diff" filename={file.path} />
      </> : <p className="px-1 py-1 text-xs text-muted-foreground">
        {file.calls} {tr(file.calls === 1 ? "successful file operation" : "successful file operations")} · {tr("No diff reported")}
      </p>}
    </CollapsibleContent>
  </Collapsible>;
}

function Nodes({ nodes, depth = 0 }: { nodes: Map<string, FileChangeNode>; depth?: number }) {
  const sorted = [...nodes.values()].sort((a, b) => Number(!!a.file) - Number(!!b.file) || a.name.localeCompare(b.name));
  return <>{sorted.map(node => node.file
    ? <FileRow key={node.path} name={node.name} file={node.file} />
    : <Collapsible key={node.path} defaultOpen>
        <CollapsibleTrigger className={rowStyle + " w-full"}>
          <ChevronRight className={arrowStyle} />
          <Folder className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate" title={node.name}>{node.name}</span>
        </CollapsibleTrigger>
        <CollapsibleContent className={depth < 5 ? "ml-3 border-l border-border/50 pl-1" : undefined}>
          <Nodes nodes={node.children} depth={depth + 1} />
        </CollapsibleContent>
      </Collapsible>)}</>;
}

export const FileReport = memo(function FileReport({ files, cwd, projectRoot }: ReportProps) {
  const tree = useMemo(() => fileChangeTree(files, cwd, projectRoot), [files, cwd, projectRoot]);
  return <div className="min-w-0 px-1"><p className="mb-2 px-1 text-xs text-muted-foreground">{tr("Line counts add up across tracked file operations, not the net change. Shell and extension changes may be missing.")}</p><Nodes nodes={tree} /></div>;
});

export function FilesChanged(props: ReportProps) {
  const { files } = props;
  if (!files.length) return null;
  const label = files.length + " " + tr(files.length === 1 ? "file" : "files") + " " + tr("changed");
  return <TurnReport className="files-changed-card mt-3" icon={<Files className="size-4" />}
    label={label} totals={<ChangeTotals files={files} />}>

    <FileReport {...props} />
  </TurnReport>;
}
