/** Small shared pieces of the administration console. */
export class AdminUi {
  static when(value: string | null | undefined): string {
    if (!value) return "—";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "—";
    return date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  }

  static json(value: unknown): string {
    if (value == null) return "—";
    if (typeof value === "object" && "role" in value) {
      const role = (value as { role: unknown }).role;
      return typeof role === "string" ? role : "none";
    }
    return JSON.stringify(value);
  }
}
