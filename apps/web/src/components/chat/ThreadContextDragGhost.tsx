import { MessagesSquareIcon } from "lucide-react";
import { createPortal } from "react-dom";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";

import { useDropLine, useThreadContextDragGhost } from "./threadContextDrag";

export function ThreadContextDragGhost() {
  const ghost = useThreadContextDragGhost();
  const line = useDropLine();
  if (ghost === null && line === null) return null;
  return createPortal(
    <>
      {line ? (
        <div
          aria-hidden="true"
          data-testid="sidebar-drop-line"
          className="pointer-events-none fixed left-0 top-0 z-[99] h-0.5 rounded-full bg-primary"
          style={{
            width: line.width,
            transform: `translate(${line.left}px, ${line.top - 1}px)`,
          }}
        />
      ) : null}
      {ghost ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed left-0 top-0 z-[100] flex max-w-72 flex-col rounded-lg border bg-popover px-3 py-2 text-sm shadow-lg"
          style={{ transform: `translate(${ghost.x + 12}px, ${ghost.y + 12}px)` }}
        >
          <span className="flex items-center gap-2">
            <MessagesSquareIcon className="size-4 shrink-0 text-secondary-label" />
            <span className="truncate" dir={textDirection(ghost.title)}>
              {ghost.title}
            </span>
            {ghost.count > 1 ? (
              <span className="shrink-0 rounded-full bg-muted px-1.5 text-xs text-secondary-label">
                +{ghost.count - 1}
              </span>
            ) : null}
          </span>
          {ghost.action ? (
            <span
              data-testid="sidebar-drop-action"
              className={cn(
                "text-xs",
                ghost.action.blocked ? "text-destructive-foreground" : "text-primary",
              )}
            >
              {ghost.action.label}
            </span>
          ) : null}
        </div>
      ) : null}
    </>,
    document.body,
  );
}
