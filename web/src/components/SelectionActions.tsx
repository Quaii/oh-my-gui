import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { TextQuote } from "lucide-react";
import { tr } from "@/lib/language";
import { Button } from "./ui/button";

const excluded = "input, textarea, select, [contenteditable=true], [role=textbox], .monaco-editor, .cm-editor";

function selectedRange(container: HTMLDivElement | null) {
  const selection = window.getSelection();
  if (!container || !selection || selection.rangeCount !== 1 || selection.isCollapsed ||
      !container.contains(selection.anchorNode) || !container.contains(selection.focusNode)) return;
  const range = selection.getRangeAt(0);
  for (const node of [range.startContainer, range.endContainer]) {
    const target = node instanceof Element ? node : node.parentElement;
    if (target?.closest(excluded)) return;
  }
  return range;
}

type Props = { chatKey: string | null; container: RefObject<HTMLDivElement | null> };

export function SelectionActions({ chatKey, container }: Props) {
  const [position, setPosition] = useState<{ key: string; top: number; left: number } | null>(null);
  const action = useRef<HTMLButtonElement>(null);

  function attach() {
    if (!chatKey || !selectedRange(container.current)) return;
    const selection = window.getSelection();
    const text = selection?.toString().trim();
    if (!text) return;
    const event = new CustomEvent("omp:composer-context", {
      cancelable: true, detail: { chatKey, label: tr("Chat selection"), text },
    });
    if (!window.dispatchEvent(event)) {
      selection?.removeAllRanges();
      setPosition(null);
    }
  }

  useEffect(() => {
    setPosition(null);
    if (!chatKey) return;
    let frame = 0;
    let dragging = false;
    function hide() {
      cancelAnimationFrame(frame);
      setPosition(null);
    }
    function update() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const root = container.current;
        const range = selectedRange(root);
        const bounds = root?.closest(".transcript-scroll")?.getBoundingClientRect();
        if (!range || !bounds || dragging || !window.getSelection()?.toString().trim()) return hide();
        const rect = range.getBoundingClientRect();
        if (!rect.height || rect.bottom < bounds.top || rect.top > bounds.bottom) return hide();
        const left = Math.max(108, Math.min(window.innerWidth - 108, rect.left + rect.width / 2));
        const top = rect.top >= bounds.top + 44 ? rect.top - 42 : Math.min(rect.bottom + 6, bounds.bottom - 42);
        setPosition({ key: chatKey!, top, left });
      });
    }
    function down(event: PointerEvent) {
      if (action.current?.contains(event.target as Node)) return;
      dragging = true;
      hide();
    }
    function up() {
      if (!dragging) return;
      dragging = false;
      if (selectedRange(container.current)) update();
    }
    function focus(event: FocusEvent) {
      if (event.target !== action.current && event.target instanceof Element && event.target.closest(excluded)) hide();
    }
    document.addEventListener("selectionchange", update);
    document.addEventListener("pointerdown", down);
    document.addEventListener("pointerup", up);
    document.addEventListener("pointercancel", up);
    document.addEventListener("focusin", focus);
    window.addEventListener("blur", hide);
    window.addEventListener("resize", hide);
    window.addEventListener("scroll", hide, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("selectionchange", update);
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("pointerup", up);
      document.removeEventListener("pointercancel", up);
      document.removeEventListener("focusin", focus);
      window.removeEventListener("blur", hide);
      window.removeEventListener("resize", hide);
      window.removeEventListener("scroll", hide, true);
    };
  }, [chatKey, container]);

  useEffect(() => {
    if (!position || position.key !== chatKey) return;
    function keydown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || (event.target instanceof Element && event.target.closest(excluded))) return;
      if (event.key === "Escape") setPosition(null);
      if (event.altKey && event.key === "Enter") {
        event.preventDefault();
        attach();
      }
    }
    document.addEventListener("keydown", keydown);
    return () => document.removeEventListener("keydown", keydown);
  }, [position, chatKey, container]);

  if (!position || position.key !== chatKey) return null;
  return createPortal(
    <div className="composer-menus fixed z-40 -translate-x-1/2 rounded-xl bg-popover shadow-lg"
      style={{ top: position.top, left: position.left }}>
      <Button ref={action} type="button" variant="ghost" size="sm" className="h-9 max-w-52 rounded-xl"
        aria-keyshortcuts="Alt+Enter" title={tr("Add to composer") + " (Alt+Enter)"}
        onMouseDown={event => event.preventDefault()} onClick={attach}>
        <TextQuote className="size-4" />{tr("Add to composer")}
      </Button>
    </div>,
    document.body,
  );
}
