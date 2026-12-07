import type {
  AgentSessionProjectCandidate,
  AgentSessionSummary,
  EnvironmentId,
  ProjectId,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useProjectScans } from "../../onboarding/useProjectScans";
import {
  agentSessionImport,
  agentSessionImportAll,
  agentSessionList,
} from "../../state/agentSessions";
import { useAtomCommand } from "../../state/use-atom-command";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { toastManager } from "../ui/toast";

const SOURCE_LABELS: Record<AgentSessionSummary["provider"], string> = {
  claudeAgent: "Claude Code",
  codex: "Codex",
  pi: "Pi",
  gemini: "Gemini CLI",
};

type ListState =
  | { readonly tag: "loading" }
  | { readonly tag: "failed" }
  | { readonly tag: "ready"; readonly sessions: ReadonlyArray<AgentSessionSummary> };

/** Lets the user pick which of a checkout's recent agent conversations to import. */
export function ImportConversationsButton(props: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  workspaceRoot: string;
  disabled?: boolean;
}) {
  const listSessions = useAtomCommand(agentSessionList, { reportFailure: false });
  const [list, setList] = useState<ListState | null>(null);
  const load = () => {
    setList({ tag: "loading" });
    void listSessions({
      environmentId: props.environmentId,
      input: { projectId: props.projectId },
    }).then((result) =>
      setList(
        result._tag === "Success"
          ? { tag: "ready", sessions: result.value.sessions }
          : { tag: "failed" },
      ),
    );
  };
  return (
    <>
      <Button size="sm" variant="outline" disabled={props.disabled} onClick={load}>
        <T>Import conversations</T>
      </Button>
      {list ? (
        <ImportConversationsDialog
          {...props}
          list={list}
          onRetry={load}
          onClose={() => setList(null)}
        />
      ) : null}
    </>
  );
}

function ImportConversationsDialog(props: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  workspaceRoot: string;
  list: ListState;
  onRetry: () => void;
  onClose: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const importSessions = useAtomCommand(agentSessionImport, { reportFailure: false });
  const { list } = props;
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [importing, setImporting] = useState(false);

  const toggle = (id: string, checked: boolean) => {
    const next = new Set(selected);
    if (checked) next.add(id);
    else next.delete(id);
    setSelected(next);
  };

  const submit = async () => {
    setImporting(true);
    const result = await importSessions({
      environmentId: props.environmentId,
      input: {
        projectId: props.projectId,
        expectedWorkspaceRoot: props.workspaceRoot,
        providerSessionIds: [...selected],
      },
    });
    setImporting(false);
    if (result._tag !== "Success") {
      toastManager.add({ type: "error", title: gt`Could not import conversations` });
      return;
    }
    toastManager.add({
      type: "success",
      title: gt`Imported ${{ count: result.value.importedCount }} conversations`,
    });
    props.onClose();
  };

  const sessions = list.tag === "ready" ? list.sessions : [];
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !importing) props.onClose();
      }}
    >
      <DialogPopup className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <T>Import conversations</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Choose recent Claude Code, Codex, Pi, or Gemini CLI conversations from this folder to
              continue in CajuCode. Gemini conversations bring their history and continue with your
              default agent.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {list.tag === "loading" ? (
            <p className="text-sm text-muted-foreground">
              <T>Looking for conversations…</T>
            </p>
          ) : list.tag === "failed" ? (
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">
                <T>Could not read conversations from this folder.</T>
              </p>
              <Button size="sm" variant="outline" onClick={props.onRetry}>
                <T>Retry</T>
              </Button>
            </div>
          ) : sessions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              <T>No conversations left to import from this folder.</T>
            </p>
          ) : (
            <ul className="flex max-h-80 flex-col gap-1 overflow-y-auto">
              {sessions.map((session) => (
                <li key={session.providerSessionId}>
                  <label className="flex cursor-pointer items-start gap-3 rounded-md px-2 py-1.5 hover:bg-accent">
                    <Checkbox
                      className="mt-0.5"
                      checked={selected.has(session.providerSessionId)}
                      onCheckedChange={(checked) =>
                        toggle(session.providerSessionId, checked === true)
                      }
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm">{session.title}</span>
                      <span className="block text-xs text-muted-foreground">
                        {SOURCE_LABELS[session.provider]} ·{" "}
                        {formatRelativeTimeLabel(session.updatedAt, undefined, messages)} ·{" "}
                        {gt`${{ count: session.messageCount }} messages`}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={importing} onClick={props.onClose}>
            <T>Cancel</T>
          </Button>
          <Button disabled={importing || selected.size === 0} onClick={() => void submit()}>
            {importing ? (
              <T>Importing…</T>
            ) : selected.size === 0 ? (
              <T context="verb, imports conversations">Import</T>
            ) : (
              gt`Import ${{ count: selected.size }} selected`
            )}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

type FolderPick =
  | { readonly kind: "all"; readonly except: ReadonlySet<string> }
  | { readonly kind: "some"; readonly picked: ReadonlySet<string> };

/** Imports agent conversations from every scanned folder, creating the projects that are missing. */
export function ImportAllConversationsButton(props: { environmentId: EnvironmentId }) {
  const canImport = useAtomValue(agentSessionImportAll.permissionAtom(props.environmentId));
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="outline" disabled={!canImport} onClick={() => setOpen(true)}>
        <T>Import conversations</T>
      </Button>
      {open ? (
        <ImportAllConversationsDialog
          environmentId={props.environmentId}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  );
}

function ImportAllConversationsDialog(props: {
  environmentId: EnvironmentId;
  onClose: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [scan] = useProjectScans([props.environmentId]);
  const importAll = useAtomCommand(agentSessionImportAll, { reportFailure: false });
  const [picks, setPicks] = useState<ReadonlyMap<string, FolderPick>>(new Map());
  const [importing, setImporting] = useState(false);
  const candidates = scan?.data?.candidates ?? [];

  const setPick = (path: string, pick: FolderPick | null) => {
    const next = new Map(picks);
    if (pick === null || (pick.kind === "some" && pick.picked.size === 0)) next.delete(path);
    else next.set(path, pick);
    setPicks(next);
  };

  const submit = async () => {
    setImporting(true);
    const result = await importAll({
      environmentId: props.environmentId,
      input: {
        projects: candidates.flatMap((candidate) => {
          const pick = picks.get(candidate.path);
          if (pick === undefined) return [];
          return [
            {
              workspaceRoot: candidate.path,
              title: candidate.title,
              ...(pick.kind === "some"
                ? { providerSessionIds: [...pick.picked] }
                : pick.except.size > 0
                  ? { excludeProviderSessionIds: [...pick.except] }
                  : {}),
            },
          ];
        }),
      },
    });
    setImporting(false);
    if (result._tag !== "Success") {
      toastManager.add({ type: "error", title: gt`Could not import conversations` });
      return;
    }
    const { importedCount, createdProjectCount, failedProjectCount } = result.value;
    toastManager.add({
      type: failedProjectCount > 0 ? "warning" : "success",
      title: gt`Imported ${{ count: importedCount }} conversations`,
      description:
        failedProjectCount > 0
          ? gt`${{ count: failedProjectCount }} folders could not become projects.`
          : createdProjectCount > 0
            ? gt`Added ${{ count: createdProjectCount }} new projects.`
            : undefined,
    });
    scan?.refresh();
    props.onClose();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !importing) props.onClose();
      }}
    >
      <DialogPopup className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <T>Import conversations</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Claude Code, Codex, and Pi conversations on this machine, grouped by folder. A folder
              you pick becomes a project if it is not one yet. Pick a folder to import all its
              conversations, or open it to choose some.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {scan === undefined || (scan.isPending && candidates.length === 0) ? (
            <p className="text-sm text-muted-foreground">
              <T>Looking for conversations…</T>
            </p>
          ) : scan.error !== null && candidates.length === 0 ? (
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">{scan.error}</p>
              <Button size="sm" variant="outline" onClick={scan.refresh}>
                <T>Retry</T>
              </Button>
            </div>
          ) : candidates.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              <T>No conversations found on this machine.</T>
            </p>
          ) : (
            <ul className="flex max-h-[28rem] flex-col gap-1 overflow-y-auto">
              {candidates.map((candidate) => (
                <ImportFolderRow
                  key={candidate.path}
                  environmentId={props.environmentId}
                  candidate={candidate}
                  pick={picks.get(candidate.path) ?? null}
                  onPick={(pick) => setPick(candidate.path, pick)}
                  messages={messages}
                />
              ))}
            </ul>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" disabled={importing} onClick={props.onClose}>
            <T>Cancel</T>
          </Button>
          <Button disabled={importing || picks.size === 0} onClick={() => void submit()}>
            {importing ? (
              <T>Importing…</T>
            ) : picks.size === 0 ? (
              <T context="verb, imports conversations">Import</T>
            ) : (
              gt`Import from ${{ count: picks.size }} folders`
            )}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function ImportFolderRow(props: {
  environmentId: EnvironmentId;
  candidate: AgentSessionProjectCandidate;
  pick: FolderPick | null;
  onPick: (pick: FolderPick | null) => void;
  messages: ReturnType<typeof useMessages>;
}) {
  const gt = useGT();
  const { candidate, pick } = props;
  const listSessions = useAtomCommand(agentSessionList, { reportFailure: false });
  const [list, setList] = useState<ListState | null>(null);
  const load = () => {
    setList({ tag: "loading" });
    void listSessions({
      environmentId: props.environmentId,
      input:
        candidate.projectId === undefined
          ? { workspaceRoot: candidate.path }
          : { projectId: candidate.projectId },
    }).then((result) =>
      setList(
        result._tag === "Success"
          ? { tag: "ready", sessions: result.value.sessions }
          : { tag: "failed" },
      ),
    );
  };
  const sessions = list?.tag === "ready" ? list.sessions : [];
  const allPicked = pick?.kind === "all" && pick.except.size === 0;
  const picked = (sessionId: string) => {
    if (pick === null) return false;
    return pick.kind === "all" ? !pick.except.has(sessionId) : pick.picked.has(sessionId);
  };
  const toggleSession = (sessionId: string, checked: boolean) => {
    if (pick?.kind === "all") {
      const except = new Set(pick.except);
      if (checked) except.delete(sessionId);
      else except.add(sessionId);
      const noneLeft = sessions.every((session) => except.has(session.providerSessionId));
      props.onPick(noneLeft ? null : { kind: "all", except });
      return;
    }
    const next = new Set(pick?.picked);
    if (checked) next.add(sessionId);
    else next.delete(sessionId);
    props.onPick({ kind: "some", picked: next });
  };
  return (
    <li className="rounded-md">
      <div className="flex items-start gap-3 rounded-md px-2 py-1.5 hover:bg-accent">
        <Checkbox
          className="mt-0.5"
          aria-label={gt`Import all conversations from ${{ folder: candidate.title }}`}
          checked={allPicked}
          indeterminate={pick !== null && !allPicked}
          onCheckedChange={(checked) =>
            props.onPick(checked === true ? { kind: "all", except: new Set<string>() } : null)
          }
        />
        <button
          type="button"
          className="min-w-0 flex-1 text-start"
          aria-expanded={list !== null}
          onClick={() => (list === null ? load() : setList(null))}
        >
          <span className="block truncate text-sm">
            {candidate.title}
            {candidate.alreadyImported ? (
              <span className="text-muted-foreground">
                {" · "}
                <T>Already a project</T>
              </span>
            ) : null}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {candidate.sources.map((source) => SOURCE_LABELS[source]).join(", ")} ·{" "}
            {gt`${{ count: candidate.threadCount }} conversations`}
            {candidate.lastActiveAt
              ? ` · ${formatRelativeTimeLabel(candidate.lastActiveAt, undefined, props.messages)}`
              : null}
            {" · "}
            {candidate.path}
          </span>
        </button>
      </div>
      {list === null ? null : list.tag === "loading" ? (
        <p className="ps-9 pb-1.5 text-xs text-muted-foreground">
          <T>Looking for conversations…</T>
        </p>
      ) : list.tag === "failed" ? (
        <p className="ps-9 pb-1.5 text-xs text-muted-foreground">
          <T>Could not read conversations from this folder.</T>
        </p>
      ) : sessions.length === 0 ? (
        <p className="ps-9 pb-1.5 text-xs text-muted-foreground">
          <T>No conversations left to import from this folder.</T>
        </p>
      ) : (
        <ul className="flex flex-col ps-7">
          {sessions.map((session) => (
            <li key={session.providerSessionId}>
              <label className="flex cursor-pointer items-start gap-3 rounded-md px-2 py-1 hover:bg-accent">
                <Checkbox
                  className="mt-0.5"
                  checked={picked(session.providerSessionId)}
                  onCheckedChange={(checked) =>
                    toggleSession(session.providerSessionId, checked === true)
                  }
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{session.title}</span>
                  <span className="block text-xs text-muted-foreground">
                    {SOURCE_LABELS[session.provider]} ·{" "}
                    {formatRelativeTimeLabel(session.updatedAt, undefined, props.messages)} ·{" "}
                    {gt`${{ count: session.messageCount }} messages`}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
