import { type Static, Type } from "@sinclair/typebox";
import { Value } from "@sinclair/typebox/value";

// ---------------------------------------------------------------------------
// Schema — defines the shape and constraints of all required env vars
// ---------------------------------------------------------------------------
const EnvSchema = Type.Object({
  PORT: Type.String({ default: "3000", minLength: 1 }),
  NODE_ENV: Type.Union(
    [Type.Literal("development"), Type.Literal("test"), Type.Literal("production")],
    { default: "development" }
  ),
  DATABASE_URL: Type.String({ minLength: 1 }),
  REDIS_URL: Type.String({ minLength: 1 }),
  JWT_SECRET: Type.String({ minLength: 16 }),
  // SMTP (Nodemailer)
  SMTP_HOST: Type.String({ default: "smtp.mailtrap.io" }),
  SMTP_PORT: Type.String({ default: "587" }),
  SMTP_USER: Type.String({ default: "" }),
  SMTP_PASS: Type.String({ default: "" }),
  SMTP_FROM: Type.String({ default: "no-reply@example.com" }),
});

type Env = Static<typeof EnvSchema>;

// ---------------------------------------------------------------------------
// Validate — fail-fast on startup if any required variable is missing/invalid
// ---------------------------------------------------------------------------
function validateEnv(): Env {
  const raw = {
    PORT: process.env.PORT,
    NODE_ENV: process.env.NODE_ENV,
    DATABASE_URL: process.env.DATABASE_URL,
    REDIS_URL: process.env.REDIS_URL,
    JWT_SECRET: process.env.JWT_SECRET,
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_PORT: process.env.SMTP_PORT,
    SMTP_USER: process.env.SMTP_USER,
    SMTP_PASS: process.env.SMTP_PASS,
    SMTP_FROM: process.env.SMTP_FROM,
  };

  // Apply defaults declared in the schema before validation
  const withDefaults = Value.Default(EnvSchema, raw);

  if (!Value.Check(EnvSchema, withDefaults)) {
    const errors = [...Value.Errors(EnvSchema, withDefaults)];
    console.error("❌ Invalid environment variables:");
    for (const err of errors) {
      console.error(`   • ${err.path || "/"} — ${err.message}`);
    }
    process.exit(1);
  }

  return withDefaults as Env;
}

export const env = validateEnv();
