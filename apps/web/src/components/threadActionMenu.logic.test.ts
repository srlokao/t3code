import { describe, expect, it } from "vite-plus/test";

import { buildThreadActionMenuItems, type ThreadActionMenuState } from "./threadActionMenu.logic";

const baseState: ThreadActionMenuState = {
  canOperate: true,
  branch: null,
  projectFilter: null,
  isPinned: false,
  isSettled: false,
  autoSettleEnabled: true,
  isSnoozed: false,
  canSnoozeNow: true,
  isRegeneratingTitle: false,
  isRunning: false,
  hasCompletedRun: true,
  supports: {
    settlement: true,
    autoSettleOptOut: true,
    snooze: true,
    pinning: true,
    titleRegeneration: true,
  },
  snoozePresets: [
    { id: "hour", label: "In 1 hour", whenLabel: "3:00 PM", snoozedUntil: "2026-08-07T15:00:00Z" },
  ],
};

describe("buildThreadActionMenuItems", () => {
  it.each([false, true])(
    "disables both lifecycle directions without permission (reversed: %s)",
    (reversed) => {
      const items = buildThreadActionMenuItems({
        ...baseState,
        canOperate: false,
        isPinned: reversed,
        isSettled: reversed,
        isSnoozed: reversed,
      });
      const expected = reversed
        ? [
            "unpin",
            "unsettle",
            "unsnooze",
            "rename",
            "regenerate-title",
            "duplicate",
            "auto-settle",
            "archive",
            "delete",
          ]
        : [
            "pin",
            "settle",
            "snooze",
            "rename",
            "regenerate-title",
            "duplicate",
            "auto-settle",
            "archive",
            "delete",
          ];
      expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(expected);
      expect(
        items.find((item) => item.id === "snooze")?.children?.every((child) => child.disabled) ??
          true,
      ).toBe(true);
    },
  );

  it("disables archive, moving and turning into a project while the thread is running", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      isRunning: true,
      canTurnIntoProject: true,
      canContinueElsewhere: true,
    });
    expect(items.find((item) => item.id === "archive")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "turn-into-project")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "continue-elsewhere")?.disabled).toBe(true);
  });

  it.each([
    ["while the thread is running", { isRunning: true }],
    ["before any run has completed", { hasCompletedRun: false }],
  ])("omits mark unread %s", (_, overrides) => {
    const items = buildThreadActionMenuItems({ ...baseState, ...overrides });
    expect(items.map((item) => item.id)).not.toContain("mark-unread");
  });

  it("disables only rename where no inline title editor exists", () => {
    const items = buildThreadActionMenuItems({ ...baseState, canRename: false });
    expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(["rename"]);
  });

  it("offers categories in use, a new one, and removal only when filed", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      category: { current: "Work", available: ["Personal", "Work"] },
    });
    const children = items.find((item) => item.id === "category")?.children ?? [];
    expect(children.map((child) => [child.id, child.checked ?? false])).toEqual([
      ["category-set:Personal", false],
      ["category-set:Work", true],
      ["category-new", false],
      ["category-clear", false],
    ]);
    const unfiled = buildThreadActionMenuItems({
      ...baseState,
      category: { current: null, available: [] },
    });
    expect(
      unfiled.find((item) => item.id === "category")?.children?.map((child) => child.id),
    ).toEqual(["category-new"]);
  });

  it("offers the project's folders, a new one, and removal only when filed", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      folder: {
        current: "f2",
        available: [
          { id: "f1", label: "Bugs" },
          { id: "f2", label: "Work" },
        ],
      },
    });
    const children = items.find((item) => item.id === "folder")?.children ?? [];
    expect(children.map((child) => [child.id, child.label, child.checked ?? false])).toEqual([
      ["folder-set:f1", "Bugs", false],
      ["folder-set:f2", "Work", true],
      ["folder-new", "New folder…", false],
      ["folder-clear", "Remove from folder", false],
    ]);
  });

  it("duplicates only a thread with a completed turn", () => {
    const duplicate = (hasCompletedRun: boolean) =>
      buildThreadActionMenuItems({ ...baseState, hasCompletedRun }).find(
        (item) => item.id === "duplicate",
      );
    expect(duplicate(false)?.disabled).toBe(true);
    expect(duplicate(true)?.disabled).toBe(false);
  });
});
