/**
 * What one account can keep, and what a save says when the server turns it away. Every repository,
 * folder or zip a person opens becomes a saved project, so a busy year makes many: these are far
 * past that. They are here because one database holds everybody's.
 */
export const MAX_PROJECTS = 200;

/** Its projects' files together, sealed, as the database holds them. One project is 3.4 MB of it at most. */
export const MAX_ACCOUNT_BYTES = 100_000_000;

/** The project was deleted, or this is not its owner's account. */
export const PROJECT_GONE = "Project not found.";

const DELETE_ONE = "Delete one you no longer need in Settings, under Plan.";
export const TOO_MANY_PROJECTS = `Your account keeps up to ${MAX_PROJECTS} projects, and has that many. ${DELETE_ONE}`;
export const NO_SPACE = `Your saved projects take up the ${MAX_ACCOUNT_BYTES / 1_000_000} MB your account has. ${DELETE_ONE}`;
