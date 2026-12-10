# The API and pre-deploy migration run TypeScript on Bun. Static SPAs live in the web image.
FROM oven/bun:1.4.4-slim
WORKDIR /app
ENV NODE_ENV=production \
    ELECTRON_SKIP_BINARY_DOWNLOAD=1
COPY . .
RUN bun install --frozen-lockfile --production
USER bun
CMD ["bun", "apps/server/src/main.ts"]
