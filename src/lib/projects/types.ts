import type { AutonomyMode } from "@/lib/agent/autonomy";
import type { WorkspaceFiles } from "@/lib/workspace/sync";

export type ProjectSummary = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
};

/** A project with the bytes its files take in the database. */
export type SavedProject = ProjectSummary & { bytes: number };

export type ProjectWorkspace = {
  project: ProjectSummary;
  files: WorkspaceFiles;
  revision: number;
};

export type ProjectListResult = {
  projects: ProjectSummary[];
};

export type ProjectWorkspaceSaveResult =
  | { ok: true; revision: number }
  | { ok: false; conflict: true; workspace: ProjectWorkspace }
  | { ok: false; error: string };

export type ProjectAutonomyResult = {
  mode: AutonomyMode;
  /** null means this project inherits the account default. */
  projectMode: AutonomyMode | null;
  /** Restored from a backup and not confirmed yet: it runs as Manual. */
  held: boolean;
};

export type ProjectExecutionPolicyEvent = {
  id: string;
  projectId: string;
  allowScripts: boolean;
  allowExternalNetwork: boolean;
  allowMcp: boolean;
  allowBackgroundJobs: boolean;
  createdAt: string;
};
