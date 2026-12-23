import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { jobListInput, jobNoticeReadInput } from "@/lib/security/inputs";

export const listAgentNotifications = createServerFn({ method: "POST" })
  .validator(jobListInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const { getSql } = await import("@/lib/db");
    const { readInbox } = await import("./notifications");
    const sql = await getSql();
    return readInbox((text, args) => sql.query(text, args), context.userId, data.projectId);
  });

export const markJobNotificationsRead = createServerFn({ method: "POST" })
  .validator(jobNoticeReadInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const { getSql } = await import("@/lib/db");
    const { acknowledgeJobs } = await import("./notifications");
    const sql = await getSql();
    await acknowledgeJobs(
      (text, args) => sql.query(text, args),
      context.userId,
      data.projectId,
      data.ids,
    );
    return { ok: true };
  });
