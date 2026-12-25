import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { projectIdInput } from "@/lib/security/inputs";
import { memoryNotes } from "./project-memory";

export const getProjectMemory = createServerFn({ method: "POST" })
  .validator(projectIdInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const { getSql } = await import("@/lib/db");
    const { readMemory } = await import("./memory-store.server");
    const sql = await getSql();
    return readMemory((q, args) => sql.query(q, args), {
      userId: context.userId,
      projectId: data.projectId,
    });
  });

export const saveProjectMemory = createServerFn({ method: "POST" })
  .validator(
    projectIdInput.extend({ revision: z.number().int().nonnegative(), notes: memoryNotes }),
  )
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const { overLimit } = await import("@/lib/security/rate-limit");
    const busy = await overLimit("save", context.userId);
    if (busy) throw new Error(busy);
    const { getSql } = await import("@/lib/db");
    const { writeMemory } = await import("./memory-store.server");
    const sql = await getSql();
    return writeMemory(
      (q, args) => sql.query(q, args),
      { userId: context.userId, projectId: data.projectId },
      data,
    );
  });
