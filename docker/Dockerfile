# A sandbox for running Pi by hand. Pi has no permission prompts, so it only ever runs in here.
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends git python3 python3-pip python3-pytest ca-certificates ripgrep && rm -rf /var/lib/apt/lists/*
ARG PI_VERSION=1.8.0
RUN npm install -g --ignore-scripts @earendil-works/pi-coding-agent@${PI_VERSION}
# Run as the caller's uid (see scripts/sandbox.sh) so files in the mounted folders stay yours.
WORKDIR /work
ENV ROUTER_HOME=/opt/routed-harness
CMD ["bash"]
