// @effect-diagnostics nodeBuiltinImport:off - the test creates a stale link and compares link identity with lstat
import * as NodeFSP from "node:fs/promises";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as HostProcess from "@t3tools/shared/HostProcess";

import {
  makeClaudeContinuationGroupKey,
  makeClaudeEnvironment,
  materializeClaudeAccountHome,
  resolveClaudeConfigDir,
} from "./ClaudeHome.ts";

const dateAt = (input: string) => DateTime.toDateUtc(DateTime.makeUnsafe(input));
const SHARED_OLD = dateAt("2020-01-01T00:00:00Z");
const SHARED_BETWEEN = dateAt("2025-01-01T00:00:00Z");
const SHARED_NEWEST = dateAt("2032-01-01T00:00:00Z");
const ACCOUNT_NEWER = dateAt("2030-01-01T00:00:00Z");

const linkTarget = Effect.fn("ClaudeHome.accountHome.test.linkTarget")(function* (
  linkPath: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  return path.resolve(path.dirname(linkPath), yield* fileSystem.readLink(linkPath));
});

const linkIdentity = (linkPath: string) =>
  Effect.promise(() => NodeFSP.lstat(linkPath, { bigint: true })).pipe(
    Effect.map((stats) => `${stats.dev}:${stats.ino}:${stats.birthtimeNs}`),
  );

const makeHomes = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fileSystem.realPath(
    yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-claude-account-" }),
  );
  return { root, shared: path.join(root, "shared"), account: path.join(root, "account") };
});

it.layer(NodeServices.layer)("ClaudeHome account directory", (it) => {
  it.effect("links shared directories, copies shared settings, and keeps sign-in state out", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { shared, account } = yield* makeHomes;
      yield* fileSystem.makeDirectory(path.join(shared, "skills"), { recursive: true });
      yield* fileSystem.writeFileString(path.join(shared, "skills", "review.md"), "review");
      yield* fileSystem.writeFileString(path.join(shared, "settings.json"), '{"model":"opus"}');
      yield* fileSystem.writeFileString(path.join(shared, ".credentials.json"), "shared-token");
      yield* fileSystem.writeFileString(path.join(shared, ".claude.json"), "{}");
      yield* fileSystem.writeFileString(path.join(shared, ".claude.json.backup.1"), "{}");
      yield* fileSystem.makeDirectory(path.join(shared, "statsig"));
      yield* fileSystem.makeDirectory(path.join(shared, "backups"));
      yield* fileSystem.writeFileString(path.join(shared, "history.jsonl"), "{}");

      yield* materializeClaudeAccountHome({ sharedHomePath: shared, accountHomePath: account });

      expect(yield* fileSystem.exists(path.join(shared, "projects"))).toBe(true);
      expect(yield* linkTarget(path.join(account, "projects"))).toBe(
        path.resolve(shared, "projects"),
      );
      expect(yield* linkTarget(path.join(account, "skills"))).toBe(path.resolve(shared, "skills"));
      expect(yield* fileSystem.readFileString(path.join(account, "skills", "review.md"))).toBe(
        "review",
      );
      expect(yield* fileSystem.readFileString(path.join(account, "settings.json"))).toBe(
        '{"model":"opus"}',
      );
      for (const name of [
        ".credentials.json",
        ".claude.json",
        ".claude.json.backup.1",
        "statsig",
        "backups",
        "history.jsonl",
      ]) {
        expect(yield* fileSystem.exists(path.join(account, name))).toBe(false);
      }
    }),
  );

  it.effect("moves a real account directory aside and links the shared one in its place", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { shared, account } = yield* makeHomes;
      yield* fileSystem.makeDirectory(path.join(shared, "skills"), { recursive: true });
      yield* fileSystem.writeFileString(path.join(shared, "skills", "shared.md"), "shared");
      yield* fileSystem.makeDirectory(path.join(account, "skills"), { recursive: true });
      yield* fileSystem.writeFileString(path.join(account, "skills", "mine.md"), "mine");
      yield* fileSystem.makeDirectory(path.join(account, "skills.account-backup"));
      yield* fileSystem.writeFileString(
        path.join(account, "skills.account-backup", "older.md"),
        "older",
      );

      yield* materializeClaudeAccountHome({ sharedHomePath: shared, accountHomePath: account });

      expect(yield* linkTarget(path.join(account, "skills"))).toBe(path.resolve(shared, "skills"));
      expect(
        yield* fileSystem.readFileString(path.join(account, "skills.account-backup", "older.md")),
      ).toBe("older");
      const backups = (yield* fileSystem.readDirectory(account)).filter((name) =>
        name.startsWith("skills.account-backup-"),
      );
      expect(backups).toHaveLength(1);
      expect(yield* fileSystem.readFileString(path.join(account, ...backups, "mine.md"))).toBe(
        "mine",
      );
    }),
  );

  it.effect("replaces a link that points elsewhere without deleting what it pointed to", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { root, shared, account } = yield* makeHomes;
      yield* fileSystem.makeDirectory(path.join(shared, "skills"), { recursive: true });
      const elsewhere = path.join(root, "elsewhere");
      yield* fileSystem.makeDirectory(elsewhere, { recursive: true });
      yield* fileSystem.writeFileString(path.join(elsewhere, "keep.md"), "keep");
      yield* fileSystem.makeDirectory(account, { recursive: true });
      const platform = yield* HostProcess.Platform;
      yield* Effect.promise(() =>
        NodeFSP.symlink(
          elsewhere,
          path.join(account, "skills"),
          platform === "win32" ? "junction" : "dir",
        ),
      );

      yield* materializeClaudeAccountHome({ sharedHomePath: shared, accountHomePath: account });

      expect(yield* linkTarget(path.join(account, "skills"))).toBe(path.resolve(shared, "skills"));
      expect(yield* fileSystem.readFileString(path.join(elsewhere, "keep.md"))).toBe("keep");
    }),
  );

  it.effect("leaves links and account copies untouched on a second run", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { shared, account } = yield* makeHomes;
      yield* fileSystem.makeDirectory(path.join(shared, "skills"), { recursive: true });
      yield* fileSystem.writeFileString(path.join(shared, "settings.json"), "shared");
      yield* fileSystem.utimes(path.join(shared, "settings.json"), SHARED_OLD, SHARED_OLD);
      const options = { sharedHomePath: shared, accountHomePath: account };

      yield* materializeClaudeAccountHome(options);
      const skillsBefore = yield* linkIdentity(path.join(account, "skills"));
      yield* fileSystem.writeFileString(path.join(account, "settings.json"), "local");
      yield* fileSystem.utimes(path.join(account, "settings.json"), ACCOUNT_NEWER, ACCOUNT_NEWER);

      yield* materializeClaudeAccountHome(options);

      expect(yield* linkIdentity(path.join(account, "skills"))).toBe(skillsBefore);
      expect(yield* fileSystem.readFileString(path.join(account, "settings.json"))).toBe("local");
      const entries = yield* fileSystem.readDirectory(account);
      expect(entries.some((name) => name.includes("account-backup"))).toBe(false);
    }),
  );

  it.effect("copies a shared file only when the shared copy is newer than the account copy", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { shared, account } = yield* makeHomes;
      const options = { sharedHomePath: shared, accountHomePath: account };
      yield* fileSystem.makeDirectory(shared, { recursive: true });
      yield* fileSystem.writeFileString(path.join(shared, "CLAUDE.md"), "v1");
      yield* fileSystem.utimes(path.join(shared, "CLAUDE.md"), SHARED_OLD, SHARED_OLD);

      yield* materializeClaudeAccountHome(options);
      expect(yield* fileSystem.readFileString(path.join(account, "CLAUDE.md"))).toBe("v1");

      yield* fileSystem.writeFileString(path.join(account, "CLAUDE.md"), "local");
      yield* fileSystem.utimes(path.join(account, "CLAUDE.md"), ACCOUNT_NEWER, ACCOUNT_NEWER);
      yield* fileSystem.writeFileString(path.join(shared, "CLAUDE.md"), "v2");
      yield* fileSystem.utimes(path.join(shared, "CLAUDE.md"), SHARED_BETWEEN, SHARED_BETWEEN);
      yield* materializeClaudeAccountHome(options);
      expect(yield* fileSystem.readFileString(path.join(account, "CLAUDE.md"))).toBe("local");

      yield* fileSystem.utimes(path.join(shared, "CLAUDE.md"), SHARED_NEWEST, SHARED_NEWEST);
      yield* materializeClaudeAccountHome(options);
      expect(yield* fileSystem.readFileString(path.join(account, "CLAUDE.md"))).toBe("v2");
    }),
  );

  it.effect("points the spawned Claude at the account directory and resolves the shared home", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { shared, account } = yield* makeHomes;
      const withAccount = { homePath: shared, accountHomePath: account };

      expect(yield* resolveClaudeConfigDir(withAccount)).toBe(account);
      expect((yield* makeClaudeEnvironment(withAccount, {})).CLAUDE_CONFIG_DIR).toBe(account);

      const withoutSharedHome = { homePath: "", accountHomePath: account };
      expect(
        (yield* makeClaudeEnvironment(withoutSharedHome, { CLAUDE_CONFIG_DIR: "/inherited" }))
          .CLAUDE_CONFIG_DIR,
      ).toBe(account);

      const withoutAccount = { homePath: shared, accountHomePath: "" };
      expect(yield* resolveClaudeConfigDir(withoutAccount)).toBe(path.resolve(shared));
      expect((yield* makeClaudeEnvironment(withoutAccount, {})).CLAUDE_CONFIG_DIR).toBe(
        path.resolve(shared),
      );
    }),
  );

  it.effect("keys continuations on the shared home for every account directory", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { shared, account } = yield* makeHomes;
      yield* fileSystem.makeDirectory(shared, { recursive: true });
      const first = { homePath: shared, accountHomePath: path.join(account, "a") };
      const second = { homePath: shared, accountHomePath: path.join(account, "b") };

      expect(yield* makeClaudeContinuationGroupKey(first)).toBe(
        yield* makeClaudeContinuationGroupKey(second),
      );
      expect((yield* makeClaudeEnvironment(first, {})).CLAUDE_CONFIG_DIR).not.toBe(
        (yield* makeClaudeEnvironment(second, {})).CLAUDE_CONFIG_DIR,
      );
    }),
  );
});
