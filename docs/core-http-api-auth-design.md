# Core M7：安全 HTTP 接口与终端配对认证设计

> 状态：M7.0 设计基线；M7.1–M7.3 Core 端已实现；M7.4 Satellite 同源 Nginx 代理与独立文本测试面板已完成代码集成（见 [M7 实施记录](core-device-pairing-implementation.md)），尚待真实浏览器/Unraid 验收。Core 还提供 `GET /core/v1/turns` 列出当前 principal 未完成的请求，便于页面刷新后恢复。
> 分支：`feature/core-1.0`
> 前置：Core Identity / Model / Dialogue / Cognition / Memory M1–M6。
> 原则：先设计和审查，再实现；不迁移 Unraid 生产数据库，不修改 Caddy 网络。

## 1. 本阶段目标

让现有 Web Satellite 能通过同源 HTTPS 入口使用独立 Core 完成文本对话，同时建立明确的终端身份和最小权限边界。

本阶段只开放：
- 终端配对与设备撤销。
- 当前设备身份查询与退出。
- 会话创建、列表、历史读取。
- 向已有会话发送文本消息，并读取轮次状态/回复。

明确不开放：
- Memory 写接口、任意 SQL、身份激活/修改、Model 配置。
- MCP、Shell、文件系统、Docker、Unraid、智能家居或机器人控制。
- 模型供应商 Key、内部 principalId 选择和任意系统提示词。
- 任意外部 URL 抓取、上传、发布或其他对外操作。

## 2. 当前真实边界

- Fastify 5.12.9 已运行；除健康检查外，已开放配对/me/logout、会话创建/列表、消息历史、发送消息、按 requestId 查询结果、未完成轮次列表和轮次状态查询。所有业务路由从设备 Cookie 解析 principal，不接受客户端指定 principal。
- CognitionService 已提供内部 `respond({ principalId, conversationId, requestId, content })`。
- DialogueService 已提供 principal provisioning、会话创建/列表、历史读取、轮次查询和消息接收。
- principalId 目前只是内部主体标识，不是身份凭据；不能从 HTTP body、query 或 URL 接受客户端提供的 principalId。
- 当前人格 v1 仍处于 `review`，没有 active Identity。HTTP 接口不能绕过人格激活流程。
- Satellite 通过容器内 Nginx 代理现有 Nestor、ASR、Edge-TTS；Caddy 在外部提供 HTTPS。M7 只需在 Satellite Nginx 增加 Core 同源代理，不修改 Caddy 网络或拓扑。
- Core 容器当前通过 Unraid 主机端口 8788 提供服务；外部访问仍应经过既有 Satellite HTTPS 入口，不能把 Core 管理接口直接暴露到公网。

## 3. 开源调研与取舍

### Fastify 官方生态

- `@fastify/cookie`：Fastify 官方 Cookie 插件，支持解析和设置 Cookie；官方文档明确建议 HttpOnly、Secure，并提供 `setCookie` / `clearCookie`。当前核验版本为 11.1.5，兼容 Fastify 5，MIT。参考：[npm 包与兼容表](https://www.npmjs.com/package/%40fastify/cookie)。
- `@fastify/rate-limit`：Fastify 官方低开销限流插件，当前核验版本 11.3.0，兼容 Fastify 5，MIT。必须固定在 11.3.0 或更高修复版本：11.1.0–11.2.2 在文档中的失败登录 peek-then-consume 用法存在并发限流绕过问题；M7 只采用默认原子 per-request 限流，不采用先检查再扣次数的失败登录模式。参考：[npm 版本与兼容表](https://www.npmjs.com/package/%40fastify/rate-limit)、[GHSA-24mh-2vvh-5r45 安全公告](https://github.com/fastify/fastify-rate-limit/security/advisories/GHSA-24mh-2vvh-5r45)。
- `@fastify/csrf-protection`、`@fastify/helmet`、`@fastify/cors` 均在官方插件生态中；本阶段先评估是否需要，不为“安全感”盲目增加依赖。参考：[Fastify 官方插件生态](https://fastify.dev/ecosystem/)。

### 采用方向

- 当前实现直接使用已锁定的 `cookie@2.0.2`（MIT，Node >=22）解析和序列化 Cookie；该库原本已作为依赖存在，已提升为直接依赖，不再额外引入 Fastify Cookie 包装层。只接受唯一、符合 base64url 格式的设备 Cookie；重复同名 Cookie 一律拒绝。
- 已评估 `@fastify/cookie@11.1.5`（Fastify 5 兼容，MIT），但其当前实现不需要签名 Cookie：设备 Token 本身是高熵随机凭据，数据库只存哈希，因而暂不额外引入包装插件。
- 已评估 `@fastify/rate-limit@11.3.0`（Fastify 5 兼容，MIT）。当前只有单实例 Core，配对码有 192-bit 随机熵；配对入口采用范围很小的进程内固定窗口限流，避免引入多余依赖。若未来运行多实例或需要跨重启共享限流状态，必须改用成熟的共享存储限流方案，而不是扩展当前 Map。
- 安全注意：`@fastify/rate-limit` 11.1.0–11.2.2 在失败认证的 peek-then-consume 用法存在并发绕过，已在 11.3.0 修复；本项目不采用 peek-then-consume 模式。参考：[安全公告 GHSA-24mh-2vvh-5r45](https://github.com/fastify/fastify-rate-limit/security/advisories/GHSA-24mh-2vvh-5r45)。
- Fastify 明确设置 `trustProxy: false`；限流按 Core 看到的直接上游地址计数。不得盲目信任客户端可控的 `X-Forwarded-For`。
- 设备凭据采用随机不透明 Token，不采用 JWT。Token 需要服务端撤销和 principal 绑定；数据库哈希查找更简单，避免引入 JWT 刷新、过期、密钥轮换和撤销列表等额外状态。
- Token 生成、SHA-256 哈希、随机配对码和恒定时间比较使用 Node.js 内置 `node:crypto`，不增加通用认证框架。
- 不采用浏览器 localStorage 保存长期 API Key；不把长期凭据放入前端 JavaScript bundle。

## 4. 设备配对与身份

### 一次性配对流程

1. 管理员在 Unraid 交互式终端运行本地 CLI，为一个已存在的 principal 生成一次性配对码。
2. 配对码由密码学安全随机数生成，短时有效（建议 5 分钟），仅显示一次；数据库只保存配对码哈希。
3. 用户在 Satellite 的设备配对页面输入配对码和设备名称。
4. Satellite 通过同源 `/core/v1/pair` 请求 Core。
5. Core 校验配对码未使用、未过期，原子地标记使用，并创建一个独立设备凭据。
6. Core 生成高熵随机设备 Token，数据库只保存 SHA-256 哈希；明文只通过 HttpOnly Cookie 交付浏览器，不放入 JSON 响应。
7. 后续请求由浏览器自动携带 Cookie；Core 根据 Token 哈希查出设备，再从设备记录取得 principalId 和 scopes。

### Cookie 规则

- 名称建议：`__Secure-guifen_core`。
- 属性：`Secure; HttpOnly; SameSite=Strict; Path=/core/`，不设置 Domain。
- 不使用 `__Host-` 前缀，因为该前缀要求 Path=/，而本项目希望将 Cookie 限定在 `/core/`。
- Cookie 只用于同源 Satellite；不开放通配 CORS。
- 所有写请求检查 Origin 与部署配置中的允许来源一致；SameSite=Strict 作为额外保护，不替代服务端 Origin 检查。
- `POST /core/v1/logout` 撤销当前设备凭据并清除 Cookie。

### 设备生命周期

- 每台浏览器/终端独立设备 ID、名称、创建时间、最后使用时间、过期时间和撤销状态。
- 提供设备列表、单设备撤销和重新配对。
- Token 只存哈希；数据库泄露不能直接还原有效设备 Token。
- 撤销必须立即生效；每个请求都检查设备状态，不能仅依赖长时间缓存。
- 第一版设备 Token 只拥有 `dialogue:read` 与 `dialogue:write` 两项能力。
- 设备凭据绝不自动获得 Memory 写入、Identity 管理、模型配置或工具执行权限。

## 5. SQLite v8 数据设计（已实现）

拟新增：

### `device_pairing_codes`
- id
- principal_id
- code_hash
- device_name
- expires_at
- used_at
- created_at
- created_by

### `device_tokens`
- id
- principal_id
- device_name
- token_hash
- scopes_json
- created_at
- last_used_at
- expires_at
- revoked_at

### `device_events`
- id
- principal_id
- device_id（允许为空）
- event_type（pair_code_created / paired / revoked / expired）
- actor_type / actor_id
- reason_code
- metadata_json（只保存设备 ID、scope、原因等元数据，不保存明文 Token 或配对码）
- recorded_at

要求：
- 所有设备记录必须绑定 principal。
- 复合外键确保 device 与 principal 一致。
- token_hash 唯一；撤销状态不可被请求参数覆盖。
- 配对码一次性消费必须在单个 SQLite 事务内完成，防止并发重放。
- Pairing code 与 Token 明文绝不写日志、审计 metadata 或数据库。
- migration v8 由 Core 正常启动迁移；管理 CLI 不自动执行迁移。

## 6. principal 初始化与管理

- 新增本地 TTY 管理命令创建首个 principal；不通过 HTTP 注册任意 principal。
- principal ID 由 CLI 生成或由管理员明确指定；HTTP 客户端永远不能指定 principal。
- 配对码生成命令只接受已有 principal。
- 配对码生成、设备撤销和 principal 创建都需要交互式终端确认，并写入审计事件。
- 不因首次 HTTP 请求、未知 Cookie 或任意客户端输入自动创建 principal。

## 7. HTTP 路由（实现状态）

统一前缀：`/core/v1`。

| 路由 | 方法 | 权限 | 用途 |
|---|---|---|---|
| `/core/v1/pair` | POST | 一次性配对码 | [已实现] 配对设备并设置 HttpOnly Cookie |
| `/core/v1/logout` | POST | 已认证设备 | [已实现] 撤销当前设备并清 Cookie |
| `/core/v1/me` | GET | dialogue:read | <badge color="success">已实现</badge> 返回设备非敏感信息，不暴露 principalId |
| `/core/v1/conversations` | GET | dialogue:read | 列出当前 principal 的会话 |
| `/core/v1/conversations` | POST | dialogue:write | 创建会话 |
| `/core/v1/conversations/:id/messages` | GET | dialogue:read | 读取会话历史 |
| `/core/v1/conversations/:id/messages` | POST | dialogue:write | 发送用户消息并调用 Cognition |
| `/core/v1/turns` | GET | dialogue:read | 列出当前 principal 未完成的轮次，支持刷新恢复 |
| `/core/v1/turns/:id` | GET | dialogue:read | 查询轮次状态，尤其是 indeterminate |
| `/core/v1/requests/:requestId` | GET | dialogue:read | 按幂等键恢复请求状态与已完成回复 |

安全要求：
- principalId 只来自已验证 device token 对应的数据库记录。
- conversationId、turnId 查询必须同时带服务端 principalId 过滤。
- 消息请求必须提供 requestId；沿用 D3 幂等语义，同 requestId 不同内容返回冲突。
- 只允许纯文本，消息上限 16,000 字符；Fastify 路由 body limit 与 Satellite Nginx `/core/` `client_max_body_size` 均为 64 KB，以兼容多字节 UTF-8 中文内容；requestId 长度受限。
- 不允许客户端传入 system prompt、model ID、Token budget、provider、reasoning、memory IDs 或 actor。
- API 不直接暴露 MemoryRepository、IdentityService、ModelService 或任意 SQL。
- 所有未知错误返回稳定错误码；内部异常、数据库路径、API Key 和供应商原始响应不得泄漏给客户端。
- 对 401、403、404、409、413、422、429、503 建立明确错误映射。
- Model 请求失败或结果不确定时，遵守 D3 的 indeterminate 语义，不自动重发真实模型请求。
- 首版采用普通 JSON 请求/响应；SSE 流式回复后续单独设计，不能破坏 requestId 幂等和轮次状态。

## 8. Satellite 与 Nginx 入口（代码已集成，待实机验收）

- Satellite 页面通过独立 `CoreChatPanel.vue` 只访问同源 `/core/v1/*`；原 Nestor 主面板/语音流程未切换。
- Core Compose 已支持 `CORE_ALLOWED_ORIGIN`，部署时必须精确设置为 `https://guifen.nidie.uk:9443`，否则配对失败关闭。
- Nginx 已新增 `location /core/`，反向代理到 `192.168.0.2:8788`，保留 URI。
- 保留现有 `/satellites/`、`/asr/`、`/edge-tts/` 行为。
- 不修改 Caddy host network、端口或反向代理拓扑。
- 浏览器只持有 HttpOnly Cookie，前端 JavaScript 无法读取设备 Token。
- 不在静态配置、HTML、JS bundle、URL query 或日志中放置 Core 长期密钥。
- Nginx 代理仅提供传输，不拥有 principal、身份或授权决策。

## 9. 分步实施顺序

### M7.0 只读设计审查
- 审查 D3 Cognition/Dialogue 的真实调用契约。
- 确认 principal 创建、设备配对、Cookie、Origin、Nginx 同源代理和错误映射。
- 评估 Fastify 官方插件当前兼容版本、许可证和依赖风险。

### M7.1 身份与配对底座（已完成）
- migration v8、principal 本地管理 CLI。
- 配对码生成、一次性消费、设备 Token 哈希、设备列表/撤销。
- TTY、并发消费、过期、撤销、哈希不泄漏、principal 隔离及 v7→v8 迁移兼容测试。
- M7.1 阶段 188/188 tests、npm audit 0、Docker build/smoke 通过。

### M7.2 配对 HTTP 最小闭环（已实现并发布）
- `POST /core/v1/pair`、`GET /core/v1/me`、`POST /core/v1/logout`。
- 精确 HTTPS Origin、Secure/HttpOnly/SameSite Cookie、重复 Cookie 拒绝、Cache-Control no-store、日志脱敏。
- 进程内固定窗口配对限流；Fastify `trustProxy: false`，不信任客户端转发头。
- CI run `49534081544`：194/194 tests、npm audit 0、Docker build/smoke success。
- GHCR publish run `49534225828` success；镜像 `ghcr.io/banmuxing/guifen-core:sha-704c6b8f6e44d6542d2acd1f73d13f2cc643fbda`，Digest `sha256:c3c07cc1e3fcc622f7ce654dbf877eb3e0c01f4c3ad5566608d27b591db305aa`。M7.3 后续镜像包含此配对能力。

### M7.3 对话 HTTP API（已实现并发布）
- 会话创建/列表/历史读取、消息发送、轮次状态查询。
- 新增按 `requestId` 查询请求状态与已完成回复，支持客户端丢失 POST 响应后的安全恢复；同一 requestId 不会触发第二次模型调用。
- principal 隔离、幂等冲突、Identity 未激活、跨 Origin、请求恢复等测试。
- Core CI run `49538429097`：202/202 tests、npm audit 0、Docker build/smoke 成功；GHCR publish run `49538429250` 成功。镜像 `ghcr.io/banmuxing/guifen-core:sha-fe39bc012eacb4f6bd42160529bc226a7bc09908`，Digest `sha256:b0c55c4b0f3423d065a4783e031f802a7d05c0a9d68fc4ac29d6e035b7139e30`。
- 不开放工具、Memory 写入或 Identity 管理接口。

### M7.4 Satellite 同源接入（代码与自动化完成，真实设备验收待完成）
- 已增加 Nginx `/core/` 同源代理和独立文本配对/聊天测试面板。
- 已新增 Core HTTP 客户端与 requestId 关联适配器，复用 Satellite 已有的严格关联交付管理器。
- Satellite CI run `49538428939`：329/329 tests、architecture check、Vue type-check/build 通过；Docker publish run `49538428953` 成功。镜像 `ghcr.io/banmuxing/guifen-web-satellite:sha-fe39bc0`，Digest `sha256:fbbb6236429c2754a4a932269a5409403d944a657f3bdcd982de9c57cb423dc3`。
- 尚需真实浏览器/Unraid 测试 Cookie、刷新、退出、撤销、重连和多设备。
- 原 ASR/TTS 仍由 Satellite 使用，不因 Core 面板上线而自动切换；用户验收后再将语音输入/播报接到 Core。
- 当前 Identity v1 仍处于 `review`；配对和会话创建可用，但发送消息会返回 `IDENTITY_NOT_ACTIVE`，不会写入用户消息或调用模型。只有用户明确决定并在 TTY 完成激活后才会开放模型对话。
- 用户验收后再考虑 SSE。

## 10. M7 验收门槛

- 未配对设备不能创建会话或发送消息。
- 篡改/过期/撤销 Token 均拒绝；重放配对码失败。
- 客户端不能通过修改 body、path 或 query 切换 principal。
- Cookie 为 Secure、HttpOnly、SameSite=Strict，前端 JS 读不到。
- 跨 Origin 写请求拒绝；不开放通配 CORS。
- 同一 requestId 重放不重复调用模型；不同内容冲突。
- 未激活 Identity 时返回明确错误，不自动激活，也不发送模型请求。
- API Key、设备 Token、配对码不出现在日志、数据库明文、静态资源或错误响应中。
- 所有 M7 测试、npm audit、Docker build/smoke 通过后，才进入 Satellite 真实设备验收。
- 不在 M7 阶段执行 Unraid v8 生产迁移；仍需先完成 SQLite + deletion ledger 双文件备份与恢复演练。

## 11. 明确不做

- 不引入 Nestor 作为必需后端。
- 不引入 JWT 作为默认设备凭据。
- 不开放匿名用户注册。
- 不把浏览器端静态 API Key 当成认证。
- 不因用户已配对就默认授权 MCP、Shell、文件、Docker 或智能家居操作。
- 不修改 Caddy 网络或现有 HTTPS 入口。
- 不迁移 Unraid 生产数据库，不激活人格，不发送新的真实模型请求。
