import type { ReactNode } from "react";
import { reportFromHere } from "@/lib/report-here";
import { NEW_ISSUE, type Problem } from "@/lib/report-problem";

/** Opens a new public issue, with the version, the browser and what broke filled in. */
export function ReportLink({
  error,
  className,
  children,
}: {
  error?: Problem["error"];
  className?: string;
  children: ReactNode;
}) {
  return (
    <a
      href={NEW_ISSUE}
      target="_blank"
      rel="noreferrer"
      className={className}
      // Not while drawing: the server draws pages too, and knows no browser.
      onClick={(event) => {
        event.currentTarget.href = reportFromHere(error);
      }}
    >
      {children}
    </a>
  );
}
