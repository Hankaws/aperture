import { pictureTiles, type CheckPicture } from "@/lib/workspace/verdict";
import { cn } from "@/lib/utils";

const TONE: Record<keyof CheckPicture, string> = {
  red: "border-danger/40 text-danger",
  before: "border-warn/40 text-warn",
  fine: "border-ok/30 text-ok",
  waiting: "border-border text-fg",
};

/** The check as tiles: what is red, already failing, already there, and waiting. */
export function CheckPictureRow({
  picture,
  className,
}: {
  picture: CheckPicture;
  className?: string;
}) {
  const tiles = pictureTiles(picture);
  if (tiles.length === 0) return null;
  return (
    <dl className={cn("grid grid-cols-2 gap-1.5", tiles.length > 2 && "sm:grid-cols-4", className)}>
      {tiles.map((tile) => (
        <div key={tile.key} className={cn("rounded-lg border px-2.5 py-1.5", TONE[tile.key])}>
          <dt className="text-[11px] text-current/80">{tile.label}</dt>
          <dd className="text-lg leading-tight font-semibold tabular-nums">{tile.value}</dd>
          <dd className="text-[11px] leading-snug text-current/70">{tile.detail}</dd>
        </div>
      ))}
    </dl>
  );
}
