# 桂芬儿 Core Identity 管理与激活准备

> 当前实现：LAN Core 管理中心 + 管理员会话；Identity 版本内容不可变。
> 当前生产状态（2026-12-17 最新只读核验）：V3 为 review（已提交审核），当前没有 active Identity。
> **本文件描述管理机制，不构成激活授权。V3 激活必须由用户另行明确决定。**

## 1. 管理入口与信任边界

Identity 管理由 Core 的 LAN 管理中心提供，不属于 Satellite 普通设备 API：

- 页面：`/admin`
- Identity 列表与当前版本：`GET /admin/api/identity`
- 版本详情：`GET /admin/api/identity/:version`
- 版本差异：`GET /admin/api/identity/diff/:from/:to`
- 创建新草稿：`POST /admin/api/identity/drafts`
- 提交审阅：`POST /admin/api/identity/:version/review`
- 激活：`POST /admin/api/identity/:version/activate`
- 从归档版本创建回退草稿：`POST /admin/api/identity/:version/rollback-draft`

这些路由由 Core 管理中心统一保护：

1. 来源 IP 必须属于 `CORE_ADMIN_ALLOWED_CIDRS`。默认允许 Unraid LAN `192.168.0.0/24`、WireGuard `10.100.0.0/24` 和 loopback。
2. 必须先设置管理员密码并登录；密码以 scrypt 哈希保存。
3. 管理会话使用随机 HttpOnly、SameSite=Strict Cookie，默认 12 小时；会话仅在 Core 进程内，Core 重启后失效。
4. 所有写请求必须通过同源 Origin 检查。
5. 普通设备 Token、Satellite 对话、模型输出和 ASR 文本不能调用管理 API。

**传输安全限制：** 当前 Unraid 管理入口为 LAN HTTP（`http://192.168.0.2:8788/admin`）。HTTP 不提供链路加密；IP 白名单不是加密。仅在可信 LAN/VPN 使用，不要公网端口转发，不要经 Caddy 暴露管理入口。Cookie 只有在 HTTPS 请求中才带 Secure 属性。后续内网 HTTPS 应单独规划。

## 2. Identity 版本状态机

版本状态：

- `draft`：可审阅、可提交审核。
- `review`：待激活的审核版本。
- `active`：当前生效版本，最多一个。
- `archived`：曾经生效、现已归档的历史版本。

版本正文、内容哈希、摘要、来源和创建时间由数据库触发器保护，不允许原位修改。需要修改时必须创建新版本。

## 3. 审阅与激活的双重确认

提交审阅和激活均要求：

- 提供数据库中该版本的完整 SHA-256；
- 输入精确确认短语；
- 状态转换符合状态机。

确认短语：

- 提交审阅：`REVIEW vN`
- 激活：`ACTIVATE vN`

激活接口还会在事务内重新验证身份文档与 SHA-256，归档原 active 版本（如果存在），将目标版本设为 active，更新唯一当前身份指针并写入审计事件；接口随后再次读取当前指针和版本哈希，校验回读结果。

激活只允许 `review → active`。草稿不能直接激活；哈希不匹配、确认短语不正确或状态不允许时均拒绝。

## 4. 回退不是立即切换

回退操作**不会直接把历史版本设回 active**：

1. 只能选择状态为 `archived` 的历史版本。
2. 使用其原始文档创建一个新的、不可变的 `draft`。
3. 需要重新审阅该新草稿。
4. 之后仍须对新版本执行独立的哈希确认和激活。
5. 原历史版本保留，审计事件记录回退草稿来源。

确认短语：`ROLLBACK DRAFT FROM vN`。

这种设计避免直接改写历史，也避免把回退动作伪装成无审阅的即时切换。

## 5. V3 冻结基线与生产只读状态

权威人格内容：

- JSON：`docs/identity-v3-approved.json`
- 人类可读说明：`docs/identity-v3-approved.md`
- Core 数据库内容 SHA-256：`07b8d680726e9ad21164a31aacb0f6a9f72ed88d8f4eeae2eabc2c2ebc5828ad`

2026-12-17 用户提供的生产只读核验结果：

- v1：`review`
- v2：`draft`
- v3：`review`（已提交审核，尚未激活）
- 当前 active Identity 数量：0
- 数据库中 V3 内容哈希与冻结基线一致。
- 对话 turns/messages/model invocations 均为 0；没有因为 A3 准备而启动正式对话。

V3 的内容冻结不等于提交审核，更不等于激活授权。任何人不得因为设备已连接、代码已通过 CI 或管理中心存在激活按钮，就推断用户已经同意激活。

## 6. 已有验证与剩余验证

- Core Identity Service 使用事务完成激活，校验目标状态、文档结构和内容哈希。
- PR #58 增加了管理 API 激活路由测试：覆盖草稿不能直接激活、审核哈希不匹配、激活哈希不匹配、错误确认短语、正确激活、当前指针和审计事件回读。
- 管理 API 的 LAN 限制、管理员会话、同源写入保护已有测试。
- PR #76 已补齐管理 API 完整回退路由 HTTP 回归测试：覆盖历史版本归档、错误哈希/确认短语拒绝、从 archived 版本创建新 draft、active 指针不变及 rolled_back 审计事件。PR #76 已合并，Core Service CI 全部通过。
- 生产 V3 已提交审核，当前状态为 `review`；用户提供的只读 CLI 输出确认当前生效版本仍为“尚无”，V3 激活时间仍为空，冻结 SHA-256 未变化。没有进行真实激活演练。

## 7. 操作边界

- A3 只读准备可以查看版本、内容、哈希、状态、授权保护和回退路径。
- V3 提交审核已于 2026-12-17 在用户明确授权后完成（CLI 确认短语 `SUBMIT v3`）；此状态变更不包含激活。
- 激活 V3 是另一项独立且更高影响的操作，需要用户明确授权；不得与提交审核合并成一次默认流程。
- 不因激活准备而创建真实 Memory、发起正式对话、调用模型、扩大设备权限或开放 MCP。
- 不修改 Caddy 网络、Satellite Nginx 或生产 Core 数据库。
