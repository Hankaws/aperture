/**
 * Lets a page read the replies of a server from before TanStack Start 1.170, such as Aperture 0.56.1.
 *
 * Such a server sends `error: undefined` along with every result. The page used to throw when `error` held something;
 * from 1.170 on it throws as soon as the field is there. So after going back to an older version, a tab that was opened
 * on the newer one took every good reply for an error: it could not load the project, or save what was typed.
 *
 * Only the page's code is changed. The server's own way of telling an error stays as it is.
 */
const FILE = /[\\/]@tanstack[\\/]start-client-core[\\/]dist[\\/]esm[\\/]createServerFn\.js(?:\?|$)/;
const FIELD_IS_THERE = 'if ("error" in result) throw';

export function readOlderReplies(code) {
  const parts = code.split(FIELD_IS_THERE);
  if (parts.length !== 3)
    throw new Error(
      `TanStack Start tells an error in another way now (${parts.length - 1} places, not 2). ` +
        "See whether scripts/older-server-plugin.mjs is still needed.",
    );
  return parts.join("if (result.error !== undefined) throw");
}

export function olderServerPlugin() {
  let read = false;
  return {
    name: "aperture:older-server",
    apply: "build",
    applyToEnvironment: (environment) => environment.name === "client",
    transform: {
      filter: { id: FILE },
      handler(code) {
        read = true;
        return { code: readOlderReplies(code), map: null };
      },
    },
    buildEnd(error) {
      if (!error && !read)
        throw new Error("TanStack Start's createServerFn.js was not found by older-server-plugin.");
    },
  };
}
