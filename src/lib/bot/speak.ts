/** A reply as words to read aloud: code and markup come out, and it stays short. */
export function speakable(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " a code block ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)]\([^)]*\)/g, "$1")
    .replace(/^>\s?/gm, "")
    .replace(/[*_#]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 4000);
}
