/** "1 file", "3 files"; pass `many` when adding an "s" is wrong ("1 entry", "2 entries"). */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}
