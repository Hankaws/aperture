/**
 * How the framework writes a server function's answer: an object as its names and its values, side
 * by side. `{ t: 2, s: 1 }` is `undefined`.
 */
type Written = { p?: { k?: unknown[]; v?: ({ t?: number; s?: unknown } | undefined)[] } } | null;

/**
 * Up to 0.56.1 every answer came with an `error`, `undefined` when all went well. The framework
 * since then takes any `error` for a failure, so a page that was open when the site went back to
 * such a version could read none of its answers, not even that its work was saved.
 *
 * This can go once 0.56.1 is no version to go back to.
 */
export function withoutEmptyError<T>(answer: T): T {
  const { k: names, v: values } = (answer as Written)?.p ?? {};
  if (!Array.isArray(names) || !Array.isArray(values) || !names.includes("result")) return answer;
  const at = names.indexOf("error");
  if (at < 0 || values[at]?.t !== 2 || values[at].s !== 1) return answer;
  names.splice(at, 1);
  values.splice(at, 1);
  return answer;
}

/** `fetch` for server functions, which reads the answers of both. */
export const fetchAnswer: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  const read = response.json.bind(response);
  response.json = async () => withoutEmptyError(await read());
  return response;
};
