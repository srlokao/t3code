import type { AgentSessionSummary, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { agentSessionImport, agentSessionList } from "../../state/agentSessions";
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
