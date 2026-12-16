import { tr } from "@/lib/language";
import {useEffect,useState,lazy,Suspense} from 'react';
import {createPortal} from 'react-dom';
import { DataPreview } from "./DataPreview";
import {StaticHtmlPreview} from "./StaticHtmlPreview";
import {FileCodeEditor} from './FileCodeEditor';
import {Tabs,TabsList,TabsTrigger} from '../transitions/tabs';
import type {EditorDocument} from '../../lib/editor-session';
import {hasMixedMarkdownEol,visualMarkdownIssue} from '../../lib/markdown-editor';
const VisualMarkdown=lazy(()=>import('./VisualMarkdown'));
type Props={panelId:string;tabId:string;chatKey:string;cwd:string;modeHost?:HTMLElement|null;statusHost:HTMLElement|null;document:EditorDocument;active:boolean;onChange:(text:string)=>void;onSave:()=>void;};

export function FileDocument(p: Props) {
  const markdown = /\.(md|markdown)$/i.test(p.document.path);
  const html = /\.html?$/i.test(p.document.path);
  const data = /\.(json|csv|tsv)$/i.exec(p.document.path)?.[1]?.toLowerCase();
  const [mode, setMode] = useState("source");
  const [opened, setOpened] = useState(false);
  const mixedEol = markdown && (hasMixedMarkdownEol(p.document.content) ||
    hasMixedMarkdownEol(p.document.savedContent));
  const issue = mixedEol ? tr("This file contains mixed line endings. Use Source to preserve them.") :
    markdown ? visualMarkdownIssue(p.document.content) || visualMarkdownIssue(p.document.savedContent) : null;
  const displayMode = issue ? "source" : mode;
  useEffect(() => {
    if (issue && mode === "visual") setMode("source");
  }, [issue, mode]);
  if (!markdown && !html && !data) return <div className="markdown-document" hidden={!p.active}
    role="tabpanel" id={p.panelId} aria-labelledby={p.tabId}>
    <FileCodeEditor {...p}/>
  </div>;
  return <div className="markdown-document" hidden={!p.active}
    role="tabpanel" id={p.panelId} aria-labelledby={p.tabId}>
    {p.active && p.modeHost && createPortal(
      <Tabs value={displayMode} onValueChange={next => { setMode(next); if (next === "visual") setOpened(true); }}
        className="markdown-mode-switch">
        <TabsList aria-label={tr(markdown ? "Markdown editing mode" : "File display mode")}>
          <TabsTrigger value="source">{tr("Source")}</TabsTrigger>
          {!markdown ? <TabsTrigger value="preview">{tr("Preview")}</TabsTrigger> :
            <TabsTrigger value="visual" disabled={!!issue} title={issue || undefined}>{tr("Visual")}</TabsTrigger>}
        </TabsList>
        {issue && <p className="text-xs text-muted-foreground">{issue}</p>}
      </Tabs>, p.modeHost)}
    <div className="markdown-source" hidden={displayMode !== "source"}>
      <FileCodeEditor {...p} active={p.active && displayMode === "source"}/>
    </div>
    {data && p.active && mode === "preview" && <DataPreview source={p.document.content} format={data}/>}
    {html && p.active && mode === "preview" && <StaticHtmlPreview source={p.document.content}/>}
    {markdown && opened && !issue && <div className="markdown-rich" hidden={displayMode !== "visual"}>
      <Suspense fallback={<p role="status" className="p-5 text-sm text-muted-foreground">{tr("Loading visual editor…")}</p>}>
        <VisualMarkdown {...p}/>
      </Suspense>
    </div>}
  </div>;
}
