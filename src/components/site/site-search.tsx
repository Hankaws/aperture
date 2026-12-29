import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { showPricing } from "@/lib/billing/pricing-visible";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import {
  applyAccent,
  applyAppearance,
  readAccent,
  readDensity,
  readTheme,
  type Accent,
  type Density,
  type EditorTheme,
} from "@/lib/appearance";
import { siteItems, type SiteItem, type SiteRun } from "@/lib/site-actions";
import { useCloseOnLeave } from "@/lib/ui/use-close-on-leave";

export function SiteSearch() {
  const { user } = useCurrentUserState();
  const [q, setQ] = useState("");
  // What is in use, read when the search opens: the store of a page that never opened the editor is not.
  const [look, setLook] = useState<{ theme: EditorTheme; accent: Accent; density: Density }>({
    theme: "cursor",
    accent: "theme",
    density: "compact",
  });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const items = useMemo(
    () =>
      siteItems(q, {
        signedIn: Boolean(user),
        showPricing,
        theme: look.theme,
        accent: look.accent,
        density: look.density,
      }),
    [q, user, look],
  );

  useEffect(() => {
    if (open) setLook({ theme: readTheme(), accent: readAccent(), density: readDensity() });
  }, [open]);

  useEffect(() => {
    setActive(0);
  }, [q, open]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        input.current?.focus();
        setOpen(true);
      }
    };
    const onPointer = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointer);
    };
  }, []);

  useCloseOnLeave(root, open, () => setOpen(false));

  const close = () => {
    setOpen(false);
    setQ("");
  };

  /** The arrows' row. The focus stays in the field, so nothing else brings a row further down into view. */
  const step = (to: number) => {
    const next = Math.min(Math.max(to, 0), Math.max(items.length - 1, 0));
    setActive(next);
    document.getElementById(`site-search-${next}`)?.scrollIntoView({ block: "nearest" });
  };

  const navigate = useNavigate();
  const go = (item: SiteItem) => {
    close();
    if (item.href) window.location.assign(item.href);
    else if (item.to) void navigate({ to: item.to, search: item.search });
  };

  /** A row picked, by Enter or a click: a look applied in place, or a page opened. */
  const choose = (item: SiteItem) => (item.run ? run(item.run) : go(item));

  // A theme, an accent or a density, applied and kept, as the editor's settings do; the search stays open to show it.
  const run = (action: SiteRun) => {
    if (action.kind === "accent") {
      applyAccent(action.accent);
      setLook((now) => ({ ...now, accent: action.accent }));
      return;
    }
    const theme = action.kind === "theme" ? action.theme : readTheme();
    const density = action.kind === "density" ? action.density : readDensity();
    applyAppearance(theme, density);
    setLook((now) => ({ ...now, theme, density }));
  };

  return (
    <div ref={root} data-site-search className="relative shrink-0">
      {/* The input has no outline of its own: the pill shows the focus ring. */}
      <label className="flex h-8 w-32 items-center gap-2 rounded-full border border-border bg-surface px-3 text-muted focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent lg:w-44">
        <Search className="size-3.5 shrink-0" strokeWidth={1.75} />
        <input
          ref={input}
          value={q}
          placeholder="Search"
          aria-label="Search"
          aria-expanded={open}
          aria-controls="site-search-list"
          aria-activedescendant={open && items[active] ? `site-search-${active}` : undefined}
          role="combobox"
          className="w-full bg-transparent text-sm text-fg outline-none placeholder:text-subtle"
          onChange={(event) => {
            setQ(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setOpen(false);
              input.current?.blur();
            } else if (event.key === "ArrowDown") {
              event.preventDefault();
              step(active + 1);
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              step(active - 1);
            } else if (event.key === "Enter" && items[active]) {
              event.preventDefault();
              choose(items[active]);
            }
          }}
        />
      </label>
      {open && (
        <ul
          className="absolute top-10 right-0 z-40 max-h-[min(24rem,calc(100dvh-4.5rem))] w-72 overflow-y-auto rounded-xl border border-border bg-bg py-1 shadow-[var(--shadow-float)]"
          id="site-search-list"
          role="listbox"
          aria-label="Search results"
        >
          {items.length === 0 ? (
            <li
              role="option"
              aria-selected={false}
              aria-disabled
              className="px-3 py-2 text-sm text-subtle"
            >
              Nothing matches.
            </li>
          ) : (
            items.map((item, i) => {
              return (
                // The input keeps focus and arrows move through the rows, so a row is one option
                // that acts on a click, with no link or button inside it to tab to.
                <li
                  key={item.label}
                  id={`site-search-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className={`cursor-pointer px-3 py-2 hover:bg-surface ${i === active ? "bg-surface" : ""}`}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => choose(item)}
                >
                  <span className="block text-sm text-fg">{item.label}</span>
                  <span className="block text-xs text-subtle">{item.hint}</span>
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}
