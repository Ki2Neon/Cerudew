import { useVirtualizer } from "@tanstack/react-virtual";
import type { RefObject } from "react";

/**
 * Rust owns row order and supplies one IPC page. TanStack stores measurements
 * per virtual item, so measure fixed-size groups and expand only visible groups
 * into rows. The final group may be partial while search results are streaming.
 */
export function useWorkspaceRows<T>(
  container: RefObject<HTMLDivElement | null>,
  total: number,
  start: number,
  rows: readonly T[],
  height: number,
  groupSize: number,
) {
  const virtual = useVirtualizer({
    count: Math.ceil(total / groupSize),
    getScrollElement: () => container.current,
    estimateSize: () => groupSize * height,
    overscan: 1,
  });
  const groups = virtual.getVirtualItems();
  const first = groups.length ? groups[0].index * groupSize : start;
  const end = groups.length ? Math.min(total, (groups[groups.length - 1].index + 1) * groupSize) : start;
  const offset = Math.max(first, start);
  const visible = rows.slice(offset - start, Math.max(0, end - start));
  return {
    height: total * height,
    items: visible.map((row, i) => ({ row, index: offset + i, top: (offset + i) * height })),
    // Fetch before the viewport reaches the page edge, leaving space above
    // for a short reverse scroll without another IPC request.
    next: first >= start && end <= start + rows.length ? start : Math.max(0, first - groupSize),
  };
}
