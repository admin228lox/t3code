import { useAtomValue } from "@effect/atom-react";
import { getAddProjectInitialQuery } from "@t3tools/client-runtime/operations/projects";
import {
  filterFilesystemBrowseEntries,
  getFilesystemBrowsePath,
} from "@t3tools/client-runtime/state/filesystem";
import {
  ensureBrowseDirectoryPath,
  findProjectByPath,
  getBrowseParentPath,
  inferProjectTitleFromPath,
} from "@t3tools/client-runtime/state/projects";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  DESKTOP_APP_ACTIVATION_PROTOCOL_VERSION,
  DesktopAppActivationPlatform,
} from "@t3tools/contracts/desktopAppActivation";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { ChevronRightIcon, FolderIcon } from "lucide-react";
import { type FormEvent, useState } from "react";

import { cn, randomUUID } from "~/lib/utils";
import { openCommandPalette } from "../../commandPaletteBus";
import { useOpenLocalWorkspace } from "../../hooks/useOpenLocalWorkspace";
import { readLocalApi } from "../../localApi";
import { readEnvironment } from "../../state/environments";
import { useProjects } from "../../state/entities";
import { filesystemEnvironment } from "../../state/filesystem";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { useEnvironmentQuery } from "../../state/query";
import { useRetainedValue } from "../Sidebar.logic";
import { Button, InlineButton } from "../ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { stackedThreadToast, toastManager } from "../ui/toast";

const isActivationPlatform = Schema.is(DesktopAppActivationPlatform);

/** The folders from the drive or root down to `path`. */
function pathTrail(path: string): string[] {
  const parent = getBrowseParentPath(path);
  return parent === null ? [path] : [...pathTrail(parent), path];
}

/** Picks the exact folder a new project works in, on this computer. */
export function ProjectFolderDialog(props: { onClose: () => void; onOpened: () => void }) {
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  if (environmentId === null) return null;
  return <FolderDialog environmentId={environmentId} {...props} />;
}

function FolderDialog(props: {
  environmentId: EnvironmentId;
  onClose: () => void;
  onOpened: () => void;
}) {
  const { environmentId } = props;
  const gt = useGT();
  const { open } = useOpenLocalWorkspace();
  const projects = useProjects().filter((project) => project.environmentId === environmentId);
  const [config] = useState(() => readEnvironment(environmentId)?.serverConfig ?? null);
  const os = config?.environment.platform.os ?? "unknown";
  const platform = os === "windows" ? "win32" : os;
  const [query, setQuery] = useState(() =>
    getAddProjectInitialQuery(config?.settings.addProjectBaseDirectory),
  );
  const [isBusy, setIsBusy] = useState(false);

  const { isBrowsing, directoryPath, filterQuery } = getFilesystemBrowsePath(
    query,
    os === "windows" ? "Windows" : "",
  );
  const browse = useEnvironmentQuery(
    isBrowsing
      ? filesystemEnvironment.browse({ environmentId, input: { partialPath: directoryPath } })
      : null,
  );
  // Keeps the previous folder on screen while the next one loads.
  const shown = useRetainedValue(environmentId, browse.data);
  const entries = shown?.entries ?? [];
  const matched = filterFilesystemBrowseEntries(entries, filterQuery);
  const picked =
    filterQuery === "" || browse.data === null
      ? undefined
      : (entries.find((entry) => entry.name === filterQuery) ??
        entries.find((entry) => entry.name.toLowerCase() === filterQuery.toLowerCase()));
  // A picked folder stays among its neighbors; a name still being typed narrows the list.
  const listed = (picked ? filterFilesystemBrowseEntries(entries, "") : matched).visibleEntries;
  const target =
    browse.data === null
      ? null
      : filterQuery === ""
        ? browse.data.parentPath
        : (picked?.fullPath ?? null);
  const goal = target !== null && getBrowseParentPath(target) !== null ? target : null;
  const goalName = goal === null ? null : inferProjectTitleFromPath(goal);
  const existing = goal === null ? undefined : findProjectByPath(projects, goal);
  const outer =
    goal === null
      ? undefined
      : pathTrail(goal)
          .slice(0, -1)
          .toReversed()
          .map((path) => findProjectByPath(projects, path))
          .find((project) => project !== undefined);
  const trail = shown === null ? [] : pathTrail(shown.parentPath);

  const goTo = (path: string) => setQuery(ensureBrowseDirectoryPath(path));

  const openFolder = async (workspaceRoot: string) => {
    if (isBusy || !isActivationPlatform(platform)) return;
    setIsBusy(true);
    const response = await open({
      version: DESKTOP_APP_ACTIVATION_PROTOCOL_VERSION,
      requestId: randomUUID(),
      type: "open-workspace",
      workspaceRoot,
      platform,
    });
    if (response.ok) {
      props.onOpened();
      props.onClose();
      return;
    }
    setIsBusy(false);
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title: gt`Failed to add project`,
        description: response.message,
      }),
    );
  };

  const pickInFileManager = async () => {
    const path = await readLocalApi()?.dialogs.pickFolder(
      shown ? { initialPath: shown.parentPath } : undefined,
    );
    if (path) setQuery(path);
  };
  // A server in WSL has paths the Windows file manager cannot pick.
  const hasFileManager = window.desktopBridge?.getClientPlatform() === platform;

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && !isBusy && props.onClose()}>
      <DialogPopup className="sm:max-w-xl">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            if (goal !== null) void openFolder(goal);
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <T>Which folder do you want to add?</T>
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-3">
              <Input
                autoFocus
                dir="ltr"
                spellCheck={false}
                autoComplete="off"
                aria-label={gt`Path to the folder`}
                value={query}
                onChange={(event) => setQuery(event.currentTarget.value)}
              />
              <nav aria-label={gt`Folders above`} dir="ltr" className="flex flex-wrap items-center">
                {trail.map((path, index) => (
                  <span key={path} className="flex min-w-0 items-center">
                    {index > 0 ? (
                      <ChevronRightIcon
                        aria-hidden
                        className="size-3.5 shrink-0 text-muted-foreground"
                      />
                    ) : null}
                    <Button size="xs" variant="ghost" onClick={() => goTo(path)}>
                      <span className="max-w-40 truncate">{inferProjectTitleFromPath(path)}</span>
                    </Button>
                  </span>
                ))}
              </nav>
              <ul
                aria-label={gt`Folders`}
                className="h-64 overflow-y-auto rounded-lg border p-1"
                data-testid="project-folder-list"
              >
                {listed.map((entry) => {
                  const isPicked = entry === picked;
                  return (
                    <li
                      key={entry.fullPath}
                      className={cn(
                        "flex items-center rounded-md hover:bg-accent",
                        isPicked && "bg-accent",
                      )}
                    >
                      <button
                        type="button"
                        aria-pressed={isPicked}
                        className="flex h-8 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        onClick={() =>
                          setQuery(isPicked ? directoryPath : `${directoryPath}${entry.name}`)
                        }
                        onDoubleClick={() => goTo(entry.fullPath)}
                      >
                        <FolderIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                        <span className="truncate" dir="auto">
                          {entry.name}
                        </span>
                      </button>
                      <Button
                        size="icon-xs"
                        variant="ghost-muted"
                        aria-label={gt`Open ${{ folder: entry.name }}`}
                        onClick={() => goTo(entry.fullPath)}
                      >
                        <ChevronRightIcon aria-hidden />
                      </Button>
                    </li>
                  );
                })}
                {listed.length === 0 ? (
                  <li role="status" className="px-2 py-1.5 text-sm text-muted-foreground">
                    {browse.isPending
                      ? gt`Loading`
                      : browse.data === null || filterQuery !== ""
                        ? gt`There is no such folder`
                        : gt`No more folders inside`}
                  </li>
                ) : null}
              </ul>
              <div className="min-h-16 text-sm" aria-live="polite">
                {goal === null ? (
                  <p className="text-muted-foreground">
                    <T>Choose a folder on this computer.</T>
                  </p>
                ) : (
                  <>
                    <p className="truncate font-medium">{goalName}</p>
                    <p className="wrap-anywhere text-xs text-muted-foreground" dir="ltr">
                      {goal}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {existing
                        ? gt`This project is already in the sidebar.`
                        : outer
                          ? gt`It is inside ${{ outer: outer.title }} but becomes its own project. The agent works in ${{ name: goalName }}.`
                          : gt`The agent works in this folder.`}
                    </p>
                  </>
                )}
              </div>
              <p className="text-sm">
                <InlineButton
                  tone="muted"
                  onClick={() => {
                    props.onClose();
                    openCommandPalette({ open: "add-project" });
                  }}
                >
                  <T>Clone a repository or use another machine</T>
                </InlineButton>
              </p>
            </div>
          </DialogPanel>
          <DialogFooter>
            {hasFileManager ? (
              <Button variant="outline" onClick={() => void pickInFileManager()}>
                {platform === "win32"
                  ? gt`Open Explorer`
                  : platform === "darwin"
                    ? gt`Open Finder`
                    : gt`Open file manager`}
              </Button>
            ) : null}
            <Button variant="ghost" disabled={isBusy} onClick={props.onClose}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={goal === null || isBusy}>
              <span className="max-w-56 truncate">
                {goalName === null
                  ? gt({ context: "verb, add a project folder" })`Add`
                  : existing
                    ? gt`Open ${{ name: goalName }}`
                    : gt`Add ${{ name: goalName }}`}
              </span>
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
