import { msg } from "gt-i18n";
import type { M } from "gt-i18n";

import type { EnvironmentProject } from "./models.ts";

/** The title the server stores for a new scratch project. Older clients compare against it. */
export const SCRATCH_PROJECT_TITLE = "No project";

/** What clients call a scratch project that kept its stored title; labels show it translated. */
export const SCRATCH_PROJECT_NAME = "Agent";

/** The title a client holds for a scratch project. One the user renamed keeps its name. */
export const scratchProjectName = (title: string) =>
  title === SCRATCH_PROJECT_TITLE ? SCRATCH_PROJECT_NAME : title;

/**
 * A scratch project the user has not renamed shows "Agent" in the viewer's language.
 * Null for other projects and for a scratch project the user renamed, which keeps its name.
 */
export function scratchProjectDefaultLabel(
  project: Pick<EnvironmentProject, "isScratch" | "hasCustomTitle" | "title">,
  resolve: M,
): string | null {
  if (project.isScratch !== true) return null;
  return project.hasCustomTitle !== true ||
    scratchProjectName(project.title) === SCRATCH_PROJECT_NAME
    ? resolve(msg({ context: "a thread with its own folder and no project" })`Agent`)
    : null;
}
