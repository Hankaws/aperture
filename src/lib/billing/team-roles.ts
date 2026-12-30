/**
 * What each role in a company's team may see and change. The server asks before every read and
 * change; the page asks the same, so that it offers nothing the server would refuse.
 *
 * - owner: pays for the team. Everything, and alone roles, the seat count and handing the team over.
 * - admin: adds and removes members, and names the team.
 * - viewer: sees who is in the team, with their email, and the log. Changes nothing.
 * - member: sees names.
 */
export const TEAM_ROLES = ["owner", "admin", "viewer", "member"] as const;
export type TeamOrgRole = (typeof TEAM_ROLES)[number];
/** The roles that can be given. Whoever makes the team is its owner. */
export const GIVEN_ROLES = ["admin", "viewer", "member"] as const;
export type GivenRole = (typeof GIVEN_ROLES)[number];

export type TeamRight = "see_people" | "see_log" | "rename" | "roles" | "seats" | "hand_over";

const RIGHTS: Record<TeamOrgRole, readonly TeamRight[]> = {
  owner: ["see_people", "see_log", "rename", "roles", "seats", "hand_over"],
  admin: ["see_people", "see_log", "rename"],
  viewer: ["see_people", "see_log"],
  member: [],
};

export function isTeamRole(value: unknown): value is TeamOrgRole {
  return TEAM_ROLES.includes(value as TeamOrgRole);
}

export function isGivenRole(value: unknown): value is GivenRole {
  return GIVEN_ROLES.includes(value as GivenRole);
}

export function mayDo(role: TeamOrgRole, right: TeamRight): boolean {
  return RIGHTS[role].includes(right);
}

/** Who may add or remove a person with this role. Nobody removes the owner. */
export function mayManage(actor: TeamOrgRole, target: TeamOrgRole): boolean {
  if (target === "owner") return false;
  return actor === "owner" || (actor === "admin" && target === "member");
}

export const TEAM_ACTIONS = [
  "created",
  "renamed",
  "added",
  "removed",
  "left",
  "account_deleted",
  "role",
  "seats",
  "seats_paid",
] as const;
export type TeamAction = (typeof TEAM_ACTIONS)[number];

export type TeamEvent = {
  id: number;
  action: TeamAction;
  /** Null once that account is deleted, and for what no person did. */
  actor: string | null;
  subject: string | null;
  before: string | null;
  after: string | null;
  at: string | null;
};

const GONE = "A deleted account";
const seats = (n: string | null) => (n === "1" ? "1 seat" : `${n} seats`);

/** One line of the log as a sentence. */
export function eventText(event: TeamEvent): string {
  const actor = event.actor ?? GONE;
  const subject = event.subject ?? (event.actor ? "a deleted account" : "another deleted account");
  switch (event.action) {
    case "created":
      return `${actor} created the team with ${seats(event.after)}.`;
    case "renamed":
      return event.before
        ? `${actor} renamed the team from “${event.before}” to “${event.after}”.`
        : `${actor} named the team “${event.after}”.`;
    case "added":
      return `${actor} added ${subject} as ${event.after}.`;
    case "removed":
      return `${actor} removed ${subject}, who was ${event.before}.`;
    case "left":
      return `${actor} left the team. Their role was ${event.before}.`;
    case "account_deleted":
      return `Somebody deleted their account and left the team. Their role was ${event.before}.`;
    case "role":
      if (event.after === "owner")
        return `${actor} handed the team over to ${subject}, who was ${event.before}, and is an admin now.`;
      return `${actor} changed ${subject} from ${event.before} to ${event.after}.`;
    case "seats":
      return `${actor} changed the team from ${seats(event.before)} to ${seats(event.after)}.`;
    case "seats_paid":
      return `The subscription changed the team from ${seats(event.before)} to ${seats(event.after)}.`;
  }
}
