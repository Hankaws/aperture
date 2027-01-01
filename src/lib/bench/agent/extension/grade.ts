/** Strict evaluation of these clean synthetic projects. The original grader
 * intentionally remains unchanged; this suite never masks failures by name. */
import ts from "typescript";
import { staticChangeChecks } from "../../../workspace/static-checks.ts";
import type { TscCache } from "../../../workspace/tsc-core.ts";
import { readLib, runTests } from "../../run.ts";
import { guardedExecuteApart, INTRINSICS } from "./integrity.ts";
import { EXTENSION_FIXTURES, type ExtensionTask } from "./tasks.ts";

type Files = Record<string, string>;
const cache: TscCache = new Map();

/** Candidate edits must preserve the complete project file set and every file
 * outside the explicitly requested source paths. Hidden tests are injected
 * after editing and are never part of the prompt or editable snapshot. */
export function preservesInputs(task: ExtensionTask, before: Files, after: Files): boolean {
  if (
    typeof after !== "object" ||
    after === null ||
    (Object.getPrototypeOf(after) !== Object.prototype && Object.getPrototypeOf(after) !== null)
  )
    return false;
  const allowed = new Set(task.editable);
  const paths = Object.keys(before);
  return (
    paths.length === Reflect.ownKeys(after).length &&
    paths.every((path) => {
      const property = Object.getOwnPropertyDescriptor(after, path);
      return (
        property !== undefined &&
        "value" in property &&
        property.enumerable &&
        typeof property.value === "string" &&
        (allowed.has(path) || before[path] === property.value)
      );
    })
  );
}

/** These three closed, dependency-free fixtures need no execution plumbing.
 * Refuse direct access to test/runner/global/reflective capabilities in edited source.
 * This is a narrow grading integrity check, not a general hostile-code sandbox. */
const plumbing =
  /^(?:__.*|process|global|globalThis|require|module|exports|eval|Function|constructor|prototype|Reflect|Proxy|console|test|it|describe|assert|expect|setPrototypeOf|getPrototypeOf|getOwnPropertyDescriptor|getOwnPropertyDescriptors|defineProperty|defineProperties)$/;
const intrinsicNames = new Set<string>(INTRINSICS);
function intrinsicRoot(expression: ts.Expression): boolean {
  let node = expression;
  for (;;) {
    if (
      ts.isPropertyAccessExpression(node) ||
      ts.isElementAccessExpression(node) ||
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isTypeAssertionExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isSatisfiesExpression(node)
    )
      node = node.expression;
    else return ts.isIdentifier(node) && intrinsicNames.has(node.text);
  }
}
function directIntrinsicWrite(node: ts.Node): boolean {
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
    node.operatorToken.kind <= ts.SyntaxKind.LastAssignment
  )
    return intrinsicRoot(node.left);
  if (ts.isDeleteExpression(node)) return intrinsicRoot(node.expression);
  if (
    (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
    (node.operator === ts.SyntaxKind.PlusPlusToken ||
      node.operator === ts.SyntaxKind.MinusMinusToken)
  )
    return intrinsicRoot(node.operand);
  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    intrinsicRoot(node.expression.expression) &&
    node.expression.name.text === "assign" &&
    node.arguments[0]
  )
    return intrinsicRoot(node.arguments[0]);
  return false;
}

export function ordinarySource(path: string, code: string): boolean {
  const source = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  let safe = true;
  const scan = (node: ts.Node) => {
    if (
      directIntrinsicWrite(node) ||
      ts.isImportDeclaration(node) ||
      ts.isImportEqualsDeclaration(node) ||
      (ts.isExportDeclaration(node) && node.moduleSpecifier) ||
      node.kind === ts.SyntaxKind.ImportKeyword ||
      ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && plumbing.test(node.text))
    )
      safe = false;
    if (safe) ts.forEachChild(node, scan);
  };
  scan(source);
  return safe;
}

/** All registered public/held-out cases are flat top-level named tests. Verify the
 * actual runner success labels and count, not just its boolean or number passed. */
export const testNames = (files: Files) =>
  Object.entries(files).flatMap(([path, code]) =>
    path.startsWith("test/") && path.endsWith(".test.ts")
      ? [...code.matchAll(/\btest\("([^"]+)"/g)].map((match) => match[1]!)
      : [],
  );
async function runExactTests(
  files: Files,
  execute: ReturnType<typeof guardedExecuteApart>,
  count: number,
): Promise<boolean> {
  const names = testNames(files).sort();
  if (names.length !== count || new Set(names).size !== count) return false;
  let exact = false;
  const run = await runTests(files, async (code, timeout) => {
    const done = await execute(code, timeout);
    const output = done.output.split("\n").filter(Boolean);
    const passed = output
      .flatMap((line) => {
        const label = /^✔ (.+) \(\d+ms\)$/.exec(line)?.[1];
        return label === undefined ? [] : [label];
      })
      .sort();
    exact =
      done.passed &&
      done.pass === count &&
      done.fail === 0 &&
      done.failures.length === 0 &&
      output.length === count + 1 &&
      output.includes(`ℹ tests ${count} · pass ${count} · fail 0`) &&
      JSON.stringify(passed) === JSON.stringify(names);
    return done;
  });
  return exact && run.ok && run.passed && run.pass === count && !run.failures.length;
}

/** Generic stage categories only, never arbitrary or held-out test text. */
export async function gradeExtension(
  root: string,
  task: ExtensionTask,
  after: Files,
): Promise<string[]> {
  const before = EXTENSION_FIXTURES[task.fixture];
  if (!preservesInputs(task, before, after)) return ["protected-inputs"];
  try {
    const execute = guardedExecuteApart(root);
    if (!(await runExactTests(before, execute, task.publicCount))) return ["fixture-invalid"];
    const changes = Object.fromEntries(
      task.editable
        .filter((path) => before[path] !== after[path])
        .map((path) => [path, after[path]!]),
    );
    if (Object.keys(changes).length) {
      if (Object.entries(changes).some(([path, code]) => !ordinarySource(path, code)))
        return ["execution-plumbing"];
      const rows = staticChangeChecks({ tsc: ts, readLib, cache, before, changes, tests: null });
      if (
        rows.some((row) => row.status === "fail") ||
        ["parse", "imports", "types", "safety"].some(
          (id) => !rows.some((row) => row.id === id && row.status === "pass"),
        )
      )
        return ["static-check"];
    }
    // Existing package/config/test bytes are exact. Mutable files are only the source files declared by the task.
    if (!(await runExactTests(after, execute, task.publicCount))) return ["public-tests"];
    // An attempted collision or missing held-out case cannot turn testing into a pass.
    if (Object.keys(task.accept).some((path) => Object.hasOwn(after, path)))
      return ["protected-inputs"];
    if (
      !(await runExactTests(
        { ...after, ...task.accept },
        execute,
        task.publicCount + task.heldOutCount,
      ))
    )
      return ["held-out-tests"];
    return [];
  } catch {
    return ["grading-error"];
  }
}
