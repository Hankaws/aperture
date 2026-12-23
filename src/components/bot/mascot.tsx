import { useId, useMemo } from "react";
import { mascotFor, mascotSvg, type Mascot, type MascotMood } from "@/lib/bot/mascot";
import { cn } from "@/lib/utils";

/**
 * A bot's mascot. The markup comes only from the mascot's fixed choices
 * (body, face, colour, mood), never from text, so it is set as HTML.
 */
export function MascotAvatar({
  mascot,
  mood = "idle",
  size = 36,
  label,
  className,
}: {
  mascot: Mascot;
  mood?: MascotMood;
  size?: number;
  /** The bot's name for screen readers; empty when a name is shown next to it. */
  label?: string;
  className?: string;
}) {
  const id = useId();
  const svg = useMemo(
    () => mascotSvg(mascot, { mood, id: `m${id}`, animate: true }),
    [mascot, mood, id],
  );
  const live = mood === "thinking" || mood === "working";
  const face = (
    <span
      role={label ? "img" : undefined}
      aria-label={label || undefined}
      aria-hidden={label ? undefined : true}
      className={cn("inline-block shrink-0 [&>svg]:size-full", !live && className)}
      style={{ width: size, height: size }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
  if (!live) return face;
  return (
    <span
      className={cn("relative inline-grid shrink-0", className)}
      style={{ width: size, height: size }}
    >
      <span className="agent-live" aria-hidden />
      {face}
    </span>
  );
}

/** Three of our own faces in an arc. They rest in place. They do not cover the button under them. */
const SPLASH = ["lens", "pebble", "iris"] as const;

export function MascotSplash({ className }: { className?: string }) {
  return (
    <div
      className={cn("pointer-events-none relative mx-auto h-16 w-full max-w-xs", className)}
      aria-hidden
    >
      {SPLASH.map((seed, i) => (
        <span
          key={seed}
          className="absolute"
          style={{ left: `${6 + i * 32}%`, top: i === 1 ? 0 : 14 }}
        >
          <MascotAvatar mascot={mascotFor(seed)} size={i === 1 ? 48 : 36} label="" />
        </span>
      ))}
    </div>
  );
}
