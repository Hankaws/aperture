import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Moon, Sun } from "lucide-react";
import { applyAppearance, readDensity } from "@/lib/appearance";
import { useEarlyTap } from "@/lib/early-tap";
import { AuthSlot } from "./auth-slot";
import { ApertureMark } from "@/components/ide/logo";
import { SiteSearch } from "./site-search";
import { SiteLinks, SiteTabs } from "./site-tabs";

/** Dark or light. `icon`: a sun or moon button, for a tight row such as the sidebar's foot. */
export function ThemeToggle({ icon = false }: { icon?: boolean }) {
  const [light, setLight] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const sync = () => setLight(document.documentElement.dataset.theme === "light");
    sync();
    const obs = new MutationObserver(sync);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => obs.disconnect();
  }, []);
  const flip = () => {
    const next = document.documentElement.dataset.theme === "light" ? "cursor" : "light";
    applyAppearance(next, readDensity());
    setLight(next === "light");
  };
  useEarlyTap(button);
  if (icon)
    return (
      <button
        type="button"
        ref={button}
        data-early="theme"
        role="switch"
        aria-checked={!light}
        aria-label="Dark mode"
        title={light ? "Dark mode is off" : "Dark mode is on"}
        className="grid size-8 shrink-0 place-items-center rounded-lg text-subtle hover:bg-elevated hover:text-fg"
        onClick={flip}
      >
        {light ? <Sun className="size-4" aria-hidden /> : <Moon className="size-4" aria-hidden />}
      </button>
    );
  return (
    <button
      type="button"
      ref={button}
      data-early="theme"
      role="switch"
      aria-checked={!light}
      aria-label="Dark mode"
      title="Dark mode"
      className="flex min-h-9 shrink-0 items-center gap-2 text-sm text-muted hover:text-fg"
      onClick={flip}
    >
      <span className="max-[359px]:hidden">Dark</span>
      <span
        className={`relative h-5 w-9 rounded-full border border-border ${light ? "bg-elevated" : "bg-fg"}`}
      >
        <span
          className={`absolute top-0.5 left-0.5 size-3.5 rounded-full transition-transform duration-200 ${light ? "translate-x-0 bg-fg" : "translate-x-3.5 bg-bg"}`}
        />
      </span>
    </button>
  );
}

export function SiteNav({ overlay = false }: { overlay?: boolean }) {
  return (
    <header className={`${overlay ? "absolute inset-x-0 top-0" : "sticky top-0"} z-30 bg-bg`}>
      {/* Closer together on a small phone: signed in, the avatar is in this row too. */}
      <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4 min-[380px]:gap-4 sm:px-5">
        <Link
          to="/"
          className="inline-flex min-h-6 items-center gap-2 shrink-0 text-sm font-medium tracking-tight text-fg"
        >
          <ApertureMark className="size-4" />
          Aperture
        </Link>
        <SiteTabs />
        <SiteLinks />
        <div className="hidden shrink-0 md:block">
          <SiteSearch />
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-3 min-[380px]:gap-4 lg:ml-0">
          <ThemeToggle />
          <AuthSlot plain />
        </div>
      </div>
    </header>
  );
}
