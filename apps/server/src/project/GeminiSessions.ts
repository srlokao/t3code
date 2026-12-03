import * as NodeCrypto from "node:crypto";

import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import type { ImportedHistoryMessage } from "../orchestration-v2/importedHistory.ts";

// Gemini CLI stores chats in ~/.gemini/tmp/<project>/chats/*.json, where <project> is the
// SHA-256 of the project root or, in newer CLIs, a name with the root in `.project_root`.

const MAX_SESSIONS = 100;
const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_MESSAGES = 200;

export interface GeminiSession {
  readonly providerSessionId: string;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly messages: ReadonlyArray<ImportedHistoryMessage & { role: "user" | "assistant" }>;
  readonly omittedMessageCount: number;
}

function isoOr(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const parsed = DateTime.make(value);
  return parsed._tag === "Some" ? DateTime.formatIso(parsed.value) : fallback;
}

function messageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part) =>
      typeof part === "string"
        ? part
        : part !== null && typeof part === "object" && typeof part.text === "string"
          ? part.text
          : "",
    )
    .join("");
}

function titleFrom(text: string): string {
  const line = text.trim().split("\n", 1)[0]?.trim() ?? "";
  return line.length > 80 ? `${line.slice(0, 79)}…` : line;
}

/** Reads one Gemini CLI chat file's JSON; null when it holds no conversation. */
export function parseGeminiSession(json: unknown, fallbackAt: string): GeminiSession | null {
  if (json === null || typeof json !== "object") return null;
  const record = json as Record<string, unknown>;
  if (typeof record.sessionId !== "string" || record.sessionId.trim() === "") return null;
  if (!Array.isArray(record.messages)) return null;
  const createdAt = isoOr(record.startTime, fallbackAt);
  const updatedAt = isoOr(record.lastUpdated, createdAt);
  const all = record.messages.flatMap((entry) => {
    if (entry === null || typeof entry !== "object") return [];
    const role = entry.type === "user" ? "user" : entry.type === "gemini" ? "assistant" : null;
    const text = messageText(entry.content).trim();
    if (role === null || text === "") return [];
    return [{ role, text, createdAt: isoOr(entry.timestamp, updatedAt) } as const];
  });
  const firstUser = all.find((message) => message.role === "user");
  if (firstUser === undefined) return null;
  const kept =
    all.length <= MAX_MESSAGES
      ? all
      : [firstUser, ...all.slice(all.indexOf(firstUser) + 1).slice(-(MAX_MESSAGES - 1))];
  return {
    providerSessionId: record.sessionId.trim(),
    title: titleFrom(firstUser.text) || "Gemini conversation",
    createdAt,
    updatedAt,
    messages: kept,
    omittedMessageCount: all.length - kept.length,
  };
}

/** The workspace root's Gemini CLI conversations, most recent first. */
export const readGeminiSessions = Effect.fn("GeminiSessions.read")(function* (
  workspaceRoot: string,
  homeDir: string,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const tmpDir = path.join(homeDir, ".gemini", "tmp");
  const root = path.resolve(workspaceRoot);
  const hash = NodeCrypto.createHash("sha256").update(root).digest("hex");
  const projectDirs = yield* fileSystem.readDirectory(tmpDir).pipe(
    Effect.orElseSucceed((): ReadonlyArray<string> => []),
    Effect.flatMap((names) =>
      Effect.filter(names, (name) =>
        name === hash
          ? Effect.succeed(true)
          : fileSystem.readFileString(path.join(tmpDir, name, ".project_root")).pipe(
              Effect.map((content) => path.resolve(content.trim()) === root),
              Effect.orElseSucceed(() => false),
            ),
      ),
    ),
  );
  const files = (yield* Effect.forEach(projectDirs, (dir) => {
    const chats = path.join(tmpDir, dir, "chats");
    return fileSystem.readDirectory(chats).pipe(
      Effect.map((names) =>
        names.filter((name) => name.endsWith(".json")).map((name) => path.join(chats, name)),
      ),
      Effect.orElseSucceed((): ReadonlyArray<string> => []),
    );
  })).flat();
  const sessions = yield* Effect.forEach(files, (file) =>
    Effect.gen(function* () {
      const info = yield* fileSystem.stat(file);
      if (info.type !== "File" || Number(info.size) > MAX_FILE_BYTES) return null;
      const fallbackAt = DateTime.formatIso(
        info.mtime._tag === "Some"
          ? DateTime.fromDateUnsafe(info.mtime.value)
          : DateTime.makeUnsafe(0),
      );
      const content = yield* fileSystem.readFileString(file);
      return parseGeminiSession(JSON.parse(content), fallbackAt);
    }).pipe(Effect.orElseSucceed(() => null)),
  );
  const byId = new Map<string, GeminiSession>();
  for (const session of sessions) {
    if (session === null) continue;
    const existing = byId.get(session.providerSessionId);
    if (existing === undefined || existing.updatedAt < session.updatedAt) {
      byId.set(session.providerSessionId, session);
    }
  }
  return [...byId.values()]
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, MAX_SESSIONS);
});
