/**
 * A GitHub token that Aperture has let go of and cannot end: GitHub takes it until its owner ends
 * it there. By the page where they do.
 */
export type TokenLeft = "app" | "classic" | "fine-grained";

export const END_ON_GITHUB: Record<TokenLeft, string> = {
  app: "https://github.com/settings/applications",
  classic: "https://github.com/settings/tokens",
  "fine-grained": "https://github.com/settings/personal-access-tokens",
};
