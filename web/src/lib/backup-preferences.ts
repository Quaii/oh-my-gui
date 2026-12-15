import { useEffect } from "react";
import { post } from "./api";

export const keys = ["ompfe.theme","ompfe.custom-appearance","ompfe.shortcuts","omg.language","ompfe.sessionmeta","ompfe.hidden-chat-models","ompfe.worker-profiles","ompfe.archiveDays","ompfe.terminal-appearance","ompfe.workflows.v1"];
export function backupPreferences() {
  return Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)]));
}

// Only the window that created the schedule should update its settings snapshot.
export function useBackupPreferences() {
  useEffect(() => {
    let timer: number | undefined;
    function sync() {
      window.clearInterval(timer);
      const scheduleId = sessionStorage.getItem("ompfe.backup-schedule");
      if (!scheduleId) return;
      let sent = "";
      const refresh = async () => {
        try {
          const preferences = backupPreferences();
          const contents = JSON.stringify(preferences);
          if (sent === contents) return;
          const { updated } = await post<{ updated: boolean }>("/api/backups", { action: "preferences", scheduleId, preferences });
          if (sessionStorage.getItem("ompfe.backup-schedule") !== scheduleId) return;
          if (!updated) {
            sessionStorage.removeItem("ompfe.backup-schedule");
            window.clearInterval(timer);
          } else sent = contents;
        } catch { /* Retry later and retain the last complete snapshot. */ }
      };
      timer = window.setInterval(refresh, 60000);
      void refresh();
    }
    try { sync(); } catch { return; }
    window.addEventListener("omp:backup-schedule", sync);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("omp:backup-schedule", sync);
    };
  }, []);
}
