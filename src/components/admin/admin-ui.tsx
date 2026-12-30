import type { ReactNode } from "react";
import { ROLE_LABELS, type StaffRole } from "@/lib/admin/rbac";
import { cn } from "@/lib/utils";

export function RoleBadge({ role, className }: { role: StaffRole; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium",
        role === "owner"
          ? "border-accent/40 bg-accent/10 text-fg"
          : "border-border bg-elevated text-fg",
        className,
      )}
    >
      {ROLE_LABELS[role]}
    </span>
  );
}

export function Panel({
  title,
  description,
  children,
  actions,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className="min-w-0 rounded-xl border border-border bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-medium tracking-tight">{title}</h2>
          {description && <p className="mt-1 text-sm text-muted">{description}</p>}
        </div>
        {actions}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

/** A table that scrolls inside its own box, so the page never scrolls sideways. */
export function TableBox({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div
      className="aperture-scroll w-full min-w-0 max-w-full overflow-x-auto rounded-lg border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      role="region"
      aria-label={label}
      tabIndex={0}
    >
      <table className="w-full min-w-[36rem] border-collapse text-left text-sm">{children}</table>
    </div>
  );
}

export function Th({ children }: { children: ReactNode }) {
  return (
    <th
      scope="col"
      className="border-b border-border bg-elevated px-3 py-3 text-xs font-medium tracking-wide text-muted uppercase"
    >
      {children}
    </th>
  );
}

export function Td({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <td className={cn("border-b border-border px-3 py-3 align-top wrap-anywhere", className)}>
      {children}
    </td>
  );
}

export function Notice({
  children,
  tone = "muted",
}: {
  children: ReactNode;
  tone?: "muted" | "danger";
}) {
  return (
    <p
      role={tone === "danger" ? "alert" : "status"}
      className={cn(
        "rounded-xl border border-border px-3 py-2 text-sm",
        tone === "danger" ? "text-danger" : "text-muted",
      )}
    >
      {children}
    </p>
  );
}
