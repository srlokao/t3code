import { useEffect, useId, useState } from "react";
import { T, useGT } from "gt-react";
import { create } from "zustand";

import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/dialog";

const MAX_FOLDER_NAME_LENGTH = 80;

type Request = {
  readonly mode: "create" | "rename";
  readonly initialName: string;
  readonly resolve: (name: string | null) => void;
};
const useRequest = create<{ request: Request | null }>(() => ({ request: null }));

/** Asks for a thread folder's name; null when the user cancels. */
export function requestThreadFolderName(
  mode: Request["mode"],
  initialName = "",
): Promise<string | null> {
  useRequest.getState().request?.resolve(null);
  return new Promise((resolve) => useRequest.setState({ request: { mode, initialName, resolve } }));
}

function finish(name: string | null) {
  const request = useRequest.getState().request;
  useRequest.setState({ request: null });
  request?.resolve(name);
}

export function ThreadFolderNameDialogHost() {
  const request = useRequest((state) => state.request);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resolves a pending folder name request with null when the dialog host unmounts
  useEffect(() => () => finish(null), []);
  return request ? <ThreadFolderNameDialog request={request} /> : null;
}

function ThreadFolderNameDialog({ request }: { readonly request: Request }) {
  const gt = useGT();
  const id = useId();
  const [name, setName] = useState(request.initialName);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) finish(null);
      }}
    >
      <DialogPopup className="sm:max-w-sm">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            const trimmed = name.trim();
            if (trimmed.length === 0 || trimmed.length > MAX_FOLDER_NAME_LENGTH) {
              setError(gt`Enter a name of up to ${{ count: MAX_FOLDER_NAME_LENGTH }} characters.`);
              return;
            }
            finish(trimmed);
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {request.mode === "create" ? <T>New folder</T> : <T>Rename folder</T>}
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-name`}>
                <T>Name</T>
              </Label>
              <Input
                id={`${id}-name`}
                autoFocus
                value={name}
                onChange={(event) => {
                  setName(event.target.value);
                  setError(null);
                }}
                aria-invalid={error !== null}
              />
              {error ? <p className="text-destructive-foreground text-sm">{error}</p> : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => finish(null)}>
              <T>Cancel</T>
            </Button>
            <Button type="submit">
              {request.mode === "create" ? <T>Create folder</T> : <T>Rename</T>}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
