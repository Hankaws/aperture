import { useState, type FormEvent } from "react";
import { FolderOpen, Github, Play } from "lucide-react";
import { buttonVariants } from "@/components/ui/button-variants";
import { useIdeUi } from "@/lib/ui-store";
import { DEMO_PLAIN_EXAMPLES } from "@/lib/workspace/demo-repo";
import { pickFolder } from "@/lib/workspace/import-bridge";
import { useWorkspace } from "@/lib/workspace/store";
import { cn } from "@/lib/utils";

function onPhone() {
  return window.matchMedia("(max-width: 767px)").matches;
}

/** A blank page, so a request to make a site has somewhere to land and a preview to show. */
const BLANK_PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Site</title>
</head>
<body>
</body>
</html>
`;

/** Leave the empty start on a new page, and put their words in Composer. */
function startFromWords(text: string) {
  const ask = text.trim() || "Make a simple one-page website.";
  useWorkspace.getState().loadProject("site", { "index.html": BLANK_PAGE });
  const phone = onPhone();
  useIdeUi.setState({
    sidebarOpen: true,
    chatOpen: true,
    designOpen: true,
    composerSeed: ask,
    ...(phone ? { mobilePane: "agent" as const } : {}),
  });
}

/** Leave the empty start on the demo, with the file tree open. On a phone, Composer is the screen. */
function tryDemo(seed?: string) {
  useWorkspace.getState().loadDemo();
  const phone = onPhone();
  useIdeUi.setState({
    sidebarOpen: true,
    chatOpen: true,
    ...(seed ? { composerSeed: seed } : {}),
    ...(phone ? { mobilePane: "agent" as const } : {}),
  });
}

/**
 * What an empty editor shows instead of the sample project.
 * One sentence, a way in, and a few examples. Nothing is sent until they say so.
 */
export function ProjectStart() {
  const setGithubOpen = useIdeUi((s) => s.setGithubOpen);
  const [ask, setAsk] = useState("");
  const action = cn(buttonVariants({ size: "md", variant: "outline" }), "min-h-11 justify-start gap-2 px-3");
  function onAsk(event: FormEvent) {
    event.preventDefault();
    startFromWords(ask);
  }
  return (
    <div className="flex h-full min-h-0 items-center justify-center overflow-auto px-5 py-8">
      <div className="w-full max-w-md">
        <p className="text-base font-medium text-fg">Say what to make.</p>
        <form className="mt-4 flex flex-col gap-2" onSubmit={onAsk}>
          <label htmlFor="project-ask" className="sr-only">
            What to make
          </label>
          <input
            id="project-ask"
            value={ask}
            onChange={(event) => setAsk(event.target.value)}
            placeholder="Make a website"
            className="h-11 w-full rounded-lg border border-border bg-bg px-3 text-sm text-fg placeholder:text-subtle focus:border-accent/60 focus:outline-none"
          />
          <button type="submit" className={cn(buttonVariants({ size: "md" }), "min-h-11")}>
            Start
          </button>
        </form>
        <div className="mt-4 flex flex-col gap-2">
          <button type="button" onClick={() => pickFolder()} className={action}>
            <FolderOpen className="size-4 shrink-0" aria-hidden />
            Open a folder
          </button>
          <button type="button" onClick={() => setGithubOpen(true)} className={action}>
            <Github className="size-4 shrink-0" aria-hidden />
            Open from GitHub
          </button>
          <button type="button" onClick={() => tryDemo()} className={action}>
            <Play className="size-4 shrink-0" aria-hidden />
            Try the demo
          </button>
        </div>
        <p className="mt-6 text-xs text-muted">On the demo</p>
        <ul className="mt-2 space-y-2">
          {DEMO_PLAIN_EXAMPLES.map((example) => (
            <li key={example}>
              <button
                type="button"
                onClick={() => tryDemo(example)}
                className="flex min-h-11 w-full items-center rounded-lg border border-border bg-bg px-3 text-left text-sm text-fg hover:bg-elevated"
              >
                {example}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
