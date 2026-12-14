type Bridge = { cwd: string; state: any };
type Session = { path: string; cwd: string; name?: string; preview?: string };
export function desktopTrayData(
  sessions: Session[],
  bridges: Map<string, Bridge>,
) {
  const title = (value: string) =>
    value.replace(/[\r\n\t]/g, " ").slice(0, 100);
  const running = [...bridges]
    .filter(([, bridge]) => bridge.state?.waitingForInput || bridge.state?.isSettled === false || bridge.state?.isStreaming || bridge.state?.backgroundJobs > 0)
    .map(([key, bridge]) => ({
      key,
      path: bridge.state?.sessionFile,
      waiting: !!bridge.state?.waitingForInput,
      waitingKind: bridge.state?.waitingKind,
      cwd: bridge.cwd,
      name: title(bridge.state?.sessionName ||
        (bridge.state?.sessionFile && sessions.find(session => session.path === bridge.state.sessionFile)?.name) ||
        "Active chat"),
    }));
  running.sort((a, b) => Number(b.waiting) - Number(a.waiting));
  const open = new Set(running.map(row => row.path).filter(Boolean));
  const recent = [];
  for (const session of sessions) {
    if (open.has(session.path)) continue;
    recent.push({
      key: [...bridges].find(([, bridge]) => bridge.state?.sessionFile === session.path)?.[0],
      path: session.path,
      cwd: session.cwd,
      name: title(session.name || session.preview || "Untitled chat"),
    });
    if (recent.length === 3) break;
  }
  return { recent, running };
}
