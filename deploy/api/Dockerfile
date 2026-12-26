# The API runs TypeScript on Bun. Static SPAs live in the web image.
FROM oven/bun:1.4.4-slim
# The confined Interfaces runner uses the packaged Node binary.
RUN apt-get update && apt-get install -y --no-install-recommends libatomic1 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production \
    ELECTRON_SKIP_BINARY_DOWNLOAD=1
COPY . .
RUN bun install --frozen-lockfile --production
USER bun
CMD ["bun", "apps/server/src/main.ts"]
