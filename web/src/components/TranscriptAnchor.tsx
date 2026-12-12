import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

// Keep a lightweight anchor for every turn so the timeline can jump to an
// unmounted row. Only render Markdown, tool output and controls near the view.
const visibility = new WeakMap<Element, (visible: boolean) => void>();
let observer: IntersectionObserver | undefined;

export function TranscriptAnchor({ id, className, estimate, pinned, render }: {
  id: string;
  className: string;
  estimate: number;
  pinned: boolean;
  render: () => ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const height = useRef(estimate);
  const [near, setNear] = useState(false);
  const mounted = pinned || near;
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || pinned) return;
    if (typeof IntersectionObserver === "undefined") {
      setNear(true);
      return;
    }
    observer ??= new IntersectionObserver(records => {
      for (const record of records) visibility.get(record.target)?.(record.isIntersecting);
    }, { rootMargin: "900px 0px" });
    visibility.set(node, visible => {
      if (!visible && (node.contains(document.activeElement) || node.querySelector("textarea, [aria-expanded=true]") ||
        window.getSelection()?.containsNode(node, true))) return;
      setNear(visible);
    });
    observer.observe(node);
    return () => {
      visibility.delete(node);
      observer?.unobserve(node);
    };
  }, [pinned]);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !mounted) return;
    const size = new ResizeObserver(([entry]) => {
      if (entry.contentRect.height > 0) height.current = entry.contentRect.height;
    });
    size.observe(node);
    return () => size.disconnect();
  }, [mounted]);

  return <div id={id} ref={ref} className={className} style={mounted ? undefined : { height: height.current }}>
    {mounted && render()}
  </div>;
}

