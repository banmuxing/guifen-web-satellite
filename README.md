
# 桂芬儿 Web Satellite

桂芬儿的轻量级网页卫星终端，基于 Nestor Satellite SDK 构建。

目标是让电脑和手机浏览器成为桂芬儿的交互终端。

## 项目目标

- 使用浏览器作为交互入口
- 通过 Nestor Satellite SDK 连接 Nestor
- 支持文字消息收发
- 后续加入浏览器语音输入
- 后续接入本地优先的 ASR 语音识别
- 后续接入 Edge-TTS 语音合成
- 支持 Docker 部署
- 自动构建并发布 GHCR 镜像

## 技术栈

- Vue 3
- TypeScript
- Vite
- Nestor Satellite SDK
- Nginx
- Docker
- GitHub Actions
- GitHub Container Registry

## Docker 镜像

```text
ghcr.io/banmuxing/guifen-web-satellite:latest
```

## Unraid 部署

使用 Compose Manager 创建项目，粘贴仓库中的 `compose.yaml`。

部署后访问：

```text
http://UNRAID-IP:8088
```

当前默认 Nestor Satellite 地址：

```text
http://192.168.0.2:8471
```

请根据实际网络环境调整。

## 开发

安装依赖：

```bash
npm install
```

启动开发服务器：

```bash
npm run dev
```

构建：

```bash
npm run build
```

## 项目阶段

### 第一阶段：文字卫星

- [x] Vue 网页框架
- [x] Docker 部署基础
- [x] GHCR 自动构建工作流
- [ ] 验证 Nestor 配对
- [ ] 验证文字消息收发

### 第二阶段：语音交互

- [ ] 浏览器麦克风录音
- [ ] 本地优先 ASR
- [ ] 云端备用 ASR
- [ ] Edge-TTS 语音播放

### 第三阶段：移动终端

- [ ] 手机浏览器适配
- [ ] PWA 支持
- [ ] 移动端语音交互

## License

MIT
