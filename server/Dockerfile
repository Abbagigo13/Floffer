# Runner backend for Render (free web service) or any Docker host.
# Build from the repository root:  docker build -f server/Dockerfile .
FROM oven/bun:1-alpine
WORKDIR /app
COPY server/package.json ./package.json
RUN bun install --production
COPY server ./server
ENV NODE_ENV=production
EXPOSE 10000
CMD ["bun", "run", "server/index.ts"]
