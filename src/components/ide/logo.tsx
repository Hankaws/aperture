import { cn } from "@/lib/utils";

export function ApertureMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={cn("text-fg", className)}>
      <polygon
        fill="currentColor"
        fillOpacity="0.72"
        points="2.00,21.01 10.22,6.19 12.00,9.39 5.55,21.01"
      />
      <polygon
        fill="currentColor"
        points="12.00,2.99 22.00,21.01 18.45,21.01 12.00,9.39 10.22,6.19"
      />
      <polygon
        fill="currentColor"
        fillOpacity="0.88"
        points="3.18,21.01 9.50,13.91 14.50,13.91 7.79,21.01"
      />
    </svg>
  );
}
