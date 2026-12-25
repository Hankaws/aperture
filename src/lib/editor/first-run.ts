/**
 * The editor's first-run guide: three things a first visit needs to know,
 * in the order they come up. What it says about models depends on the host:
 * a replay deployment answers with recorded runs on the sample project, so
 * the guide says so instead of pointing at a key that would change nothing.
 * On the public demo a key does change it: whoever has one gets that model.
 */
export const FIRST_RUN_KEY = "aperture-first-run-dismissed";

export type FirstRunTip = {
  id: "checks" | "own-code" | "model";
  title: string;
  body: string;
};

export function firstRunTips(replay: boolean, ownKey = !replay): FirstRunTip[] {
  return [
    {
      id: "checks",
      title: "Try a suggestion",
      body: "Composer plans, you click Build it, and the checks run before a file changes. “A check holds this” marks one they stop.",
    },
    {
      id: "own-code",
      title: "Bring your own code",
      body: "A folder, a zip or a GitHub repository. It stays in this browser until you sign in; then your account keeps it too, without files like .env.",
    },
    replay
      ? {
          id: "model",
          title: "Answers here are recorded",
          body: ownKey
            ? "Free and with no key, on the sample project. With your own model key they are real, on your own code too."
            : "Free and with no key, on the sample project. On your own repository, Aperture Bot runs a real model.",
        }
      : {
          id: "model",
          title: "Pick a model",
          body: "Composer uses the model chosen beside Plan, with your own key.",
        },
  ];
}

/** Whether the guide shows: until it is dismissed, in this browser. Storage that throws counts as not dismissed. */
export function firstRunVisible(read: () => string | null): boolean {
  try {
    return read() !== "1";
  } catch {
    return true;
  }
}
