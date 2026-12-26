import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { structuredPatch } from "diff";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

// Files a note lists, as many as the canvas note lists changes; each diff keeps this many lines.
const NOTE_MAX_FILES = 20;
const DIFF_MAX_LINES = 20;

interface FileEdit {
  readonly before: string;
  readonly after: string;
}

/** The changed lines of an edit as a unified diff with no context, cut to `DIFF_MAX_LINES`. */
function diffOf({ before, after }: FileEdit) {
  const lines = structuredPatch("", "", before, after, undefined, undefined, {
    context: 0,
  }).hunks.flatMap((hunk) => [
    `@@ -${hunk.oldStart},${hunk.oldLines} +${hunk.newStart},${hunk.newLines} @@`,
    ...hunk.lines,
  ]);
  const shown = lines.slice(0, DIFF_MAX_LINES);
  if (lines.length > shown.length) shown.push(`… ${lines.length - shown.length} more lines`);
  return shown.join("\n");
}

/**
 * Edits the user made to files in a thread's file preview, held in memory until that thread's next
 * turn tells its agent. Back-to-back edits to one file read as one; when something else changed the
 * file between two edits, each stays its own diff so the agent's own change never reads as the user's.
 */
export function makePreviewFileEdits() {
  const pending = new Map<ThreadId, Map<string, FileEdit[]>>();
  return {
    record: (threadId: ThreadId, relativePath: string, before: string, after: string) =>
      Effect.sync(() => {
        const files = pending.get(threadId) ?? new Map<string, FileEdit[]>();
        const edits = files.get(relativePath) ?? [];
        const last = edits.at(-1);
        if (last?.after === before) edits[edits.length - 1] = { before: last.before, after };
        else edits.push({ before, after });
        files.set(relativePath, edits);
        pending.set(threadId, files);
      }),
    /** The note for a thread's next turn. `acknowledge` clears the edits it listed once sent. */
    deliver: (threadId: ThreadId) =>
      Effect.sync(() => {
        const edits = [...(pending.get(threadId) ?? [])].flatMap(([path, fileEdits]) =>
          fileEdits.flatMap((edit, index) => {
            const diff = diffOf(edit);
            return diff === "" ? [] : [{ path, index, edit, diff }];
          }),
        );
        const listed = edits.slice(0, NOTE_MAX_FILES);
        const sections = listed.map(
          ({ path, diff }) =>
            `The user edited \`${path}\` in the file preview since your last turn:\n\`\`\`diff\n${diff}\n\`\`\``,
        );
        if (edits.length > listed.length) {
          sections.push(`The user edited ${edits.length - listed.length} more files there too.`);
        }
        return {
          note: sections.join("\n\n"),
          // An edit made after this note stays, as a change from what the note showed.
          acknowledge: Effect.sync(() => {
            const files = pending.get(threadId);
            const told = new Set<FileEdit>();
            for (const { path, index, edit } of listed) {
              const edits = files?.get(path);
              const current = edits?.[index];
              if (current === edit) told.add(edit);
              // Extended since the note: keep only what the note did not show.
              else if (edits && current?.before === edit.before) {
                edits[index] = { before: edit.after, after: current.after };
              }
            }
            for (const [path, edits] of files ?? []) {
              const rest = edits.filter((edit) => !told.has(edit));
              if (rest.length === 0) files?.delete(path);
              else files?.set(path, rest);
            }
            if (files?.size === 0) pending.delete(threadId);
          }),
        };
      }),
  };
}

/** One record per server process; a restart drops edits not yet told. */
export class PreviewFileEdits extends Context.Reference<ReturnType<typeof makePreviewFileEdits>>(
  "t3/workspace/PreviewFileEdits",
  { defaultValue: makePreviewFileEdits },
) {}

/** Adds a thread's preview file edits to the note its next turn sends. */
export const withPreviewFileEdits =
  (threadId: ThreadId) =>
  <D extends { readonly note: string }, E>(
    delivery: D & { readonly acknowledge: Effect.Effect<void, E> },
  ) =>
    Effect.gen(function* () {
      const edits = yield* (yield* PreviewFileEdits).deliver(threadId);
      if (edits.note === "") return delivery;
      return {
        ...delivery,
        note: [delivery.note, edits.note].filter((part) => part !== "").join("\n\n"),
        acknowledge: delivery.acknowledge.pipe(Effect.ensuring(edits.acknowledge)),
      };
    });
