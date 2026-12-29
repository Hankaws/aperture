/**
 * Keeps a chat at its newest line, in the chat's own box (`data-chat-scroll`), and one with nothing
 * said yet at its start. `scrollIntoView` would move the page around it too: the Bots page opened
 * in its middle, at the example chat.
 */
export function followEnd(end: HTMLElement | null, started: boolean) {
  const box = end?.closest<HTMLElement>("[data-chat-scroll]");
  if (box) box.scrollTop = started ? box.scrollHeight : 0;
}
