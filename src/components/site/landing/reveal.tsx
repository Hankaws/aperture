import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { useInView } from "./use-in-view";
import { usePrefersReducedMotion } from "./use-reduced-motion";

export function HeroLine({ children, delay = 0 }: { children: ReactNode; delay?: number }) {
  const reduced = usePrefersReducedMotion();
  const [on, setOn] = useState(reduced);

  useEffect(() => {
    if (reduced) {
      setOn(true);
      return;
    }
    let f2 = 0;
    const f1 = requestAnimationFrame(() => {
      f2 = requestAnimationFrame(() => setOn(true));
    });
    return () => {
      cancelAnimationFrame(f1);
      if (f2) cancelAnimationFrame(f2);
    };
  }, [reduced]);

  return (
    <span
      className={cn("mo-line", (reduced || on) && "mo-in")}
      style={{ "--mo-delay": `${delay}ms` } as CSSProperties}
    >
      <span>{children}</span>
    </span>
  );
}

export function Reveal({
  children,
  className,
  delay = 0,
  card = false,
  sheen = false,
  immediate = false,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
  card?: boolean;
  sheen?: boolean;
  immediate?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = usePrefersReducedMotion();
  const observed = useInView(ref);
  const [mountedIn, setMountedIn] = useState(reduced);

  useEffect(() => {
    if (!immediate) return;
    if (reduced) {
      setMountedIn(true);
      return;
    }
    let f2 = 0;
    const f1 = requestAnimationFrame(() => {
      f2 = requestAnimationFrame(() => setMountedIn(true));
    });
    return () => {
      cancelAnimationFrame(f1);
      if (f2) cancelAnimationFrame(f2);
    };
  }, [immediate, reduced]);

  useEffect(() => {
    const el = ref.current;
    if (!card || !el || reduced) return;
    const desktop = window.matchMedia(
      "(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)",
    );
    const targets = () => [el, ...el.querySelectorAll<HTMLElement>(".mo-frame")];

    const leave = () => {
      for (const target of targets()) delete target.dataset.moHover;
    };

    const move = (event: PointerEvent) => {
      if (!desktop.matches || event.pointerType !== "mouse") {
        leave();
        return;
      }
      // Read every rectangle before writing styles to avoid repeated layout.
      const positions = targets().map((target) => ({
        target,
        rect: target.getBoundingClientRect(),
      }));
      for (const { target, rect } of positions) {
        const x = event.clientX - rect.left;
        const y = event.clientY - rect.top;
        const inside =
          target === el ||
          (event.clientX >= rect.left &&
            event.clientX <= rect.right &&
            event.clientY >= rect.top &&
            event.clientY <= rect.bottom);
        target.style.setProperty("--mx", `${x.toFixed(1)}px`);
        target.style.setProperty("--my", `${y.toFixed(1)}px`);
        if (inside) target.dataset.moHover = "true";
        else delete target.dataset.moHover;
      }
    };

    el.addEventListener("pointerenter", move, { passive: true });
    el.addEventListener("pointermove", move, { passive: true });
    el.addEventListener("pointerleave", leave);
    el.addEventListener("pointercancel", leave);
    desktop.addEventListener("change", leave);
    return () => {
      el.removeEventListener("pointerenter", move);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
      el.removeEventListener("pointercancel", leave);
      desktop.removeEventListener("change", leave);
      leave();
    };
  }, [card, reduced]);

  const on = reduced || (immediate ? mountedIn : observed);

  return (
    <div
      ref={ref}
      className={cn(
        "mo-reveal",
        immediate && "mo-above-fold",
        card && "mo-card-reveal",
        sheen && "mo-sheen-host",
        card && "mo-spotlight-host",
        on && "mo-in",
        className,
      )}
      style={{ "--mo-delay": `${delay}ms` } as CSSProperties}
    >
      {sheen && <span className="mo-sheen" aria-hidden="true" />}
      {children}
      {card && <span className="mo-spotlight" aria-hidden="true" />}
    </div>
  );
}
