import nodemailer from "nodemailer";
import { env } from "../../config/env";

// ---------------------------------------------------------------------------
// SMTP Transporter — singleton
// ---------------------------------------------------------------------------
const transporter = nodemailer.createTransport({
  host: env.SMTP_HOST,
  port: Number(env.SMTP_PORT),
  secure: Number(env.SMTP_PORT) === 465,
  auth: env.SMTP_USER && env.SMTP_PASS ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
});

// ---------------------------------------------------------------------------
// Verify connection on startup (non-blocking)
// ---------------------------------------------------------------------------
transporter.verify().catch((err) => {
  console.warn("⚠️  SMTP not ready:", (err as Error).message);
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
export async function sendPasswordResetEmail(to: string, token: string): Promise<void> {
  const resetUrl = `${process.env.FRONTEND_URL ?? "http://localhost:3000"}/reset-password?token=${token}`;

  await transporter.sendMail({
    from: `"Support" <${env.SMTP_FROM}>`,
    to,
    subject: "Reset Your Password",
    html: `
      <h2>Password Reset Request</h2>
      <p>Click the link below to reset your password. This link expires in <strong>1 hour</strong>.</p>
      <a href="${resetUrl}" style="display:inline-block;padding:10px 20px;background:#4F46E5;color:#fff;border-radius:6px;text-decoration:none;">
        Reset Password
      </a>
      <p>If you did not request this, please ignore this email.</p>
    `,
  });
}
