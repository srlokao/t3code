import * as Schema from "effect/Schema";
import { IsoDateTime, NonNegativeInt, ProjectId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

export const AgentSessionSource = Schema.Literals(["claudeAgent", "codex", "pi"]);
export type AgentSessionSource = typeof AgentSessionSource.Type;

export const AgentSessionImportSource = Schema.Struct({
  provider: AgentSessionSource,
  providerInstanceId: ProviderInstanceId,
  providerSessionId: TrimmedNonEmptyString,
  filePath: TrimmedNonEmptyString,
  size: NonNegativeInt,
  mtimeMs: Schema.NullOr(Schema.Number),
  device: Schema.Number,
  // A decimal string keeps file IDs above 2^53 (common on NTFS) exact. Older
  // records stored a number.
  inode: Schema.NullOr(Schema.Union([Schema.String, Schema.Number])),
  birthtimeMs: Schema.NullOr(Schema.Number),
});
export type AgentSessionImportSource = typeof AgentSessionImportSource.Type;

export const AgentSessionScanInput = Schema.Struct({});
export type AgentSessionScanInput = typeof AgentSessionScanInput.Type;

export const AgentSessionProjectGit = Schema.Struct({
  remoteKey: Schema.NullOr(Schema.String),
  repository: Schema.NullOr(Schema.String),
});
export type AgentSessionProjectGit = typeof AgentSessionProjectGit.Type;

export const AgentSessionProjectCandidate = Schema.Struct({
  path: TrimmedNonEmptyString,
  title: TrimmedNonEmptyString,
  projectId: Schema.optional(ProjectId),
  sources: Schema.Array(AgentSessionSource),
  threadCount: NonNegativeInt,
  lastActiveAt: Schema.NullOr(IsoDateTime),
  alreadyImported: Schema.Boolean,
  git: Schema.optionalKey(Schema.NullOr(AgentSessionProjectGit)),
});
export type AgentSessionProjectCandidate = typeof AgentSessionProjectCandidate.Type;

export const AgentSessionScanResult = Schema.Struct({
  candidates: Schema.Array(AgentSessionProjectCandidate),
  scannedAt: IsoDateTime,
  truncated: Schema.optional(Schema.Boolean),
});
export type AgentSessionScanResult = typeof AgentSessionScanResult.Type;

export const AgentSessionImportInput = Schema.Struct({
  projectId: ProjectId,
  expectedWorkspaceRoot: Schema.optional(TrimmedNonEmptyString),
  /** Imports only these sessions (by provider session id); omitted imports every recent one. */
  providerSessionIds: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
  /** Imports every session of the folder except these, when providerSessionIds is omitted. */
  excludeProviderSessionIds: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
});
export type AgentSessionImportInput = typeof AgentSessionImportInput.Type;

export class AgentSessionImportProjectNotFoundError extends Schema.TaggedError<AgentSessionImportProjectNotFoundError>()(
  "AgentSessionImportProjectNotFoundError",
  { projectId: ProjectId },
) {
  override get message(): string {
    return `Project '${this.projectId}' does not exist.`;
  }
}

export class AgentSessionImportProjectChangedError extends Schema.TaggedError<AgentSessionImportProjectChangedError>()(
  "AgentSessionImportProjectChangedError",
  { projectId: ProjectId },
) {
  override get message(): string {
    return `Project '${this.projectId}' changed directories. Scan for projects again before importing history.`;
  }
}

/** A project's sessions, or those of a folder that has no project yet. */
export const AgentSessionListInput = Schema.Union([
  Schema.Struct({ projectId: ProjectId }),
  Schema.Struct({ workspaceRoot: TrimmedNonEmptyString }),
]);
export type AgentSessionListInput = typeof AgentSessionListInput.Type;

export const AgentSessionSummary = Schema.Struct({
  // Gemini CLI conversations import as history only: there is no Gemini provider to resume them.
  provider: Schema.Literals(["claudeAgent", "codex", "pi", "gemini"]),
  providerSessionId: TrimmedNonEmptyString,
  title: Schema.String,
  updatedAt: IsoDateTime,
  messageCount: NonNegativeInt,
});
export type AgentSessionSummary = typeof AgentSessionSummary.Type;

export const AgentSessionListResult = Schema.Struct({
  /** Sessions not imported yet, most recent first. */
  sessions: Schema.Array(AgentSessionSummary),
});
export type AgentSessionListResult = typeof AgentSessionListResult.Type;

export const AgentSessionImportResult = Schema.Struct({
  importedCount: NonNegativeInt,
  skippedCount: NonNegativeInt,
});
export type AgentSessionImportResult = typeof AgentSessionImportResult.Type;

export const AgentSessionImportAllInput = Schema.Struct({
  projects: Schema.Array(
    Schema.Struct({
      /** A scanned folder; it becomes a project when there is none for it yet. */
      workspaceRoot: TrimmedNonEmptyString,
      title: TrimmedNonEmptyString,
      /** Imports only these sessions; omitted imports every session of the folder. */
      providerSessionIds: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
      /** Imports every session of the folder except these, when providerSessionIds is omitted. */
      excludeProviderSessionIds: Schema.optionalKey(Schema.Array(TrimmedNonEmptyString)),
    }),
  ),
});
export type AgentSessionImportAllInput = typeof AgentSessionImportAllInput.Type;

export const AgentSessionImportAllResult = Schema.Struct({
  importedCount: NonNegativeInt,
  skippedCount: NonNegativeInt,
  createdProjectCount: NonNegativeInt,
  /** Folders that could not become a project. */
  failedProjectCount: NonNegativeInt,
});
export type AgentSessionImportAllResult = typeof AgentSessionImportAllResult.Type;

export class AgentSessionScanError extends Schema.TaggedError<AgentSessionScanError>()(
  "AgentSessionScanError",
  {
    operation: Schema.Literals(["read-settings", "read-projects"]),
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Failed to scan agent sessions during ${this.operation}.`;
  }
}
