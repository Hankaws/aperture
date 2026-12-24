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

/** Three of our own faces in a shallow arc, with room under them for the title. */
const SPLASH = ["lens", "pebble", "iris"] as const;

export function MascotSplash({ className }: { className?: string }) {
  return (
    <div
      className={cn("pointer-events-none relative mx-auto mb-3 h-20 w-full max-w-xs", className)}
      aria-hidden
    >
      {SPLASH.map((seed, i) => (
        <span
          key={seed}
          className="absolute"
          style={{
            left: i === 1 ? "50%" : `${4 + i * 34}%`,
            top: i === 1 ? 0 : 22,
            transform: i === 1 ? "translateX(-50%)" : undefined,
          }}
        >
          <MascotAvatar mascot={mascotFor(seed)} size={i === 1 ? 48 : 36} label="" />
        </span>
      ))}
    </div>
  );
}

/** What the bot can do, said the way Aperture says it. They take turns above the face. */
const MEET_LINES = [
  "Name the cause, then the smallest fix.",
  "Plan first. Nothing lands before Apply.",
  "What was already failing?",
  "Look this over.",
] as const;

/**
 * One of our faces arrives. A dot springs up and the face takes its place.
 * Not a drawn cloud: the same mascot as everywhere else. The lines above it
 * take turns. The button under it is tappable the whole time.
 */
export function MeetSplash({ className }: { className?: string }) {
  return (
    <div className={cn("meet mx-auto w-full max-w-xs", className)}>
      <div className="meet-lines" aria-hidden>
        {MEET_LINES.map((line) => (
          <p key={line} className="meet-line">
            {line}
          </p>
        ))}
      </div>
      <div className="meet-stage" aria-hidden>
        <span className="meet-dot" />
        <MascotAvatar
          mascot={mascotFor("aperture-meet")}
          size={72}
          label=""
          className="meet-face"
        />
      </div>
    </div>
  );
}
