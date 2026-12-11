import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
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

  const close = () => {
    setOpen(false);
    setQ("");
  };

  const go = (item: SiteItem) => {
    close();
    if (item.href) window.location.assign(item.href);
  };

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
    <div ref={root} className="relative shrink-0">
      {/* The input has no outline of its own: the pill shows the focus ring. */}
      <label className="flex h-8 w-32 items-center gap-2 rounded-full border border-border bg-surface px-3 text-muted focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent lg:w-44">
        <Search className="size-3.5 shrink-0" strokeWidth={1.75} />
        <input
          ref={input}
          value={q}
          placeholder="Search"
          aria-label="Search"
          aria-expanded={open}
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
              setActive((n) => Math.min(n + 1, Math.max(items.length - 1, 0)));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setActive((n) => Math.max(n - 1, 0));
            } else if (event.key === "Enter" && items[active]) {
              event.preventDefault();
              const item = items[active];
              if (item.run) run(item.run);
              else if (item.href) go(item);
              else document.getElementById(`site-search-${active}`)?.click();
            }
          }}
        />
      </label>
      {open && (
        <ul
          className="absolute top-10 right-0 z-40 max-h-[min(24rem,calc(100dvh-4.5rem))] w-72 overflow-y-auto rounded-xl border border-border bg-bg py-1 shadow-[var(--shadow-float)]"
          role="listbox"
        >
          {items.length === 0 ? (
            <li className="px-3 py-2 text-sm text-subtle">Nothing matches.</li>
          ) : (
            items.map((item, i) => {
              const row = `block px-3 py-2 text-left hover:bg-surface ${i === active ? "bg-surface" : ""}`;
              const body = (
                <>
                  <span className="block text-sm text-fg">{item.label}</span>
                  <span className="block text-xs text-subtle">{item.hint}</span>
                </>
              );
              return (
                <li key={item.label} role="option" aria-selected={i === active}>
                  {item.run ? (
                    <button
                      type="button"
                      id={`site-search-${i}`}
                      className={`${row} w-full`}
                      onClick={() => run(item.run!)}
                    >
                      {body}
                    </button>
                  ) : item.to ? (
                    <Link
                      id={`site-search-${i}`}
                      to={item.to}
                      search={item.search}
                      className={row}
                      onClick={close}
                    >
                      {body}
                    </Link>
                  ) : (
                    <a href={item.href} className={row} onClick={() => go(item)}>
                      {body}
                    </a>
                  )}
                </li>
              );
            })
          )}
        </ul>
      )}
    </div>
  );
}
