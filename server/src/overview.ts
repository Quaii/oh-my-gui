import type { SessionSummary } from "./sessions.ts";

/**
 * "Continue work" for Pi: sessions with a live run in progress. Pi has no
 * native todo/goal tool, so unfinished-task lists are not invented here;
 * packages such as pi-subagents surface their own progress in the transcript.
 */
export async function overviewWork(sessions: SessionSummary[], live: { state: any }[]) {
  const results = sessions.map(session => {
    const state = live.find(l => l.state?.sessionFile === session.path)?.state;
    const running = state?.isSettled === false || !!state?.isStreaming || state?.backgroundJobs > 0;
    if (!running) return null;
    return { session, title: session.name || session.preview || "", running };
  });
  return results.filter(Boolean).sort((a, b) => b!.session.updatedAt.localeCompare(a!.session.updatedAt));
}
