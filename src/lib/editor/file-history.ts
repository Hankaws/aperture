import { history, historyField } from "@codemirror/commands";
import type {
  Compartment,
  EditorState,
  Extension,
  StateEffect,
  Transaction,
  TransactionSpec,
} from "@codemirror/state";

/** What Ctrl+Z takes back in one file, and the text it goes with. */
export type FileHistory = { text: string; steps: unknown };

const recording = history();

/** A file's Ctrl+Z: as it was left when the text is still that one, otherwise a new one. */
export function historyOf(text: string, kept?: FileHistory): Extension {
  return kept?.text === text ? [recording, historyField.init(() => kept.steps)] : recording;
}

/** What to keep of the open file's Ctrl+Z while another file is shown. */
export function keepHistory(state: EditorState, text: string): FileHistory {
  return { text, steps: state.field(historyField) };
}

/**
 * Puts another file into the editor. The editor is one view for every file, so
 * with one history Ctrl+Z took back the switch itself: it wrote the last
 * file's text into this one, and saved it. The history leaves before the text
 * changes, and the file's own comes in once its text is there.
 */
export function showFile(
  state: EditorState,
  conf: Compartment,
  file: { text: string; kept?: FileHistory },
  spec: TransactionSpec & { effects: readonly StateEffect<unknown>[] },
): readonly Transaction[] {
  const shown = state.update({
    ...spec,
    changes: { from: 0, to: state.doc.length, insert: file.text },
    effects: [...spec.effects, conf.reconfigure([])],
  });
  const own = shown.state.update({
    effects: conf.reconfigure(historyOf(file.text, file.kept)),
    annotations: spec.annotations,
  });
  return [shown, own];
}
