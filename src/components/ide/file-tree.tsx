import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  ChevronRight,
  CircleAlert,
  Download,
  FileArchive,
  FileCode,
  FileJson,
  FileText,
  Folder,
  FolderOpen,
  Github,
  History,
  Pencil,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { cn, extOf } from "@/lib/utils";
import { toast } from "sonner";
import { abortAgent } from "@/lib/agent/run";
import { ago } from "@/lib/bot/activity";
import {
  earlierProjects,
  reopenProject,
  useWorkspace,
  type EarlierProject,
} from "@/lib/workspace/store";
import { pendingPathKey } from "@/lib/workspace/edits";
import { deleteFileWithUndo } from "@/lib/workspace/delete-file";
import { useIdeUi } from "@/lib/ui-store";
import { menuKeyTarget } from "@/lib/ui/menu-keys";
import { pickFolder, pickZip } from "@/lib/workspace/import-bridge";
import { downloadOpenProject } from "@/lib/workspace/download";
import { Button } from "@/components/ui/button";
import { SearchPanel } from "./search-panel";
import { ReferencesPanel } from "./references-panel";
import { ProblemsPanel } from "./problems-panel";
import { ProjectSwitcher } from "./project-switcher";

type TreeNode = {
  name: string;
  path: string;
  children?: TreeNode[];
};

function fileIcon(path: string) {
  const ext = extOf(path);
  if (ext === "json") return FileJson;
  if (ext === "md") return FileText;
  return FileCode;
}

function buildTree(paths: string[]): TreeNode[] {
  type Mutable = { name: string; path: string; kids?: Map<string, Mutable> };
  const root = new Map<string, Mutable>();

  for (const path of paths) {
    const parts = path.split("/").filter(Boolean);
    let cursor = root;
    let acc = "";
    parts.forEach((part, i) => {
      acc = acc ? `${acc}/${part}` : part;
      const isFile = i === parts.length - 1;
      let node = cursor.get(part);
      if (!node) {
        node = { name: part, path: acc, kids: isFile ? undefined : new Map() };
        cursor.set(part, node);
      } else if (!isFile && !node.kids) {
        node.kids = new Map();
      }
      if (!isFile) cursor = node.kids ?? (node.kids = new Map());
    });
  }

  const toArr = (map: Map<string, Mutable>): TreeNode[] => {
    const nodes: TreeNode[] = [...map.values()].map((n) => ({
      name: n.name,
      path: n.path,
      children: n.kids ? toArr(n.kids) : undefined,
    }));
    nodes.sort((a, b) => {
      const af = a.children ? 0 : 1;
      const bf = b.children ? 0 : 1;
      if (af !== bf) return af - bf;
      return a.name.localeCompare(b.name);
    });
    return nodes;
  };

  return toArr(root);
}

function TreeItem({
  node,
  depth,
  pending,
}: {
  node: TreeNode;
  depth: number;
  pending: Set<string>;
}) {
  const activePath = useWorkspace((s) => s.activePath);
  const dirtyPaths = useWorkspace((s) => s.dirtyPaths);
  const openPreview = useWorkspace((s) => s.openPreview);
  const openFile = useWorkspace((s) => s.openFile);
  const [open, setOpen] = useState(depth < 1);
  const isFolder = Boolean(node.children);
  const active = activePath === node.path;
  const dirty = dirtyPaths.includes(node.path);
  const Icon = isFolder ? (open ? FolderOpen : Folder) : fileIcon(node.path);

  return (
    <div>
      <div
        className={cn(
          "tree-row group relative flex h-11 items-center gap-1 rounded-md pr-1 text-[15px] md:h-7 md:text-[13px] hover:bg-elevated/50",
          active ? "is-active bg-elevated text-fg" : "text-muted",
        )}
      >
        {active && !isFolder && (
          <span className="absolute inset-y-1.5 left-0 w-0.5 rounded-full bg-accent" />
        )}
        {/* The whole row, indent and full height included, is the target, not just the name. */}
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-1.5 self-stretch text-left"
          style={{ paddingLeft: 8 + depth * 10 }}
          onClick={() => {
            if (isFolder) {
              setOpen((v) => !v);
              return;
            }
            const mobile =
              typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;
            if (mobile) {
              openFile(node.path);
              useIdeUi.getState().setMobilePane("editor");
            } else {
              openPreview(node.path);
            }
          }}
          onDoubleClick={() => {
            if (!isFolder) openFile(node.path);
          }}
          // One Tab stop a row: Rename and Delete are on keys here, as in other editors, not two more stops each,
          // which put Composer some eighty Tabs from the top of the page.
          aria-expanded={isFolder ? open : undefined}
          aria-current={active && !isFolder ? "true" : undefined}
          aria-keyshortcuts={isFolder ? "F2" : "F2 Delete"}
          onKeyDown={(e) => {
            if (e.key === "F2") {
              e.preventDefault();
              useIdeUi.getState().setRenamePath(node.path);
            } else if (e.key === "Delete" && !isFolder) {
              e.preventDefault();
              deleteFileWithUndo(node.path);
            }
          }}
        >
          {isFolder ? (
            <ChevronRight
              className={cn(
                "size-3.5 shrink-0 text-subtle transition-transform duration-150",
                open && "rotate-90",
              )}
            />
          ) : (
            <span className="w-3.5" />
          )}
          <Icon className="size-3.5 shrink-0" strokeWidth={1.6} />
          <span className="truncate">{node.name}</span>
          {pending.has(node.path) && (
            <span className="size-1.5 shrink-0 rounded-full bg-ok" aria-label="Staged diff" />
          )}
          {dirty && !pending.has(node.path) && (
            <span
              className="size-1.5 shrink-0 rounded-full bg-tab-modified"
              aria-label="Unsaved"
              title="Edited since you last saved (Ctrl/⌘+S runs its save hooks). Your work is kept in this browser either way."
            />
          )}
        </button>
        <button
          type="button"
          tabIndex={-1}
          aria-label={`Rename ${node.name}`}
          title={
            isFolder
              ? "Rename or move the folder (updates the imports into and out of it)"
              : "Rename or move (updates its imports)"
          }
          className={cn(
            "flex size-9 items-center justify-center rounded-md text-subtle hover:text-fg md:size-7 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100",
            // Phones have no hover: a file shows it once selected, a folder once opened.
            (isFolder ? open : active) ? "max-md:flex" : "max-md:hidden",
          )}
          onClick={() => useIdeUi.getState().setRenamePath(node.path)}
        >
          <Pencil className="size-3.5" />
        </button>
        {!isFolder && (
          <button
            type="button"
            tabIndex={-1}
            aria-label={`Delete ${node.name}`}
            className={cn(
              "flex size-9 items-center justify-center rounded-md text-subtle hover:text-danger md:size-7 md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100",
              active ? "max-md:flex" : "max-md:hidden",
            )}
            onClick={() => deleteFileWithUndo(node.path)}
          >
            <Trash2 className="size-3.5" />
          </button>
        )}
      </div>
      {isFolder &&
        open &&
        node.children?.map((child) => (
          <TreeItem key={child.path} node={child} depth={depth + 1} pending={pending} />
        ))}
    </div>
  );
}

/** This tab goes on with an earlier project. The page loads again, as with any project it opens with. */
function openEarlier(project: EarlierProject) {
  abortAgent();
  if (reopenProject(project.id)) window.location.reload();
  else
    toast.error(`${project.name} was not opened.`, {
      description:
        "This browser has no room to keep the open project beside it. Download it first with Download zip.",
    });
}

function OpenMenu() {
  const [open, setOpen] = useState(false);
  // Read when the menu opens: another tab can have put one there a moment ago.
  const [earlier, setEarlier] = useState<EarlierProject[]>([]);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const setGithubOpen = useIdeUi((s) => s.setGithubOpen);
  const [place, setPlace] = useState<CSSProperties>({});

  // Placed from its button, fixed: inside the file tree's panel it was cut off by the panel and the
  // tree under it. Kept inside the window, on the button's right edge where there is room. Where
  // fixed's (0, 0) is depends on the panels around it, so it is measured rather than worked out.
  useLayoutEffect(() => {
    const button = triggerRef.current;
    const menu = menuRef.current;
    if (!open || !button || !menu) return;
    menu.style.position = "fixed";
    menu.style.left = "0px";
    menu.style.top = "0px";
    const origin = menu.getBoundingClientRect();
    const box = button.getBoundingClientRect();
    const width = origin.width;
    const left = Math.min(Math.max(8, box.right - width), window.innerWidth - width - 8);
    setPlace({
      position: "fixed",
      left: left - origin.left,
      top: box.bottom + 4 - origin.top,
      maxHeight: window.innerHeight - box.bottom - 12,
      overflowY: "auto",
    });
  }, [open]);

  const items = [
    { label: "Open folder", icon: FolderOpen, run: () => pickFolder() },
    { label: "Open zip", icon: FileArchive, run: () => pickZip() },
    { label: "Open GitHub", icon: Github, run: () => setGithubOpen(true) },
    { label: "Download zip", icon: Download, run: () => void downloadOpenProject() },
    ...earlier.map((project) => ({
      label: project.name,
      icon: History,
      at: project.at,
      key: project.id,
      run: () => openEarlier(project),
    })),
  ];
  const own = items.length - earlier.length;

  function show() {
    setEarlier(earlierProjects());
    setOpen(true);
  }

  function close(refocus: boolean) {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    // Opened from the keyboard or a click, the first item takes focus so arrows work at once.
    itemRefs.current[0]?.focus();
    function onPointer(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as HTMLElement)) setOpen(false);
    }
    window.addEventListener("mousedown", onPointer);
    return () => window.removeEventListener("mousedown", onPointer);
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <Button
        ref={triggerRef}
        variant="ghost"
        size="sm"
        className="h-8 gap-1.5 px-2 md:size-7 md:gap-0 md:px-0"
        aria-label="Open project"
        title="Open project"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? "open-project-menu" : undefined}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            show();
          }
        }}
      >
        <FolderOpen className="size-3.5" />
        <span className="md:hidden">Open</span>
      </Button>
      {open && (
        <div
          ref={menuRef}
          id="open-project-menu"
          role="menu"
          aria-label="Open project"
          style={place}
          className="z-50 w-56 rounded-lg border border-border bg-elevated py-1 shadow-[var(--shadow-float)]"
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              close(true);
              return;
            }
            if (e.key === "Tab") {
              close(false);
              return;
            }
            const at = itemRefs.current.findIndex((el) => el === document.activeElement);
            const next = menuKeyTarget(e.key, at, items.length);
            if (next !== null) {
              e.preventDefault();
              itemRefs.current[next]?.focus();
            }
          }}
        >
          {items.map((item, i) => (
            <Fragment key={"key" in item ? item.key : item.label}>
              {i === own && (
                <p
                  role="presentation"
                  className="mt-1 border-t border-border px-3 pt-2 pb-1 text-xs text-muted"
                >
                  Only in this browser
                </p>
              )}
              <button
                ref={(el) => {
                  itemRefs.current[i] = el;
                }}
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="flex h-10 w-full items-center gap-2 px-3 text-left text-sm text-fg hover:bg-bg focus-visible:ring-1 focus-visible:ring-accent/60 focus-visible:ring-inset"
                onClick={() => {
                  // Focus back on the menu's button before the item runs, as a menu does: a dialog it opens
                  // then gives focus back there when it closes, not to the top of the page.
                  triggerRef.current?.focus();
                  setOpen(false);
                  item.run();
                }}
              >
                <item.icon className="size-3.5 shrink-0 text-subtle" aria-hidden />
                <span className="truncate">{item.label}</span>
                {"at" in item && item.at !== null && (
                  <span className="ml-auto shrink-0 text-xs text-muted">
                    {ago(new Date(item.at).toISOString(), Date.now())}
                  </span>
                )}
              </button>
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

export function FileTree() {
  const files = useWorkspace((s) => s.fileList);
  const pendingKey = useWorkspace((s) => pendingPathKey(s.messages, s.activeCopyId));
  const pending = useMemo(() => new Set(pendingKey.split("|").filter(Boolean)), [pendingKey]);
  const setNewFileOpen = useIdeUi((s) => s.setNewFileOpen);
  const openSearch = useIdeUi((s) => s.openSearch);
  const view = useIdeUi((s) => s.sidebarView);
  const tree = useMemo(() => buildTree(files), [files]);
  const [dropOver, setDropOver] = useState(false);
  const count = files.length;

  if (view === "search" || view === "references" || view === "problems")
    return (
      <div className="file-tree h-full min-h-0">
        {view === "search" ? (
          <SearchPanel />
        ) : view === "references" ? (
          <ReferencesPanel />
        ) : (
          <ProblemsPanel />
        )}
      </div>
    );

  return (
    <div
      className={cn("file-tree ide-stack", dropOver && "is-drop")}
      onDragOver={(e) => {
        if (!e.dataTransfer?.types.includes("Files")) return;
        e.preventDefault();
        setDropOver(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setDropOver(false);
      }}
      onDrop={() => setDropOver(false)}
    >
      <div className="ide-chrome-row flex min-w-0 flex-wrap items-center gap-0.5 border-b border-border px-1.5">
        <ProjectSwitcher />
        <div className="flex shrink-0 items-center">
          <Button
            variant="ghost"
            size="sm"
            className="h-8 gap-1.5 px-2 md:size-7 md:gap-0 md:px-0"
            aria-label="Search in files"
            title="Search in files (Ctrl/⌘+Shift+F)"
            onClick={openSearch}
          >
            <Search className="size-3.5" />
            <span className="md:hidden">Search</span>
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-8 gap-1.5 px-2 md:size-7 md:gap-0 md:px-0"
            aria-label="Problems"
            title="Problems: every type error in the project (Ctrl/⌘+Shift+M)"
            onClick={() => useIdeUi.getState().openProblems()}
          >
            <CircleAlert className="size-3.5" />
            <span className="md:hidden">Problems</span>
          </Button>
          <OpenMenu />
          <Button
            variant="ghost"
            size="sm"
            className="h-8 gap-1.5 px-2 md:size-7 md:gap-0 md:px-0"
            aria-label="New file"
            title="New file"
            onClick={() => setNewFileOpen(true)}
          >
            <Plus className="size-3.5" />
            <span className="md:hidden">New</span>
          </Button>
        </div>
      </div>
      <div className="aperture-scroll min-h-0 overflow-y-auto px-1 py-1">
        {tree.map((node) => (
          <TreeItem key={node.path} node={node} depth={0} pending={pending} />
        ))}
      </div>
      <div className="border-t border-border px-2.5 py-1 font-mono text-xs text-subtle">
        {count} {count === 1 ? "file" : "files"}
      </div>
    </div>
  );
}
