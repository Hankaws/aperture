import { useId, useState } from "react";
import { useModal } from "@/components/ui/use-modal";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ReportLink } from "@/components/ui/report-link";
import { useIdeUi } from "@/lib/ui-store";
import { useWorkspace } from "@/lib/workspace/store";
import { renameFile, renameFolder } from "@/lib/workspace/rename-file";
import { modSymbol } from "@/lib/utils";

export function NewFileDialog() {
  const open = useIdeUi((s) => s.newFileOpen);
  const setOpen = useIdeUi((s) => s.setNewFileOpen);
  const createFile = useWorkspace((s) => s.createFile);
  const [path, setPath] = useState("src/");
  const modal = useModal<HTMLFormElement>(() => setOpen(false));
  const title = useId();

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
      <button
        type="button"
        aria-label="Close"
        tabIndex={-1}
        className="absolute inset-0 bg-bg/70"
        onClick={() => setOpen(false)}
      />
      <form
        ref={modal.ref}
        {...modal.dialogProps}
        aria-labelledby={title}
        className="relative z-10 w-full max-w-md rounded-2xl border border-border bg-elevated p-4"
        onSubmit={(e) => {
          e.preventDefault();
          const clean = path.trim();
          if (!clean) return;
          createFile(clean, "");
          setOpen(false);
          setPath("src/");
        }}
      >
        <h2 id={title} className="text-base font-medium">
          New file
        </h2>
        <p className="mt-1 text-sm text-muted">Path is relative to the workspace root.</p>
        <Input
          autoFocus
          value={path}
          onChange={(e) => setPath(e.target.value)}
          className="mt-4 font-mono"
          placeholder="src/lib/new.ts"
        />
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button type="submit" size="sm">
            Create
          </Button>
        </div>
      </form>
    </div>
  );
}

/**
 * Rename or move a file or a folder: the whole path is editable, with the
 * name selected. TypeScript updates the imports (rename-file.ts).
 */
export function RenameFileDialog() {
  const from = useIdeUi((s) => s.renamePath);
  if (!from) return null;
  return <RenameForm key={from} from={from} />;
}

function RenameForm({ from }: { from: string }) {
  const setFrom = useIdeUi((s) => s.setRenamePath);
  // The tree's folders are not files: a path with no file of its own is a folder.
  const folder = useWorkspace((s) => s.files[from] === undefined);
  const [path, setPath] = useState(from);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const modal = useModal<HTMLFormElement>(() => setFrom(null));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
      <button
        type="button"
        aria-label="Close"
        tabIndex={-1}
        className="absolute inset-0 bg-bg/70"
        onClick={() => setFrom(null)}
      />
      <form
        ref={modal.ref}
        {...modal.dialogProps}
        aria-label={folder ? "Rename folder" : "Rename file"}
        className="relative z-10 w-full max-w-md rounded-2xl border border-border bg-elevated p-4"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          const problem = await (folder ? renameFolder : renameFile)(from, path);
          setBusy(false);
          if (problem) return setError(problem);
          setFrom(null);
        }}
      >
        <h2 className="text-base font-medium">
          {folder ? "Rename or move folder" : "Rename or move"}
        </h2>
        <p className="mt-1 text-sm text-muted">
          {folder
            ? "Every file in it moves. TypeScript updates the imports into and out of it."
            : "A new folder in the path moves it. TypeScript updates every import of it."}
        </p>
        <Input
          autoFocus
          value={path}
          onFocus={(e) => {
            // The name without its extension, as an editor selects it.
            const slash = from.lastIndexOf("/") + 1;
            const dot = folder ? -1 : from.lastIndexOf(".");
            if (e.currentTarget.value === from)
              e.currentTarget.setSelectionRange(slash, dot > slash ? dot : from.length);
          }}
          onChange={(e) => {
            setPath(e.target.value);
            setError("");
          }}
          className="mt-4 font-mono"
          aria-label="New path"
          aria-invalid={Boolean(error)}
          spellCheck={false}
        />
        {error && (
          <p role="alert" className="mt-2 text-sm text-danger">
            {error}
          </p>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={() => setFrom(null)}>
            Cancel
          </Button>
          <Button type="submit" size="sm" disabled={busy}>
            {busy ? "Updating imports…" : "Rename"}
          </Button>
        </div>
      </form>
    </div>
  );
}

export function HelpDialog() {
  const open = useIdeUi((s) => s.helpOpen);
  const setOpen = useIdeUi((s) => s.setHelpOpen);
  const mod = modSymbol();
  const modal = useModal<HTMLDivElement>(() => setOpen(false));
  const title = useId();
  if (!open) return null;

  const steps = [
    {
      n: "1",
      title: "Open a file",
      body: "Single-click previews it (italic tab). Double-click keeps it. Pin from the tab. Open a folder, zip, or GitHub from Open.",
    },
    {
      n: "2",
      title: "Ask Composer",
      body: "Manual mode: Composer plans and waits — edit the steps if you like, click Build it, then Apply. Toggle Crew so Claude and GPT can split a confirmed build. Design Mode strips page scripts; click an element, add a note, send it here.",
    },
    {
      n: "3",
      title: "Apply the diffs",
      body: "Green and red draw in the file. A failing check puts a dot in the margin: hover it for the message. Apply, reject, or undo the run.",
    },
  ];

  const rows = [
    [`${mod}P`, "Go to file"],
    [`${mod}P, then #`, "Go to a symbol: any function, class, type or constant in the project"],
    [`${mod}⇧F`, "Search and replace in every file"],
    [`F12 · ${mod}click`, "Go to definition (TypeScript) · hover a name for its type"],
    ["F2", "Rename a TypeScript name everywhere it is used"],
    [
      "F2 · Delete in Files",
      "Rename or move the file you are on in the tree, or delete it (Undo brings it back)",
    ],
    ["Delete on a tab", "Close the file"],
    ["Shift+F12", "Find every reference to a TypeScript name"],
    [`${mod}.`, "Problems in this file, with TypeScript's quick fixes"],
    [`${mod}⇧M`, "Problems: every type error in the project"],
    [`${mod}⇧Space`, "Parameter hints for the call you are in (they also open on ( and ,)"],
    ["Shift+Alt+O", "Organize imports: drop unused ones and sort the rest"],
    [
      `${mod}⇧R`,
      "Refactor the selection: extract a function or constant, move to a new file, and more",
    ],
    [`${mod}I`, "Focus Composer"],
    [
      `${mod}J`,
      "Your bot, over the editor: ask about the open file, and it hands changes to Composer",
    ],
    [`${mod}⇧B`, "Agent board: every run, and compare two"],
    [`${mod}K`, "Inline edit on the selection"],
    [`${mod}Enter`, "Apply the change in this file"],
    ["F8", "Next review hunk · Shift previous · Alt next file"],
    ["F7", "Next check problem in the file · Shift previous"],
    ["/review /fix /explain", "Slash commands in Composer"],
    ["Tab", "Accept ghost text"],
    [`${mod}→`, "Accept the next ghost word"],
    [`${mod}Space`, "Workspace symbols"],
    [`${mod}/`, "This guide"],
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
      <button
        type="button"
        aria-label="Close"
        tabIndex={-1}
        className="absolute inset-0 bg-bg/70"
        onClick={() => setOpen(false)}
      />
      <div
        ref={modal.ref}
        {...modal.dialogProps}
        aria-labelledby={title}
        // Taller than most screens: it scrolls, and starts with focus on itself so the arrow keys scroll it.
        data-autofocus
        className="relative z-10 max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-border bg-elevated p-5 outline-none"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id={title} className="text-base font-medium">
            How this editor works
          </h2>
          {/* A keyboard needs a way out it can reach: Escape, or this. */}
          <Button variant="ghost" size="sm" className="-mt-1 -mr-2" onClick={() => setOpen(false)}>
            Close
          </Button>
        </div>
        <ol className="mt-4 space-y-3">
          {steps.map((step) => (
            <li key={step.n} className="flex gap-3">
              <span className="grid size-6 shrink-0 place-items-center rounded-md border border-border font-mono text-xs text-subtle">
                {step.n}
              </span>
              <div>
                <p className="text-sm font-medium">{step.title}</p>
                <p className="text-sm leading-relaxed text-muted">{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className="mt-4 text-sm leading-relaxed text-muted">
          Highlight code, then Explain or Fix. Ask never writes. Composer plans first, then waits
          for Build it.
        </p>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Something broken?{" "}
          <ReportLink className="text-fg underline underline-offset-2">Report a problem</ReportLink>
          , in a public GitHub issue.
        </p>
        <ul className="mt-5 space-y-2 border-t border-border pt-4">
          {rows.map(([key, label]) => (
            <li key={key} className="flex items-center justify-between gap-4 text-sm">
              <span className="text-muted">{label}</span>
              <kbd className="rounded-md border border-border bg-bg px-2 py-1 font-mono text-xs text-fg">
                {key}
              </kbd>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
