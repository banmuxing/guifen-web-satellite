# 桂芬儿 Core Service

独立于 Web Satellite 的 Core 1.0 服务骨架。当前阶段只提供进程健康检查、SQLite 持久化初始化和 Docker 部署基础，不包含人格、模型调用、对话业务或记忆业务。

## 当前边界

- Core 与 Web Satellite 分别构建、运行、升级和重启。
- Core 使用 Node.js 22、TypeScript、Fastify 和 better-sqlite3。
- SQLite 数据位于容器外的持久化目录，启用 WAL、外键和 busy timeout。
- 仅允许一个 Core 实例访问这份 SQLite 数据库。
- ASR、Edge-TTS、麦克风和扬声器仍属于 Satellite 及其外接服务。
- 不依赖 Nestor；当前也不连接 Nestor。
- 当前没有业务 API，也没有 API 身份认证。不要将此端口发布到公网，不要通过 Caddy 对公网开放。

## 健康检查

- `GET /health/live`：进程存活检查，不依赖数据库查询。
- `GET /health/ready`：就绪检查，执行数据库只读探测；数据库不可用时返回 HTTP 503。

## Unraid 部署准备

建议使用单一 Cache Pool 的本地 Btrfs 路径：

```bash
mkdir -p /mnt/cache/appdata/guifen-core
chown -R 99:100 /mnt/cache/appdata/guifen-core
```

Compose 以 Unraid 常见的 `nobody:users`（UID:GID 99:100）运行，并将宿主机目录挂载到容器的 `/app/data`。请勿把数据库目录放到 SMB/NFS 网络共享，也不要让多个 Core 容器同时打开同一数据库。

在本目录执行：

```bash
docker compose up -d --build
docker compose ps
docker compose logs --tail=100 guifen-core
```

默认健康检查地址为 `http://<Unraid-IP>:8788/health/ready`。当前端口只用于局域网内的骨架验收；在加入认证和访问控制前，不应配置公网反向代理或路由器端口转发。

## 数据库注意事项

数据库默认路径为 `/app/data/core.sqlite`。服务启动时创建最小迁移账本，并请求 SQLite WAL 模式。WAL 不是备份：正式部署前仍需完成并发读写、容器重启、异常退出和备份恢复测试。模型网络请求不得在持有 SQLite 写事务时执行；外部模型调用与数据库不具备跨系统 exactly-once 保证。

## 依赖可复现性

`package-lock.json` 是依赖树的唯一锁定依据。CI 在首次构建时生成锁文件，并将其提交到当前 Core 分支；之后本地安装和 Docker 构建统一使用 `npm ci`，避免同一份代码解析出不同的间接依赖版本。

## 本地检查

需要 Node.js 22，并且仓库已包含 `package-lock.json`：

```bash
npm ci
npm run check
npm start
```

## GitHub Release 与 GHCR 镜像发布

工作流位于 `.github/workflows/core-publish.yml`。创建新的 `core-v*` Tag 后，GitHub Actions 会先执行依赖安全审计、TypeScript 构建和自动化测试；全部通过后，才构建并推送 Linux amd64 镜像。

镜像仓库：

```
ghcr.io/banmuxing/guifen-core
```

每个新 Core Tag 会发布两个镜像标签：

- 与 Release Tag 同名，例如 `core-v1.0.1`。
- 对应源代码提交的完整 SHA 标签，例如 `sha-<完整提交SHA>`，用于精确回滚。

不要覆盖或移动已发布的 Tag。工作流只响应加入该工作流之后新创建的 `core-v*` Tag；早于工作流存在的历史 Tag 不会自动补发镜像。

首次发布后，请在 GitHub Packages 中检查 `guifen-core` 包的可见性。若希望 Unraid 无需登录即可拉取，将包设置为 Public；不要把访问令牌写进 Compose 文件。
