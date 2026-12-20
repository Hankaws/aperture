import { toast } from "sonner";
import { useWorkspace } from "@/lib/workspace/store";

export function Breadcrumbs() {
  const path = useWorkspace((s) => s.activePath);
  if (!path) return null;
  const parts = path.split("/").filter(Boolean);

  function copy(value: string) {
    void navigator.clipboard.writeText(value).then(
      () => toast.success("Copied path"),
      () => toast.error("Could not copy"),
    );
  }

  return (
    <nav
      aria-label="Breadcrumb" // On a phone with a change under check, the row gives its height to the code: the tab already names the file.
      className="flex h-7 shrink-0 items-center gap-1 overflow-x-auto border-b border-border bg-bg px-3 font-mono text-[12px] pointer-coarse:h-11 max-md:group-has-[[data-review-strip]]/code:hidden"
    >
      {parts.map((part, i) => {
        const acc = parts.slice(0, i + 1).join("/");
        const last = i === parts.length - 1;
        return (
          <span key={acc} className="flex min-w-0 items-center gap-1">
            {i > 0 && <span className="text-ghost">/</span>}
            <button
              type="button"
              className={
                last
                  ? "min-h-6 min-w-6 truncate font-medium text-fg pointer-coarse:min-h-11 pointer-coarse:min-w-11"
                  : "min-h-6 min-w-6 truncate text-subtle hover:text-fg pointer-coarse:min-h-11 pointer-coarse:min-w-11"
              }
              title={`Copy ${acc}`}
              onClick={() => copy(acc)}
            >
              {part}
            </button>
          </span>
        );
      })}
    </nav>
  );
}
