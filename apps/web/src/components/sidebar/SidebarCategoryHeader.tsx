import { ChevronDownIcon, TagIcon } from "lucide-react";
import { memo } from "react";

import { cn } from "~/lib/utils";

/** The header of a thread category in the sidebar's Active section. */
export const SidebarCategoryHeader = memo(function SidebarCategoryHeader(props: {
  name: string;
  count: number;
  collapsed: boolean;
  onToggle: (name: string) => void;
}) {
  const { name, count, collapsed } = props;
  return (
    <li data-testid="sidebar-category" className="relative mt-2 list-none first:mt-0">
      <button
        type="button"
        data-sidebar-row={`category:${name}`}
        aria-expanded={!collapsed}
        onClick={() => props.onToggle(name)}
        className="flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <TagIcon aria-hidden className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-sidebar-foreground/90">
          {name}
        </span>
        {collapsed ? (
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
