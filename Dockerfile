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

# Production defaults to the production Core. The isolated test image overrides
# this build argument to point only at the P5.5 evaluation Core.
ARG CORE_UPSTREAM=192.168.0.2:8788

COPY nginx.conf /tmp/nginx.conf.template

RUN sed "s|__CORE_UPSTREAM__|${CORE_UPSTREAM}|g" /tmp/nginx.conf.template > /etc/nginx/conf.d/default.conf \
    && rm /tmp/nginx.conf.template \
    && nginx -t

COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 8080

CMD ["nginx", "-g", "daemon off;"]
