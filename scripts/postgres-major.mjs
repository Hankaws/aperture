/** The tested PostgreSQL majors. Existing deployments default to 16. */
export function postgresMajor(value = "16") {
  if (value !== "16" && value !== "18") throw new Error("PostgreSQL major must be 16 or 18.");
  return Number(value);
}

export async function requireServerMajor(client, expected, label) {
  const [{ server_version_num }] = (await client.query("show server_version_num")).rows;
  const actual = Math.floor(Number(server_version_num) / 10000);
  if (actual !== expected)
    throw new Error(`${label} PostgreSQL major must be ${expected}; got ${actual}.`);
}

export function requireToolMajor(version, expected, label) {
  const actual = Number(version.match(/\(PostgreSQL\) (\d+)\./)?.[1]);
  if (actual !== expected)
    throw new Error(`${label} PostgreSQL major must be ${expected}; got ${actual}.`);
}
