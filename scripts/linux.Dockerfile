# The Linux packages from any computer with Docker, and the proof that they work once installed:
#   node scripts/linux.mjs [arm64|x64]
# Built on Ubuntu 22.04, the oldest it has to run on: the C library it asks for is the one it is built with.
FROM ubuntu:22.04 AS tools
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential ca-certificates curl dbus-x11 file git libayatana-appindicator3-dev librsvg2-dev \
    libwebkit2gtk-4.1-dev locales patchelf procps vim-tiny xauth xdg-utils xvfb zsh && locale-gen en_US.UTF-8 && rm -rf /var/lib/apt/lists/*
COPY --from=node:24-bookworm-slim /usr/local/bin/node /usr/local/bin/node
COPY --from=node:24-bookworm-slim /usr/local/lib/node_modules /usr/local/lib/node_modules
COPY --from=rust:1.99.1-slim-bookworm /usr/local/rustup /usr/local/rustup
COPY --from=rust:1.99.1-slim-bookworm /usr/local/cargo /usr/local/cargo
ENV RUSTUP_HOME=/usr/local/rustup PATH=/usr/local/cargo/bin:$PATH APPIMAGE_EXTRACT_AND_RUN=1 CI=true CARGO_PROFILE_DEV_DEBUG=0 LANG=en_US.UTF-8
RUN node /usr/local/lib/node_modules/npm/bin/npm-cli.js install -g pnpm@12.18.0 && rustup component add clippy rustfmt && useradd -m -s /bin/zsh dev
# Not as the administrator: some of what is tested is what one is not allowed to do.
USER dev
ENV CARGO_HOME=/home/dev/cargo SHELL=/bin/zsh CARGO_BUILD_JOBS=4
WORKDIR /home/dev/consoleflow
COPY --chown=dev . .
RUN pnpm install --frozen-lockfile

# Every suite, with the window open on a screen of its own.
FROM tools AS check
RUN pnpm typecheck && pnpm test && pnpm build && pnpm fmt:check && pnpm clippy && pnpm test:rust
RUN pnpm desktop:build && rm -rf src-tauri/target/debug
RUN dbus-run-session -- xvfb-run -a -s "-screen 0 1600x1000x24" pnpm test:desktop

FROM tools AS build
ARG TRIPLE
RUN pnpm tauri build --bundles deb,appimage && node scripts/artifacts.mjs $TRIPLE && mv artifacts/* /home/dev/out && rm -rf src-tauri/target

# A system with nothing of the above: what it lacks, the package has to bring.
FROM ubuntu:22.04 AS install
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends binutils dbus-x11 xauth xvfb
COPY --from=node:24-bookworm-slim /usr/local/bin/node /usr/local/bin/node
COPY scripts /scripts
COPY --from=build /home/dev/out /out
RUN apt-get install -y --no-install-recommends /out/*.deb && dpkg -s console-flow | grep -E "^(Package|Version|Architecture|Depends)" \
    && readelf -V /usr/bin/consoleflow | grep -o "GLIBC_[0-9.]*" | sort -Vu | tail -1 \
    && ! ldd /usr/bin/consoleflow | grep "not found" \
    && useradd -m ana && su ana -c "cd && dbus-run-session -- xvfb-run -a node /scripts/smoke.mjs /usr/bin/consoleflow"
RUN apt-get remove -y console-flow && test ! -e /usr/bin/consoleflow \
    && chmod +rx /out/*.AppImage && su ana -c "cd && APPIMAGE_EXTRACT_AND_RUN=1 dbus-run-session -- xvfb-run -a node /scripts/smoke.mjs /out/*.AppImage" \
    && touch /tried

FROM scratch AS packages
COPY --from=install /tried /out/ /
