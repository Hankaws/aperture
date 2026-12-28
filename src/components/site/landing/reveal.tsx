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

  const on = reduced || (immediate ? mountedIn : observed);

  return (
    <div
      ref={ref}
      className={cn(
        "mo-reveal",
        immediate && "mo-above-fold",
        card && "mo-card-reveal",
        sheen && "mo-sheen-host",
        on && "mo-in",
        className,
      )}
      style={{ "--mo-delay": `${delay}ms` } as CSSProperties}
    >
      {sheen && <span className="mo-sheen" aria-hidden="true" />}
      {children}
    </div>
  );
}
