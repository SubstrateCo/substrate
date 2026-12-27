FROM oven/bun:1.4.4-debian

RUN apt-get update \
  && apt-get install -y --no-install-recommends bash ca-certificates curl fontconfig git ripgrep rsync \
  && rm -rf /var/lib/apt/lists/*

# Harnesses refuse some permission modes as root, as on a desktop.
RUN mkdir -p /work /out /home/bun/.claude /home/bun/.bun/install/cache \
  && chown -R bun:bun /work /out /home/bun
USER bun
ENV HOME=/home/bun
ENV PATH=/home/bun/.local/bin:$PATH
ENV SHELL=/bin/bash
ARG CLAUDE_CODE_VERSION
RUN test -n "$CLAUDE_CODE_VERSION" \
  && curl -fsSL https://claude.ai/install.sh -o /tmp/install-claude.sh \
  && bash /tmp/install-claude.sh "$CLAUDE_CODE_VERSION" \
  && rm /tmp/install-claude.sh
# The OpenCode CLI that the opencode harness starts.
ENV PATH=/home/bun/.opencode/bin:$PATH
ARG OPENCODE_VERSION
RUN test -n "$OPENCODE_VERSION" \
  && curl -fsSL https://opencode.ai/v2/install -o /tmp/install-opencode.sh \
  && bash /tmp/install-opencode.sh --version "$OPENCODE_VERSION" \
  && rm /tmp/install-opencode.sh
USER root
RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium \
  && rm -rf /var/lib/apt/lists/*
USER bun
WORKDIR /work

COPY --chown=bun:bun entrypoint.sh /usr/local/bin/evals-entrypoint
ENTRYPOINT ["sh", "/usr/local/bin/evals-entrypoint"]
