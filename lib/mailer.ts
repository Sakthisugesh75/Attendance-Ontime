import "server-only";
import nodemailer from "nodemailer";

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

function smtpTransport() {
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT ?? 587),
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
}

let transport: ReturnType<typeof smtpTransport> | null = null;

/**
 * Sends an email over SMTP. Without SMTP_HOST in development the message is printed to the
 * server log instead, so flows like password reset still work locally. In production the body is
 * never logged (it can hold a reset link): the mail is dropped with a warning.
 */
export async function sendMail(mail: Mail): Promise<void> {
  if (!process.env.SMTP_HOST) {
    if (process.env.NODE_ENV === "production") console.warn(`[mail] not sent, SMTP_HOST is not set: subject="${mail.subject}"`);
    else console.info(`[mail] to=${mail.to} subject="${mail.subject}"\n${mail.text}`);
    return;
  }
  transport ??= smtpTransport();
  await transport.sendMail({ from: process.env.MAIL_FROM, ...mail });
}
