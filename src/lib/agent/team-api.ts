import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { projectIdInput } from "@/lib/security/inputs";
import { teamDefinition } from "./project-team";

const version = z.object({ id: z.string().uuid(), revision: z.number().int().positive() });
export const listProjectTeams = createServerFn({ method: "POST" })
  .validator(projectIdInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const { getSql } = await import("@/lib/db");
    const { readTeams } = await import("./team-store.server");
    const sql = await getSql();
    return readTeams((q, p) => sql.query(q, p), {
      userId: context.userId,
      projectId: data.projectId,
    });
  });
export const saveProjectTeam = createServerFn({ method: "POST" })
  .validator(projectIdInput.extend({ team: teamDefinition, version: version.nullable() }))
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const { overLimit } = await import("@/lib/security/rate-limit");
    const busy = await overLimit("save", context.userId);
    if (busy) throw new Error(busy);
    const { getSql } = await import("@/lib/db");
    const { writeTeam } = await import("./team-store.server");
    const sql = await getSql();
    return writeTeam(
      (q, p) => sql.query(q, p),
      { userId: context.userId, projectId: data.projectId },
      data.team,
      data.version,
    );
  });
export const deleteProjectTeam = createServerFn({ method: "POST" })
  .validator(projectIdInput.extend({ version }))
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const { getSql } = await import("@/lib/db");
    const { removeTeam } = await import("./team-store.server");
    const sql = await getSql();
    return removeTeam(
      (q, p) => sql.query(q, p),
      { userId: context.userId, projectId: data.projectId },
      data.version,
    );
  });
