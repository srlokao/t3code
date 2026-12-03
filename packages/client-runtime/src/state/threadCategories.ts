/**
 * A category is a thread tag with this prefix, so agents can file threads through the existing
 * tag tool and hidden-tag filters keep working. A thread belongs to at most one category.
 */
const THREAD_CATEGORY_TAG_PREFIX = "category:";
const MAX_CATEGORY_LENGTH = 64 - THREAD_CATEGORY_TAG_PREFIX.length;

export function threadCategory(tags: ReadonlyArray<string> | undefined): string | null {
  for (const tag of tags ?? []) {
    if (tag.startsWith(THREAD_CATEGORY_TAG_PREFIX)) {
      const name = tag.slice(THREAD_CATEGORY_TAG_PREFIX.length).trim();
      if (name !== "") return name;
    }
  }
  return null;
}

/** Null when the name cannot be a category: empty, too long, or more than one line. */
export function normalizeThreadCategory(name: string): string | null {
  const trimmed = name.trim().replace(/\s+/g, " ");
  return trimmed === "" || trimmed.length > MAX_CATEGORY_LENGTH ? null : trimmed;
}

function threadCategoryTag(name: string): string {
  return `${THREAD_CATEGORY_TAG_PREFIX}${name}`;
}

/** Tag changes that file a thread under `next` (or no category), in the order to send them. */
export function threadCategoryTagChanges(
  tags: ReadonlyArray<string> | undefined,
  next: string | null,
): Array<{ readonly tag: string; readonly tagged: boolean }> {
  const changes: Array<{ readonly tag: string; readonly tagged: boolean }> = [];
  const nextTag = next === null ? null : threadCategoryTag(next);
  for (const tag of tags ?? []) {
    if (tag.startsWith(THREAD_CATEGORY_TAG_PREFIX) && tag !== nextTag) {
      changes.push({ tag, tagged: false });
    }
  }
  if (nextTag !== null && !(tags ?? []).includes(nextTag)) {
    changes.push({ tag: nextTag, tagged: true });
  }
  return changes;
}

/** Every category in use, sorted for menus and folders. */
export function listThreadCategories(
  tagLists: Iterable<ReadonlyArray<string> | undefined>,
): string[] {
  const names = new Set<string>();
  for (const tags of tagLists) {
    const name = threadCategory(tags);
    if (name !== null) names.add(name);
  }
  return [...names].sort((left, right) =>
    left.localeCompare(right, undefined, { sensitivity: "base" }),
  );
}
