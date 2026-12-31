# syntax=docker/dockerfile:1
# Playwright(Chromium)은 glibc 기반이므로 alpine 대신 debian(slim) 사용
FROM node:24-bookworm-slim

# Chromium 실행에 필요한 라이브러리 (playwright install-deps 대신 최소 세트)
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates wget fonts-liberation fonts-noto-cjk libasound2 libatk-bridge2.0-0 \
      libatk1.0-0 libcups2 libdrm2 libgbm1 libgtk-3-0 libnspr4 libnss3 libx11-xcb1 \
      libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libxkbcommon0 libxss1 \
      libpango-1.0-0 libcairo2 libdbus-1-3 libexpat1 libxext6 libxi6 libxtst6 \
    && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production \
    PORT=8787 \
    HOST=0.0.0.0

WORKDIR /app

# 의존성 먼저 설치 (레이어 캐시)
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# Chromium 브라우저 바이너리 설치 (playwright)
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN npx playwright install chromium --with-deps \
    && rm -rf /var/lib/apt/lists/*

# 앱 소스
COPY src ./src
COPY public ./public
COPY templates ./templates
COPY site.config.json ./

# 런타임 데이터 볼륨 (sites/state/logs 를 호스트에 보존)
RUN mkdir -p /app/sites /app/state /app/logs
VOLUME ["/app/sites", "/app/state", "/app/logs"]

EXPOSE 8787

# 헬스체크 (wget 은 alpine busybox 내장)
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8787/health >/dev/null 2>&1 || exit 1

CMD ["node", "src/server.js"]
