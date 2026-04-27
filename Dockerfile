# ──────────────────────────────────────────────────────────────────────────────
# Stage 1 — deps (cached layer)
# ──────────────────────────────────────────────────────────────────────────────
FROM oven/bun:alpine AS deps
WORKDIR /app
COPY package.json bun.lockb ./
RUN bun install --frozen-lockfile --production

# ──────────────────────────────────────────────────────────────────────────────
# Stage 2 — builder (compile check, no output needed for Bun)
# ──────────────────────────────────────────────────────────────────────────────
FROM oven/bun:alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Optional: run type-check or tests here
# RUN bun tsc --noEmit

# ──────────────────────────────────────────────────────────────────────────────
# Stage 3 — runner (minimal image)
# ──────────────────────────────────────────────────────────────────────────────
FROM oven/bun:alpine AS runner
WORKDIR /app

ENV NODE_ENV=production

# Only copy what's needed to run
COPY --from=deps /app/node_modules ./node_modules
COPY --from=builder /app/src ./src
COPY --from=builder /app/package.json ./

# Security: run as non-root user
USER bun

EXPOSE 3000

CMD ["bun", "run", "src/index.ts"]
