// @effect-diagnostics-next-line nodeBuiltinImport:off -- exercises the synchronous startup copy directly.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- exercises the synchronous startup copy directly.
import * as NodePath from "node:path";

import { afterEach, expect, it } from "vite-plus/test";

import { adoptLegacyHome } from "./legacyHome.ts";

const homes: Array<string> = [];
const makeHome = () => {
  const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "legacy-home-"));
  homes.push(home);
  return home;
};
afterEach(() => {
  for (const home of homes.splice(0)) NodeFS.rmSync(home, { recursive: true, force: true });
});

it("copies ~/.t3 into ~/.cajucode once, leaving worktrees and the old folder behind", () => {
  const home = makeHome();
  const legacy = NodePath.join(home, ".t3");
  NodeFS.mkdirSync(NodePath.join(legacy, "userdata"), { recursive: true });
  NodeFS.writeFileSync(NodePath.join(legacy, "userdata", "statev2.sqlite"), "db");
  NodeFS.mkdirSync(NodePath.join(legacy, "worktrees", "app"), { recursive: true });

  expect(adoptLegacyHome(home)).toBe(true);

  const target = NodePath.join(home, ".cajucode");
  expect(NodeFS.readFileSync(NodePath.join(target, "userdata", "statev2.sqlite"), "utf8")).toBe(
    "db",
  );
  expect(NodeFS.existsSync(NodePath.join(target, "worktrees"))).toBe(false);
  expect(NodeFS.existsSync(NodePath.join(legacy, "userdata", "statev2.sqlite"))).toBe(true);

  NodeFS.writeFileSync(NodePath.join(legacy, "userdata", "statev2.sqlite"), "newer");
  expect(adoptLegacyHome(home)).toBe(false);
  expect(NodeFS.readFileSync(NodePath.join(target, "userdata", "statev2.sqlite"), "utf8")).toBe(
    "db",
  );
});

it("does nothing without an old home", () => {
  const home = makeHome();
  expect(adoptLegacyHome(home)).toBe(false);
  expect(NodeFS.existsSync(NodePath.join(home, ".cajucode"))).toBe(false);
});
