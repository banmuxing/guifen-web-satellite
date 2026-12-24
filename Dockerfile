# 第一阶段：构建 Vue 网页
FROM node:22-alpine AS builder

WORKDIR /app

COPY package*.json ./

RUN npm install

COPY . .

# 将官方 Silero VAD 模型随站点镜像一起发布，避免浏览器跨域下载 GitHub Release 资源。
RUN mkdir -p public/models \
    && wget -q -O public/models/silero_vad_v5.onnx https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad_v5.onnx \
    && test -s public/models/silero_vad_v5.onnx

RUN npm run build

# 第二阶段：使用 Nginx 提供网页服务
FROM nginx:alpine

# Core 地址属于部署配置，在容器启动时注入，不再写入镜像构建产物。
ENV CORE_UPSTREAM=192.168.0.2:8788
# 官方 nginx entrypoint 只替换 CORE_UPSTREAM，保留 nginx 自身的 $变量。
ENV NGINX_ENVSUBST_FILTER=^CORE_UPSTREAM$

COPY nginx.conf /etc/nginx/templates/default.conf.template

COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 8080

CMD ["nginx", "-g", "daemon off;"]
