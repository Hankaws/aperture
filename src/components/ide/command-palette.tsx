import { useEffect, useMemo, useRef, useState } from "react";
import { Command } from "cmdk";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { ArrowLeftRight, Braces, Bug, Clock, Download, FileCheck, Keyboard, ListChecks, Eye, FileArchive, FileCode, FolderOpen, Github, History, LayoutGrid, LayoutPanelLeft, Maximize2, MessageCircle, Palette, PanelBottom, PanelRight, Plus, RotateCcw, Save, Search, Sparkles, Undo2 } from "lucide-react";
import { useIdeUi } from "@/lib/ui-store";
import { useSummon } from "@/lib/bot/summon-store";
import { useWorkspace } from "@/lib/workspace/store";
import { pickFolder, pickZip } from "@/lib/workspace/import-bridge";
import { downloadCurrentWorkspace } from "@/lib/workspace/download";
import { abortAgent } from "@/lib/agent/run";
import { RULES_DIR, RULE_TEMPLATE } from "@/lib/workspace/scoped-rules";
import { SKILLS_DIR, skillName, skillTemplate } from "@/lib/workspace/skills";
import { openHooksFile, runSaveHooks, saveWorkspace } from "./save-hooks";
import { parseGoto, resolveGotoPath } from "@/lib/editor/goto";
import { fuzzyMatch, modSymbol } from "@/lib/utils";
import { scheduleKeyedRun } from "@/lib/use-keyed-async";
import type { SymbolHit } from "@/lib/workspace/ts-service";
import type { EditorTheme } from "@/lib/appearance";
import { useModal } from "@/components/ui/use-modal";

const THEME_CHOICES: Array<{ id: EditorTheme; label: string }> = [
  { id: "cursor", label: "Dark (cool)" },
  { id: "clay", label: "Dark (warm)" },
  { id: "light", label: "Light" },
  { id: "system", label: "Match system" },
];

type SymbolSearch =
  | { state: "idle" }
  | { state: "searching"; query: string }
  | { state: "done"; query: string; hits: SymbolHit[] }
  | { state: "unavailable"; query: string; reason: string };

/**
 * `#name` in the palette: TypeScript's declarations across the project, as the
 * worker's language service finds them. Asked again 120 ms after typing pauses.
 */
function useSymbolSearch(query: string | null): SymbolSearch {
  const [found, setFound] = useState<SymbolSearch>({ state: "idle" });
  useEffect(() => {
    if (query === null || !query.trim()) {
      setFound({ state: "idle" });
      return;
    }
    setFound((prev) => (prev.state === "done" ? prev : { state: "searching", query }));
    return scheduleKeyedRun(async (signal) => {
      const { tsSymbols } = await import("@/lib/workspace/tsc");
      const hits = await tsSymbols(useWorkspace.getState().files, query, signal);
      if (signal.aborted) return;
      if (!hits) setFound({ state: "unavailable", query, reason: "TypeScript did not answer. Try again." });
      else if ("unavailable" in hits) setFound({ state: "unavailable", query, reason: hits.unavailable });
      else setFound({ state: "done", query, hits });
    }, 120);
  }, [query]);
  return found;
}

export function CommandPalette() {
  const open = useIdeUi((s) => s.commandOpen);
  const setCommandOpen = useIdeUi((s) => s.setCommandOpen);
  const setMobilePane = useIdeUi((s) => s.setMobilePane);
  const setGithubOpen = useIdeUi((s) => s.setGithubOpen);
  const setHistoryOpen = useIdeUi((s) => s.setHistoryOpen);
  const setDesignOpen = useIdeUi((s) => s.setDesignOpen);
  const designOpen = useIdeUi((s) => s.designOpen);
  const theme = useIdeUi((s) => s.theme);
  const density = useIdeUi((s) => s.density);
  const debug = useIdeUi((s) => s.debug);
  const setDebug = useIdeUi((s) => s.setDebug);
  const files = useWorkspace((s) => s.fileList);
  const openFile = useWorkspace((s) => s.openFile);
  const activePath = useWorkspace((s) => s.activePath);
  const loadDemo = useWorkspace((s) => s.loadDemo);
  const reindex = useWorkspace((s) => s.reindex);
  const checkpoints = useWorkspace((s) => s.checkpoints);
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  const paths = useMemo(
    () => files.filter((p) => fuzzyMatch(query, p)),
    [files, query],
  );
  const fileList = files;
  // "#name" searches the project's declarations instead of files and commands.
  const symbolQuery = query.startsWith("#") ? query.slice(1).trim() : null;
  const symbols = useSymbolSearch(symbolQuery);
  const goto = parseGoto(query);
  const gotoPath = goto ? resolveGotoPath(fileList, goto.path, activePath) : null;
  const modal = useModal<HTMLDivElement>(() => setCommandOpen(false));

  if (!open) return null;

  function close() {
    setCommandOpen(false);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-[12vh] max-md:items-stretch max-md:px-0 max-md:pt-0">
      <button
        type="button"
        aria-label="Close command palette"
        tabIndex={-1}
        className="absolute inset-0 bg-bg/70"
        onClick={close}
      />
      <Command
        ref={modal.ref}
        {...modal.dialogProps}
        aria-label="Go to file, symbol or command"
        className="panel-in relative z-10 w-full max-w-lg overflow-hidden rounded-2xl border border-border bg-elevated shadow-[var(--shadow-float)] max-md:max-w-none max-md:rounded-none max-md:border-0"
        shouldFilter={false}
        loop
      >
        <div className="flex items-center gap-2 border-b border-border px-3">
          <Search className="size-4 text-subtle" />
          <Command.Input
            ref={input}
            // Ctrl+P is usually pressed with the cursor in the code: without
            // taking focus, the query was typed into the open file.
            autoFocus
            value={query}
            onValueChange={setQuery}
            placeholder="Go to file, # for a symbol, or run a command"
            className="h-12 w-full bg-transparent text-sm text-fg outline-none placeholder:text-subtle md:h-12"
          />
        </div>
        <Command.List className="aperture-scroll max-h-80 overflow-y-auto p-2 max-md:max-h-[min(70dvh,28rem)]">
          {symbolQuery === null || (symbols.state === "done" && symbolQuery) ? (
            <Command.Empty className="px-3 py-6 text-center text-sm text-muted">No matches</Command.Empty>
          ) : null}
          {symbolQuery !== null ? (
            <Command.Group heading="Symbols" className="px-1 pb-2 text-[11px] text-subtle">
              {!symbolQuery && (
                <p className="px-2 py-3 text-sm text-muted">
                  Type a name: a function, class, type or constant anywhere in the project.
                </p>
              )}
              {symbolQuery && symbols.state === "searching" && (
                <p className="px-2 py-3 text-sm text-muted">Searching. The first time loads TypeScript.</p>
              )}
              {symbolQuery && symbols.state === "unavailable" && (
                <p className="px-2 py-3 text-sm text-muted">{symbols.reason}</p>
              )}
              {symbols.state === "done" &&
                symbols.hits.map((hit) => (
                  <Command.Item
                    key={`${hit.path}:${hit.line}:${hit.col}:${hit.name}`}
                    value={`symbol:${hit.path}:${hit.line}:${hit.col}:${hit.name}`}
                    onSelect={() => {
                      openFile(hit.path);
                      useIdeUi.getState().setReveal({ path: hit.path, line: hit.line, col: hit.col, length: hit.length });
                      setMobilePane("editor");
                      close();
                    }}
                    className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg max-md:min-h-11"
                  >
                    <Braces className="size-3.5 shrink-0 text-subtle" />
                    <span className="min-w-0 truncate">
                      <span className="font-mono text-[13px]">{hit.name}</span>
                      <span className="ml-2 text-[12px] text-subtle">
                        {hit.kind}
                        {hit.container ? ` in ${hit.container}` : ""}
                      </span>
                    </span>
                    <span className="ml-auto shrink-0 font-mono text-[11px] text-subtle">
                      {hit.path}:{hit.line}
                    </span>
                  </Command.Item>
                ))}
            </Command.Group>
          ) : (
          <>
          {goto && gotoPath && (
            <Command.Group heading="Go to" className="px-1 pb-2 text-[11px] text-subtle">
              <Command.Item
                value={`goto:${gotoPath}:${goto.line}`}
                onSelect={() => {
                  openFile(gotoPath);
                  useIdeUi.getState().setReveal({ path: gotoPath, line: goto.line });
                  setMobilePane("editor");
                  close();
                }}
                className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg max-md:min-h-11"
              >
                <Search className="size-3.5 text-subtle" />
                <span>
                  {gotoPath}:{goto.line}
                </span>
              </Command.Item>
            </Command.Group>
          )}
          {paths.length > 0 && (
          <Command.Group heading="Files" className="px-1 pb-2 text-[11px] text-subtle">
            {paths.slice(0, 12).map((path) => (
              <Command.Item
                key={path}
                value={path}
                onSelect={() => {
                  openFile(path);
                  setMobilePane("editor");
                  close();
                }}
                className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg max-md:min-h-11"
              >
                <FileCode className="size-3.5 text-subtle" />
                <span className="font-mono text-[13px]">{path}</span>
              </Command.Item>
            ))}
          </Command.Group>
          )}
          <Command.Group heading="Workspace" className="px-1 text-[11px] text-subtle">
            <Command.Item
              onSelect={() => {
                setQuery("#");
                // Picked with the mouse, the item took focus: the name is typed into the box.
                requestAnimationFrame(() => input.current?.focus());
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <Braces className="size-3.5 text-subtle" />
              Go to symbol… (type # then a name)
            </Command.Item>
            <Command.Item
              onSelect={() => {
                useIdeUi.getState().requestFind();
                setMobilePane("editor");
                close();
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <Search className="size-3.5 text-subtle" />
              Find in file
            </Command.Item>
            <Command.Item
              onSelect={() => {
                close();
                useIdeUi.getState().openSearch();
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <Search className="size-3.5 text-subtle" />
              Search in every file
              <kbd className="ml-auto font-mono text-xs text-subtle">{modSymbol()}⇧F</kbd>
            </Command.Item>
            <Command.Item
              onSelect={() => {
                close();
                useIdeUi.getState().openProblems();
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <ListChecks className="size-3.5 text-subtle" />
              Problems in the project
              <kbd className="ml-auto font-mono text-xs text-subtle">{modSymbol()}⇧M</kbd>
            </Command.Item>
            <Command.Item
              onSelect={() => {
                close();
                useIdeUi.getState().focusComposer();
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <Sparkles className="size-3.5 text-subtle" />
              Focus Composer
              <kbd className="ml-auto font-mono text-xs text-subtle">{modSymbol()}I</kbd>
            </Command.Item>
            <Command.Item
              onSelect={() => {
                close();
                useIdeUi.getState().toggleSidebar();
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <LayoutPanelLeft className="size-3.5 text-subtle" />
              Show or hide the file tree
              <kbd className="ml-auto font-mono text-xs text-subtle">{modSymbol()}B</kbd>
            </Command.Item>
            <Command.Item
              onSelect={() => {
                close();
                useIdeUi.getState().toggleChat();
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <PanelRight className="size-3.5 text-subtle" />
              Show or hide Composer
              <kbd className="ml-auto font-mono text-xs text-subtle">{modSymbol()}L</kbd>
            </Command.Item>
            <Command.Item
              onSelect={() => {
                close();
                useIdeUi.getState().setInlineOpen(true);
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <FileCode className="size-3.5 text-subtle" />
              Inline edit
              <kbd className="ml-auto font-mono text-xs text-subtle">{modSymbol()}K</kbd>
            </Command.Item>
            <Command.Item
              onSelect={() => {
                close();
                useIdeUi.getState().setHelpOpen(true);
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <Keyboard className="size-3.5 text-subtle" />
              How this editor works
              <kbd className="ml-auto font-mono text-xs text-subtle">{modSymbol()}/</kbd>
            </Command.Item>
            <Command.Item
              onSelect={() => {
                close();
                useIdeUi.getState().setBoardOpen(true);
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <LayoutGrid className="size-3.5 text-subtle" />
              Agent board
              <kbd className="ml-auto font-mono text-xs text-subtle">{modSymbol()}⇧B</kbd>
            </Command.Item>
            <Command.Item
              onSelect={() => {
                close();
                useSummon.getState().setOpen(true);
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <MessageCircle className="size-3.5 text-subtle" />
              Ask your bot about the open file
              <kbd className="ml-auto font-mono text-xs text-subtle">{modSymbol()}J</kbd>
            </Command.Item>
            <Command.Item
              onSelect={() => {
                setDesignOpen(!designOpen);
                setMobilePane("editor");
                close();
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <Eye className="size-3.5 text-subtle" />
              {designOpen ? "Close Preview" : "Preview"}
            </Command.Item>
            {THEME_CHOICES.map((choice) => (
              <Command.Item
                key={choice.id}
                value={`Theme: ${choice.label}`}
                onSelect={() => {
                  useIdeUi.getState().setTheme(choice.id);
                  close();
                }}
                className="cmdk-item flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
              >
                <Palette className="size-3.5 text-subtle" />
                Theme: {choice.label}
                {theme === choice.id && <span className="ml-auto text-xs text-subtle">Current</span>}
              </Command.Item>
            ))}
            <Command.Item
              onSelect={() => {
                useIdeUi.getState().setDensity(density === "compact" ? "comfortable" : "compact");
                close();
              }}
              className="cmdk-item flex min-h-11 cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <Palette className="size-3.5 text-subtle" />
              Density: {density === "compact" ? "Comfortable" : "Compact"}
            </Command.Item>
            <Command.Item
              onSelect={() => {
                close();
                pickFolder();
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <FolderOpen className="size-3.5 text-subtle" />
              Open folder
            </Command.Item>
            <Command.Item
              onSelect={() => {
                close();
                useIdeUi.getState().setNewFileOpen(true);
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <Plus className="size-3.5 text-subtle" />
              New file
            </Command.Item>
            <Command.Item
              onSelect={() => {
                close();
                pickZip();
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <FileArchive className="size-3.5 text-subtle" />
              Open zip
            </Command.Item>
            <Command.Item
              onSelect={() => {
                close();
                setGithubOpen(true);
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <Github className="size-3.5 text-subtle" />
              Open GitHub repo
            </Command.Item>
            <Command.Item
              onSelect={() => {
                close();
                void downloadCurrentWorkspace()
                  .then((r) => toast.success(`Downloaded ${r.name} · ${r.count} files`))
                  .catch((error: unknown) => toast.error(error instanceof Error ? error.message : "Could not download"));
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <Download className="size-3.5 text-subtle" />
              Download zip
            </Command.Item>
            <Command.Item
              onSelect={() => {
                close();
                saveWorkspace();
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <Save className="size-3.5 text-subtle" />
              Save
              <kbd className="ml-auto font-mono text-xs text-subtle">{modSymbol()}S</kbd>
            </Command.Item>
            <Command.Item
              onSelect={() => {
                close();
                setHistoryOpen(true);
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <History className="size-3.5 text-subtle" />
              File history
            </Command.Item>
            <Command.Item
              onSelect={() => {
                close();
                const ck = useWorkspace.getState().undoLast();
                if (ck) toast.success(`Undid “${ck.label}”`);
                else toast.error("Nothing to undo");
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <Undo2 className="size-3.5 text-subtle" />
              {checkpoints.length > 0 ? `Undo last run · ${checkpoints[checkpoints.length - 1]!.label}` : "Undo last Composer run"}
            </Command.Item>
            <Command.Item
              onSelect={() => {
                close();
                void runSaveHooks(useWorkspace.getState().activePath, { manual: true });
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <ListChecks className="size-3.5 text-subtle" />
              Run save hooks
            </Command.Item>
            <Command.Item
              onSelect={() => {
                close();
                openHooksFile();
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <ListChecks className="size-3.5 text-subtle" />
              Edit hooks
            </Command.Item>
            <Command.Item
              onSelect={() => {
                close();
                const ws = useWorkspace.getState();
                let path = `${RULES_DIR}tests.md`;
                for (let n = 2; ws.files[path] !== undefined; n += 1) path = `${RULES_DIR}rule-${n}.md`;
                ws.createFile(path, RULE_TEMPLATE);
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <FileCheck className="size-3.5 text-subtle" />
              Add a rule for some files
            </Command.Item>
            <Command.Item
              onSelect={() => {
                close();
                const ws = useWorkspace.getState();
                let path = `${SKILLS_DIR}release.md`;
                for (let n = 2; ws.files[path] !== undefined; n += 1) path = `${SKILLS_DIR}skill-${n}.md`;
                ws.createFile(path, skillTemplate(skillName(path.slice(SKILLS_DIR.length))));
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <FileCheck className="size-3.5 text-subtle" />
              Add a skill the agent loads when needed
            </Command.Item>
            <Command.Item
              onSelect={() => {
                close();
                void navigate({ to: "/settings", search: { tab: "limits" } });
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <Clock className="size-3.5 text-subtle" />
              Session cap
            </Command.Item>
            <Command.Item
              onSelect={() => {
                reindex();
                close();
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <Sparkles className="size-3.5 text-subtle" />
              Rebuild index
            </Command.Item>
            <Command.Item
              onSelect={() => {
                const next = !useIdeUi.getState().debug;
                setDebug(next);
                toast.message(next ? "Debug is on" : "Debug is off", {
                  description: next
                    ? "The next Agent turn stores the redacted prompt and response on that message."
                    : "Later turns will not attach a debug block.",
                });
                close();
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <Bug className="size-3.5 text-subtle" />
              {debug ? "Turn debug off" : "Turn debug on"}
            </Command.Item>
            <Command.Item
              onSelect={() => {
                abortAgent();
                loadDemo();
                close();
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <RotateCcw className="size-3.5 text-subtle" />
              Reset harbor-api demo
            </Command.Item>
          </Command.Group>
          <Command.Group heading="Layout" className="px-1 text-[11px] text-subtle">
            {(
              [
                ["right", PanelRight, "Preview beside the code"],
                ["bottom", PanelBottom, "Preview below the code"],
                ["full", Maximize2, "Preview in the full editor"],
              ] as const
            ).map(([dock, Icon, label]) => (
              <Command.Item
                key={dock}
                onSelect={() => {
                  useIdeUi.getState().setPreviewDock(dock);
                  setDesignOpen(true);
                  setMobilePane("editor");
                  close();
                }}
                className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
              >
                <Icon className="size-3.5 text-subtle" />
                {label}
              </Command.Item>
            ))}
            <Command.Item
              onSelect={() => {
                const ui = useIdeUi.getState();
                ui.setSwapSides(!ui.swapSides);
                close();
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <ArrowLeftRight className="size-3.5 text-subtle" />
              Swap sidebars
            </Command.Item>
            <Command.Item
              onSelect={() => {
                useIdeUi.getState().resetLayout();
                close();
              }}
              className="cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg"
            >
              <LayoutPanelLeft className="size-3.5 text-subtle" />
              Reset layout
            </Command.Item>
          </Command.Group>
          </>
          )}
        </Command.List>
      </Command>
    </div>
  );
}
