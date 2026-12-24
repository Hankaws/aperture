/**
 * Globs, matched in time that grows with the glob and the path and with nothing else.
 *
 * A project brings its own globs (a rule's `files`, a tsconfig's `include`, a `.gitignore`, a test
 * script), and they are read on the server too. Turned into a regular expression, a glob with
 * several `*` can make the engine try every way to share a path out between them. Here each step
 * of the glob moves one set of places in the path forward, so no place is ever tried twice for
 * the same step.
 *
 * The readers differ in what they take besides `*`, `**` and `?`; each says so in its options.
 * Pure: tests import it directly.
 */

/** Longer than any glob a person writes: it matches nothing. */
export const MAX_GLOB = 4_000;

/** Asked as a regular expression is. */
export type Glob = { test(path: string): boolean };

export type GlobOptions = {
  /** `**\/` also stands for no folder at all. Off for `.gitignore`, which is read more loosely. */
  noFolder?: boolean;
  /** `{a,b}`: either. */
  braces?: boolean;
  /** `[jt]`, `?(x)`, `+(a|b)`, `*(x)` and `@(x)`, as in Vitest's and Jest's own defaults. */
  extended?: boolean;
};

/** `at[i]` is 1 when what was read of the glob so far can end before the path's character `i`. */
export type Places = Uint8Array;
type Step = (at: Places, path: string) => Places;
type Takes = (char: string) => boolean;

const notSlash: Takes = (char) => char !== "/";

function word(text: string): Step {
  return (at, path) => {
    const next = new Uint8Array(at.length);
    for (let i = 0; i + text.length < at.length; i++)
      if (at[i] && path.startsWith(text, i)) next[i + text.length] = 1;
    return next;
  };
}

function one(takes: Takes): Step {
  return (at, path) => {
    const next = new Uint8Array(at.length);
    for (let i = 0; i < path.length; i++) if (at[i] && takes(path[i]!)) next[i + 1] = 1;
    return next;
  };
}

/** Any number of characters, none included. */
function many(takes: Takes): Step {
  return (at, path) => {
    const next = at.slice();
    for (let i = 0; i < path.length; i++) if (next[i] && takes(path[i]!)) next[i + 1] = 1;
    return next;
  };
}

/** Any number of folders, each with its slash, none included. */
const folders: Step = (at, path) => {
  const next = at.slice();
  let inside = false;
  for (let i = 0; i < path.length; i++) {
    inside ||= at[i] === 1;
    if (inside && path[i] === "/") next[i + 1] = 1;
  }
  return next;
};

function walk(steps: Step[], at: Places, path: string): Places {
  let places = at;
  for (const step of steps) {
    if (!places.includes(1)) break;
    places = step(places, path);
  }
  return places;
}

function either(choices: Step[][]): Step {
  return (at, path) => {
    const next = new Uint8Array(at.length);
    for (const steps of choices) {
      const reached = walk(steps, at, path);
      for (let i = 0; i < next.length; i++) if (reached[i]) next[i] = 1;
    }
    return next;
  };
}

/** `step` again and again, from each place once. `none`: not at all is fine too. */
function repeated(step: Step, none: boolean): Step {
  return (at, path) => {
    const out = none ? at.slice() : new Uint8Array(at.length);
    let from = at;
    while (from.includes(1)) {
      const reached = step(from, path);
      from = new Uint8Array(at.length);
      for (let i = 0; i < out.length; i++)
        if (reached[i] && !out[i]) {
          out[i] = 1;
          from[i] = 1;
        }
    }
    return out;
  };
}

/** What stands between `[` and `]`: characters and ranges, or with `!` or `^` first all others. */
function oneOf(set: string): Takes {
  const not = /^[!^]/.test(set);
  const body = not ? set.slice(1) : set;
  const ranges: Array<[string, string]> = [];
  for (let i = 0; i < body.length; i++) {
    const range = body[i + 1] === "-" && i + 2 < body.length;
    ranges.push([body[i]!, range ? body[i + 2]! : body[i]!]);
    if (range) i += 2;
  }
  return (char) => ranges.some(([from, to]) => char >= from && char <= to) !== not;
}

function read(glob: string, options: GlobOptions): Step[] {
  const steps: Step[] = [];
  let text = "";
  const add = (step: Step) => {
    if (text) steps.push(word(text));
    text = "";
    steps.push(step);
  };
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    const next = glob[i + 1];
    if (options.extended && next === "(" && "?+*@".includes(c)) {
      const end = glob.indexOf(")", i);
      if (end !== -1) {
        const parts = glob.slice(i + 2, end).split("|");
        const step = either(parts.map((part) => read(part, options)));
        if (c === "@") add(step);
        else if (c === "?") add(either([[], [step]]));
        else add(repeated(step, c === "*"));
        i = end;
        continue;
      }
    }
    if (c === "*" && next === "*") {
      const slash = options.noFolder && glob[i + 2] === "/";
      add(slash ? folders : many(() => true));
      i += slash ? 2 : 1;
    } else if (c === "*") add(many(notSlash));
    else if (c === "?") add(one(notSlash));
    else if (c === "[" && options.extended && glob.includes("]", i)) {
      const end = glob.indexOf("]", i);
      add(one(oneOf(glob.slice(i + 1, end))));
      i = end;
    } else if (c === "{" && options.braces && glob.includes("}", i)) {
      const end = glob.indexOf("}", i);
      const parts = glob.slice(i + 1, end).split(",");
      add(either(parts.map((part) => read(part, options))));
      i = end;
    } else text += c;
  }
  if (text) steps.push(word(text));
  return steps;
}

/** Where in a path the glob can end when it starts at the path's start: 1 at each such place. */
export function globEnds(glob: string, options: GlobOptions = {}): (path: string) => Places {
  if (glob.length > MAX_GLOB) return (path) => new Uint8Array(path.length + 1);
  const steps = read(glob, options);
  return (path) => {
    const start = new Uint8Array(path.length + 1);
    start[0] = 1;
    return walk(steps, start, path);
  };
}

/** The glob, ready to say whether it takes a whole path. */
export function readGlob(glob: string, options: GlobOptions = {}): Glob {
  const ends = globEnds(glob, options);
  return { test: (path) => ends(path)[path.length] === 1 };
}
