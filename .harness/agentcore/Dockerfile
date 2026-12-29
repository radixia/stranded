# syntax=docker/dockerfile:1
# Build from .harness: docker buildx build --platform linux/arm64 -f agentcore/Dockerfile .
# AgentCore runs ARM64 unless a runtime is created for x86_64.
FROM node:22.24.0-bookworm-slim@sha256:c88745c2d38bc82ba20d2bdfdb18423b1d2b8968dbcfc6dbae140044ed14b31e
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app/.harness
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY tsconfig.json ./
COPY src ./src
COPY tools ./tools
# Tells the worker that this container is its boundary. See src/agentcore/worker.ts.
RUN touch /etc/stranded-microvm-worker
# Numeric: AgentCore can fail to resolve a user name on images with many layers.
USER 1000
EXPOSE 8080
CMD ["node", "--import", "tsx", "src/agentcore/worker.ts"]
