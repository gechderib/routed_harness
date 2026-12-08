# A sandbox for running Pi by hand. Pi has no permission prompts, so it only ever runs in here.
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git python3 python3-pip ca-certificates ripgrep && rm -rf /var/lib/apt/lists/*
ARG PI_VERSION=1.8.0
RUN npm install -g --ignore-scripts @earendil-works/pi-coding-agent@${PI_VERSION}
# Run as the caller's uid (see scripts/sandbox.sh) so files in the mounted folders stay yours.
WORKDIR /work
ENV ROUTER_HOME=/opt/routed-harness
# The .env file calls the key OPEN_ROUTER_API_KEY; Pi expects OPENROUTER_API_KEY.
ENTRYPOINT ["/bin/sh", "-c", "export OPENROUTER_API_KEY=\"${OPENROUTER_API_KEY:-$OPEN_ROUTER_API_KEY}\"; exec \"$@\"", "--"]
CMD ["bash"]
