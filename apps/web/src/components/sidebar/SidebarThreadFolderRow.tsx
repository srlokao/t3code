import { useDroppable } from "@dnd-kit/core";
import type { ContextMenuSource } from "@t3tools/contracts";
import { ChevronDownIcon, FolderIcon } from "lucide-react";
import { memo } from "react";

import { cn } from "~/lib/utils";
import { contextMenuSourceOf } from "../../contextMenuSource";
import type { OwnedThreadFolder } from "./projectThreadFolders.logic";

/** What a thread dropped on a folder row (or a project header, for `folder: null`) moves into. */
export interface ThreadFolderDropData {
  readonly threadFolderDrop: true;
  readonly projectKey: string;
  readonly folder: OwnedThreadFolder | null;
}

export function threadFolderDropId(projectKey: string, folderId: string | null) {
  return `thread-folder:${projectKey}:${folderId ?? ""}`;
}

export function isThreadFolderDropData(data: unknown): data is ThreadFolderDropData {
  return typeof data === "object" && data !== null && "threadFolderDrop" in data;
}

export function sidebarThreadFolderRowId(projectKey: string, folderId: string) {
  return `thread-folder:${projectKey}:${folderId}`;
}

/** A user folder of threads inside a boring sidebar project folder. */
export const SidebarThreadFolderRow = memo(function SidebarThreadFolderRow(props: {
  projectKey: string;
  folder: OwnedThreadFolder;
  depth: number;
  count: number;
  collapsed: boolean;
  navigationParent: string;
  onToggle: (folderId: string) => void;
  onContextMenu: (
    folder: OwnedThreadFolder,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
}) {
  const { projectKey, folder, depth, count, collapsed } = props;
  const { setNodeRef, isOver } = useDroppable({
    id: threadFolderDropId(projectKey, folder.id),
    data: { threadFolderDrop: true, projectKey, folder } satisfies ThreadFolderDropData,
  });
  return (
    <li ref={setNodeRef} data-testid="sidebar-thread-folder" className="list-none">
      <button
        type="button"
        data-sidebar-row={sidebarThreadFolderRowId(projectKey, folder.id)}
        data-sidebar-parent={props.navigationParent}
        aria-expanded={!collapsed}
        onClick={() => props.onToggle(folder.id)}
        onContextMenu={(event) => {
          event.preventDefault();
          props.onContextMenu(
            folder,
            { x: event.clientX, y: event.clientY },
            contextMenuSourceOf(event),
          );
        }}
        style={{
          paddingInlineStart: `calc(var(--sidebar-row-content-inset) + ${depth * 0.75}rem)`,
        }}
        className={cn(
          "flex h-8 w-full cursor-pointer items-center gap-2 rounded-(--control-radius) pe-(--sidebar-row-content-inset) text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          isOver && "bg-sidebar-row-hover ring-1 ring-inset ring-ring",
        )}
      >
        <FolderIcon aria-hidden className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-sm text-sidebar-foreground/90">
          {folder.name}
        </span>
        {collapsed && count > 0 ? (
          <span className="text-xs tabular-nums text-sidebar-muted-foreground">{count}</span>
        ) : null}
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
            collapsed && "-rotate-90",
          )}
        />
      </button>
    </li>
  );
});
