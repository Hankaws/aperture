/**
 * Where the nightly copy goes. Neither is a secret: the number only says which private GitHub
 * repository may fetch it, and the key only locks it. While they are empty no copy is made. How to
 * set this up, and how to put a copy back: docs/backup.md.
 *
 * They are part of the build, because the privacy page in the browser tells people about the
 * copies. Whoever runs a site of their own sets VITE_BACKUP_REPOSITORY and VITE_BACKUP_KEY for it.
 */
const REPOSITORY = "";
const KEY = "";

/** The number GitHub gave the repository, which stays when it is renamed. */
export const BACKUP_REPOSITORY: string = import.meta.env?.VITE_BACKUP_REPOSITORY || REPOSITORY;
/** The public half of an age key, `age1pq1…`, about 2,000 characters. Only the server reads it. */
export const BACKUP_KEY: string = import.meta.env?.VITE_BACKUP_KEY || KEY;

/** Without a look at the key, or all of it would be in every visitor's browser. */
export const makesCopies = BACKUP_REPOSITORY !== "";
