export type AnyRec = Record<string, any>;

export interface ToolRun {
  id: string;
  name: string;
  args: AnyRec;
  startedAt: number;
  endedAt?: number;
  result?: any;
  partial?: any;
  isError?: boolean;
  durationMs?: number;
}

export interface DialogRequest {
  id: string;
  method: "select" | "confirm" | "input" | "editor" | string;
  title?: string;
  message?: string;
  options?: string[];
  placeholder?: string;
  prefill?: string;
  timeout?: number;
  receivedAt: number;
  initialIndex?: number;
  selectionMarker?: 'radio' | 'checkbox';
  checkedIndices?: number[];
  markableCount?: number;
  optionDetails?: { description?: string }[];
  secret?: boolean;
  promptStyle?: boolean;
  authProvider?: string;
  projectTrust?: boolean;
  toolApproval?: boolean;
  approvalReason?: string;
  approvalTarget?: string;
  approvalCwd?: string;
  acceptsEvidence?: "text" | "image";
  approvalTool?: string;
  expandInput?: boolean;
  canRemember?: boolean;
  questions?: { id: string; question: string; header?: string; multi?: boolean; recommended?: number; options: { label: string; description?: string; preview?: string }[] }[];
}

export interface Toast {
  id: string;
  kind: "info" | "warning" | "error" | "success";
  text: string;
}

export interface ChatState {
  key: string | null;
  connected: boolean;
  loaded: boolean;
  state: AnyRec | null;
  messages: AnyRec[];
  live: AnyRec | null;
  tools: Record<string, ToolRun>;
  dialogs: DialogRequest[];
  toasts: Toast[];
  widgets: Record<string, { lines: string[]; placement: string }>;
  statuses: Record<string, string>;
  commands: AnyRec[];
  title: string | null;
  running: boolean;
  error: string | null;
  notice: string | null;
  outputs: { id: string; text: string; kind: string; at: number }[];
  editorUpdate: { id: string; sessionId: string; text: string; replayed: boolean } | null;
  authLinks: { id: string; url: string; instructions?: string; authProvider?: string }[];
}

export const initialChat: ChatState = {
  key: null,
  connected: false,
  loaded: false,
  state: null,
  messages: [],
  live: null,
  tools: {},
  dialogs: [],
  toasts: [],
  widgets: {},
  statuses: {},
  commands: [],
  title: null,
  running: false,
  error: null,
  notice: null,
  outputs: [],
  editorUpdate: null,
  authLinks: [],
};

function pushToast(s: ChatState, kind: Toast["kind"], text: string): ChatState {
  const toast: Toast = { id: Math.random().toString(36).slice(2), kind, text };
  return { ...s, toasts: [...s.toasts.slice(-4), toast] };
}

function applyAssistantEvent(msg: AnyRec, ev: AnyRec): AnyRec {
  if(ev.partial?.role==="assistant"&&Array.isArray(ev.partial.content))return {...ev.partial};
  const content: AnyRec[] = Array.isArray(msg.content) ? [...msg.content] : [];
  const idx = typeof ev.contentIndex === "number" ? ev.contentIndex : /_start$/.test(ev.type) ? content.length : Math.max(0,content.length-1);
  const ensure = (type: string): AnyRec => {
    const existing = content[idx];
    if (existing && existing.type === type) return existing;
    const block: AnyRec = type === "text" ? { type: "text", text: "" } : type === "thinking" ? { type: "thinking", thinking: "" } : { type: "toolCall", id: "", name: "", arguments: "" };
    content[idx] = block;
    return block;
  };
  switch (ev.type) {
    case "text_start":
      ensure("text");
      break;
    case "text_delta": {
      const b = ensure("text");
      content[idx] = { ...b, text: (b.text || "") + (ev.delta || "") };
      break;
    }
    case "text_end":
      content[idx] = { type: "text", text: ev.content ?? content[idx]?.text ?? "" };
      break;
    case "thinking_start":
      ensure("thinking");
      break;
    case "thinking_delta": {
      const b = ensure("thinking");
      content[idx] = { ...b, thinking: (b.thinking || "") + (ev.delta || "") };
      break;
    }
    case "thinking_end":
      content[idx] = { type: "thinking", thinking: ev.content ?? content[idx]?.thinking ?? "" };
      break;
    case "toolcall_start":
      content[idx] = { type: "toolCall", id: ev.id ?? "", name: ev.toolName ?? "", arguments: "" };
      break;
    case "toolcall_delta": {
      const b = ensure("toolCall");
      content[idx] = { ...b, arguments: (typeof b.arguments === "string" ? b.arguments : "") + (ev.delta || "") };
      break;
    }
    case "toolcall_end": {
      const tc = ev.toolCall ?? {};
      content[idx] = { type: "toolCall", id: tc.id ?? content[idx]?.id ?? "", name: tc.name ?? tc.toolName ?? content[idx]?.name ?? "", arguments: tc.arguments ?? tc.args ?? content[idx]?.arguments ?? "" };
      break;
    }
    default:
      break;
  }
  return { ...msg, content };
}

function mergeMessages(prev: AnyRec[], incoming: AnyRec[]): AnyRec[] {
  if (!incoming?.length) return prev;
  // snapshots replace; event-driven ends append
  return [...prev, ...incoming];
}

export function chatReducer(s: ChatState, rec: AnyRec): ChatState {
  switch (rec.type) {
    case "background_jobs":
      return s.state && s.state.sessionId === rec.sessionId
        ? { ...s, state: { ...s.state, backgroundJobs: rec.count } } : s;
    case "tool_policy_changed":
      return s.state && s.state.sessionId === rec.sessionId
        ? { ...s, state: { ...s.state, toolPolicy: rec.toolPolicy } } : s;
    case 'command_output':
    case 'notice':
    case 'extension_error':
    case 'bridge_error': {
      const text = rec.text ?? rec.message ?? rec.error ?? '';
      if (!text) return s;
      const id = String(rec.uiEventId ?? rec.id ?? `${rec.type}-${Date.now()}-${s.outputs.length}`);
      if (s.outputs.some(output => output.id === id)) return s;
      const kind = rec.type.endsWith('error') ? 'error' : rec.level ?? rec.severity ?? 'info';
      return { ...s, outputs: [...s.outputs.slice(-63), { id, text: String(text), kind, at: rec.uiReceivedAt ?? Date.now() }] };
    }
    case 'queue_update':
      return { ...s, state: s.state && { ...s.state, pendingMessageCount: (rec.steering?.length ?? 0) + (rec.followUp?.length ?? 0) } };
    case "snapshot": {
      const st = rec.state ?? s.state;
      const changed = s.state?.sessionId && st?.sessionId && s.state.sessionId !== st.sessionId;
      const activeIds = Array.isArray(rec.dialogIds) ? new Set(rec.dialogIds) : null;
      return {
        ...s,
        dialogs: activeIds ? s.dialogs.filter(dialog => activeIds.has(dialog.id)) : changed ? [] : s.dialogs,
        loaded: true,
        state: st,
        messages: rec.messages ?? [],
        live: rec.live ?? null,
        tools: rec.tools ?? {},
        title: st?.sessionName ?? (changed ? null : s.title),
        running: !!st?.isStreaming || st?.isSettled === false,
        error: null,
        editorUpdate: st?.sessionId && s.editorUpdate?.sessionId === st.sessionId ? s.editorUpdate : null,
        ...(changed ? { outputs: [], authLinks: [], statuses: {}, widgets: {} } : {}),
      };
    }
    case "snapshot_error":
      return { ...s, loaded: true, error: rec.message ?? "failed to load session" };
    case "bridge_exit":
      return { ...s, connected: false, running: false, error: `Pi session ended (code ${rec.code ?? "?"})` };
    case "turn_interrupted":
      if (!s.state || s.state.sessionId !== rec.sessionId || !rec.settled) return s;
      return { ...s, running: false, live: null, tools: {}, state: {
        ...s.state, isStreaming: false, isSettled: true, isRetrying: false,
        isCompacting: false, interruptedTurn: rec.interruptedTurn,
      } };
    case "interruption_reviewed":
      return s.state?.sessionId === rec.sessionId
        ? { ...s, state: { ...s.state, interruptedTurn: undefined, interruptedJobs: 0 } } : s;
    case "agent_start":
      return { ...s, running: true, error: null, state: s.state && { ...s.state, interruptedTurn: undefined } };
    case "agent_end":
      // Pi may still retry or compact before the authoritative settled event.
      return s;
    case "agent_settled":
      return { ...s, running: false, live: null, tools: {}, state: s.state && { ...s.state, isStreaming: false, isSettled: true, isCompacting: false, isRetrying: false } };
    case "message_start": {
      const m = rec.message ?? {};
      // Pi can emit a populated start object followed by that same first delta.
      // Incremental events own live content; message_end installs the final copy.
      if (m.role === "assistant") return { ...s, live: { ...m, content: [] }, running: true };
      return s;
    }
    case "message_update": {
      const ev = rec.assistantMessageEvent ?? {};
      const live = s.live ?? { role: "assistant", content: [], timestamp: Date.now() };
      return { ...s, live: applyAssistantEvent(live, ev), running: true };
    }
    case "message_end": {
      const m = rec.message ?? {};
      // Once the transcript owns the result, stop retaining a second copy.
      let tools = s.tools;
      if (m.role === "toolResult" && m.toolCallId && tools[m.toolCallId]) {
        tools = { ...tools };
        delete tools[m.toolCallId];
      }
      const liveMatches = s.live && m.role === "assistant";
      return {
        ...s,
        tools,
        live: liveMatches ? null : s.live,
        messages: m && m.role ? [...s.messages, m] : s.messages,
      };
    }
    case "tool_execution_start": {
      const id = rec.toolCallId ?? rec.toolName;
      return {
        ...s,
        tools: {
          ...s.tools,
          [id]: { id, name: rec.toolName, args: rec.args ?? {}, startedAt: Date.now() },
        },
      };
    }
    case "tool_execution_update": {
      const id = rec.toolCallId ?? rec.toolName;
      const prev = s.tools[id] ?? { id, name: rec.toolName, args: rec.args ?? {}, startedAt: Date.now() };
      return { ...s, tools: { ...s.tools, [id]: { ...prev, partial: rec.partialResult } } };
    }
    case "tool_execution_end": {
      const id = rec.toolCallId ?? rec.toolName;
      const prev = s.tools[id] ?? { id, name: rec.toolName, args: rec.args ?? {}, startedAt: Date.now() };
      return {
        ...s,
        tools: {
          ...s.tools,
          [id]: { ...prev, partial: undefined, result: rec.result, isError: !!rec.isError, durationMs: rec.durationMs, endedAt: Date.now() },
        },
      };
    }
    case "thinking_level_changed":
      return { ...s, state: s.state ? { ...s.state, thinkingLevel: rec.level } : s.state };
    case "session_info_changed":
      return { ...s, title: rec.name ?? null };
    case "compaction_start":
      return { ...s, notice: `Compacting (${rec.reason ?? "auto"})…` };
    case "compaction_end":
      return { ...s, notice: rec.aborted ? "Compaction aborted" : rec.errorMessage ? `Compaction failed: ${rec.errorMessage}` : "Compaction complete" };
    case "auto_retry_start":
      return pushToast(s, "warning", `Retrying (${rec.attempt}/${rec.maxAttempts}) — ${rec.errorMessage ?? ""}`);
    case "auto_retry_end":
      return rec.success ? s : pushToast(s, "error", `Retries exhausted: ${rec.finalError ?? ""}`);
    case "extension_ui_request": {
      const method = rec.method;
      if (method === 'cancel') return { ...s, dialogs: s.dialogs.filter(dialog => dialog.id !== rec.targetId) };
      if (method === 'open_url') {
        const url = rec.launchUrl || rec.url;
        if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) return pushToast(s, 'error', 'Pi returned an unsupported link.');
        return {
          ...s,
          authLinks: [...s.authLinks.filter(link => link.id !== rec.id && (!rec.authProvider || link.authProvider !== rec.authProvider)), {
            id: rec.id, url, instructions: rec.instructions, authProvider: rec.authProvider,
          }],
        };
      }
      if (method === "notify") {
        return pushToast(s, rec.notifyType ?? "info", rec.message ?? "");
      }
      if (method === "setStatus") {
        const statuses = { ...s.statuses };
        if (rec.statusText) statuses[rec.statusKey] = rec.statusText;
        else delete statuses[rec.statusKey];
        return { ...s, statuses };
      }
      if (method === "setWidget") {
        const widgets = { ...s.widgets };
        if (rec.widgetLines) widgets[rec.widgetKey] = { lines: rec.widgetLines, placement: rec.widgetPlacement ?? "aboveEditor" };
        else delete widgets[rec.widgetKey];
        return { ...s, widgets };
      }
      if (method === "setTitle") return { ...s, title: rec.title ?? s.title };
      if (method === "set_editor_text") {
        if (typeof rec.sessionId !== "string" || !rec.sessionId) return s;
        return { ...s, editorUpdate: { id: `${rec.uiReceivedAt ?? 0}:${rec.uiEventId ?? rec.id ?? Date.now()}`,
          sessionId: rec.sessionId, text: String(rec.text ?? ''), replayed: rec.replayed === true } };
      }
      if (!['select', 'confirm', 'input', 'editor', 'ask'].includes(method)) return pushToast(s, 'warning', `Unsupported native dialog: ${method}`);
      if (s.dialogs.some(dialog => dialog.id === rec.id)) return s;
      return {
        ...s,
        dialogs: [
          ...s.dialogs,
          {
            id: rec.id,
            method,
            title: rec.title,
            message: rec.message,
            options: rec.options,
            placeholder: rec.placeholder,
            prefill: rec.prefill,
            timeout: rec.timeout,
            receivedAt: rec.uiReceivedAt ?? Date.now(),
            initialIndex: rec.initialIndex,
            selectionMarker: rec.selectionMarker,
            checkedIndices: rec.checkedIndices,
            markableCount: rec.markableCount,
            optionDetails: rec.optionDetails,
            secret: rec.secret,
            promptStyle: rec.promptStyle,
            authProvider: rec.authProvider,
            projectTrust: rec.projectTrust,
            toolApproval: rec.toolApproval,
            approvalReason: rec.approvalReason,
            approvalTarget: rec.approvalTarget,
            approvalCwd: rec.approvalCwd,
            acceptsEvidence: rec.acceptsEvidence,
            approvalTool: rec.approvalTool,
            expandInput: rec.expandInput,
            canRemember: rec.canRemember,
            questions: rec.questions,
          },
        ],
      };
    }
    default:
      return s;
  }
}

export function dismissToast(s: ChatState, id: string): ChatState {
  return { ...s, toasts: s.toasts.filter((t) => t.id !== id) };
}

export function blockText(content: any): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((c) => c && (c.type === "text" || c.type === "thinking"))
    .map((c) => (c.type === "text" ? c.text : c.thinking))
    .join("");
}
