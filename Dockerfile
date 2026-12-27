# MinePage 应用镜像（一键部署用）
#
# 分两段：deps 只装运行期依赖，runtime 只带跑起来必需的文件。
# 依赖全是纯 JS（mysql2 / nodemailer / @langchain/*），没有原生模块，
# 所以 alpine 就够了，不需要 python/make/g++。
#
# 构建：  docker compose build
# 或：    docker build -t minepage:dev .

# ---------- 1. 依赖 ----------
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# 用 lock 文件精确还原；--omit=dev 不带测试/开发依赖
RUN npm ci --omit=dev --no-audit --no-fund

# ---------- 2. 运行 ----------
FROM node:22-alpine AS runtime

# tzdata：容器里要按 Asia/Shanghai 显示时间（ca-certificates：访问模型网关要校验证书）
RUN apk add --no-cache tzdata ca-certificates

ENV NODE_ENV=production \
    TZ=Asia/Shanghai \
    HOST=0.0.0.0 \
    PORT=3000

# 不用 root 跑（上传、日志都不需要特权）
RUN addgroup -S -g 10001 minepage \
 && adduser -S -u 10001 -G minepage minepage

WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY server.js ./
COPY lib ./lib
COPY public ./public
COPY deploy/entrypoint.sh deploy/wait-db.mjs deploy/healthcheck.mjs ./deploy/

RUN chmod +x ./deploy/entrypoint.sh \
 && chown -R minepage:minepage /app

USER minepage
EXPOSE 3000

# 探针：GET /healthz（库通了才算健康）
HEALTHCHECK --interval=15s --timeout=5s --start-period=45s --retries=5 \
  CMD ["node", "/app/deploy/healthcheck.mjs"]

ENTRYPOINT ["/app/deploy/entrypoint.sh"]
CMD ["node", "server.js"]
