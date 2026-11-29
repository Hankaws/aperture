import { appendFile } from "node:fs/promises";

export type MailMessage = { to: string; subject: string; text: string; html: string };

export type MailTransport = {
  name: "resend" | "outbox" | "console";
  send(message: MailMessage): Promise<void>;
};

/** Thrown when this deployment has no way to send email. */
export class MailNotConfiguredError extends Error {
  constructor() {
    super(Mailer.notConfiguredReason());
    this.name = "MailNotConfiguredError";
  }
}

type Env = Record<string, string | undefined>;

const read = (env: Env, key: string): string | undefined => {
  const value = env[key]?.trim();
  return value ? value : undefined;
};

/**
 * Sends the app's own email (today only sign-up confirmation links).
 *
 * The transport comes from the environment, first match wins:
 *   - `RESEND_API_KEY` and `APERTURE_MAIL_FROM`: Resend's HTTP API.
 *   - `APERTURE_MAIL_OUTBOX`: append each message as a JSON line to that file.
 *     For tests and the launch smoke; no email leaves the machine.
 *   - Not production (`npm run dev`): print the message to the server log.
 *   - Otherwise none. Production without a transport is reported, never faked:
 *     `transport` is null and email/password sign-up is refused with a clear
 *     message (see `email-confirmation-plugin.ts`).
 */
export class Mailer {
  static transport(env: Env = process.env): MailTransport | null {
    const apiKey = read(env, "RESEND_API_KEY");
    const from = read(env, "APERTURE_MAIL_FROM");
    if (apiKey && from) return Mailer.resend(apiKey, from);
    const outbox = read(env, "APERTURE_MAIL_OUTBOX");
    if (outbox) return Mailer.outbox(outbox);
    if (env.NODE_ENV !== "production") return Mailer.console();
    return null;
  }

  static configured(env: Env = process.env): boolean {
    return Mailer.transport(env) !== null;
  }

  static notConfiguredReason(env: Env = process.env): string {
    if (read(env, "RESEND_API_KEY") && !read(env, "APERTURE_MAIL_FROM"))
      return "RESEND_API_KEY is set but APERTURE_MAIL_FROM is not, so no email can be sent.";
    return "No email provider is configured (set RESEND_API_KEY and APERTURE_MAIL_FROM), so no email can be sent.";
  }

  static async send(message: MailMessage, env: Env = process.env): Promise<MailTransport["name"]> {
    const transport = Mailer.transport(env);
    if (!transport) throw new MailNotConfiguredError();
    await transport.send(message);
    return transport.name;
  }

  static resend(apiKey: string, from: string, fetchImpl: typeof fetch = fetch): MailTransport {
    return {
      name: "resend",
      async send(message) {
        const response = await fetchImpl("https://api.resend.com/emails", {
          method: "POST",
          headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({
            from,
            to: [message.to],
            subject: message.subject,
            text: message.text,
            html: message.html,
          }),
        });
        if (!response.ok) {
          const detail = (await response.text().catch(() => "")).slice(0, 200);
          throw new Error(`Resend refused the email (${response.status}): ${detail}`);
        }
      },
    };
  }

  static outbox(path: string): MailTransport {
    return {
      name: "outbox",
      async send(message) {
        await appendFile(
          path,
          `${JSON.stringify({ ...message, sentAt: new Date().toISOString() })}\n`,
          "utf8",
        );
      },
    };
  }

  static console(): MailTransport {
    return {
      name: "console",
      async send(message) {
        console.log(`[mail] (dev: not sent) to ${message.to}: ${message.subject}\n${message.text}`);
      },
    };
  }
}
