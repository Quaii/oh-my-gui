import { createContext, useContext, type ReactElement, type ReactNode, type RefObject } from "react";
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "./ui/popover";
import { promptSurface } from "./ui/prompt-box";

export const ComposerAnchor = createContext<RefObject<HTMLDivElement | null> | undefined>(undefined);

/** Suggestions reuse the draft anchor but keep text entry and keyboard focus in the textarea. */
export function ComposerSuggestionMenu({ title, children, close }: {
  title: string; children: ReactNode; close: () => void;
}) {
  const anchor = useContext(ComposerAnchor);
  return <Popover open onOpenChange={open => { if (!open) close(); }}>
    <PopoverAnchor virtualRef={anchor} />
    <PopoverContent side="top" align="start" sideOffset={8} aria-label={title}
      className={promptSurface + " composer-menu composer-suggestions"}
      onOpenAutoFocus={event => event.preventDefault()} onCloseAutoFocus={event => event.preventDefault()}
      onInteractOutside={event => {
        if (event.target instanceof Node && anchor?.current?.contains(event.target)) event.preventDefault();
      }}
      onMouseDown={event => event.preventDefault()}>
      {children}
    </PopoverContent>
  </Popover>;
}

/** Position toolbar menus against the whole draft, including a wrapped toolbar. */
export function ComposerMenu({ trigger, title, children, open, onOpenChange, align = "start", className = "" }: {
  trigger: ReactElement;
  title: string;
  children: ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  align?: "start" | "end";
  className?: string;
}) {
  const anchor = useContext(ComposerAnchor);
  return <Popover open={open} onOpenChange={onOpenChange}>
    {anchor && <PopoverAnchor virtualRef={anchor} />}
    <PopoverTrigger asChild>{trigger}</PopoverTrigger>
    <PopoverContent side="top" align={align} sideOffset={8} aria-label={title}
      className={promptSurface + " composer-menu p-2 " + className}>
      {children}
    </PopoverContent>
  </Popover>;
}
