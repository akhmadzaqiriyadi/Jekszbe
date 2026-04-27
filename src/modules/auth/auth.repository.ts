import { and, eq, gt, sql } from "drizzle-orm";
import { db } from "../../config/db";
import type { User } from "../../db/schema/index";
import { passwordResets, users } from "../../db/schema/index";

export const authRepository = {
  // ── User lookups ────────────────────────────────────────────────────────────
  async findUserByEmail(email: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    return user;
  },

  async findUserById(id: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id)).limit(1);
    return user;
  },

  async findUserTokenVersion(id: string): Promise<number | null> {
    const [row] = await db
      .select({ tokenVersion: users.tokenVersion })
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    return row?.tokenVersion ?? null;
  },

  async incrementUserTokenVersion(id: string): Promise<number> {
    const [row] = await db
      .update(users)
      .set({ tokenVersion: sql`${users.tokenVersion} + 1`, updatedAt: new Date() })
      .where(eq(users.id, id))
      .returning({ tokenVersion: users.tokenVersion });

    if (!row) {
      throw new Error("User not found");
    }

    return row.tokenVersion;
  },

  async updateUserPassword(id: string, hashedPassword: string): Promise<void> {
    await db
      .update(users)
      .set({ password: hashedPassword, updatedAt: new Date() })
      .where(eq(users.id, id));
  },

  // ── Password reset tokens ───────────────────────────────────────────────────
  async upsertPasswordReset(email: string, token: string, expiresAt: Date): Promise<void> {
    // Delete any existing token for this email first
    await db.delete(passwordResets).where(eq(passwordResets.email, email));
    await db.insert(passwordResets).values({ email, token, expiresAt });
  },

  async findValidResetToken(token: string) {
    const [row] = await db
      .select()
      .from(passwordResets)
      .where(and(eq(passwordResets.token, token), gt(passwordResets.expiresAt, new Date())))
      .limit(1);
    return row;
  },

  async deleteResetToken(token: string): Promise<void> {
    await db.delete(passwordResets).where(eq(passwordResets.token, token));
  },
};
