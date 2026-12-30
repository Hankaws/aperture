import { useEffect, useMemo, useRef, useState } from "react";
import { Command } from "cmdk";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  ArrowLeftRight,
  Braces,
  Bug,
  Clock,
  Download,
  FileCheck,
  ListChecks,
  Eye,
  FileArchive,
  FileCode,
  FolderOpen,
  Github,
  History,
  LayoutGrid,
  LayoutPanelLeft,
  Maximize2,
  MessageCircle,
  Palette,
  PanelBottom,
  PanelRight,
  Pin,
  RotateCcw,
  Search,
  Sparkles,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import { useIdeUi } from "@/lib/ui-store";
import { useSummon } from "@/lib/bot/summon-store";
import { useWorkspace } from "@/lib/workspace/store";
import { DEMO_WORKSPACE_NAME } from "@/lib/workspace/demo-name";
import { openDemo, pickFolder, pickZip } from "@/lib/workspace/import-bridge";
import { downloadOpenProject } from "@/lib/workspace/download";
import { undoChange } from "@/lib/workspace/undo";
import { RULES_DIR, RULE_TEMPLATE } from "@/lib/workspace/scoped-rules";
import { SKILLS_DIR, skillName, skillTemplate } from "@/lib/workspace/skills";
import { openHooksFile, runSaveHooks } from "./save-hooks";
import { parseGoto, resolveGotoPath } from "@/lib/editor/goto";
import { bestMatches, LOOSE } from "@/lib/match-rank";
import { scheduleKeyedRun } from "@/lib/use-keyed-async";
import type { SymbolHit } from "@/lib/workspace/ts-service";
import { tsSymbols } from "@/lib/workspace/tsc";
import { applyAccent, readAccent } from "@/lib/appearance";
import { ACCENT_CHOICES, THEME_CHOICES } from "@/lib/site-actions";
import { useModal } from "@/components/ui/use-modal";

type SymbolSearch =
  | { state: "idle" }
  | { state: "searching"; query: string }
  | { state: "done"; query: string; hits: SymbolHit[] }
  | { state: "unavailable"; query: string; reason: string };

type PaletteCommand = {
  label: string;
  Icon: LucideIcon;
  run: () => void;
  /** Other words it is found by. */
  also?: string;
  /** Of a few choices, the one in use. */
  current?: boolean;
};

const ROW =
  "cmdk-item flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-fg max-md:min-h-11";

function CommandRows({ heading, commands }: { heading: string; commands: PaletteCommand[] }) {
  if (commands.length === 0) return null;
  return (
    <Command.Group heading={heading} className="px-1 pb-2 text-xs text-subtle">
      {commands.map(({ label, Icon, run, current }) => (
        <Command.Item key={label} value={label} onSelect={run} className={ROW}>
          <Icon className="size-3.5 shrink-0 text-subtle" />
          {label}
          {current && <span className="ml-auto text-xs text-subtle">Current</span>}
        </Command.Item>
      ))}
    </Command.Group>
  );
}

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
      const hits = await tsSymbols(useWorkspace.getState().files, query, signal);
      if (signal.aborted) return;
      if (!hits)
        setFound({ state: "unavailable", query, reason: "TypeScript did not answer. Try again." });
      else if ("unavailable" in hits)
        setFound({ state: "unavailable", query, reason: hits.unavailable });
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
  // The palette stays mounted while closed, so the accent is read each time it opens.
  const accent = useMemo(() => (open ? readAccent() : "theme"), [open]);
  const debug = useIdeUi((s) => s.debug);
  const setDebug = useIdeUi((s) => s.setDebug);
  const files = useWorkspace((s) => s.fileList);
  const openFile = useWorkspace((s) => s.openFile);
  const activePath = useWorkspace((s) => s.activePath);
  const pinned = useWorkspace((s) => s.pinned);
  const pinTab = useWorkspace((s) => s.pinTab);
  const demoOpen = useWorkspace((s) => s.name === DEMO_WORKSPACE_NAME);
  const reindex = useWorkspace((s) => s.reindex);
  const checkpoints = useWorkspace((s) => s.checkpoints);
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  const found = useMemo(() => bestMatches(query, files, (path) => path), [files, query]);
  // "#name" searches the project's declarations instead of files and commands.
  const symbolQuery = query.startsWith("#") ? query.slice(1).trim() : null;
  const symbols = useSymbolSearch(symbolQuery);
  const goto = parseGoto(query);
  const gotoPath = goto ? resolveGotoPath(files, goto.path, activePath) : null;
  const modal = useModal<HTMLDivElement>(() => setCommandOpen(false));

  if (!open) return null;

  function close() {
    setCommandOpen(false);
  }

  /** A new file from a template, under the first name that is free. */
  function addFile(dir: string, first: string, next: string, text: (path: string) => string) {
    const ws = useWorkspace.getState();
    let path = `${dir}${first}.md`;
    for (let n = 2; ws.files[path] !== undefined; n += 1) path = `${dir}${next}-${n}.md`;
    ws.createFile(path, text(path));
  }

  const workspace: PaletteCommand[] = [
    {
      label: "Go to symbol… (type # then a name)",
      Icon: Braces,
      also: "function class type",
      run: () => {
        setQuery("#");
        // Picked with the mouse, the item took focus: the name is typed into the box.
        requestAnimationFrame(() => input.current?.focus());
      },
    },
    {
      label: "Find in file",
      Icon: Search,
      also: "search",
      run: () => {
        useIdeUi.getState().requestFind();
        setMobilePane("editor");
        close();
      },
    },
    {
      label: "Agent board",
      Icon: LayoutGrid,
      run: () => {
        close();
        useIdeUi.getState().setBoardOpen(true);
      },
    },
    {
      label: "Ask your bot about the open file",
      Icon: MessageCircle,
      also: "chat",
      run: () => {
        close();
        useSummon.getState().setOpen(true);
      },
    },
    {
      label: designOpen ? "Close Preview" : "Preview",
      Icon: Eye,
      also: "design browser",
      run: () => {
        setDesignOpen(!designOpen);
        setMobilePane("editor");
        close();
      },
    },
    ...THEME_CHOICES.map((choice) => ({
      label: `Theme: ${choice.label}`,
      Icon: Palette,
      also: `mode appearance ${choice.also ?? ""}`,
      current: theme === choice.id,
      run: () => {
        useIdeUi.getState().setTheme(choice.id);
        close();
      },
    })),
    ...ACCENT_CHOICES.map((choice) => ({
      label: `Accent: ${choice.label}`,
      Icon: Palette,
      also: "color colour appearance",
      current: accent === choice.id,
      run: () => {
        applyAccent(choice.id);
        close();
      },
    })),
    {
      label: `Density: ${density === "compact" ? "Comfortable" : "Compact"}`,
      Icon: Palette,
      also: "spacing size appearance",
      run: () => {
        useIdeUi.getState().setDensity(density === "compact" ? "comfortable" : "compact");
        close();
      },
    },
    {
      label: "Open folder",
      Icon: FolderOpen,
      also: "import upload project",
      run: () => {
        close();
        pickFolder();
      },
    },
    {
      label: "Open zip",
      Icon: FileArchive,
      also: "import upload project",
      run: () => {
        close();
        pickZip();
      },
    },
    {
      label: "Open GitHub repo",
      Icon: Github,
      also: "import clone repository project",
      run: () => {
        close();
        setGithubOpen(true);
      },
    },
    {
      label: "Download zip",
      Icon: Download,
      also: "export save",
      run: () => {
        close();
        void downloadOpenProject();
      },
    },
    ...(activePath
      ? [
          {
            label: pinned.includes(activePath) ? "Unpin the open tab" : "Pin the open tab",
            Icon: Pin,
            also: "keep",
            run: () => {
              close();
              pinTab(activePath);
            },
          },
        ]
      : []),
    {
      label: "File history",
      Icon: History,
      also: "versions",
      run: () => {
        close();
        setHistoryOpen(true);
      },
    },
    {
      label:
        checkpoints.length > 0
          ? `Undo last run · ${checkpoints[checkpoints.length - 1]!.label}`
          : "Undo last Composer run",
      Icon: Undo2,
      also: "revert restore",
      run: () => {
        close();
        undoChange(checkpoints.at(-1)?.id);
      },
    },
    {
      label: "Run save hooks",
      Icon: ListChecks,
      also: "format lint",
      run: () => {
        close();
        void runSaveHooks(useWorkspace.getState().activePath, { manual: true });
      },
    },
    {
      label: "Edit hooks",
      Icon: ListChecks,
      run: () => {
        close();
        openHooksFile();
      },
    },
    {
      label: "Add a rule for some files",
      Icon: FileCheck,
      run: () => {
        close();
        addFile(RULES_DIR, "tests", "rule", () => RULE_TEMPLATE);
      },
    },
    {
      label: "Add a skill the agent loads when needed",
      Icon: FileCheck,
      run: () => {
        close();
        addFile(SKILLS_DIR, "release", "skill", (path) =>
          skillTemplate(skillName(path.slice(SKILLS_DIR.length))),
        );
      },
    },
    {
      label: "Session cap",
      Icon: Clock,
      also: "limit cost budget",
      run: () => {
        close();
        void navigate({ to: "/settings", search: { tab: "limits" } });
      },
    },
    {
      label: "Rebuild index",
      Icon: Sparkles,
      also: "search",
      run: () => {
        reindex();
        close();
      },
    },
    {
      label: debug ? "Turn debug off" : "Turn debug on",
      Icon: Bug,
      run: () => {
        const next = !useIdeUi.getState().debug;
        setDebug(next);
        toast.message(next ? "Debug is on" : "Debug is off", {
          description: next
            ? "The next Agent turn stores the redacted prompt and response on that message."
            : "Later turns will not attach a debug block.",
        });
        close();
      },
    },
    {
      label: demoOpen ? "Reset harbor-api demo" : "Open harbor-api demo",
      Icon: RotateCcw,
      also: "sample example",
      run: () => {
        close();
        openDemo();
      },
    },
  ];

  const layout: PaletteCommand[] = [
    ...(
      [
        ["right", PanelRight, "Preview beside the code"],
        ["bottom", PanelBottom, "Preview below the code"],
        ["full", Maximize2, "Preview in the full editor"],
      ] as const
    ).map(([dock, Icon, label]) => ({
      label,
      Icon,
      also: "layout",
      run: () => {
        useIdeUi.getState().setPreviewDock(dock);
        setDesignOpen(true);
        setMobilePane("editor");
        close();
      },
    })),
    {
      label: "Swap sidebars",
      Icon: ArrowLeftRight,
      also: "layout panels",
      run: () => {
        const ui = useIdeUi.getState();
        ui.setSwapSides(!ui.swapSides);
        close();
      },
    },
    {
      label: "Reset layout",
      Icon: LayoutPanelLeft,
      also: "panels",
      run: () => {
        useIdeUi.getState().resetLayout();
        close();
      },
    },
  ];

  const typed = query.trim() !== "";
  const commands = bestMatches(
    query,
    typed ? [...workspace, ...layout] : [],
    (command) => command.label,
    (command) => command.also,
  )
    .filter(({ rank }) => rank < LOOSE)
    .map(({ item }) => item);
  // A file that only has the letters typed somewhere does not come before a command that is meant.
  const filesFirst = commands.length === 0 || (found[0]?.rank ?? LOOSE) < LOOSE;
  const fileRows = found.length > 0 && (
    <Command.Group heading="Files" className="px-1 pb-2 text-xs text-subtle">
      {found.slice(0, 12).map(({ item: path }) => (
        <Command.Item
          key={path}
          value={path}
          onSelect={() => {
            openFile(path);
            setMobilePane("editor");
            close();
          }}
          className={ROW}
        >
          <FileCode className="size-3.5 text-subtle" />
          <span className="font-mono text-[13px]">{path}</span>
        </Command.Item>
      ))}
    </Command.Group>
  );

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
        className="relative z-10 w-full max-w-lg overflow-hidden rounded-2xl border border-border bg-elevated shadow-[var(--shadow-float)] max-md:max-w-none max-md:rounded-none max-md:border-0"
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
            className="h-12 w-full bg-transparent text-sm text-fg placeholder:text-subtle md:h-12"
          />
        </div>
        {/* No taller than the window below the palette's top (12vh) and its search box: a phone on its side. */}
        <Command.List className="aperture-scroll max-h-[min(20rem,calc(88dvh-6rem))] overflow-y-auto p-2 max-md:max-h-[min(70dvh,28rem)]">
          {symbolQuery === null || (symbols.state === "done" && symbolQuery) ? (
            <Command.Empty className="px-3 py-6 text-center text-sm text-muted">
              No matches
            </Command.Empty>
          ) : null}
          {symbolQuery !== null ? (
            <Command.Group heading="Symbols" className="px-1 pb-2 text-xs text-subtle">
              {!symbolQuery && (
                <p className="px-2 py-3 text-sm text-muted">
                  Type a name: a function, class, type or constant anywhere in the project.
                </p>
              )}
              {symbolQuery && symbols.state === "searching" && (
                <p className="px-2 py-3 text-sm text-muted">
                  Searching. The first time loads TypeScript.
                </p>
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
                      useIdeUi.getState().setReveal({
                        path: hit.path,
                        line: hit.line,
                        col: hit.col,
                        length: hit.length,
                      });
                      setMobilePane("editor");
                      close();
                    }}
                    className={ROW}
                  >
                    <Braces className="size-3.5 shrink-0 text-subtle" />
                    <span className="min-w-0 truncate">
                      <span className="font-mono text-[13px]">{hit.name}</span>
                      <span className="ml-2 text-[12px] text-subtle">
                        {hit.kind}
                        {hit.container ? ` in ${hit.container}` : ""}
                      </span>
                    </span>
                    <span className="ml-auto shrink-0 font-mono text-xs text-subtle">
                      {hit.path}:{hit.line}
                    </span>
                  </Command.Item>
                ))}
            </Command.Group>
          ) : (
            <>
              {goto && gotoPath && (
                <Command.Group heading="Go to" className="px-1 pb-2 text-xs text-subtle">
                  <Command.Item
                    value={`goto:${gotoPath}:${goto.line}`}
                    onSelect={() => {
                      openFile(gotoPath);
                      useIdeUi.getState().setReveal({ path: gotoPath, line: goto.line });
                      setMobilePane("editor");
                      close();
                    }}
                    className={ROW}
                  >
                    <Search className="size-3.5 text-subtle" />
                    <span>
                      {gotoPath}:{goto.line}
                    </span>
                  </Command.Item>
                </Command.Group>
              )}
              {filesFirst && fileRows}
              {typed ? (
                <CommandRows heading="Commands" commands={commands} />
              ) : (
                <>
                  <CommandRows heading="Workspace" commands={workspace} />
                  <CommandRows heading="Layout" commands={layout} />
                </>
              )}
              {!filesFirst && fileRows}
            </>
          )}
        </Command.List>
      </Command>
    </div>
  );
}
