import {tr} from "@/lib/language";
import { Notice, Empty } from "@/components/ui/feedback";
import { useEffect, useState } from "react";
import { get } from "../lib/api";
import { Button } from "./ui/button";
import { Folder, ArrowUp, House, LoaderCircle } from "./NavigationIcons";

type FolderListing = {
  path: string;
  parent: string;
  home: string;
  folders: { name: string; path: string }[];
};
export function FolderBrowser({
  initial,
  onChoose,
  onCancel,
}: {
  initial: string;
  onChoose: (path: string) => void;
  onCancel: () => void;
}) {
  const [revision, retry] = useState(0);
  const [path, setPath] = useState(initial),
    [data, setData] = useState<FolderListing | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    get<FolderListing>("/api/project-folders?path=" + encodeURIComponent(path))
      .then((value) => {
        if (active) setData(value);
      })
      .catch((error) => {
        if (active) setError(error.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [path, revision]);
  return (
    <section
      aria-label={tr("Choose project folder")}
      className="rounded-lg border bg-background/30 p-3"
    >
      <div className="mb-3 flex items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={loading || !data || data.parent === data.path}
          aria-label={tr("Parent folder")}
          onClick={() => setPath(data!.parent)}
        >
          <ArrowUp className="size-4" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={tr("Home folder")}
          onClick={() => setPath("")}
        >
          <House className="size-4" />
        </Button>
        <span
          className="min-w-0 truncate text-xs text-muted-foreground"
          title={data?.path}
        >
          {loading ? tr("Loading folders…") : data?.path}
        </span>
      </div>
      <Notice title={tr("Couldn’t open this folder")} error={error} retry={()=>retry(n=>n+1)}/>
      <div className="max-h-48 overflow-y-auto" aria-busy={loading}>
        {loading ? (
          <LoaderCircle className="m-3 size-4 animate-spin motion-reduce:animate-none" />
        ) : (
          !error &&
          data?.folders.map((folder) => (
            <button
              type="button"
              key={folder.path}
              className="flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-sm hover:bg-sidebar-accent focus-visible:outline-ring"
              onClick={() => setPath(folder.path)}
            >
              <Folder className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate">{folder.name}</span>
            </button>
          ))
        )}
        {!loading && !error && !data?.folders.length && (
          <Empty compact title={tr("No subfolders")}>{tr("Select this folder or go up a level.")}</Empty>
        )}
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          {tr("Cancel")}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={loading || !!error || !data}
          onClick={() => data && onChoose(data.path)}
        >
          {tr("Select this folder")}
        </Button>
      </div>
    </section>
  );
}
