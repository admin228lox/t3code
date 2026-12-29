import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { threadRuntimeCanArchive } from "@t3tools/client-runtime/state/models";
import {
  type ProjectSidebarDrop,
  type ProjectSidebarDropPoint,
  type ProjectSidebarMove,
  type ProjectSidebarTree,
  resolveProjectSidebarDrop,
} from "@t3tools/client-runtime/state/project-sidebar";
import { createThreadMovePlanner } from "@t3tools/client-runtime/state/thread-order";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useGT, useMessages } from "gt-react";
import { type RefObject, useRef, useState } from "react";

import { reportProjectFailure } from "../../hooks/useProjectGroupUpdate";
import { useStableCallback } from "../../hooks/useStableCallback";
import { useThreadActions } from "../../hooks/useThreadActions";
import { readThreadShell } from "../../state/entities";
import { projectEnvironment } from "../../state/projects";
import { canMoveThreadWorkspace } from "../../state/threadWorkspace";
import { useAtomCommand } from "../../state/use-atom-command";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useUiStateStore } from "../../uiStateStore";
import {
  endThreadContextDrag,
  moveThreadContextDrag,
  showDropLine,
} from "../chat/threadContextDrag";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { createEdgeScroller, dropLineAt, readProjectTreeTarget } from "./projectTreeDrag";

const OPEN_FOLDER_AFTER_MS = 650;

type Point = { readonly x: number; readonly y: number };
type Dragged = { readonly thread: EnvironmentThreadShell; readonly drop: ProjectSidebarDrop };

function threadKeyOf(thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

/** Moves threads between projects, or out of every project, with a way back. */
function useMoveThreads() {
  const gt = useGT();
  const m = useMessages();
  const move = useAtomCommand(projectEnvironment.moveThreadWorkspace, { reportFailure: false });
  const moveOne = async (ref: ScopedThreadRef, target: ProjectSidebarMove) => {
    const result = await move({
      environmentId: ref.environmentId,
      input: { threadId: ref.threadId, target },
    });
    if (result._tag === "Failure") {
      reportProjectFailure(gt`Could not change the workspace.`, result, m);
      return false;
    }
    return true;
  };
  return useStableCallback(
    async (
      threads: readonly EnvironmentThreadShell[],
      target: (thread: EnvironmentThreadShell) => ProjectSidebarMove,
      destination: string,
      isLoose: (thread: EnvironmentThreadShell) => boolean,
    ) => {
      const moved: { ref: ScopedThreadRef; back: ProjectSidebarMove }[] = [];
      for (const thread of threads) {
        const ref = scopeThreadRef(thread.environmentId, thread.id);
        const back: ProjectSidebarMove = isLoose(thread)
          ? { type: "scratch" }
          : { type: "project", projectId: thread.projectId as ProjectId };
        if (await moveOne(ref, target(thread))) moved.push({ ref, back });
      }
      if (moved.length === 0) return false;
      const toastId = toastManager.add({
        type: "success",
        title: moved.length === 1 ? gt`Thread moved` : gt`Threads moved`,
        description: destination,
        actionProps: {
          children: gt`Undo`,
          onClick: () => {
            toastManager.close(toastId);
            void (async () => {
              for (const { ref, back } of moved) await moveOne(ref, back);
            })();
          },
        },
      });
      return moved.length === threads.length;
    },
  );
}

/** Drags threads between the pinned list, project folders, the list without a project and Archive. */
export function useProjectTreeDrag(input: {
  readonly tree: ProjectSidebarTree<SidebarProjectSnapshot> | null;
  readonly groups: readonly SidebarProjectSnapshot[];
  readonly operableEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly listRef: RefObject<HTMLUListElement | null>;
  readonly readDragged: () => readonly ScopedThreadRef[];
  /** Lights up the folder or section a drop goes to. */
  readonly showTarget: (row: HTMLElement | null) => void;
  readonly onOpenFolder: (group: SidebarProjectSnapshot) => void;
  readonly onArchive: (threadRef: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { pinThread, unpinThread, reorderPinnedThread } = useThreadActions();
  const moveThreads = useMoveThreads();
  const [scroller] = useState(createEdgeScroller);
  const openTimer = useRef<{ readonly key: string; readonly id: number } | null>(null);

  const homeOf = (thread: EnvironmentThreadShell) => {
    const group = input.groups.find((candidate) =>
      candidate.memberProjects.some(
        (member) => member.environmentId === thread.environmentId && member.id === thread.projectId,
      ),
    );
    return group === undefined || group.isScratch ? null : group;
  };
  const nameOf = (projectKey: string) =>
    input.groups.find((group) => group.projectKey === projectKey)?.displayName ?? "";

  const resolve = (point: ProjectSidebarDropPoint): readonly Dragged[] => {
    const { tree } = input;
    if (tree === null) return [];
    const projectPinnedKeys = useUiStateStore.getState().projectPinnedThreadKeys;
    return input.readDragged().flatMap((ref) => {
      const thread = readThreadShell(ref);
      if (!thread) return [];
      const drop = resolveProjectSidebarDrop({
        tree,
        thread,
        point,
        projectPinnedKeys,
        homeProjectKey: homeOf(thread)?.projectKey ?? null,
        isRunning: !threadRuntimeCanArchive(thread.runtime),
        canMove: canMoveThreadWorkspace(thread),
      });
      return [{ thread, drop }];
    });
  };
  /** The drop the preview describes: one that cannot happen stops the rest. */
  const leading = (dragged: readonly Dragged[]) =>
    dragged.find(({ drop }) => drop.kind === "blocked") ??
    dragged.find(({ drop }) => drop.kind !== "stay") ??
    dragged[0];

  const labelOf = ({ thread, drop }: Dragged) => {
    switch (drop.kind) {
      case "stay":
        return undefined;
      case "archive":
        return gt({ context: "verb, what dropping a thread does" })`Archive`;
      case "pin":
        return thread.pinnedAt == null
          ? gt({ context: "verb, what dropping a thread does" })`Pin`
          : gt`Move within pinned`;
      case "pin-in-project":
        return drop.move
          ? gt`Move to ${{ project: nameOf(drop.projectKey) }} and pin there`
          : gt`Pin in ${{ project: nameOf(drop.projectKey) }}`;
      case "place":
        if (drop.move?.type === "project")
          return gt`Move to ${{ project: nameOf(drop.projectKey ?? "") }}`;
        if (drop.move?.type === "scratch") return gt`Take out of the project`;
        return gt({ context: "verb, what dropping a thread does" })`Unpin`;
      case "blocked":
        return drop.reason === "running"
          ? gt`Wait until the agent stops`
          : drop.reason === "other-environment"
            ? gt`This project is on another machine`
            : gt`This thread can't change projects`;
    }
  };

  const cancelOpenFolder = () => {
    if (openTimer.current !== null) window.clearTimeout(openTimer.current.id);
    openTimer.current = null;
  };

  const track = useStableCallback((point: Point) => {
    const target = readProjectTreeTarget(point);
    const dragged = target === null ? [] : resolve(target.point);
    const lead = leading(dragged);
    const drop = lead?.drop ?? null;
    const first = lead?.thread ?? readThreadShell(input.readDragged()[0]!);
    const label = lead && labelOf(lead);
    moveThreadContextDrag(point, {
      title: first?.title.trim() || gt`Thread`,
      count: input.readDragged().length,
      action: label ? { label, blocked: drop?.kind === "blocked" } : undefined,
    });
    const showsPlace =
      target !== null &&
      target.point.threadKey !== null &&
      (drop?.kind === "pin" || drop?.kind === "pin-in-project");
    showDropLine(showsPlace ? dropLineAt(target.row, target.point.lowerHalf) : null);
    input.showTarget(
      target === null || drop === null || drop.kind === "stay" || drop.kind === "blocked"
        ? null
        : showsPlace && drop.kind === "pin"
          ? null
          : target.header,
    );

    const area = target?.point.area;
    const closed =
      area?.kind === "folder"
        ? input.tree?.folders.find(
            (folder) => folder.group.projectKey === area.projectKey && folder.collapsed,
          )
        : undefined;
    if (closed?.group.projectKey === openTimer.current?.key) return;
    cancelOpenFolder();
    if (!closed) return;
    openTimer.current = {
      key: closed.group.projectKey,
      id: window.setTimeout(() => {
        openTimer.current = null;
        input.onOpenFolder(closed.group);
      }, OPEN_FOLDER_AFTER_MS),
    };
  });
  const move = useStableCallback((point: Point) => {
    track(point);
    scroller.move(point, input.listRef.current, track);
  });

  const run = async (operation: Promise<AtomCommandResult<unknown, unknown>>, title: string) => {
    const result = await operation;
    if (result._tag === "Success") return true;
    if (!isAtomCommandInterrupted(result)) {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title,
          description:
            thrownErrorMessage(squashAtomCommandFailure(result), m) ?? gt`An error occurred.`,
        }),
      );
    }
    return false;
  };

  const pinAt = async (threads: readonly EnvironmentThreadShell[], before: string | null) => {
    let ordered = [...(input.tree?.pinned ?? [])];
    for (const thread of threads) {
      const key = threadKeyOf(thread);
      const rest = ordered.filter((candidate) => threadKeyOf(candidate) !== key);
      const last = rest.at(-1);
      const plan = createThreadMovePlanner({
        ordered,
        allThreads: ordered.some((candidate) => threadKeyOf(candidate) === key)
          ? ordered
          : [...ordered, thread],
        section: "pinned",
        reorderableEnvironmentIds: input.operableEnvironmentIds,
      })(key, {
        targetId: before ?? (last ? threadKeyOf(last) : null),
        placement: before === null ? "after" : "before",
        section: "pinned",
      });
      const keys = new Map(plan?.map(({ id, orderKey }) => [id, orderKey]));
      const place = before === null ? -1 : rest.findIndex((row) => threadKeyOf(row) === before);
      rest.splice(place < 0 ? rest.length : place, 0, thread);
      const previous = ordered;
      ordered = rest.map((row) => {
        const orderKey = keys.get(threadKeyOf(row));
        return orderKey === undefined ? row : { ...row, pinOrderKey: orderKey };
      });
      if (keys.size === 0) {
        const pinned = previous.some((candidate) => threadKeyOf(candidate) === key);
        const ref = scopeThreadRef(thread.environmentId, thread.id);
        if (!pinned && !(await run(pinThread(ref), gt`Failed to pin thread`))) return;
        continue;
      }
      for (const row of rest) {
        const orderKey = keys.get(threadKeyOf(row));
        if (orderKey === undefined) continue;
        const ref = scopeThreadRef(row.environmentId, row.id);
        const done =
          row.pinnedAt == null
            ? await run(pinThread(ref, { orderKey }), gt`Failed to pin thread`)
            : await run(reorderPinnedThread(ref, orderKey), gt`Failed to reorder pinned threads`);
        if (!done) return;
      }
    }
  };

  const drop = useStableCallback((point: Point) => {
    const target = readProjectTreeTarget(point);
    if (target === null) return;
    const dragged = resolve(target.point).filter((entry) => entry.drop.kind !== "stay");
    const lead = leading(dragged)?.drop;
    if (!lead || lead.kind === "blocked" || lead.kind === "stay") return;
    const threads = dragged.map(({ thread }) => thread);
    const keys = threads.map(threadKeyOf);
    const { pinThreadsInProject, unpinThreadsInProject } = useUiStateStore.getState();
    if (lead.kind === "archive") {
      for (const thread of threads)
        input.onArchive(scopeThreadRef(thread.environmentId, thread.id));
      return;
    }
    void (async () => {
      if (lead.kind === "pin") {
        await pinAt(threads, lead.before);
        unpinThreadsInProject(keys);
        return;
      }
      const moveByKey = new Map(
        dragged.flatMap(({ thread, drop: each }) =>
          (each.kind === "place" || each.kind === "pin-in-project") && each.move
            ? [[threadKeyOf(thread), each.move] as const]
            : [],
        ),
      );
      const moving = threads.filter((thread) => moveByKey.has(threadKeyOf(thread)));
      if (moving.length > 0) {
        const moved = await moveThreads(
          moving,
          (thread) => moveByKey.get(threadKeyOf(thread))!,
          lead.projectKey === null ? gt`No project` : nameOf(lead.projectKey),
          (thread) => homeOf(thread) === null,
        );
        if (!moved) return;
      }
      if (lead.kind === "pin-in-project") pinThreadsInProject(keys, lead.before);
      else unpinThreadsInProject(keys);
      for (const thread of threads) {
        if (thread.pinnedAt == null) continue;
        const ref = scopeThreadRef(thread.environmentId, thread.id);
        if (!(await run(unpinThread(ref), gt`Failed to unpin thread`))) return;
      }
    })();
  });

  const end = useStableCallback(() => {
    scroller.stop();
    cancelOpenFolder();
    endThreadContextDrag();
    input.showTarget(null);
  });

  return { move, drop, end };
}
