import type {
  ProjectSidebarFolder,
  ProjectSidebarSection,
  ProjectSidebarTree,
} from "@t3tools/client-runtime/state/project-sidebar";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ContextMenuSource } from "@t3tools/contracts/ipc";
import type { SidebarProjectSortOrder } from "@t3tools/contracts/settings";
import {
  ArchiveIcon,
  ChevronDownIcon,
  EllipsisIcon,
  FolderIcon,
  FolderOpenIcon,
  PinIcon,
  PlusIcon,
  SquarePenIcon,
} from "lucide-react";
import { msg, part, plural, T, useGT, useMessages } from "gt-react";
import {
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  useState,
} from "react";

import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { contextMenuSourceOf } from "../../contextMenuSource";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useUiStateStore } from "../../uiStateStore";
import { resolveSidebarFolderDot, resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { endThreadContextDrag, showDropLine } from "../chat/threadContextDrag";
import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { dropLineAt, projectTreeAreaKey } from "./projectTreeDrag";

const PROJECT_DRAG_TYPE = "application/x-t3-project-folder";

type Folder = ProjectSidebarFolder<SidebarProjectSnapshot>;
type Tree = ProjectSidebarTree<SidebarProjectSnapshot>;

const DOT_CLASS_NAME = {
  attention: "bg-warning",
  failed: "bg-error",
  unread: "bg-info",
  working: "bg-sidebar-muted-foreground",
} as const;

const DOT_LABEL = {
  attention: msg({ context: "project folder status, read after its name" })`, needs you`,
  failed: msg({ context: "project folder status, read after its name" })`, failed`,
  unread: msg({ context: "project folder status, read after its name" })`, done`,
  working: msg({ context: "project folder status, read after its name" })`, working`,
} as const;

const HOVER_ACTIONS_CLASS_NAME =
  "absolute inset-y-0 right-1 flex items-center opacity-0 focus-within:opacity-100 has-[[data-popup-open]]:opacity-100 group-hover/tree-row:opacity-100 pointer-coarse:opacity-100";
const NOTE_CLASS_NAME = "flex h-8 items-center text-sm text-sidebar-muted-foreground";

/** What the threads a closed folder or section hides need, as one dot. */
function HiddenThreadsDot({ threads }: { threads: readonly EnvironmentThreadShell[] }) {
  const m = useMessages();
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  if (threads.length === 0) return null;
  const dot = resolveSidebarFolderDot(
    threads.map((thread) => ({
      ...thread,
      lastVisitedAt: resolveThreadLastVisitedAt(
        thread.lastVisitedAt,
        localLastVisitedAtById[scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))],
      ),
    })),
  );
  return dot ? (
    <span className={cn("size-2 shrink-0 rounded-full", DOT_CLASS_NAME[dot])}>
      <span className="sr-only">{m(DOT_LABEL[dot])}</span>
    </span>
  ) : null;
}

function IconAction(props: {
  label: string;
  rowId: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button
          data-sidebar-action-for={props.rowId}
          size="icon-xs"
          variant="ghost-muted"
          aria-label={props.label}
          onClick={props.onClick}
        />
      }
      label={props.label}
    >
      {props.children}
    </SharedTooltipTrigger>
  );
}

function sectionRowId(section: ProjectSidebarSection) {
  return `tree-section:${section}`;
}

function SectionHeader(props: {
  section: ProjectSidebarSection;
  label: string;
  collapsed: boolean;
  count: number;
  hiddenThreads: readonly EnvironmentThreadShell[];
  onToggle: (section: ProjectSidebarSection) => void;
  /** The list starts here. The pin drop zone above it takes no space, so `first:` cannot tell. */
  isFirst?: boolean;
  actions?: ReactNode;
}) {
  const { section, collapsed } = props;
  // Projects as a whole take no thread: a drop needs one folder.
  const area = section === "projects" ? undefined : projectTreeAreaKey({ kind: section });
  return (
    <li
      data-testid={`project-tree-section-${section}`}
      data-tree-area={area}
      className={cn("group/tree-row relative list-none", !props.isFirst && "mt-4")}
    >
      <button
        type="button"
        data-sidebar-row={sectionRowId(section)}
        data-tree-header={area}
        aria-expanded={!collapsed}
        onClick={() => props.onToggle(section)}
        className="flex h-8 w-full cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-left text-xs font-medium text-sidebar-muted-foreground outline-none hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-thread-move-over:bg-sidebar-row-hover data-thread-move-over:text-sidebar-foreground data-thread-move-over:ring-1 data-thread-move-over:ring-inset data-thread-move-over:ring-primary/70"
      >
        <span className="truncate">{props.label}</span>
        <ChevronDownIcon
          aria-hidden
          className={cn("size-3 shrink-0 transition-transform", collapsed && "-rotate-90")}
        />
        {collapsed ? (
          <>
            <span className="tabular-nums">{props.count}</span>
            <HiddenThreadsDot threads={props.hiddenThreads} />
          </>
        ) : null}
      </button>
      {props.actions ? (
        <span className="absolute inset-y-0 right-1 flex items-center">{props.actions}</span>
      ) : null}
    </li>
  );
}

function FolderHeader(props: {
  folder: Folder;
  onDragProject: (key: string | null) => void;
  onToggle: (group: SidebarProjectSnapshot) => void;
  onNewThread: (group: SidebarProjectSnapshot) => void;
  onContextMenu: (
    group: SidebarProjectSnapshot,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
}) {
  const gt = useGT();
  const { group, collapsed, hiddenThreads } = props.folder;
  const area = projectTreeAreaKey({ kind: "folder", projectKey: group.projectKey });
  const Icon = collapsed ? FolderIcon : FolderOpenIcon;
  return (
    <li
      data-testid="project-tree-folder"
      data-tree-area={area}
      className="group/tree-row relative list-none"
    >
      <SharedTooltipTrigger
        side="right"
        label={<span dir="ltr">{group.workspaceRoot}</span>}
        render={
          <button
            type="button"
            data-sidebar-row={area}
            data-sidebar-parent={sectionRowId("projects")}
            data-tree-header={area}
            aria-expanded={!collapsed}
            draggable
            onDragStart={(event) => {
              event.dataTransfer.setData(PROJECT_DRAG_TYPE, "");
              event.dataTransfer.effectAllowed = "move";
              props.onDragProject(group.projectKey);
            }}
            onDragEnd={() => {
              endThreadContextDrag();
              props.onDragProject(null);
            }}
            onClick={() => props.onToggle(group)}
            onContextMenu={(event) => {
              event.preventDefault();
              props.onContextMenu(
                group,
                { x: event.clientX, y: event.clientY },
                contextMenuSourceOf(event),
              );
            }}
            className="flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-thread-move-over:bg-sidebar-row-hover data-thread-move-over:ring-1 data-thread-move-over:ring-inset data-thread-move-over:ring-primary/70"
          />
        }
      >
        <Icon aria-hidden className="size-4 shrink-0 text-(--sidebar-icon-color)" />
        <span
          className="min-w-0 truncate text-sm font-medium text-sidebar-foreground"
          dir={textDirection(group.displayName)}
        >
          {group.displayName}
        </span>
        {group.pinned ? (
          <PinIcon
            aria-label={gt`Pinned`}
            role="img"
            className="size-3 shrink-0 text-sidebar-muted-foreground"
          />
        ) : null}
        <span className="ml-auto flex items-center group-hover/tree-row:invisible pointer-coarse:hidden">
          {collapsed ? <HiddenThreadsDot threads={hiddenThreads} /> : null}
        </span>
      </SharedTooltipTrigger>
      <span className={HOVER_ACTIONS_CLASS_NAME}>
        <SharedTooltipTrigger
          render={
            <Button
              data-sidebar-action-for={area}
              size="icon-xs"
              variant="ghost-muted"
              aria-label={gt`Actions for ${{ project: group.displayName }}`}
              onClick={(event: ReactMouseEvent) => {
                const bounds = event.currentTarget.getBoundingClientRect();
                props.onContextMenu(
                  group,
                  { x: bounds.left, y: bounds.bottom },
                  contextMenuSourceOf(event),
                );
              }}
            />
          }
          label={gt`Project actions`}
        >
          <EllipsisIcon aria-hidden />
        </SharedTooltipTrigger>
        <IconAction
          rowId={area}
          label={gt`New thread in ${{ project: group.displayName }}`}
          onClick={() => props.onNewThread(group)}
        >
          <SquarePenIcon aria-hidden />
        </IconAction>
      </span>
    </li>
  );
}

function ProjectsMenu(props: {
  sortOrder: SidebarProjectSortOrder;
  onSortOrderChange: (order: SidebarProjectSortOrder) => void;
  onSetFoldersExpanded: (expanded: boolean) => void;
  onSetSectionsExpanded: (expanded: boolean) => void;
  onUseClassicSidebar: () => void;
}) {
  const gt = useGT();
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            data-sidebar-action-for={sectionRowId("projects")}
            size="icon-xs"
            variant="ghost-muted"
            aria-label={gt`Sidebar view and sorting`}
          />
        }
      >
        <EllipsisIcon aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end">
        <MenuRadioGroup
          value={props.sortOrder}
          onValueChange={(value: SidebarProjectSortOrder) => props.onSortOrderChange(value)}
        >
          <MenuGroupLabel>
            <T>Sort projects</T>
          </MenuGroupLabel>
          <MenuRadioItem value="updated_at">
            <T>By recent activity</T>
          </MenuRadioItem>
          <MenuRadioItem value="created_at">
            <T>By date added</T>
          </MenuRadioItem>
          <MenuRadioItem value="manual">
            <T>By hand</T>
          </MenuRadioItem>
        </MenuRadioGroup>
        <MenuSeparator />
        <MenuGroup>
          <MenuItem onClick={() => props.onSetFoldersExpanded(false)}>
            <T>Collapse all projects</T>
          </MenuItem>
          <MenuItem onClick={() => props.onSetFoldersExpanded(true)}>
            <T>Expand all projects</T>
          </MenuItem>
        </MenuGroup>
        <MenuSeparator />
        <MenuGroup>
          <MenuItem onClick={() => props.onSetSectionsExpanded(false)}>
            <T>Collapse all sections</T>
          </MenuItem>
          <MenuItem onClick={() => props.onSetSectionsExpanded(true)}>
            <T>Expand everything</T>
          </MenuItem>
        </MenuGroup>
        <MenuSeparator />
        <MenuItem onClick={props.onUseClassicSidebar}>
          <T>Use the classic sidebar</T>
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function folderKind(group: SidebarProjectSnapshot) {
  return group.archived ? "archived" : group.pinned ? "pinned" : "open";
}

/**
 * Dragging a folder by its header reorders projects. The whole folder is the target, so the line
 * shows above or below it with its threads.
 */
export function useProjectTreeReorder(props: {
  folders: readonly Folder[];
  onReorder: (
    dragged: SidebarProjectSnapshot,
    target: SidebarProjectSnapshot,
    after: boolean,
  ) => void;
}) {
  const [draggedKey, setDraggedKey] = useState<string | null>(null);
  const dragged = props.folders.find((folder) => folder.group.projectKey === draggedKey)?.group;
  const targetAt = (event: ReactDragEvent<HTMLElement>) => {
    if (!dragged || !event.dataTransfer.types.includes(PROJECT_DRAG_TYPE)) return null;
    const value = (event.target as Element).closest<HTMLElement>("[data-tree-area]")?.dataset
      .treeArea;
    const target = props.folders.find(
      ({ group }) => projectTreeAreaKey({ kind: "folder", projectKey: group.projectKey }) === value,
    )?.group;
    if (!target || value === undefined || folderKind(target) !== folderKind(dragged)) return null;
    const rows = event.currentTarget.querySelectorAll<HTMLElement>(
      `[data-tree-area="${CSS.escape(value)}"]`,
    );
    const first = rows[0];
    const last = rows[rows.length - 1];
    if (!first || !last) return null;
    const top = first.getBoundingClientRect().top;
    const after = event.clientY > (top + last.getBoundingClientRect().bottom) / 2;
    return { target, after, line: dropLineAt(after ? last : first, after) };
  };
  return {
    setDraggedKey,
    onDragOver: (event: ReactDragEvent<HTMLElement>) => {
      const drop = targetAt(event);
      showDropLine(drop && drop.target !== dragged ? drop.line : null);
      if (!drop) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
    },
    onDrop: (event: ReactDragEvent<HTMLElement>) => {
      const drop = targetAt(event);
      showDropLine(null);
      if (!drop || !dragged) return;
      event.preventDefault();
      setDraggedKey(null);
      if (drop.target !== dragged) props.onReorder(dragged, drop.target, drop.after);
    },
  };
}

export interface ProjectTreeRowPlace {
  /** Undefined for rows that take no drop, such as snoozed ones. */
  readonly area: string | undefined;
  readonly parent: string;
  readonly indent: boolean;
  readonly pinnedInProject: boolean;
}

/** The rows of the project sidebar: pinned threads, project folders and threads without a project. */
export function ProjectTreeRows(props: {
  tree: Tree;
  collapsedSections: ReadonlySet<ProjectSidebarSection>;
  onToggleSection: (section: ProjectSidebarSection) => void;
  isDragging: boolean;
  renderThread: (thread: EnvironmentThreadShell, place: ProjectTreeRowPlace) => ReactNode;
  menu: Parameters<typeof ProjectsMenu>[0];
  onDragProject: (key: string | null) => void;
  onToggleFolder: (group: SidebarProjectSnapshot) => void;
  onToggleShowAll: (projectKey: string) => void;
  onNewThread: (group: SidebarProjectSnapshot) => void;
  onNewLooseThread: (() => void) | null;
  onFolderContextMenu: Parameters<typeof FolderHeader>[0]["onContextMenu"];
  onAddProject: () => void;
}) {
  const gt = useGT();
  const { tree, collapsedSections } = props;
  const pinnedArea = projectTreeAreaKey({ kind: "pinned" });
  const looseArea = projectTreeAreaKey({ kind: "loose" });
  const projectThreads = tree.folders.flatMap((folder) => folder.allThreads);
  return (
    <>
      {tree.pinned.length > 0 ? (
        <SectionHeader
          key="pinned"
          isFirst
          section="pinned"
          label={gt({ context: "sidebar section" })`Pinned`}
          collapsed={collapsedSections.has("pinned")}
          count={tree.pinned.length}
          hiddenThreads={tree.pinned}
          onToggle={props.onToggleSection}
        />
      ) : props.isDragging ? (
        // Takes no height, so the rows stay under the pointer when the drag starts.
        <li key="pin-zone" className="sticky top-0 z-20 h-0 list-none" data-tree-area={pinnedArea}>
          <div
            data-tree-header={pinnedArea}
            className="flex h-9 items-center justify-center rounded-md border border-dashed border-sidebar-foreground/40 bg-sidebar text-xs text-sidebar-foreground data-thread-move-over:border-primary data-thread-move-over:text-primary"
          >
            <T>Drop here to pin</T>
          </div>
        </li>
      ) : null}
      {collapsedSections.has("pinned")
        ? null
        : tree.pinned.map((thread) =>
            props.renderThread(thread, {
              area: pinnedArea,
              parent: sectionRowId("pinned"),
              indent: false,
              pinnedInProject: false,
            }),
          )}
      <SectionHeader
        key="projects"
        isFirst={tree.pinned.length === 0}
        section="projects"
        label={gt({ context: "sidebar section" })`Projects`}
        collapsed={collapsedSections.has("projects")}
        count={tree.folders.length}
        hiddenThreads={projectThreads}
        onToggle={props.onToggleSection}
        actions={
          <>
            <ProjectsMenu {...props.menu} />
            <IconAction
              rowId={sectionRowId("projects")}
              label={gt`Add project`}
              onClick={props.onAddProject}
            >
              <PlusIcon aria-hidden />
            </IconAction>
          </>
        }
      />
      {collapsedSections.has("projects") ? null : tree.folders.length === 0 ? (
        <li key="no-projects" className={cn(NOTE_CLASS_NAME, "list-none px-2.5")}>
          <button
            type="button"
            className="cursor-pointer hover:text-sidebar-foreground"
            onClick={props.onAddProject}
          >
            <T>Add your first project</T>
          </button>
        </li>
      ) : (
        tree.folders.flatMap((folder) => {
          const { group, collapsed, hiddenThreads, canShowLess } = folder;
          const area = projectTreeAreaKey({ kind: "folder", projectKey: group.projectKey });
          const pinned = new Set(folder.allThreads.slice(0, folder.pinnedCount));
          const hiddenCount = hiddenThreads.length;
          return [
            <FolderHeader
              key={area}
              folder={folder}
              onDragProject={props.onDragProject}
              onToggle={props.onToggleFolder}
              onNewThread={props.onNewThread}
              onContextMenu={props.onFolderContextMenu}
            />,
            ...folder.threads.map((thread) =>
              props.renderThread(thread, {
                area,
                parent: area,
                indent: true,
                pinnedInProject: pinned.has(thread),
              }),
            ),
            !collapsed && folder.allThreads.length === 0 ? (
              <li
                key={`${area}:empty`}
                data-tree-area={area}
                className={cn(NOTE_CLASS_NAME, "list-none ps-9")}
              >
                <T>No threads yet</T>
              </li>
            ) : null,
            !collapsed && (hiddenCount > 0 || canShowLess) ? (
              <li key={`${area}:more`} data-tree-area={area} className="list-none">
                <button
                  type="button"
                  data-sidebar-row={`${area}:more`}
                  data-sidebar-parent={area}
                  onClick={() => props.onToggleShowAll(group.projectKey)}
                  className={cn(
                    NOTE_CLASS_NAME,
                    "w-full cursor-pointer rounded-md ps-9 pe-2.5 text-left outline-none hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  )}
                >
                  {canShowLess
                    ? gt`Show less`
                    : gt`${plural(
                        { count: hiddenCount },
                        {
                          one: part`Show ${{ count: hiddenCount }} more`,
                          other: part`Show ${{ count: hiddenCount }} more`,
                        },
                      )}`}
                </button>
              </li>
            ) : null,
          ];
        })
      )}
      {props.onNewLooseThread !== null || tree.loose.length > 0 ? (
        <SectionHeader
          key="loose"
          section="loose"
          label={gt({ context: "sidebar section" })`Threads without a project`}
          collapsed={collapsedSections.has("loose")}
          count={tree.loose.length}
          hiddenThreads={tree.loose}
          onToggle={props.onToggleSection}
          actions={
            props.onNewLooseThread ? (
              <IconAction
                rowId={sectionRowId("loose")}
                label={gt`New thread without a project`}
                onClick={props.onNewLooseThread}
              >
                <SquarePenIcon aria-hidden />
              </IconAction>
            ) : null
          }
        />
      ) : null}
      {collapsedSections.has("loose")
        ? null
        : tree.loose.map((thread) =>
            props.renderThread(thread, {
              area: looseArea,
              parent: sectionRowId("loose"),
              indent: false,
              pinnedInProject: false,
            }),
          )}
      {!collapsedSections.has("loose") &&
      tree.loose.length === 0 &&
      props.onNewLooseThread !== null ? (
        <li
          key="loose-empty"
          data-tree-area={looseArea}
          className={cn(NOTE_CLASS_NAME, "list-none px-2.5")}
        >
          <T>No threads yet</T>
        </li>
      ) : null}
    </>
  );
}

/** Opens archived threads, and archives a thread dropped on it. */
export function ProjectTreeArchiveRow(props: { onOpen: () => void }) {
  const area = projectTreeAreaKey({ kind: "archive" });
  return (
    <div className="shrink-0 px-(--sidebar-content-inset) pt-1" data-tree-area={area}>
      <button
        type="button"
        data-tree-header={area}
        onClick={props.onOpen}
        className="flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-left text-sm text-sidebar-foreground outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-thread-move-over:bg-sidebar-row-hover data-thread-move-over:ring-1 data-thread-move-over:ring-inset data-thread-move-over:ring-primary/70"
      >
        <ArchiveIcon aria-hidden className="size-4 shrink-0 text-(--sidebar-icon-color)" />
        <T context="sidebar row that opens archived threads">Archive</T>
      </button>
    </div>
  );
}
