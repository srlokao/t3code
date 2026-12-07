import type { EnvironmentId, ProjectId, ProjectThreadFolder } from "@t3tools/contracts";

/** A thread folder with the project that stores it. */
export interface OwnedThreadFolder extends ProjectThreadFolder {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
}

interface FolderedThread {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly source: { readonly folderId?: string | null | undefined };
}

export type ThreadFolderEntry<T> =
  | {
      readonly kind: "folder";
      readonly folder: OwnedThreadFolder;
      readonly depth: number;
      /** Threads anywhere under the folder. */
      readonly count: number;
      readonly collapsed: boolean;
    }
  | {
      readonly kind: "thread";
      readonly thread: T;
      readonly depth: number;
      /** The folder row it is listed under, or null at the project root. */
      readonly parentFolderId: string | null;
    };

export function ownedThreadFolders(
  projects: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly id: ProjectId;
    readonly threadFolders?: ReadonlyArray<ProjectThreadFolder> | undefined;
  }>,
): OwnedThreadFolder[] {
  return projects.flatMap((project) =>
    (project.threadFolders ?? []).map((folder) => ({
      ...folder,
      environmentId: project.environmentId,
      projectId: project.id,
    })),
  );
}

const ownerKey = (environmentId: string, projectId: string, folderId: string) =>
  `${environmentId}\0${projectId}\0${folderId}`;

/** The folder a thread sits in; a folder its project no longer has reads as none. */
export function threadFolderOf(
  folders: ReadonlyArray<OwnedThreadFolder>,
  thread: FolderedThread,
): OwnedThreadFolder | null {
  const folderId = thread.source.folderId;
  if (folderId == null) return null;
  return (
    folders.find(
      (folder) =>
        folder.id === folderId &&
        folder.environmentId === thread.environmentId &&
        folder.projectId === thread.projectId,
    ) ?? null
  );
}

/**
 * Lays a project's threads out under its folders, folders first, in the
 * threads' own order. A collapsed folder lists only `keep` threads (the open
 * one) at its own depth, so they stay reachable. Threads outside any folder
 * are returned apart, for the caller's preview.
 */
export function layoutThreadFolders<T extends FolderedThread>(input: {
  readonly folders: ReadonlyArray<OwnedThreadFolder>;
  readonly threads: ReadonlyArray<T>;
  readonly collapsedFolderIds: ReadonlySet<string>;
  readonly keep: (thread: T) => boolean;
}): { entries: ThreadFolderEntry<T>[]; rootThreads: T[] } {
  const known = new Map<string, OwnedThreadFolder>();
  for (const folder of input.folders) {
    known.set(ownerKey(folder.environmentId, folder.projectId, folder.id), folder);
  }
  const parentOf = (folder: OwnedThreadFolder) =>
    folder.parentId === null
      ? undefined
      : known.get(ownerKey(folder.environmentId, folder.projectId, folder.parentId));
  const childrenOf = new Map<OwnedThreadFolder | null, OwnedThreadFolder[]>();
  for (const folder of input.folders) {
    const parent = parentOf(folder) ?? null;
    const siblings = childrenOf.get(parent) ?? [];
    siblings.push(folder);
    childrenOf.set(parent, siblings);
  }
  const threadsOf = new Map<OwnedThreadFolder, T[]>();
  const rootThreads: T[] = [];
  for (const thread of input.threads) {
    const folderId = thread.source.folderId;
    const folder =
      folderId == null
        ? undefined
        : known.get(ownerKey(thread.environmentId, thread.projectId, folderId));
    if (folder === undefined) {
      rootThreads.push(thread);
      continue;
    }
    const list = threadsOf.get(folder) ?? [];
    list.push(thread);
    threadsOf.set(folder, list);
  }
  const countOf = (folder: OwnedThreadFolder): number =>
    (threadsOf.get(folder)?.length ?? 0) +
    (childrenOf.get(folder) ?? []).reduce((sum, child) => sum + countOf(child), 0);
  const subtreeThreads = (folder: OwnedThreadFolder): T[] => [
    ...(threadsOf.get(folder) ?? []),
    ...(childrenOf.get(folder) ?? []).flatMap(subtreeThreads),
  ];
  const sortByName = (folders: OwnedThreadFolder[]) =>
    [...folders].toSorted((a, b) => a.name.localeCompare(b.name));
  const entries: ThreadFolderEntry<T>[] = [];
  const visit = (folder: OwnedThreadFolder, depth: number) => {
    const collapsed = input.collapsedFolderIds.has(folder.id);
    entries.push({ kind: "folder", folder, depth, count: countOf(folder), collapsed });
    if (collapsed) {
      for (const thread of subtreeThreads(folder).filter(input.keep)) {
        entries.push({ kind: "thread", thread, depth: depth + 1, parentFolderId: folder.id });
      }
      return;
    }
    for (const child of sortByName(childrenOf.get(folder) ?? [])) visit(child, depth + 1);
    for (const thread of threadsOf.get(folder) ?? []) {
      entries.push({ kind: "thread", thread, depth: depth + 1, parentFolderId: folder.id });
    }
  };
  for (const folder of sortByName(childrenOf.get(null) ?? [])) visit(folder, 0);
  return { entries, rootThreads };
}

export function addThreadFolder(
  folders: ReadonlyArray<ProjectThreadFolder>,
  folder: ProjectThreadFolder,
): ProjectThreadFolder[] {
  return [...folders, folder];
}

export function renameThreadFolder(
  folders: ReadonlyArray<ProjectThreadFolder>,
  folderId: string,
  name: string,
): ProjectThreadFolder[] {
  return folders.map((folder) => (folder.id === folderId ? { ...folder, name } : folder));
}

/** Its subfolders move up to its parent; its threads fall back to the project root. */
export function deleteThreadFolder(
  folders: ReadonlyArray<ProjectThreadFolder>,
  folderId: string,
): ProjectThreadFolder[] {
  const removed = folders.find((folder) => folder.id === folderId);
  if (removed === undefined) return [...folders];
  return folders
    .filter((folder) => folder.id !== folderId)
    .map((folder) =>
      folder.parentId === folderId ? { ...folder, parentId: removed.parentId } : folder,
    );
}

/** Folders a folder can move under: none of its own descendants, nor itself. */
export function threadFolderParentChoices(
  folders: ReadonlyArray<ProjectThreadFolder>,
  folderId: string,
): ProjectThreadFolder[] {
  const blocked = new Set([folderId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const folder of folders) {
      if (folder.parentId !== null && blocked.has(folder.parentId) && !blocked.has(folder.id)) {
        blocked.add(folder.id);
        grew = true;
      }
    }
  }
  return folders.filter((folder) => !blocked.has(folder.id));
}

export function moveThreadFolder(
  folders: ReadonlyArray<ProjectThreadFolder>,
  folderId: string,
  parentId: string | null,
): ProjectThreadFolder[] {
  return folders.map((folder) => (folder.id === folderId ? { ...folder, parentId } : folder));
}

/** A folder's name with its parents', for flat pickers. */
export function threadFolderPath(
  folders: ReadonlyArray<ProjectThreadFolder>,
  folder: ProjectThreadFolder,
): string {
  const names = [folder.name];
  const seen = new Set([folder.id]);
  let parentId = folder.parentId;
  while (parentId !== null && !seen.has(parentId)) {
    seen.add(parentId);
    const parent = folders.find((candidate) => candidate.id === parentId);
    if (parent === undefined) break;
    names.unshift(parent.name);
    parentId = parent.parentId;
  }
  return names.join(" / ");
}
