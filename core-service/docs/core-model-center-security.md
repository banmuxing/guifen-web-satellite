# Core 模型中心：供应商凭据与安全设计

状态：设计基线 + DeepSeek、OpenAI、Google Gemini Provider Adapter、服务端模型选择、加密凭据运行时接入、DeepSeek 余额查询、DeepSeek 费用估算与 CNY 预算保护已实现。Anthropic、其他 Provider 的官方账单/余额接口、历史余额快照仍未实现。

## 1. 目标和第一版边界

模型中心是 Core 管理中心内的一个领域，不单独拆成微服务。Core 是供应商配置、凭据、模型选择、预算和用量的唯一权威；Satellite 不保存供应商 API Key，不直接调用供应商 SDK。

管理中心只显示已实现并经过 Mock 测试的 Provider Adapter。当前目录为 DeepSeek、OpenAI、Google Gemini；OpenAI/Gemini 使用固定官方 HTTPS endpoint，不开放自定义 URL。新增 Provider 必须先实现 Adapter、错误映射、usage 归一化和 Mock 测试，再进入可选列表。

第一版不提供面向用户的充值、支付或代扣功能。只在官方 API 有可靠支持时读取供应商余额/额度；否则标记为“暂不可获取”，也可在未来支持管理员手工备注，但不能把备注冒充实时余额。

## 2. 安全边界

### 2.1 API Key 的生命周期

- 浏览器仅在管理员提交或轮换 Key 时，通过同源 HTTPS 管理 API 将其发送给 Core。
- Core 在服务端校验并立即加密；明文只在请求处理和模型调用所需的短暂内存生命周期内存在。
- 数据库只存 AES-256-GCM 密文、随机 nonce、认证标签、算法版本和凭据元数据。
- GET API 只返回 configured 布尔值、供应商、凭据状态、创建/更新时间等非秘密字段；永远不返回 Key 明文、密文、nonce 或认证标签。
- 不提供“显示 Key”或“复制已保存 Key”。更换 Key 必须重新输入新值。
- Key 不得进入日志、错误详情、审计正文、模型 Prompt、前端持久化、导出、崩溃报告或 Git。
- 保存/轮换请求应在路由 schema 层限制字段和长度，并对 Key 输入字段做日志脱敏。
- Key 停用/删除是独立、可审计的管理操作；删除前不自动切换 Provider，不触发模型调用。

### 2.2 主加密密钥

- Provider API Key 使用独立的 32-byte Core credential master key 加密；它不是供应商 API Key，也不是 Core 管理员密码。
- Master key 只从宿主机只读挂载的受保护文件加载，不接受 HTTP、浏览器、数据库或普通配置表输入。
- 建议文件使用 64 个十六进制字符（32 bytes），权限 0400，由运行 Core 的 UID/GID 可读。拒绝相对路径、符号链接、非普通文件、权限对 group/other 开放和错误长度/编码。
- master key 不进入 SQLite、Docker 镜像、GitHub、日志或备份包；数据库备份与 master key 备份必须分开保管。
- AES-256-GCM 每次加密使用新的 96-bit 随机 nonce；providerId 与 credentialId 作为 AAD，防止密文跨供应商/凭据记录搬移。
- 密钥版本必须随密文记录。初始仅支持版本 1；主密钥轮换要有独立、可验证、可回滚的重加密流程，不能简单覆盖 master key 文件。
- 如果 master key 文件丢失，已存密文不可恢复；启动时必须明确报告凭据不可用，不得静默生成新密钥或覆盖旧密文。

### 2.3 管理 API 防护

- 复用现有 Core LAN-only、管理员登录 Cookie、SameSite=Strict、Origin 检查和 cache-control: no-store。
- 所有改变供应商、模型、凭据和默认配置的请求必须 POST/PUT/DELETE；不允许 GET 副作用。
- 凭据 API 不开放给设备 Token、普通 Dialogue API 或 Satellite。
- Provider base URL 初始固定为 Adapter 内置的可信 HTTPS endpoint；管理 UI 不允许输入任意 URL，避免 SSRF。
- 管理端返回统一错误码，不回传供应商原始响应正文，不把认证头或 Key 放入异常。

## 3. 数据模型规划

未来 Migration v14（只在实现 PR 中定义；本设计文档不执行迁移）：

- model_provider_configs：id、provider_id、display_name、enabled、created_at、updated_at。provider_id 受已注册 Adapter 白名单约束。
- model_credentials：id、provider_config_id、key_version、algorithm、nonce、auth_tag、ciphertext、status、created_at、updated_at。明文永不落库；凭据删除应留下不含秘密的审计元数据。
- model_catalog（后续阶段）：Provider 支持的模型 ID、显示名称、能力标签、上下文上限、输出上限、是否支持 streaming/vision/audio/tool 等。仅列出经过 Adapter 验证的能力，不根据名称猜测。
- 默认模型与按任务路由单独建配置，不能由 Satellite 请求传入任意模型名覆盖。

每个 Provider 首期最多一个 active credential，后续如确有轮换需要，可短暂存在 pending credential；切换采用事务更新 active 指针，旧密文在确认后销毁。任何时候都不能同时对同一用户请求静默双发。

## 4. Provider 管理与连通性测试

- 当前 Provider 列表展示 DeepSeek、OpenAI、Google Gemini；凭据状态按供应商分别显示。
- 模型列表采用服务端维护的受支持模型目录，或经明确管理员配置的模型 ID；不能接受任意客户端 model 覆盖。
- 连通性测试必须由管理员主动触发，并明确说明是否会产生 Token 费用。默认使用最短固定探测文本、严格输出上限、无自动重试；执行前二次确认。若 Provider 提供无计费的官方认证/余额 endpoint，才可另行评估。
- Provider 测试失败只记录标准错误类型、HTTP 状态类别和耗时；不记录 Key、请求头、Prompt 或原始响应。
- 配置保存不等于激活；模型切换、默认模型修改和生产生效都应有清晰的确认与回滚路径。

## 5. 用量、缓存、成本和余额的口径

四类数据必须分开展示：

1. 实际 usage：Provider 响应返回的 input/output/total Tokens。没有返回时为 unavailable，不填 0。
2. 缓存 usage：cache-hit/cache-miss Tokens 独立展示；命中比例只有分母可计算时才显示。
3. 估算成本：根据带版本、生效时间、币种和输入/输出/缓存价格的价格目录计算，并标记 estimated；不能冒充供应商账单。
4. 供应商余额/额度：仅展示官方 API 返回的余额/额度及其获取时间；无法获取时明确标记 unavailable。

Core 自己的预算是第五个独立概念：用于预警、限流和熔断，不等于供应商余额。没有明确要求，不实现面向用户的支付、充值或收费能力。

## 6. 实施顺序与验收

1. [x] 定义 AES-256-GCM 加密原语、AAD 绑定和严格 master-key 文件加载；纯单元测试，不触碰数据库和生产。
2. [x] 实现 v14 migration、Provider/credential repository 和服务端 master-key 文件注入；当前仅支持已实现的 DeepSeek Adapter。
3. [x] 增加 LAN 管理 API：只返回非秘密元数据；保存时加密；删除需明确确认并保留无秘密审计。
4. [x] 增加 Core 管理中心模型凭据 UI：密钥输入不回显、保存后清空、无 master key 时禁用保存；不触发模型调用。
4. [x] Core UI 加入紧凑模型中心：Provider、模型、凭据状态和默认模型，不增加顶级导航；模型选择从服务端 allowlist 读取并持久化。
5. [ ] 增加显式确认的连通性测试；无自动重试，不默认发送真实模型请求。
6. [x] 接入 DeepSeek allowlist 模型选择：schema v15 持久化选择，Core 启动恢复，管理员修改后作用于后续请求。
7. [x] 将加密凭据接入运行时，保存/删除后更新后续请求，重启时恢复；启动配置作为回退。
8. [x] 管理员主动查询 DeepSeek 官方余额；只读、无自动轮询。
9. [x] 按官方公开价估算费用区间，区分 Core 估算与供应商账单。
10. [x] schema v16 日/月 CNY 预算、审计、软提醒与显式硬预算保护；不完整用量 fail-closed。
11. [x] 多 Provider 首批接入 DeepSeek、OpenAI、Google Gemini；[ ] Anthropic Adapter、历史余额快照、历史价格版本和真实供应商账单 API（若官方提供）。

当前实现读取可选的 CORE_CREDENTIAL_MASTER_KEY_FILE 并装配服务端凭据仓库；管理员保存的当前供应商加密 Key 会在保存后装入对应运行时 Adapter，并用于后续新模型请求；Core 重启时按已持久化的供应商/模型选择恢复对应凭据。保存/删除 Key 本身不创建网络连接、不发起模型调用。未配置 master key 时拒绝保存或解密；DeepSeek 可回退到 Core 启动配置（如有），OpenAI/Gemini 不存在明文回退。模型切换会固定每个已开始请求的 Provider，切换后仅影响后续请求。真实 Key 的录入、主密钥创建、数据库迁移、镜像发布和生产部署均需隔离验收与单独授权。
