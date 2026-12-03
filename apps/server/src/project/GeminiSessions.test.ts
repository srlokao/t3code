import * as NodeCrypto from "node:crypto";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { parseGeminiSession, readGeminiSessions } from "./GeminiSessions.ts";

const chat = (sessionId: string, lastUpdated: string, text = "Fix the login bug") => ({
  sessionId,
  projectHash: "ignored",
  startTime: "2026-11-01T10:00:00.000Z",
  lastUpdated,
  messages: [
    { id: "1", timestamp: "2026-11-01T10:00:00.000Z", type: "user", content: text },
    { id: "2", timestamp: "2026-11-01T10:00:05.000Z", type: "info", content: "Tool ran" },
    {
      id: "3",
      timestamp: "2026-11-01T10:00:10.000Z",
      type: "gemini",
      content: [{ text: "Found it " }, { text: "in auth.ts." }],
    },
  ],
});

it("keeps user and Gemini messages and titles the conversation by its first prompt", () => {
  const session = parseGeminiSession(
    chat("abc", "2026-11-01T10:01:00.000Z"),
    "2026-01-01T00:00:00.000Z",
  );
  assert.deepStrictEqual(session, {
    providerSessionId: "abc",
    title: "Fix the login bug",
    createdAt: "2026-11-01T10:00:00.000Z",
    updatedAt: "2026-11-01T10:01:00.000Z",
    messages: [
      { role: "user", text: "Fix the login bug", createdAt: "2026-11-01T10:00:00.000Z" },
      { role: "assistant", text: "Found it in auth.ts.", createdAt: "2026-11-01T10:00:10.000Z" },
    ],
    omittedMessageCount: 0,
  });
  assert.isNull(parseGeminiSession({ sessionId: "x", messages: [] }, "2026-01-01T00:00:00.000Z"));
  assert.isNull(parseGeminiSession({ messages: [] }, "2026-01-01T00:00:00.000Z"));
});

it.effect("reads a project's chats from hashed and named Gemini project folders", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const home = yield* fileSystem.makeTempDirectoryScoped({ prefix: "gemini-home-" });
    const root = path.join(home, "work", "app");
    const tmp = path.join(home, ".gemini", "tmp");
    const write = (dir: string, name: string, value: unknown) =>
      fileSystem
        .makeDirectory(path.join(tmp, dir, "chats"), { recursive: true })
        .pipe(
          Effect.andThen(
            fileSystem.writeFileString(path.join(tmp, dir, "chats", name), JSON.stringify(value)),
          ),
        );
    const hash = NodeCrypto.createHash("sha256").update(root).digest("hex");
    yield* write(hash, "session-1.json", chat("older", "2026-11-01T10:00:00.000Z"));
    yield* write("app", "session-2.json", chat("newer", "2026-11-02T10:00:00.000Z"));
    yield* fileSystem.writeFileString(path.join(tmp, "app", ".project_root"), `${root}\n`);
    yield* write("other", "session-3.json", chat("elsewhere", "2026-11-03T10:00:00.000Z"));
    yield* fileSystem.writeFileString(path.join(tmp, "other", "chats", "broken.json"), "{");

    const sessions = yield* readGeminiSessions(root, home);

    assert.deepStrictEqual(
      sessions.map((session) => session.providerSessionId),
      ["newer", "older"],
    );
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
