// @effect-diagnostics-next-line nodeBuiltinImport:off -- runs synchronously before any Effect runtime starts.
import * as NodeFS from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- runs synchronously before any Effect runtime starts.
import * as NodePath from "node:path";

// Worktrees and scratch folders stay put: threads record their absolute paths. Runtime holds
// the old CLI's binaries and service files, which CajuCode reinstalls under its own name.
const LEFT_BEHIND = new Set(["worktrees", "scratch", "runtime", "bin", "dev"]);

/**
 * Copies a T3 Code home (`~/.t3`) into the default CajuCode home once, before anything
 * creates it. The old folder is left untouched as a backup.
 */
export function adoptLegacyHome(homeDirectory: string): boolean {
  const target = NodePath.join(homeDirectory, ".cajucode");
  const legacy = NodePath.join(homeDirectory, ".t3");
  if (
    NodeFS.existsSync(target) ||
    !NodeFS.statSync(legacy, { throwIfNoEntry: false })?.isDirectory()
  ) {
    return false;
  }
  const staging = `${target}.migrating-${process.pid}`;
  NodeFS.rmSync(staging, { recursive: true, force: true });
  NodeFS.cpSync(legacy, staging, {
    recursive: true,
    filter: (source) => {
      const relative = NodePath.relative(legacy, source);
      if (relative === "") return true;
      if (LEFT_BEHIND.has(relative.split(NodePath.sep)[0] ?? "")) return false;
      const stat = NodeFS.lstatSync(source);
      return stat.isDirectory() || stat.isFile() || stat.isSymbolicLink();
    },
  });
  try {
    NodeFS.renameSync(staging, target);
  } catch (error) {
    NodeFS.rmSync(staging, { recursive: true, force: true });
    if (NodeFS.existsSync(target)) return false;
    throw error;
  }
  return true;
}
