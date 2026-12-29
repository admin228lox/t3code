import type { ProjectSidebarDropPoint } from "@t3tools/client-runtime/state/project-sidebar";

import type { DropLine } from "../chat/threadContextDrag";

const FOLDER_PREFIX = "folder:";
const EDGE_ZONE = 34;
const EDGE_STEP = 7;

type Point = { readonly x: number; readonly y: number };
export type ProjectTreeArea = ProjectSidebarDropPoint["area"];

export function projectTreeAreaKey(area: ProjectTreeArea): string {
  return area.kind === "folder" ? `${FOLDER_PREFIX}${area.projectKey}` : area.kind;
}

function parseArea(value: string): ProjectTreeArea | null {
  if (value.startsWith(FOLDER_PREFIX)) {
    return { kind: "folder", projectKey: value.slice(FOLDER_PREFIX.length) };
  }
  return value === "pinned" || value === "loose" || value === "archive" ? { kind: value } : null;
}

/** The section, folder and thread row under the pointer, with the elements that show the drop. */
export function readProjectTreeTarget(point: Point): {
  readonly point: ProjectSidebarDropPoint;
  readonly row: HTMLElement;
  /** The folder's or section's own row, which lights up for a drop that has no exact place. */
  readonly header: HTMLElement | null;
} | null {
  const row = document.elementFromPoint(point.x, point.y)?.closest<HTMLElement>("[data-tree-area]");
  const value = row?.dataset.treeArea;
  const area = value === undefined ? null : parseArea(value);
  if (!row || value === undefined || area === null) return null;
  const bounds = row.getBoundingClientRect();
  return {
    point: {
      area,
      threadKey: row.dataset.threadItem ?? null,
      lowerHalf: point.y > bounds.top + bounds.height / 2,
    },
    row,
    header: document.querySelector<HTMLElement>(`[data-tree-header="${CSS.escape(value)}"]`),
  };
}

export function dropLineAt(row: HTMLElement, below: boolean): DropLine {
  const bounds = row.getBoundingClientRect();
  return {
    left: bounds.left + 6,
    top: below ? bounds.bottom : bounds.top,
    width: bounds.width - 12,
  };
}

/** Scrolls the list while a drag rests near its top or bottom edge. */
export function createEdgeScroller() {
  let frame = 0;
  let point: Point | null = null;
  let viewport: HTMLElement | null = null;
  let onScroll: ((point: Point) => void) | null = null;
  const tick = () => {
    frame = 0;
    if (!point || !viewport) return;
    const bounds = viewport.getBoundingClientRect();
    const step =
      point.x < bounds.left || point.x > bounds.right
        ? 0
        : point.y < bounds.top + EDGE_ZONE
          ? -EDGE_STEP
          : point.y > bounds.bottom - EDGE_ZONE && point.y < bounds.bottom
            ? EDGE_STEP
            : 0;
    if (step === 0) return;
    const before = viewport.scrollTop;
    viewport.scrollTop += step;
    if (viewport.scrollTop === before) return;
    onScroll?.(point);
    if (frame === 0) frame = requestAnimationFrame(tick);
  };
  return {
    move(next: Point, list: HTMLElement | null, scrolled: (point: Point) => void) {
      point = next;
      onScroll = scrolled;
      viewport = list?.closest<HTMLElement>('[data-slot="scroll-area-viewport"]') ?? null;
      if (frame === 0) frame = requestAnimationFrame(tick);
    },
    stop() {
      if (frame !== 0) cancelAnimationFrame(frame);
      frame = 0;
      point = null;
    },
  };
}
