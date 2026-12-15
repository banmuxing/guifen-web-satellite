# Core M8.1：设备授权 Memory API 部署说明

> 状态：代码、自动化测试、Docker Smoke Test 与 GHCR 发布均已完成；**尚未部署到 Unraid**。  
> 开发分支：`feature/core-1.0`  
> 本说明是后续部署依据，不代表已经执行生产升级、设备配对或人格激活。

## 1. 当前生产基线

截至 2026-12-15：

- Unraid 生产 Core 运行 M7.4 镜像，容器 healthy。
- 生产数据库为 schema v8。
- 已有一个 principal，尚无配对设备。
- Identity v1 仍为 `review`，没有激活版本。
- Memory 尚无真实 Core 对话来源；独立删除账本已验证。
- 生产 Compose 的 `CORE_ALLOWED_ORIGIN` 当前值仍需在实际配置中核对；不要根据文档推断已设置。

## 2. M8.1 固定镜像

- 镜像：`ghcr.io/banmuxing/guifen-core:sha-98f6eac7f969e54d7c778ec007c05e3682d1e786`
- Digest：`sha256:b0f6da51c830fa91672208ab3b6fa977cfc454e2dbb449910401ac0d8884ba4f`
- Core CI：run `49560410924`，206/206 tests；npm audit、Docker build、启动和持久化 Smoke Test 均通过。
- GHCR 发布：run `49560410916`，成功。

Satellite M8.2 记忆管理界面已完成代码和自动化验收，尚未部署。正式语音主链路仍走 Nestor；M8.1/M8.2 不修改语音主链路，不修改 Caddy，不新增端口或容器。

- Satellite 镜像：`ghcr.io/banmuxing/guifen-web-satellite:sha-541cd11`
- Satellite Digest：`sha256:cf1ae0baf519f572b4da356a44a850051ee9e07d584d0eaa11d23b5bc81bba00`
- Satellite CI run `49561900494`：331/331 tests、架构检查、类型检查和生产构建成功。
- Satellite Docker publish run `49561900217`：成功。

## 3. Schema v9 变化

v9 仅为 `device_pairing_codes` 增加 `scopes_json`：

- 记录管理员创建一次性配对码时明确授予的权限范围。
- 旧配对码使用 dialogue-only 默认范围。
- 已有 device token 的权限不会被自动扩大。
- 默认新配对仍只有 `dialogue:read` 与 `dialogue:write`。
- 只有本地管理员显式使用 `--memory` 创建配对码，设备才会获得 `memory:read` 与 `memory:write`。

该迁移是增量 schema 变更，不会自动创建设备、配对码或 Memory 内容。

**版本回退注意：** M8.1 启动后数据库会升级到 v9。旧 M7.4 代码只认识 v8，不能直接让旧镜像打开 v9 数据库。升级后如遇问题，优先修复并向前发布兼容版本；不要简单切回旧 M7.4 镜像。

## 4. Memory API

所有路由位于现有同源前缀 `/core/v1/`，使用设备 HttpOnly Cookie 认证，并检查设备 scope 与 principal 归属。

- `GET /core/v1/memories`：列表与当前版本。
- `GET /core/v1/memories/:memoryId`：记忆详情与来源。
- `GET /core/v1/memories/search?q=...`：搜索已确认记忆。
- `POST /core/v1/memories`：用户显式记住一条记忆，必须关联本人真实的 user dialogue message。
- `POST /core/v1/memories/:memoryId/confirm`：确认候选记忆。
- `PATCH /core/v1/memories/:memoryId`：纠正记忆，必须关联新的本人 user dialogue message。
- `POST /core/v1/memories/:memoryId/retract`：撤回记忆。
- `DELETE /core/v1/memories/:memoryId`：通过独立 deletion ledger 删除。

写操作要求精确 Origin、memory:write scope 和设备级限流。Sensitive/secret 内容不能通过此 API 保存。M8.1 尚未提供自动记忆提取；模型输出不会自动写入长期记忆。

## 5. 后续部署顺序

M8.2 Satellite Memory 图形管理界面已完成代码和自动化验收。建议 Core M8.1 与 Satellite M8.2 联合部署，避免只升级其中一侧；当前仍未执行生产部署或创建 Memory 权限配对码。

联合部署时：

1. 核对当前 Core 容器镜像、健康状态、数据卷和现有 Compose 参数。
2. 只将 Core image 更新为本说明第 2 节的固定 SHA；保留现有 DeepSeek Key、模型参数、端口、卷映射和安全选项。
3. 不修改 Caddy 网络、端口或配置。
4. 启动后检查 `/health/ready`、`identity list`、`principal list`、`memory ledger verify`。
5. 确认 Identity v1 仍为 review；不要因为部署或配对自动激活。
6. 核实 `CORE_ALLOWED_ORIGIN` 精确等于实际 HTTPS Origin，例如 `https://guifen.nidie.uk:9443`，不带路径和尾斜杠。未核实前不要创建配对码。
7. 等 Satellite Memory UI 完成后，才由管理员为网页终端创建明确包含 Memory 权限的一次性配对码：

```bash
docker exec -it guifen-core node dist/src/admin.js principal list
docker exec -it guifen-core node dist/src/admin.js device pair-code <principalId> "桂芬儿 Web Satellite" --memory
```

配对码只在本地可信终端显示一次，直接输入浏览器，不要粘贴到聊天、截图或日志。无需向助手提供配对码。

## 6. 验收边界

M8.1 代码层已通过测试，但仍待生产验收：

- v9 迁移后 Core healthy，既有 principal 保留。
- 设备默认配对只获得 dialogue scopes；显式 `--memory` 才获得 Memory scopes。
- 未授权设备读取 Memory 返回 403。
- Memory API 只能读取和修改自身 principal 的记忆。
- 记忆来源必须是同一 principal 的真实 user dialogue message。
- 删除操作写入独立 ledger，重启后仍可验证。
- 真实浏览器界面可查看、显式记住、纠正、撤回和删除记忆。
- Identity v1 不因部署或配对而自动激活。
- 不发送新的真实模型验收请求，除非用户另行明确同意。
