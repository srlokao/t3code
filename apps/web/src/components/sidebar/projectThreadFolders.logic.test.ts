import { applyThreadFolderEdits, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  layoutThreadFolders,
  ownedThreadFolders,
  threadFolderParentChoices,
  threadFolderPath,
} from "./projectThreadFolders.logic";

const env = EnvironmentId.make("env-a");
const project = ProjectId.make("project-a");
const other = ProjectId.make("project-b");

const folders = ownedThreadFolders([
  {
    environmentId: env,
    id: project,
    threadFolders: [
      { id: "work", name: "Work", parentId: null },
      { id: "bugs", name: "Bugs", parentId: "work" },
      { id: "archive", name: "Archive", parentId: null },
    ],
  },
]);

const thread = (id: string, folderId: string | null, projectId = project) => ({
  id,
  environmentId: env,
  projectId,
  source: { folderId },
});

describe("layoutThreadFolders", () => {
  it("nests threads under their folders and leaves the rest at the root", () => {
    const threads = [
      thread("t1", "bugs"),
      thread("t2", null),
      thread("t3", "work"),
      thread("t4", "gone"),
      // Another project's thread never lands in this project's folder.
      thread("t5", "work", other),
    ];
    const { entries, rootThreads } = layoutThreadFolders({
      folders,
      threads,
      collapsedFolderIds: new Set(),
      keep: () => false,
    });
    expect(
      entries.map((entry) =>
        entry.kind === "folder"
          ? `${entry.depth}:${entry.folder.name}(${entry.count})`
          : `${entry.depth}:${entry.thread.id}`,
      ),
    ).toEqual(["0:Archive(0)", "0:Work(2)", "1:Bugs(1)", "2:t1", "1:t3"]);
    expect(rootThreads.map((entry) => entry.id)).toEqual(["t2", "t4", "t5"]);
  });

  it("keeps only the open thread of a collapsed folder", () => {
    const { entries } = layoutThreadFolders({
      folders,
      threads: [thread("t1", "bugs"), thread("t3", "work")],
      collapsedFolderIds: new Set(["work"]),
      keep: (candidate) => candidate.id === "t1",
    });
    expect(
      entries.map((entry) => (entry.kind === "folder" ? entry.folder.name : entry.thread.id)),
    ).toEqual(["Archive", "Work", "t1"]);
  });
});

describe("thread folder edits", () => {
  const plain = folders.map(({ id, name, parentId }) => ({ id, name, parentId }));

  it("moves subfolders up when their parent is deleted", () => {
    expect(applyThreadFolderEdits(plain, [{ type: "delete", folderId: "work" }])).toEqual([
      { id: "bugs", name: "Bugs", parentId: null },
      { id: "archive", name: "Archive", parentId: null },
    ]);
  });

  it("applies later edits to the list as it is, ignoring folders that are gone", () => {
    expect(
      applyThreadFolderEdits(plain, [
        { type: "create", folder: { id: "new", name: "New", parentId: null } },
        { type: "rename", folderId: "archive", name: "Old" },
        { type: "move", folderId: "bugs", parentId: "new" },
        { type: "rename", folderId: "missing", name: "Nothing" },
        { type: "move", folderId: "new", parentId: "bugs" },
      ]),
    ).toEqual([
      { id: "work", name: "Work", parentId: null },
      { id: "bugs", name: "Bugs", parentId: "new" },
      { id: "archive", name: "Old", parentId: null },
      { id: "new", name: "New", parentId: null },
    ]);
  });

  it("never offers a folder's own subtree as its parent", () => {
    expect(threadFolderParentChoices(plain, "work").map((folder) => folder.id)).toEqual([
      "archive",
    ]);
  });

  it("names a folder by its path", () => {
    expect(threadFolderPath(plain, plain[1]!)).toBe("Work / Bugs");
  });
});
