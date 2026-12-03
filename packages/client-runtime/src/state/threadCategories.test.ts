import { describe, expect, it } from "vite-plus/test";

import {
  listThreadCategories,
  normalizeThreadCategory,
  threadCategory,
  threadCategoryTagChanges,
} from "./threadCategories.ts";

describe("thread categories", () => {
  it("reads the category tag and ignores other tags", () => {
    expect(threadCategory(["agent:review", "category:Work"])).toBe("Work");
    expect(threadCategory(["agent:review"])).toBeNull();
    expect(threadCategory(undefined)).toBeNull();
  });

  it("moves a thread between categories with one removal and one addition", () => {
    expect(threadCategoryTagChanges(["keep", "category:Old"], "New")).toEqual([
      { tag: "category:Old", tagged: false },
      { tag: "category:New", tagged: true },
    ]);
    expect(threadCategoryTagChanges(["category:Same"], "Same")).toEqual([]);
    expect(threadCategoryTagChanges(["keep", "category:Old"], null)).toEqual([
      { tag: "category:Old", tagged: false },
    ]);
  });

  it("normalizes names and rejects ones that cannot be tags", () => {
    expect(normalizeThreadCategory("  Side   projects ")).toBe("Side projects");
    expect(normalizeThreadCategory("   ")).toBeNull();
    expect(normalizeThreadCategory("x".repeat(56))).toBeNull();
  });

  it("lists categories in use once, sorted", () => {
    expect(
      listThreadCategories([["category:work"], ["category:Personal"], ["category:work"], []]),
    ).toEqual(["Personal", "work"]);
  });
});
