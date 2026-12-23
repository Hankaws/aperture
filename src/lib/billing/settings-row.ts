/** The database's reusable, parameterized query surface. */
type Query = { query<T>(text: string, params?: unknown[]): Promise<T[]> };

/**
 * An account's settings row, made when there is none yet.
 *
 * The first page after sign-up asks for the account several times at once, and
 * each of those requests can find no row. One makes it, the others leave it
 * alone, and all of them read what is stored: it may hold a choice by then.
 */
export async function readOrMakeSettings<T>(
  sql: Query,
  read: () => Promise<T[]>,
  first: { userId: string; month: string; day: string },
): Promise<T> {
  const [found] = await read();
  if (found) return found;
  await sql.query(
    `insert into user_settings (user_id, plan, usage_month, model_source, tab_day)
     values ($1, 'hobby', $2, 'hosted', $3)
     on conflict (user_id) do nothing`,
    [first.userId, first.month, first.day],
  );
  const [made] = await read();
  if (!made) throw new Error("The account's settings could not be read. Reload the page.");
  return made;
}
