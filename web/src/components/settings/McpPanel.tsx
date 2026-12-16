import { localMessage, tr } from "@/lib/language";
import { Notice } from "../ui/feedback";
import { SlidingTabs } from "@/components/ui/sliding-tabs";
import { McpSkeleton } from "@/components/ui/loading-shapes";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { get, put, post } from "../../lib/api";
import { Btn, Empty, Group, Toggle } from "./Controls";
import { X } from "lucide-react";
import { SkeletonReveal } from "@/components/ui/skeleton-reveal";
import { McpDiscoveryPanel } from "./McpDiscoveryPanel";

// Match the values accepted by the bundled Pi SDK (the legacy alias is read-only here).
const MCP_EXPOSURE_OPTIONS: readonly string[] = ["codemode", "deferred", "direct", "hidden"];
const LEGACY_MCP_EXPOSURE = "codemode-deferred";

type ServerCfg = {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  url?: string;
  headers?: Record<string, string>;
  timeout?: number;
  enabled?: boolean;
  exposure?: string;
  description?: string;
};

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// Preserve the raw settings if a stored row cannot be represented safely by the Form.
function mcpFormProblem(value: unknown): string | null {
  if (!isObject(value)) return tr("Expected an object of MCP servers.");
  for (const [name, row] of Object.entries(value)) {
    if (!isObject(row)) return `${name}: ${tr("Expected a server object.")}`;
    const wrong = (field: string, type: string) => `${name} · ${field}: ${type}`;
    for (const field of ["command", "url", "exposure"]) {
      if (row[field] != null && typeof row[field] !== "string") return wrong(field, tr("Expected text."));
    }
    const args = row.args;
    if (args !== undefined && (!Array.isArray(args) || args.some(arg => typeof arg !== "string"))) {
      return wrong("args", tr("Expected a list of strings."));
    }
    for (const field of ["env", "headers"]) {
      const entries = row[field];
      if (entries != null && (!isObject(entries) || Object.values(entries).some(entry => typeof entry !== "string"))) {
        return wrong(field, tr("Expected an object with text values."));
      }
    }
    const timeout = row.timeout;
    if (timeout != null && (typeof timeout !== "number" || !Number.isFinite(timeout) || timeout <= 0)) {
      return wrong("timeout", tr("Expected a positive number."));
    }
    if (row.enabled != null && typeof row.enabled !== "boolean") return wrong("enabled", tr("Expected true or false."));
  }
  return null;
}

function mcpFormNotice(problem: string) {
  return `${tr("Fix this field in JSON before switching to Form.")} ${problem}`;
}

interface ScopePayload {
  scope: "user" | "project";
  path: string;
  exists: boolean;
  version?: string;
  servers: Record<string, ServerCfg>;
  error?: string;
  extra?: { path: string; servers: Record<string, ServerCfg>; error?: string }[];
}

interface ProbeResult {
  ok: boolean;
  tools?: { name: string; description?: string }[];
  resources?: number;
  serverInfo?: any;
  protocolVersion?: string;
  error?: string;
  ms: number;
}

export function McpPanel({ chatKey, sessionId, cwd, projectPath, onRestart }: { chatKey?: string | null; sessionId?: string; cwd: string; projectPath?: string; onRestart: () => void }) {
  const configCwd = projectPath ?? cwd;
  const [scope, setScope] = useState<"user" | "project">("user");
  const [snapshot, setSnapshot] = useState<{ cwd: string; data: { user: ScopePayload; project: ScopePayload } } | null>(null);
  const data = snapshot?.cwd === configCwd ? snapshot.data : null;
  const activeCwd = useRef(configCwd);
  activeCwd.current = configCwd;
  const [servers, setServers] = useState<Record<string, ServerCfg>>({});
  const [dirty, setDirty] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [openName, setOpenName] = useState<string | null>(null);
  const [rawMode, setRawMode] = useState(false);
  const [raw, setRaw] = useState("");
  const [probes, setProbes] = useState<Record<string, ProbeResult | "running">>({});
  const [live, setLive] = useState<Record<string, { status: string; detail: string }> | null>(null);
  const [liveBusy, setLiveBusy] = useState(false);
  const [operation, setOperation] = useState<{name: string; action: string}>();
  const [message, setMessage] = useState("");
  const [signOut, setSignOut] = useState("");
  const liveVersion = useRef(0);
  const [busy, setBusy] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const revision = useRef(0);
  const probeRevision = useRef(0);

  const refreshLive = useCallback(async () => {
    const version = ++liveVersion.current;
    if (!chatKey || !sessionId) { setLive(null); setLiveBusy(false); return; }
    setLiveBusy(true);
    try {
      const result = await post("/api/cmd", { key: chatKey, cmd: { type: "get_mcp_status", expectedSession: sessionId }, timeoutMs: 12000 });
      if (liveVersion.current === version) setLive(result.ok ? result.data.servers : null);
    } catch { if (liveVersion.current === version) setLive(null); }
    finally { if (liveVersion.current === version) setLiveBusy(false); }
  }, [chatKey, sessionId]);

  const chatVersion = useRef(0);
  useEffect(() => {
    chatVersion.current++;
    setOperation(undefined);
    setSignOut("");
    setMessage("");
    setLive(null);
    void refreshLive();
    return () => { liveVersion.current++; chatVersion.current++; };
  }, [refreshLive]);

  async function manage(name: string, action: "login" | "logout" | "reconnect" | "cancel") {
    const version = chatVersion.current;
    if (!chatKey || !sessionId || (operation && action !== "cancel")) return;
    if (action !== "cancel") setOperation({ name, action });
    setSignOut("");
    setErr(null);
    setMessage("");
    try {
      const result = await post("/api/cmd", { key: chatKey, cmd: { type: "mcp_action", expectedSession: sessionId, server: name, action } });
      if (action === "cancel" || version !== chatVersion.current) return;
      if (!result.ok) throw Error(result.error);
      setMessage(name + " · " + tr(result.data.message));
    } catch (e) {
      if (version === chatVersion.current) setErr((e as Error).message);
    } finally {
      if (action !== "cancel" && version === chatVersion.current) {
        setOperation(undefined);
        void refreshLive();
      }
    }
  }

  const load = useCallback(async (selected:"user"|"project") => {
    const request = ++revision.current;
    setErr(null);
    try {
      const r = await get<{ user: ScopePayload; project: ScopePayload }>(`/api/mcp?cwd=${encodeURIComponent(configCwd)}`);
      if (request !== revision.current || activeCwd.current !== configCwd) return;
      probeRevision.current++;
      setProbes({});
      setDrafts({});
      setSnapshot({ cwd: configCwd, data: r });
      const selectedServers = r[selected].servers ?? {};
      const problem = mcpFormProblem(selectedServers);
      setServers(selectedServers);
      setRaw(JSON.stringify(selectedServers, null, 2));
      if (problem) {
        setRawMode(true);
        setErr(mcpFormNotice(problem));
      }
      setDirty(false);
    } catch (e: any) {
      if (request === revision.current) setErr(String(e?.message ?? e));
    }
  }, [configCwd]);

  useEffect(() => {
    probeRevision.current++;
    setProbes({});
    setScope("user");void load("user");
    return () => { revision.current++; probeRevision.current++; };
  }, [load]);

  const current = data?.[scope];
  const names = useMemo(() => data ? Object.keys(servers).sort() : [], [data, servers]);

  function mutate(next: Record<string, ServerCfg>) {
    probeRevision.current++;
    setProbes({});
    setServers(next);
    setRaw(JSON.stringify(next, null, 2));
    setDirty(true);
    setNote(null);
  }

  function patch(name: string, p: Partial<ServerCfg>) {
    mutate({ ...servers, [name]: { ...servers[name], ...p } });
  }

  function updateList(name: string, field: "args" | "env" | "headers", text: string) {
    setDrafts(previous => ({ ...previous, [name + "." + field]: text }));
    const lines = text.split(/\r?\n/).filter(line => line.trim());
    if (field === "args") patch(name, { args: lines });
    else {
      const pairs = lines.map(line => {
        const separator = line.indexOf(field === "env" ? "=" : ":");
        return separator < 1 ? ["", ""] : [line.slice(0, separator).trim(), line.slice(separator + 1).trimStart()];
      });
      patch(name, { [field]: Object.fromEntries(pairs) });
    }
  }

  async function save() {
    if (!current?.version || activeCwd.current !== configCwd) return;
    const target = configCwd;
    setErr(null);
    setBusy(true);
    try {
      const body = rawMode ? JSON.parse(raw) : servers;
      for (const server of Object.values(body) as ServerCfg[]) {
        if (Object.hasOwn(server.env ?? {}, "") || Object.hasOwn(server.headers ?? {}, ""))
          throw Error("Complete each environment variable or header before saving.");
      }
      const r = await put<{ ok: boolean; path: string; backup?: string }>("/api/mcp", { scope, cwd: configCwd, servers: body, version: current?.version });
      if (activeCwd.current !== target) return;
      setNote(`saved ${r.path}${r.backup ? " (backup .bak)" : ""}`);
      setDirty(false);
      await load(scope);
      refreshLive();
    } catch (e: any) {
      if (activeCwd.current === target) setErr(String(e?.message ?? e));
    } finally {
      setBusy(false);
    }
  }

  async function importSelected(ids: string[]) {
    setBusy(true);
    try {
      const result = await post<{ imported: string[]; skipped: string[] }>("/api/mcp/import", { cwd: configCwd, scope, ids });
      if (activeCwd.current === configCwd) await load(scope);
      return result;
    } finally {
      setBusy(false);
    }
  }

  async function probe(name: string) {
    if (!data || !servers[name]) return;
    const version = probeRevision.current;
    const target = configCwd;
    setProbes((p) => ({ ...p, [name]: "running" }));
    try {
      const r = await post<ProbeResult>("/api/mcp/probe", { server: servers[name] });
      if (version === probeRevision.current && activeCwd.current === target) setProbes((p) => ({ ...p, [name]: r }));
    } catch (e: any) {
      if (version === probeRevision.current && activeCwd.current === target) setProbes((p) => ({ ...p, [name]: { ok: false, error: String(e?.message ?? e), ms: 0 } }));
    }
  }

  return (
    <fieldset id="mcp-servers" className="settings-stack" disabled={busy}>
      <div className="settings-toolbar">
        <SlidingTabs tabs={[{id:"user",label:"All projects"},{id:"project",label:"This project"}]} label={tr("Server scope")} controls="mcp-servers" value={scope} onChange={v=>{
          if(dirty){setErr("Save your changes before switching scope.");return;}
          if(!data)return;
          probeRevision.current++;
          setErr(null);setProbes({});setDrafts({});
          const next=v as "user"|"project";
          const selectedServers = data[next].servers ?? {};
          const problem = mcpFormProblem(selectedServers);
          setServers(selectedServers);
          setRaw(JSON.stringify(selectedServers, null, 2));
          if (problem) {
            setRawMode(true);
            setErr(mcpFormNotice(problem));
          }
          setScope(next);setOpenName(null);setNote(null);
        }}/>
        <span className="flex-1"/>
        <Btn onClick={refreshLive} disabled={liveBusy} title={tr("Refresh MCP status for the current Pi chat")}>
          {liveBusy ? tr("Checking…") : live === null ? tr("Status unavailable") : tr("Live status")}
        </Btn>
        <div className="ml-auto flex items-center gap-2">
          <Btn disabled={rawMode || !data}
            onClick={() => {
              const name = prompt("Server name (e.g. filesystem)");
              if (!name) return;
              if (!/^[A-Za-z0-9_-]+$/.test(name)) return setErr("Use letters, numbers, underscores or hyphens.");
              if (servers[name]) return setErr("A server with this name already exists. Choose a different name or edit the existing server.");
              mutate({ ...servers, [name]: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", cwd], enabled: true } });
              setOpenName(name);
            }}
          >
            {tr("Add server")}
          </Btn>
          <Btn onClick={() => {
            if (rawMode) {
              try {
                const parsed = JSON.parse(raw);
                const problem = mcpFormProblem(parsed);
                if (problem) throw Error(mcpFormNotice(problem));
                probeRevision.current++;
                setProbes({});
                setServers(parsed);
                setDrafts({});
                setErr(null);
              } catch (error) { setErr((error as Error).message); return; }
            }
            setRawMode(!rawMode);
          }}>{rawMode ? tr("Form") : "JSON"}</Btn>
          {dirty?<Btn tone="primary" onClick={save} disabled={!current?.version}>{tr("Save")}</Btn>:null}
        </div>
      </div>

      <Notice error={err} text={note || undefined} retry={!data ? () => void load(scope) : undefined}/>
      <Notice title={tr("Couldn’t read this configuration")} error={current?.error}/>

      <SkeletonReveal loading={!data && !err} skeleton={<McpSkeleton/>} label={tr("Loading MCP servers")}>
      {!data ? null : rawMode ? (
        <>
          <textarea
            value={raw}
            onChange={(e) => {
              setRaw(e.target.value);
              setDirty(true);
            }}
            rows={20}
            spellCheck={false}
            className="w-full resize-y rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 font-mono text-xs leading-relaxed text-fog-100 focus:border-ink-500 focus:outline-none"
          />
          <p className="text-xs text-fog-500">
            {tr("Raw")} <span className="font-mono">mcpServers</span> {tr("object. Servers appear as")} <span className="font-mono">{tr("mcp__name__tool")}</span> {tr("after a session restart.")}
          </p>
        </>
      ) : names.length === 0 ? (
        null
      ) : (
        <div className="settings-card-stack">
          {names.map((name) => {
            const s = servers[name];
            const pr = probes[name];
            const isHttp = !!s.url;
            const legacyExposure = s.exposure === LEGACY_MCP_EXPOSURE;
            const unknownExposure = typeof s.exposure === "string" && !legacyExposure && !MCP_EXPOSURE_OPTIONS.includes(s.exposure);
            const storedExposure = legacyExposure || unknownExposure;
            return (
              <div key={name} className="settings-card settings-card-flush overflow-hidden">
                <div className="flex items-center gap-2 px-4 py-3">
                  <button onClick={() => setOpenName(openName === name ? null : name)} className="min-w-0 flex-1 text-left">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 truncate text-[12.5px] text-fog-100" title={name}>{name}</span>
                      <span className="text-xs text-muted-foreground">{isHttp?"HTTP":"STDIO"}{s.enabled===false?tr(" · Off"):""}</span>
                    </div>
                    <div className="truncate font-mono text-xs text-fog-500">{isHttp ? s.url : `${s.command ?? ""} ${(s.args ?? []).join(" ")}`}</div>
                  </button>
                  <Btn onClick={() => probe(name)} disabled={pr === "running"}>
                    {pr === "running" ? tr("testing…") : tr("test")}
                  </Btn>
                  <Toggle value={s.enabled !== false} onChange={(v) => patch(name, { enabled: v })} />
                  <button
                    onClick={() => {
                      const next = { ...servers };
                      delete next[name];
                      mutate(next);
                    }}
                    className="grid size-7 shrink-0 place-items-center rounded-md text-fog-500 hover:bg-destructive/10 hover:text-rose-300"
                    title={tr("remove")}
                  >
                    <X className="size-3" />
                  </button>
                </div>

                {pr && pr !== "running" && (
                  <div className={`mx-4 mb-3 rounded-md border px-3 py-2 text-xs [overflow-wrap:anywhere] ${pr.ok ? "border-emerald-500/25 bg-emerald-500/5 text-emerald-200" : "border-rose-500/30 bg-rose-500/5 text-rose-200"}`}>
                    {pr.ok ? (
                      <>
                        <div className="flex flex-wrap items-center gap-2">
                          <span>{pr.tools?.length ?? 0} {tr("tools")}</span>
                          {typeof pr.resources === "number" && <span>· {pr.resources} {tr("resources")}</span>}
                          <span className="text-fog-500">· {pr.ms}{tr("ms")}</span>
                          {pr.serverInfo?.name && <span className="text-fog-500">· {pr.serverInfo.name} {pr.serverInfo.version}</span>}
                        </div>
                        {!!pr.tools?.length && (
                          <div className="mt-1 flex flex-wrap gap-1">
                            {pr.tools.slice(0, 40).map((t) => (
                              <span key={t.name} title={t.description} className="rounded bg-ink-800/70 px-1.5 py-0.5 font-mono text-xs text-fog-300">
                                {t.name}
                              </span>
                            ))}
                          </div>
                        )}
                      </>
                    ) : (
                      <span>{pr.error}</span>
                    )}
                  </div>
                )}

                {openName === name && (
                  <div className="space-y-2 border-t border-ink-800 px-3 py-2">
                    <Row label={tr("command")}>
                      <input value={s.command ?? ""} onChange={(e) => patch(name, { command: e.target.value })} className={inputCls} placeholder={tr("npx")} />
                    </Row>
                    <Row label={tr("Arguments · one per line")}>
                      <textarea rows={3} className={inputCls} value={drafts[name + ".args"] ?? (s.args ?? []).join("\n")}
                        onChange={event => updateList(name, "args", event.target.value)} />
                    </Row>
                    <Row label={tr("url")}>
                      <input value={s.url ?? ""} onChange={(e) => patch(name, { url: e.target.value || undefined })} className={inputCls} placeholder="https://host/mcp (leave empty for stdio)" />
                    </Row>
                    {(["env", "headers"] as const).map(field => (
                      <Row key={field} label={field}>
                        <textarea rows={2} className={inputCls}
                          placeholder={field === "env" ? tr("NAME=value") : tr("Name: value")}
                          value={drafts[name + "." + field] ?? Object.entries(s[field] ?? {}).map(([key, value]) =>
                            key + (field === "env" ? "=" : ": ") + value).join("\n")}
                          onChange={event => updateList(name, field, event.target.value)} />
                      </Row>
                    ))}
                    <Row label={tr("Timeout (seconds)")}>
                      <input
                        type="number"
                        value={s.timeout ?? ""}
                        onChange={(e) => patch(name, { timeout: e.target.value ? Number(e.target.value) : undefined })}
                        className="w-28 rounded-md border border-ink-700 bg-ink-950 px-2 py-1 font-mono text-xs text-fog-100 focus:outline-none"
                        min="0" step="any" placeholder="60"
                      />
                    </Row>
                    {s.timeout != null && s.timeout >= 1000 && <p className="text-sm text-muted-foreground">{tr("Check this timeout. Older imports may have used milliseconds.")}</p>}
                    <Row label={tr("exposure")}>
                      <select aria-label={tr("exposure")} className={inputCls}
                        value={storedExposure ? "stored" : s.exposure ?? ""}
                        onChange={(e) => patch(name, { exposure: e.target.value || undefined })}>
                        {storedExposure && <option value="stored" disabled>{legacyExposure
                          ? `${LEGACY_MCP_EXPOSURE} (${tr("legacy")})`
                          : `${tr("Unsupported exposure")}: ${s.exposure || tr("empty value")}`}</option>}
                        <option value="">{tr("Default")}</option>
                        {MCP_EXPOSURE_OPTIONS.map(exposure => <option key={exposure} value={exposure}>{exposure}</option>)}
                      </select>
                      {unknownExposure && <p className="text-sm text-muted-foreground">{tr("Pi may not load this server until you choose a supported exposure.")}</p>}
                    </Row>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      </SkeletonReveal>
      {!!current?.extra?.length && (
        <Group title={tr("Also loaded from project root")} hint={tr("read-only here")}>
          {current.extra.map((f) => (
            <div key={f.path} className="settings-card">
              <div className="font-mono text-xs text-fog-400">{f.path}</div>
              <div className="text-xs text-fog-500">{Object.keys(f.servers).join(", ") || tr("no servers")}{f.error ? " · " + f.error : ""}</div>
            </div>
          ))}
        </Group>
      )}

      {!!live && Object.keys(live).length > 0 && <Group title={tr("Live connections")}
        hint={tr("These actions use the current chat’s loaded servers. Restart the session after editing configuration.")}>
        {message && <p role="status" className="text-sm">{message}</p>}
        {Object.entries(live).map(([name, server]) => {
          const pending = operation?.name === name;
          const disabled = dirty || busy || liveBusy || !!operation || server.status === "disabled";
          return <div key={name} className="flex flex-wrap items-center gap-2 border-b border-border py-3 last:border-0">
            <div className="min-w-36 flex-1">
              <div className="break-all text-sm font-medium">{name}</div>
              <div className="break-words text-xs text-muted-foreground">{server.detail}</div>
            </div>
            {pending ? operation.action === "login" ? <>
              <span role="status" className="text-xs">{tr("Finish signing in in your browser.")}</span>
              <Btn onClick={() => void manage(name, "cancel")}>{tr("Cancel")}</Btn>
            </> : <span role="status" className="text-xs">{tr("Working…")}</span> :
            signOut === name ? <>
              <span className="text-xs">{tr("Remove this server’s saved OAuth login?")}</span>
              <Btn onClick={() => setSignOut("")}>{tr("Cancel")}</Btn>
              <Btn disabled={disabled} onClick={() => void manage(name, "logout")}>{tr("Sign out")}</Btn>
            </> : <>
              {server.status === "needs sign-in" && <Btn tone="primary" disabled={disabled} onClick={() => void manage(name, "login")}>{tr("Sign in")}</Btn>}
              {server.status !== "needs sign-in" && servers[name]?.url && <Btn disabled={disabled} onClick={() => setSignOut(name)}>{tr("Sign out")}</Btn>}
              <Btn disabled={disabled} onClick={() => void manage(name, "reconnect")}>{tr("Reconnect")}</Btn>
            </>}
          </div>;
        })}
      </Group>}

      <McpDiscoveryPanel key={`${configCwd}:${scope}`} cwd={cwd} scope={scope} dirty={dirty}
        busy={busy} nativeNames={new Set(Object.keys(live ?? {}))} onImport={importSelected} />

      <div className="flex items-center gap-2 text-xs text-fog-500">
        <span>{tr("Changes apply to new sessions.")}</span>
        <Btn onClick={onRestart}>{tr("Restart session")}</Btn>
      </div>
    </fieldset>
  );
}

const inputCls = "w-full rounded-md border border-ink-700 bg-ink-950 px-2 py-1 font-mono text-xs text-fog-100 focus:outline-none";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-2">
      <span className="w-16 shrink-0 pt-1 font-mono text-xs text-fog-500">{localMessage(label)}</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}
