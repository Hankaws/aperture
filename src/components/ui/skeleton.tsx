import { cn } from "@/lib/utils";
import type { HTMLAttributes } from "react";

/** A grey pulsing block that stands where something is still loading. Give it the size and the rounding. */
export function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("animate-pulse bg-elevated", className)} {...props} />;
}
