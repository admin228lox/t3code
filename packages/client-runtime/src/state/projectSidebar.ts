import type { ProjectId } from "@t3tools/contracts/baseSchemas";

import type { EnvironmentThreadShell } from "./models.ts";
import { sortWorkingThreadsBySend } from "./threadInbox.ts";
import { PROJECT_FOLDER_PREVIEW_COUNT } from "./threadList.ts";

export type ProjectSidebarSection = "pinned" | "projects" | "loose";

interface ProjectSidebarGroup {
  readonly projectKey: string;
  readonly isScratch?: boolean | undefined;
  readonly memberProjects: ReadonlyArray<{
    readonly environmentId: string;
    readonly id: ProjectId;
    readonly archivedAt?: string | null | undefined;
  }>;
}

export interface ProjectSidebarFolder<TGroup> {
  readonly group: TGroup;
  readonly collapsed: boolean;
  /** Every thread of the project, pinned ones first. */
  readonly allThreads: readonly EnvironmentThreadShell[];
  readonly pinnedCount: number;
  /** The rows on screen: a closed folder keeps the open thread only. */
  readonly threads: readonly EnvironmentThreadShell[];
  readonly hiddenThreads: readonly EnvironmentThreadShell[];
  readonly canShowLess: boolean;
}

export interface ProjectSidebarTree<TGroup> {
  readonly pinned: readonly EnvironmentThreadShell[];
  readonly folders: readonly ProjectSidebarFolder<TGroup>[];
  readonly loose: readonly EnvironmentThreadShell[];
}

function projectSidebarThreadKey(
  thread: Pick<EnvironmentThreadShell, "environmentId" | "id">,
): string {
  return `${thread.environmentId}:${thread.id}`;
}

/** Sorts threads into project folders and the section for threads without a project. */
export function buildProjectSidebarTree<TGroup extends ProjectSidebarGroup>(input: {
  readonly groups: readonly TGroup[];
  readonly pinned: readonly EnvironmentThreadShell[];
  readonly threads: readonly EnvironmentThreadShell[];
  /** Threads pinned inside their own project, in the order the user gave them. */
  readonly projectPinnedKeys: readonly string[];
  readonly isCollapsed: (group: TGroup) => boolean;
  readonly showsAll: (group: TGroup) => boolean;
  readonly keepEmpty: (group: TGroup) => boolean;
  readonly routeThreadKey: string | null;
}): ProjectSidebarTree<TGroup> {
  const threadsByGroup = new Map(
    input.groups.map((group) => [group, [] as EnvironmentThreadShell[]]),
  );
  const groupByProject = new Map(
    input.groups.flatMap((group) =>
      group.memberProjects.map((member) => [`${member.environmentId}:${member.id}`, group]),
    ),
  );
  for (const thread of sortWorkingThreadsBySend(input.threads)) {
    const group = groupByProject.get(`${thread.environmentId}:${thread.projectId}`);
    if (group) threadsByGroup.get(group)?.push(thread);
  }
  const pinnedPlace = new Map(input.projectPinnedKeys.map((key, index) => [key, index]));
  const folders: ProjectSidebarFolder<TGroup>[] = [];
  const loose: EnvironmentThreadShell[] = [];
  for (const [group, threads] of threadsByGroup) {
    if (group.isScratch) {
      loose.push(...threads);
      continue;
    }
    if (threads.length === 0 && !input.keepEmpty(group)) continue;
    const placeOf = (thread: EnvironmentThreadShell) =>
      pinnedPlace.get(projectSidebarThreadKey(thread));
    const pinned = threads
      .filter((thread) => placeOf(thread) !== undefined)
      .sort((left, right) => placeOf(left)! - placeOf(right)!);
    const allThreads = [...pinned, ...threads.filter((thread) => placeOf(thread) === undefined)];
    const collapsed = input.isCollapsed(group);
    const showAll = !collapsed && input.showsAll(group);
    const previewCount = collapsed ? 0 : pinned.length + PROJECT_FOLDER_PREVIEW_COUNT;
    const isPreviewed = (thread: EnvironmentThreadShell, index: number) =>
      index < previewCount || projectSidebarThreadKey(thread) === input.routeThreadKey;
    const previewed = allThreads.filter(isPreviewed);
    folders.push({
      group,
      collapsed,
      allThreads,
      pinnedCount: pinned.length,
      threads: showAll ? allThreads : previewed,
      hiddenThreads: showAll
        ? []
        : allThreads.filter((thread, index) => !isPreviewed(thread, index)),
      canShowLess: showAll && previewed.length < allThreads.length,
    });
  }
  return { pinned: input.pinned, folders, loose: sortWorkingThreadsBySend(loose) };
}

/** Where the pointer is: a section or folder, and the thread row under it, if any. */
export interface ProjectSidebarDropPoint {
  readonly area:
    | { readonly kind: "pinned" | "loose" | "archive" }
    | { readonly kind: "folder"; readonly projectKey: string };
  readonly threadKey: string | null;
  readonly lowerHalf: boolean;
}

export type ProjectSidebarMove =
  | { readonly type: "project"; readonly projectId: ProjectId }
  | { readonly type: "scratch" };

export type ProjectSidebarDrop =
  | { readonly kind: "archive" }
  /** `before` is the thread the dropped one goes in front of; null puts it last. */
  | { readonly kind: "pin"; readonly before: string | null }
  | {
      readonly kind: "pin-in-project";
      readonly projectKey: string;
      readonly before: string | null;
      readonly move: ProjectSidebarMove | null;
    }
  | {
      readonly kind: "place";
      readonly projectKey: string | null;
      readonly move: ProjectSidebarMove | null;
    }
  /** The thread is already where the drop would put it. */
  | { readonly kind: "stay" }
  | { readonly kind: "blocked"; readonly reason: "running" | "other-environment" | "unsupported" };

function insertionPoint(
  keys: readonly string[],
  point: ProjectSidebarDropPoint,
  draggedKey: string,
): { readonly index: number; readonly before: string | null } {
  const over = point.threadKey === null ? -1 : keys.indexOf(point.threadKey);
  const index = over < 0 ? 0 : over + (point.lowerHalf ? 1 : 0);
  return { index, before: keys.slice(index).find((key) => key !== draggedKey) ?? null };
}

function keepsPlace(keys: readonly string[], draggedKey: string, before: string | null) {
  const place = keys.indexOf(draggedKey);
  return place >= 0 && (keys[place + 1] ?? null) === before;
}

/** What releasing a dragged thread at `point` does. */
export function resolveProjectSidebarDrop(input: {
  readonly tree: ProjectSidebarTree<ProjectSidebarGroup>;
  readonly thread: Pick<EnvironmentThreadShell, "environmentId" | "id" | "projectId">;
  readonly point: ProjectSidebarDropPoint;
  readonly projectPinnedKeys: readonly string[];
  /** The project folder the thread belongs to; null for a thread without a project. */
  readonly homeProjectKey: string | null;
  readonly isRunning: boolean;
  readonly canMove: boolean;
}): ProjectSidebarDrop {
  const { tree, thread, point, homeProjectKey } = input;
  const draggedKey = projectSidebarThreadKey(thread);
  const pinnedKeys = tree.pinned.map(projectSidebarThreadKey);
  const isPinned = pinnedKeys.includes(draggedKey);
  if (point.area.kind === "archive") {
    return input.isRunning ? { kind: "blocked", reason: "running" } : { kind: "archive" };
  }
  if (point.threadKey === draggedKey) return { kind: "stay" };
  if (point.area.kind === "pinned") {
    const { before } = insertionPoint(pinnedKeys, point, draggedKey);
    return keepsPlace(pinnedKeys, draggedKey, before) ? { kind: "stay" } : { kind: "pin", before };
  }
  const blocked = input.isRunning
    ? ({ kind: "blocked", reason: "running" } as const)
    : input.canMove
      ? null
      : ({ kind: "blocked", reason: "unsupported" } as const);
  if (point.area.kind === "loose") {
    if (homeProjectKey === null) {
      return isPinned ? { kind: "place", projectKey: null, move: null } : { kind: "stay" };
    }
    return blocked ?? { kind: "place", projectKey: null, move: { type: "scratch" } };
  }
  if (point.area.kind !== "folder") return { kind: "stay" };
  const { projectKey } = point.area;
  const folder = tree.folders.find((candidate) => candidate.group.projectKey === projectKey);
  if (!folder) return { kind: "stay" };
  let move: ProjectSidebarMove | null = null;
  if (homeProjectKey !== projectKey) {
    if (blocked) return blocked;
    const target = folder.group.memberProjects.find(
      (member) => member.environmentId === thread.environmentId && !member.archivedAt,
    );
    if (!target) return { kind: "blocked", reason: "other-environment" };
    move = { type: "project", projectId: target.id };
  }
  if (!folder.collapsed && point.threadKey !== null) {
    const keys = folder.threads.map(projectSidebarThreadKey);
    const pinnedInFolder = keys.slice(0, folder.pinnedCount);
    const { index, before } = insertionPoint(keys, point, draggedKey);
    if (index <= folder.pinnedCount) {
      const beforePinned = before !== null && pinnedInFolder.includes(before) ? before : null;
      return !isPinned && keepsPlace(pinnedInFolder, draggedKey, beforePinned)
        ? { kind: "stay" }
        : { kind: "pin-in-project", projectKey, before: beforePinned, move };
    }
  }
  return move === null && !isPinned && !input.projectPinnedKeys.includes(draggedKey)
    ? { kind: "stay" }
    : { kind: "place", projectKey, move };
}
