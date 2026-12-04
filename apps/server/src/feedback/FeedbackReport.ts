import { AgentFeedbackKind, AgentFeedbackTrace } from "@t3tools/contracts";
import { resolveT3McpToolId } from "@t3tools/shared/t3McpToolPresentation";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

// Code points, as the scrubber caps them, so a valid input stays a valid report after redaction.
const FeedbackText = Schema.String.check(Schema.isMaxCodePoints(300));

/** Turns the outline of a requested report covers at least. */
export const FEEDBACK_TRACE_TURNS = 5;

const reportFields = {
  kind: AgentFeedbackKind,
  subject: Schema.String.annotate({
    description: "CajuCode tool name, `cajucode` command, or `general`.",
  }),
  expected: FeedbackText,
  actual: FeedbackText,
  workaround: FeedbackText.annotate({ description: "What you did instead, or empty." }),
  // Annotate before the default: an annotation after it never reaches the JSON schema.
  userRequested: Schema.Boolean.annotate({ description: "The user asked for this report." }).pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(false)),
  ),
};

export const FeedbackInput = Schema.Struct({
  ...reportFields,
  turns: Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))
    .annotate({
      description: "How many recent turns, counting this one, the problem spans.",
    })
    .pipe(Schema.withDecodingDefaultKey(Effect.succeed(1))),
});

export const FeedbackTrace = AgentFeedbackTrace;
export type FeedbackTrace = AgentFeedbackTrace;

const storedFields = {
  id: Schema.String,
  threadId: Schema.NullOr(Schema.String),
  createdAt: Schema.String,
  source: Schema.Literals(["mcp", "cli"]),
  sent: Schema.Boolean,
};

export const FeedbackReport = Schema.Struct({
  ...reportFields,
  ...storedFields,
  trace: Schema.NullOr(FeedbackTrace),
});

/** What `cajucode_feedback` answers: the report, with only the size of what its trace attached. */
export const FeedbackSubmitResult = Schema.Struct({
  ...reportFields,
  ...storedFields,
  trace: Schema.NullOr(FeedbackTrace.mapFields(Struct.omit(["entries"]))),
});

export const FEEDBACK_AWAITING_APPROVAL_NOTE =
  "The user sees this report in a card and chooses there whether to send it and whether to include the conversation. Nothing is sent until they do, and you will not learn their choice. Do not wait for it or send it another way. Call again only if the user asks to change it; that shows a new card.";

/** What `cajucode_feedback` answers for a requested report: shown to the user, not yet sent. */
export const FeedbackAwaitingApproval = Schema.Struct({
  status: Schema.Literal("awaiting_approval"),
  note: Schema.String,
});
export type FeedbackAwaitingApproval = typeof FeedbackAwaitingApproval.Type;

const FEEDBACK_OFF_MESSAGE =
  "Agent feedback is off. Turn it on in CajuCode under Settings > Labs, then try again.";

export class FeedbackOffError extends Schema.TaggedError<FeedbackOffError>()(
  "FeedbackOffError",
  {},
) {
  override get message() {
    return FEEDBACK_OFF_MESSAGE;
  }
}

export type FeedbackSource = "mcp" | "cli";

// Requested reports count when their card is shown, unprompted ones when stored.
export const MAX_REPORTS_PER_TURN = 3;
// Reports from no turn, such as `cajucode feedback`, have no turn to count in.
export const MAX_REPORTS_OUTSIDE_TURNS_PER_HOUR = 10;

// One machine sends a problem (a subject and the failed call it follows) once in this long, so a
// day's reports of a problem count machines. Repeats are kept here and not sent.
export const REPEAT_REPORT_WINDOW_HOURS = 24;

export class FeedbackLimitError extends Schema.TaggedError<FeedbackLimitError>()(
  "FeedbackLimitError",
  { scope: Schema.Literals(["turn", "hour", "cards"]) },
) {
  override get message() {
    switch (this.scope) {
      case "turn":
        return `This turn already sent ${MAX_REPORTS_PER_TURN} agent feedback reports; nothing was sent.`;
      case "cards":
        return `This turn already showed the user ${MAX_REPORTS_PER_TURN} agent feedback reports to approve; nothing was shown.`;
      case "hour":
        return `This machine already sent ${MAX_REPORTS_OUTSIDE_TURNS_PER_HOUR} agent feedback reports outside a turn in the last hour; nothing was sent.`;
    }
  }
}

export class FeedbackNotRequestedError extends Schema.TaggedError<FeedbackNotRequestedError>()(
  "FeedbackNotRequestedError",
  { source: Schema.Literals(["mcp", "cli"]) },
) {
  override get message() {
    return this.source === "cli"
      ? "Agent feedback is set to When I ask: ask your agent in a thread to send it, so you can approve what is sent."
      : "Agent feedback is set to When I ask: send a report only when the user asks for one.";
  }
}

export class FeedbackStorageError extends Schema.TaggedError<FeedbackStorageError>()(
  "FeedbackStorageError",
  { cause: Schema.Defect() },
) {
  override get message() {
    return "Could not save agent feedback.";
  }
}

/** The MCP client label `cajucode feedback` signs in with, so its reports count as `cli`. */
export const FEEDBACK_CLI_CLIENT_LABEL = "cajucode feedback cli";

/** Listed `cajucode` command paths a report may name. A CLI test keeps this in step with binCli. */
const CAJUCODE_CLI_COMMANDS: ReadonlyArray<string> = [
  "t3",
  "cajucode help",
  "cajucode serve",
  "cajucode app",
  "cajucode pair",
  "cajucode auth",
  "cajucode auth connect-device",
  "cajucode auth connect-device approve",
  "cajucode auth connect-device list",
  "cajucode auth connect-device revoke",
  "cajucode auth pairing",
  "cajucode auth pairing create",
  "cajucode auth pairing list",
  "cajucode auth pairing revoke",
  "cajucode auth session",
  "cajucode auth session issue",
  "cajucode auth session list",
  "cajucode auth session revoke",
  "cajucode environment",
  "cajucode environment link",
  "cajucode environment list",
  "cajucode environment unlink",
  "cajucode browser",
  "cajucode browser setup",
  "cajucode project",
  "cajucode project add",
  "cajucode project remove",
  "cajucode project rename",
  "cajucode thread",
  "cajucode thread list",
  "cajucode thread start",
  "cajucode thread send",
  "cajucode thread show",
  "cajucode feedback",
  "cajucode feedback list",
  "cajucode workflow",
  "cajucode workflow start",
  "cajucode workflow list",
  "cajucode workflow show",
  "cajucode workflow resume",
  "cajucode workflow cancel",
  "cajucode workflow signal",
  "cajucode workflow withdraw",
  "cajucode workflow questions",
  "cajucode workflow hooks",
  "cajucode workflow store",
  "cajucode workflow store list",
  "cajucode workflow store set",
  "cajucode workflow store delete",
  "cajucode up",
  "cajucode status",
  "cajucode service",
  "cajucode service install",
  "cajucode service restart",
  "cajucode service uninstall",
  "cajucode service status",
  "cajucode service protect",
  "cajucode update",
  "cajucode install",
  "cajucode uninstall",
  "cajucode theme",
  "cajucode theme set",
  "cajucode theme clear",
  "cajucode theme show",
  "cajucode trace",
  "cajucode trace summary",
  "cajucode doctor",
  "cajucode policy",
  "cajucode policy show",
  "cajucode policy check",
  "cajucode policy templates",
  "cajucode policy settings",
  "cajucode triage",
  "cajucode connect",
  "cajucode connect link",
  "cajucode connect login",
  "cajucode connect logout",
  "cajucode connect publish",
  "cajucode connect status",
  "cajucode connect unlink",
];

export type FeedbackInput = typeof FeedbackInput.Type;
export type FeedbackReport = typeof FeedbackReport.Type;

export const FEEDBACK_SUBJECT_MESSAGE =
  "Set subject to the exact CajuCode tool name, the cajucode command, or `general`.";

// The shared resolver knows the presented tools; the prefix covers the rest, such as these.
// Codex also registers `cajucode-direct` for CajuCode tools it keeps out of Code Mode.
const CAJUCODE_PREFIX =
  /^(?:mcp__(?:cajucode|t3[-_]?code)(?:[-_]direct)?__|(?:cajucode|t3[-_]?code)(?:[-_]direct)?[.:/])/iu;

/** The bare name of a registered CajuCode tool however a provider prefixed it, else undefined. */
export const resolveT3ToolName = (name: string, toolNames: ReadonlyArray<string>) => {
  const tool = resolveT3McpToolId(name) ?? name.replace(CAJUCODE_PREFIX, "");
  if (toolNames.includes(tool)) return tool;
  // OpenCode 2 prefixes tools with `cajucode-<thread>_`, underscores and all: the longest name wins.
  if (!/^cajucode-/iu.test(name)) return undefined;
  return toolNames
    .filter((candidate) => name.endsWith(`_${candidate}`))
    .toSorted((a, b) => b.length - a.length)[0];
};

/** The stored subject, or undefined when the value names no CajuCode tool, `cajucode` command, or `general`. */
export const resolveFeedbackSubject = (value: string, toolNames: ReadonlyArray<string>) => {
  const subject = value.trim();
  if (subject === "general" || CAJUCODE_CLI_COMMANDS.includes(subject)) return subject;
  return resolveT3ToolName(subject, toolNames);
};
