import { Terminal, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { api } from "@/lib/api";
import { tr } from "@/lib/language";
import type { TerminalInfo, TerminalRequest, TerminalSnapshot } from "../../../shared/terminal";

export type Session = { chatKey: string; sessionId: string };

export function requestTerminal({ chatKey, sessionId }: Session, request: Omit<TerminalRequest, "key" | "sessionId">, signal?: AbortSignal) {
  return api<TerminalSnapshot>("/api/terminal", {
    method: "POST", body: JSON.stringify({ key: chatKey, sessionId, ...request }), signal,
  });
}

function colors(host: HTMLElement): ITheme {
  const { color, borderTopColor } = getComputedStyle(host);
  const dark = document.documentElement.classList.contains("dark");
  return {
    foreground: color, background: "#00000000", cursor: borderTopColor,
    cursorAccent: dark ? "#171717" : "#fafafa",
    selectionBackground: dark ? "#b6c8ef59" : "#496fbb50",
    ...(dark ? {} : {
      black: "#282828", red: "#af3434", green: "#207347", yellow: "#855100",
      blue: "#245dc1", magenta: "#8f40ac", cyan: "#156776", white: "#505050",
      brightBlack: "#656565", brightRed: "#c33838", brightGreen: "#28815b", brightYellow: "#a36500",
      brightBlue: "#2463dc", brightMagenta: "#9b3fbf", brightCyan: "#007e90", brightWhite: "#333333",
    }),
  };
}

type Callbacks = {
  onSelection: (selected: boolean) => void;
  onSnapshot: (snapshot: TerminalSnapshot) => void;
  onError: (message: string) => void;
  onBell: () => void;
  onFind: () => void;
  onCopy: (text: string) => void;
};

// Keep xterm's parser, PTY offsets and input buffers out of React's render path.
export function connectTerminal(host: HTMLElement, session: Session, info: TerminalInfo, callbacks: Callbacks) {
  const term = new Terminal({
    cols: info.cols, rows: info.rows, scrollback: 5000,
    cursorBlink: true, cursorStyle: "bar", cursorWidth: 2,
    fontSize: 13, fontFamily: getComputedStyle(host).fontFamily, lineHeight: 1.18,
    allowTransparency: true, theme: colors(host), disableStdin: true,
    // PTY output must not navigate the application via an OSC 8 hyperlink.
    linkHandler: { activate() {} },
  });
  const fit = new FitAddon();
  const search = new SearchAddon();
  term.loadAddon(fit);
  term.loadAddon(search);
  term.open(host);

  const controller = new AbortController();
  const { signal } = controller;
  const { id } = info;
  let exited = info.ended !== undefined;
  let failed = false;
  let reading = false;
  let readTimeouts = 0;
  let writing = false;
  let offset = 0;
  let initialized = false;
  let bell = false;
  let lastBell = -Infinity;
  let family = "";
  term.onBell(() => {
    if (!initialized || !bell || performance.now() - lastBell < 1500) return;
    lastBell = performance.now();
    callbacks.onBell();
  });
  let idle = 0;
  let input = "";
  let readTimer = 0;
  let sizeTimer = 0;
  let resizeFrame = 0;
  let width = info.cols;
  let height = info.rows;

  function fail(error: unknown) {
    if (signal.aborted || failed) return;
    failed = true;
    term.options.disableStdin = true;
    input = "";
    callbacks.onError(error instanceof Error ? error.message : tr("Terminal disconnected."));
  }

  function scheduleRead(delay: number) {
    window.clearTimeout(readTimer);
    if (!signal.aborted && !failed && !document.hidden) readTimer = window.setTimeout(read, delay);
  }

  async function read() {
    if (reading || signal.aborted || failed || document.hidden) return;
    reading = true;
    const readDeadline = AbortSignal.timeout(8000);
    try {
      const result = await requestTerminal(session, { action: "read", id, offset }, AbortSignal.any([signal, readDeadline]));
      if (signal.aborted) return;
      readTimeouts = 0;
      const current = result.terminals.find(tab => tab.id === id);
      callbacks.onSnapshot(result);
      if (!current) return;
      exited = current.ended !== undefined;
      if (result.reset) {
        term.reset();
        term.writeln(tr("Earlier terminal output was truncated."));
      }
      // Finish replaying historical escape sequences before enabling keyboard input.
      if (result.output) await new Promise<void>(resolve => term.write(result.output!, resolve));
      if (signal.aborted || failed) return;
      initialized = true;
      offset = result.offset ?? offset;
      term.options.disableStdin = exited;
      idle = result.output ? 0 : Math.min(idle + 1, 8);
      if (!exited) scheduleRead(30 + idle * 65);
    } catch (error) {
      if (signal.aborted || failed) return;
      if (!readDeadline.aborted) return fail(error);
      // Reads are offset-based. Retry only reads and pause input until output catches up.
      term.options.disableStdin = true;
      if (++readTimeouts <= 2) scheduleRead(300 * readTimeouts);
      else fail(new Error(tr("Terminal disconnected.")));
    } finally {
      reading = false;
    }
  }

  // Serialise writes so paste sequences and fast keystrokes can't overtake each other.
  // Never replay an input after a network error, since it may already have executed.
  async function flush() {
    if (writing || exited || failed || signal.aborted) return;
    writing = true;
    try {
      while (input && !signal.aborted && !failed && !exited) {
        let end = Math.min(input.length, 32_768);
        if (end < input.length && /[\uD800-\uDBFF]/.test(input[end - 1])) end--;
        const data = input.slice(0, end);
        input = input.slice(end);
        await requestTerminal(session, { action: "input", id, data }, signal);
        idle = 0;
        scheduleRead(0);
      }
    } catch (error) {
      fail(error);
    } finally {
      writing = false;
    }
  }
  term.onData(data => {
    if (term.options.disableStdin || signal.aborted) return;
    input += data;
    void flush();
  });
  term.onSelectionChange(() => callbacks.onSelection(term.hasSelection()));
  term.attachCustomKeyEventHandler(event => {
    if (event.type !== "keydown" || !(event.ctrlKey || event.metaKey) || event.altKey) return true;
    if (event.key.toLowerCase() === "f") {
      event.preventDefault();
      callbacks.onFind();
      return false;
    }
    if (event.key.toLowerCase() === "c" && term.hasSelection()) {
      event.preventDefault();
      callbacks.onCopy(term.getSelection());
      return false;
    }
    return true;
  });

  function resize() {
    if (signal.aborted || !host.clientHeight || !host.clientWidth) return;
    fit.fit();
    window.clearTimeout(sizeTimer);
    sizeTimer = window.setTimeout(() => {
      if (failed || exited || signal.aborted || (width === term.cols && height === term.rows)) return;
      width = term.cols;
      height = term.rows;
      void requestTerminal(session, { action: "resize", id, cols: width, rows: height }, signal).catch(fail);
    }, 90);
  }
  const sizes = new ResizeObserver(() => {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(resize);
  });
  sizes.observe(host);
  const appearance = new MutationObserver(() => {
    term.options.theme = colors(host);
    term.options.fontFamily = family || getComputedStyle(host).fontFamily;
    resize();
  });
  appearance.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
  document.addEventListener("visibilitychange", () => { if (!exited || !offset) scheduleRead(0); }, { signal });
  void document.fonts.ready.then(resize);
  resize();
  scheduleRead(0);

  return {
    term, search,
    setAppearance(options: TerminalAppearance) {
      const { bell: notify, family: font, ...rest } = options;
      bell = notify;
      family = font ? '"' + font + '", monospace' : "";
      term.options = { ...rest, fontFamily: family || getComputedStyle(host).fontFamily };
      resize();
    },
    dispose() {
      controller.abort();
      sizes.disconnect();
      appearance.disconnect();
      cancelAnimationFrame(resizeFrame);
      window.clearTimeout(sizeTimer);
      window.clearTimeout(readTimer);
      term.dispose();
    },
  };
}

export type TerminalAppearance = {
  family: string;
  bell: boolean;
  fontSize: number;
  cursorStyle: "bar" | "block" | "underline";
  cursorBlink: boolean;
};
