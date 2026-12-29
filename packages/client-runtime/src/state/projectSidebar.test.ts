import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import {
  buildProjectSidebarTree,
  type ProjectSidebarDropPoint,
  resolveProjectSidebarDrop,
} from "./projectSidebar.ts";

const local = EnvironmentId.make("local");
const thread = (id: string, projectId: string, environmentId = local) =>
  ({
    id: ThreadId.make(id),
    projectId: ProjectId.make(projectId),
    environmentId,
  }) as EnvironmentThreadShell;
const group = (projectKey: string, environmentId = local, isScratch = false) => ({
  projectKey,
  isScratch,
  memberProjects: [{ environmentId, id: ProjectId.make(projectKey) }],
});

describe("resolveProjectSidebarDrop", () => {
  const [pinnedInA, second, third, inB] = [
    thread("a1", "a"),
    thread("a2", "a"),
    thread("a3", "a"),
    thread("b1", "b"),
  ];
  const projectPinnedKeys = ["local:a1"];
  const tree = buildProjectSidebarTree({
    groups: [group("a"), group("b"), group("elsewhere", EnvironmentId.make("remote"))],
    pinned: [],
    threads: [second, third, pinnedInA, inB],
    projectPinnedKeys,
    isCollapsed: () => false,
    showsAll: () => false,
    keepEmpty: () => true,
    routeThreadKey: null,
  });
  const drop = (
    dragged: EnvironmentThreadShell,
    area: ProjectSidebarDropPoint["area"],
    over: { threadKey?: string; lowerHalf?: boolean; isRunning?: boolean } = {},
  ) =>
    resolveProjectSidebarDrop({
      tree,
      thread: dragged,
      point: { area, threadKey: over.threadKey ?? null, lowerHalf: over.lowerHalf ?? false },
      projectPinnedKeys,
      homeProjectKey: dragged.projectId,
      isRunning: over.isRunning ?? false,
      canMove: true,
    });
  const folder = (projectKey: string) => ({ kind: "folder", projectKey }) as const;

  it("moves a thread only into a folder of its own machine, and never while the agent runs", () => {
    expect(drop(inB, folder("a"))).toEqual({
      kind: "place",
      projectKey: "a",
      move: { type: "project", projectId: "a" },
    });
    expect(drop(inB, { kind: "loose" })).toMatchObject({ move: { type: "scratch" } });
    expect(drop(inB, folder("elsewhere"))).toEqual({
      kind: "blocked",
      reason: "other-environment",
    });
    for (const area of [folder("a"), { kind: "loose" }, { kind: "archive" }] as const) {
      expect(drop(inB, area, { isRunning: true })).toEqual({ kind: "blocked", reason: "running" });
    }
    expect(drop(second, folder("a"), { isRunning: true })).toEqual({ kind: "stay" });
  });

  it("pins in the project above its first unpinned thread and unpins below it", () => {
    expect(drop(third, folder("a"), { threadKey: "local:a2" })).toMatchObject({
      kind: "pin-in-project",
      before: null,
      move: null,
    });
    expect(drop(third, folder("a"), { threadKey: "local:a1" })).toMatchObject({
      kind: "pin-in-project",
      before: "local:a1",
    });
    expect(drop(pinnedInA, folder("a"), { threadKey: "local:a3", lowerHalf: true })).toEqual({
      kind: "place",
      projectKey: "a",
      move: null,
    });
  });
});
