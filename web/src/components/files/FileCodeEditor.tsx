import { getAppearance } from "@/lib/appearance";
import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {MessageSquarePlus} from 'lucide-react';
import {toast} from 'sonner';
import {tr} from '@/lib/language';
import {Popover,PopoverTrigger,PopoverContent} from '../ui/popover';
import {Button} from '../ui/button';
import {EditorView,keymap} from '@codemirror/view';
import {Annotation,EditorState,Compartment,Transaction} from '@codemirror/state';
import {applyEditorEdits,normalizedEditorText} from '../../lib/editor-line-endings';
import {basicSetup} from 'codemirror';
import {HighlightStyle,syntaxHighlighting} from '@codemirror/language';
import {tags} from '@lezer/highlight';
import {javascript} from '@codemirror/lang-javascript';
import {json} from '@codemirror/lang-json';
import {cpp} from '@codemirror/lang-cpp';
import {css} from '@codemirror/lang-css';
import {html} from '@codemirror/lang-html';
import {markdown} from '@codemirror/lang-markdown';
import {editorRelativePath,fileName,type EditorDocument} from '../../lib/editor-session';
function language(file:string){const ext=file.split('.').pop()?.toLowerCase();return ['js','jsx','ts','tsx','mjs'].includes(ext||'')?javascript({typescript:ext==='ts'||ext==='tsx',jsx:ext==='jsx'||ext==='tsx'}):ext==='json'?json():['c','cpp','h','hpp','cc'].includes(ext||'')?cpp():ext==='css'?css():ext==='html'?html():ext==='md'?markdown():[];}
const syntax = {
  classic: {dark: ["#b4a5df","#a8c99b","#858990","#d8b990","#91b7d4","#b4bdc5"], light:["#6b418d","#386c32","#73767d","#845813","#275c82","#59646e"]},
  ocean: {dark: ["#8aafff","#68dcc5","#93a3ba","#fdc697","#80d6fc","#a3bffc"], light:["#264ea1","#006e59","#646f85","#994204","#00678a","#4859a6"]},
  amber: {dark: ["#ffc064","#d7dd8e","#ad9f93","#f59f9a","#89d6c6","#d9bf9f"], light:["#914300","#576812","#756953","#a03033","#016a60","#6c5345"]},
};
function theme(size: number, wrap: boolean){
  const dark=document.documentElement.classList.contains('dark');
  const palette=getAppearance()[dark ? "syntaxDark" : "syntaxLight"] ?? "classic";
  const [keyword,string,comment,number,fn,meta]=syntax[palette][dark ? "dark" : "light"];
  return [wrap ? EditorView.lineWrapping : [], syntaxHighlighting(HighlightStyle.define([
    {tag:tags.keyword,color:keyword},{tag:[tags.string,tags.special(tags.string)],color:string},
    {tag:tags.comment,color:comment,fontStyle:'italic'},{tag:[tags.number,tags.bool],color:number},
    {tag:[tags.function(tags.variableName),tags.typeName],color:fn},{tag:[tags.meta,tags.processingInstruction],color:meta}
  ])),EditorView.theme({'&':{height:'100%',backgroundColor:'transparent',color:'var(--foreground)'},'.cm-scroller':{fontFamily:'var(--font-mono)',fontSize:size+'px',lineHeight:'1.7',overflow:'auto'},'.cm-content':{padding:'var(--space-row) 0'},'.cm-gutters':{backgroundColor:'var(--background)',color:'var(--muted-foreground)',border:'none'},'.cm-activeLine,.cm-activeLineGutter':{backgroundColor:'color-mix(in srgb,var(--foreground) 4%,transparent)'},'.cm-cursor':{borderLeftColor:'var(--primary)'},'.cm-selectionBackground':{backgroundColor:'color-mix(in srgb,var(--primary) 25%,transparent) !important'},'.cm-panels':{backgroundColor:'var(--sidebar)',color:'var(--foreground)'},'.cm-tooltip':{backgroundColor:'var(--popover)',color:'var(--popover-foreground)',borderColor:'var(--border)'}},{dark})];}
type Props = {
  chatKey: string;
  cwd: string;
  statusHost: HTMLElement | null;
  document: EditorDocument;
  active: boolean;
  onChange: (content: string) => void;
  onSave: () => void;
};
const preferenceKey = "ompfe.editor.display";
const synchronizeDocument = Annotation.define<boolean>();
function displaySettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey) || "{}");
    return { wrap: saved.wrap === true, size: Number.isInteger(saved.size) && saved.size >= 10 && saved.size <= 22 ? Number(saved.size) : 13 };
  } catch { return { size: 13, wrap: false }; }
}

export function FileCodeEditor({ document: doc, active, onChange, onSave, chatKey, cwd, statusHost }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const originals = useRef(doc.content);
  const savedSource = useRef(doc.savedContent);
  savedSource.current = doc.savedContent;
  const callbacks = useRef({ onChange, onSave });
  callbacks.current = { onChange, onSave };
  const [cursor, setCursor] = useState({ line: 1, column: 1, selected: false });
  const [open, setOpen] = useState(false);
  const [display, setDisplay] = useState(displaySettings);

  useEffect(() => {
    if (!host.current) return;
    const appearance = new Compartment();
    let preferences = displaySettings();
    setDisplay(preferences);
    setCursor({ line: 1, column: 1, selected: false });
    originals.current = doc.content;
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: normalizedEditorText(doc.content),
        extensions: [
          basicSetup, language(doc.path), appearance.of(theme(preferences.size, preferences.wrap)),
          EditorView.contentAttributes.of({ 'aria-label': 'Code editor: ' + fileName(doc.path) }),
          keymap.of([{ key: 'Mod-s', run: () => { callbacks.current.onSave(); return true; } }]),
          EditorView.updateListener.of(update => {
            if (update.docChanged && !update.transactions.some(t => t.annotation(synchronizeDocument))) {
              const edits: { from: number; to: number; insert: string }[] = [];
              update.changes.iterChanges((from, to, _newFrom, _newTo, text) => {
                edits.push({ from, to, insert: text.toString() });
              });
              originals.current = applyEditorEdits(originals.current, edits);
              // CodeMirror history keeps logical line breaks. When undo/redo
              // returns to the saved document, recover its exact original bytes.
              if (update.transactions.some(t => t.isUserEvent("undo") || t.isUserEvent("redo")) &&
                  normalizedEditorText(savedSource.current) === update.state.sliceDoc()) {
                originals.current = savedSource.current;
              }
              callbacks.current.onChange(originals.current);
            }
            if (update.selectionSet || update.docChanged) {
              const selection = update.state.selection.main;
              const line = update.state.doc.lineAt(selection.head);
              setCursor({ line: line.number, column: selection.head - line.from + 1, selected: !selection.empty });
            }
          }),
        ],
      }),
    });
    view.current = editor;
    const refresh = () => editor.dispatch({ effects: appearance.reconfigure(theme(preferences.size, preferences.wrap)) });
    const observer = new MutationObserver(refresh);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class','style','data-theme'] });
    const change = (event: Event) => {
      preferences = (event as CustomEvent<typeof display>).detail;
      setDisplay(preferences);
      refresh();
    };
    window.addEventListener("omp:appearance", refresh);
    window.addEventListener("omp:editor-display", change);
    return () => {
      window.removeEventListener("omp:appearance", refresh);
      window.removeEventListener("omp:editor-display", change);
      observer.disconnect();
      editor.destroy();
      view.current = null;
    };
  }, [doc.path, doc.generation]);

  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    originals.current = doc.content;
    const normalized = normalizedEditorText(doc.content);
    if (editor.state.sliceDoc() !== normalized) {
      editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: normalized },
        annotations: [synchronizeDocument.of(true), Transaction.addToHistory.of(false)] });
    }
  }, [doc.content]);
  useEffect(() => {
    if (active) view.current?.requestMeasure();
    else setOpen(false);
  }, [active]);

  function updateDisplay(next: typeof display) {
    try { localStorage.setItem(preferenceKey, JSON.stringify(next)); } catch { /* Retain for open editors. */ }
    window.dispatchEvent(new CustomEvent("omp:editor-display", { detail: next }));
  }
  function attach() {
    const state = view.current?.state;
    if (!state || !active) return;
    const { from, to } = state.selection.main;
    const text = state.sliceDoc(from, to);
    if (!text.trim() || text.length > 65536) return toast.error(tr("Select up to 65,536 characters of code."));
    const name = editorRelativePath(cwd, doc.path) || fileName(doc.path);
    const start = state.doc.lineAt(from).number;
    const end = state.doc.lineAt(to - 1).number;
    const label = name + " · L" + start + (end === start ? "" : "–" + end);
    const event = new CustomEvent("omp:composer-context", { cancelable: true, detail: { label, text, chatKey } });
    if (!window.dispatchEvent(event)) toast.success(tr("Selection added to chat draft"));
    else toast.error(tr("Could not attach the selection. Check your chat draft."));
  }

  return <div hidden={!active} className="file-editor-content">
    <div ref={host} className="h-full"/>
    {active && statusHost && createPortal(<>
      {cursor.selected && <button className="me-1 inline-flex align-middle text-primary" type="button" onClick={attach}
        title={tr("Add selection to chat draft")} aria-label={tr("Add selection to chat draft")}><MessageSquarePlus className="size-4"/></button>}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button type="button" className="rounded px-1 hover:bg-secondary" title={tr("Go to line and editor display")}>
            {tr("Ln")} {cursor.line}{tr(", Col")} {cursor.column}
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" side="top" className="grid gap-3 p-3 text-xs">
          <form className="flex items-center gap-2" onSubmit={event => {
            event.preventDefault();
            const editor = view.current;
            const number = Number(new FormData(event.currentTarget).get("line"));
            if (!editor || !Number.isInteger(number) || number < 1 || number > editor.state.doc.lines) return;
            const anchor = editor.state.doc.line(number).from;
            editor.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: "center" }) });
            setOpen(false);
            requestAnimationFrame(() => view.current?.focus());
          }}>
            <input name="line" type="number" min={1} max={view.current?.state.doc.lines} required
              aria-label={tr("Line number")} className="min-w-0 flex-1 rounded-lg bg-secondary px-2 py-1" defaultValue={cursor.line}/>
            <Button size="sm" type="submit">{tr("Go to line")}</Button>
          </form>
          <label className="flex justify-between gap-3">{tr("Wrap lines")}
            <input type="checkbox" checked={display.wrap} onChange={event => updateDisplay({...display, wrap: event.target.checked})}/>
          </label>
          <label className="flex items-center justify-between gap-3">{tr("Code size")}
            <select className="rounded-lg bg-secondary p-1" value={display.size}
              onChange={event => updateDisplay({...display, size: Number(event.target.value)})}>
              {Array.from({length: 13}, (_, i) => <option key={i} value={i + 10}>{i + 10} px</option>)}
            </select>
          </label>
        </PopoverContent>
      </Popover>
    </>, statusHost)}
  </div>;
}
