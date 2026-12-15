# Core 统一终端注册与配对协议 v1（设计草案）

状态：设计草案；尚未实现，尚未通过生产验收。
所属分支：`core/main`
关联决策：`docs/unified-device-identity-and-pairing.md`
适用范围：Web Satellite、Windows、Android、未来 ESP32、桌面机器人及其他受支持终端。

## 1. 目标与非目标

### 目标

- 所有终端使用同一套版本化设备注册、配对、认证、授权、撤销和恢复语义。
- Core 是设备身份、principal 绑定、权限和信任状态的唯一权威。
- 终端可以声明稳定的本地标识和能力，但声明本身不构成认证或授权。
- 在不增加微服务、消息总线或数据库的前提下，先以现有 Core HTTP API + SQLite 完成模块化单体实现。
- 先让 Web Satellite 完成端到端闭环，再复用同一契约接入原生客户端和硬件。

### 非目标

- v1 不实现通用 OAuth/OIDC 身份提供商，不开放第三方应用授权平台。
- v1 不自创密码学协议，不要求所有终端采用相同凭据存储。
- v1 不把设备能力声明视为权限授予。
- v1 不把网络地址、User-Agent、浏览器 UUID、声纹或 QR/PIN 单独当作强身份凭据。
- v1 不改变 Caddy 拓扑或 Nestor 语音主链路。

## 2. 标准与成熟实践的采用决策

### 2.1 RFC 8628：借鉴受限终端授权流程，不照搬为所有终端的统一流程

OAuth 2.0 Device Authorization Grant 适用于输入能力受限、无法方便完成常规浏览器授权的设备。它定义了短时设备码、用户码、授权 URI、轮询间隔、待授权/拒绝/过期等状态。

Core 的硬件终端未来可以采用相同的交互思想；但 Web Satellite 和具备完整浏览器的原生客户端不应为了“统一”而强制走跨设备授权流程。统一的是 Core 设备协议和生命周期，不是所有平台都必须使用同一种 UI 流程。

参考：RFC 8628 - https://www.rfc-editor.org/rfc/rfc8628

### 2.2 RFC 10027：跨设备授权必须有反钓鱼设计

RFC 10027（BCP 247）指出，跨设备 QR/PIN 授权存在跨设备同意钓鱼和会话转移钓鱼风险。用户可能被诱导批准攻击者发起的设备请求；仅要求用户输入短码或扫描二维码并不足以证明请求来源可信。

因此，凡使用跨设备批准的终端，Core 管理界面必须展示足够的请求上下文，至少包括：
- 终端显示名称、终端类型和平台；
- 请求发起时间、协议版本；
- 请求的 scopes 及其人类可读说明；
- 终端声明的能力（明确标注为“终端声明”，不能当成可信硬件证明）；
- 可用时的邻近性/本地网络辅助信息，但不得仅凭 IP 地址判断设备身份；
- 明确的批准与拒绝操作，默认不勾选高风险 scopes。

短码只用于定位待审批请求，不能单独作为授权凭据。短码应短时有效、一次性消费、限制尝试次数，并在批准页显示完整请求上下文。对无法充分缓解风险的跨设备流程，应退回同设备管理批准或要求额外验证。

参考：RFC 10027 - https://www.rfc-editor.org/rfc/rfc10027

### 2.3 RFC 9449：DPoP 作为后续可选增强，不进入 v1 必需路径

DPoP 可将访问令牌绑定到客户端持有的公私钥，并通过每请求证明降低被复制令牌的重放风险。但它增加密钥生命周期、请求签名、时钟/nonce、防重放缓存和服务端验证复杂度。

v1 先沿用现有随机设备凭证、服务端只存哈希、HTTPS、短时配对码、设备撤销和最小 scopes。待原生/硬件终端出现明确的令牌复制风险和安全存储能力后，再评估 DPoP 或平台原生密钥证明。

参考：RFC 9449 - https://www.rfc-editor.org/rfc/rfc9449

### 2.4 OAuth 2.1

OAuth 2.1 在本设计编写时仍是 IETF Internet-Draft，不是已发布的 RFC。可跟踪其安全方向，但 v1 不以未定稿草案作为协议依赖。

参考：https://datatracker.ietf.org/doc/draft-ietf-oauth-v2-1/

### 2.5 Web 会话安全实践

Web 终端继续使用 Secure、HttpOnly、SameSite Cookie，不把设备 Token 暴露给前端 JavaScript。会话凭证使用密码学安全随机数；服务端只存储不可逆 verifier/hash；登出、撤销、过期和轮换必须有明确语义。

参考：OWASP Session Management Cheat Sheet - https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html

## 3. 核心对象与标识

必须区分以下对象：

| 名称 | 产生方 | 含义 | 是否秘密 |
|---|---|---|---|
| `terminalId` | 终端 | 本地稳定逻辑终端标识，用于重装/重连时声明“这是哪个终端实例” | 否 |
| `registrationId` | Core | 一次待审批注册申请的标识 | 否，单独不能批准 |
| `pairingCode` | Core | 人类输入或扫描后定位待审批申请的短时码 | 敏感、短时 |
| `deviceId` | Core | 配对后 Core 内部权威设备 ID | 否 |
| `deviceCredential` | Core | 终端后续证明设备身份的秘密凭据 | 是 |
| `principalId` | Core | 数据与主体隔离边界 | 否 |
| `scopes` | Core 批准 | 设备被允许执行的权限集合 | 授权数据 |

规则：

- `terminalId` 不等于 `deviceId`，终端不得自行指定 Core 的权威 ID。
- `terminalId` 是可重置、可伪造的声明值，不是认证因子；Core 仍必须验证设备凭据。
- 同一浏览器配置文件的本地存储可作为 Web 的逻辑终端标识来源，但清除站点数据、换浏览器配置文件或重装可产生新终端实例。不得承诺浏览器 UUID 等同于物理设备身份。
- Core 在首次成功配对时建立 `terminalId -> deviceId -> principalId` 绑定；重复使用已绑定 terminalId 时，必须执行明确的恢复/重新配对策略，不能静默覆盖原设备。
- 终端能力清单仅作路由和 UI 提示；能力是否可用、是否授权、是否已被用户许可，必须分别判断。

## 4. 协议版本与通用请求约定

- API 前缀：`/core/v1/`。
- 每个注册/配对请求必须声明 `protocolVersion: 1`。
- 请求与响应使用 JSON；错误返回稳定的机器可读 `error` 代码。
- 对状态变更请求支持幂等键；相同幂等键和相同请求体不得重复创建设备或重复消费配对挑战。
- 时间使用 UTC RFC 3339。
- 未知协议主版本应明确拒绝并返回支持版本信息，不得静默按旧版本解释。
- 所有端点均限流；注册和轮询端点尤其需要按来源、申请和全局维度限流。
- 不在 URL、Referer、普通日志或错误信息中输出秘密凭据、完整配对码或设备 Token。

## 5. 统一生命周期

状态机建议：

`unregistered -> pending_approval -> approved -> credential_issued -> active`

异常/终止状态：

`denied`、`expired`、`revoked`、`recovery_required`

说明：

- `pending_approval`：Core 已建立待审批申请，但尚未授予任何设备权限。
- `approved`：可信管理入口已批准指定申请和 scopes。
- `credential_issued`：Core 已原子消费挑战、写入设备记录并签发凭据。
- `active`：终端已成功使用凭据完成首次认证。
- `revoked`：Core 撤销设备或凭据；后续请求立即失效。
- `recovery_required`：终端标识冲突、凭据丢失或恢复条件不满足，需要重新走受控配对。

配对批准、设备记录创建、挑战消费和凭据签发必须处于一致性事务边界内，避免出现“挑战已消费但设备未创建”或“设备已创建但凭据重复签发”的半完成状态。

## 6. 建议 HTTP 契约（草案）

以下路径和字段是 v1 设计提案，不代表当前服务端已实现。

### 6.1 创建注册申请

`POST /core/v1/devices/registrations`

请求示例：

```json
{
  "protocolVersion": 1,
  "terminalId": "web-<random-uuid>",
  "displayName": "桂芬儿 Web Satellite",
  "terminalType": "web",
  "platform": {
    "name": "browser",
    "version": "..."
  },
  "clientVersion": "...",
  "capabilities": [
    "dialogue"
  ],
  "requestedScopes": [
    "dialogue:read",
    "dialogue:write"
  ]
}
```

响应示例：

```json
{
  "registrationId": "opaque-registration-id",
  "status": "pending_approval",
  "pairingCode": "short-human-code",
  "expiresAt": "2026-12-16T00:00:00Z",
  "pollIntervalSeconds": 5
}
```

安全要求：

- Core 必须验证字段长度、枚举、格式和请求体大小。
- `terminalId` 与能力信息均视为不可信输入。
- Core 不得因为客户端请求 scopes 就自动授予；必须经管理员明确批准并做服务端 allowlist 检查。
- 配对码应由 CSPRNG 产生，短时有效、一次性、限制猜测；数据库只保存安全 verifier/hash 或等价的不可逆校验材料。
- 创建申请本身不创建已信任设备，也不签发可访问业务 API 的凭据。

### 6.2 查询申请状态

`POST /core/v1/devices/registrations/status`

请求只携带申请的秘密轮询凭据；不能仅凭公开的 `registrationId` 查询或领取设备凭据。

响应状态包括 `pending_approval`、`denied`、`expired`、`approved`、`credential_issued`。轮询必须遵循服务端返回的间隔；网络超时采用退避，不能高频重试。

### 6.3 管理员查看待审批申请

`GET /core/v1/admin/device-registrations`

仅限已认证的可信管理会话。返回待审批申请的上下文，不返回设备秘密凭据。审批界面必须清楚展示设备名称、类型、请求权限、时间和风险提示。

### 6.4 批准/拒绝申请

`POST /core/v1/admin/device-registrations/{registrationId}/decision`

请求示例：

```json
{
  "decision": "approve",
  "grantedScopes": [
    "dialogue:read",
    "dialogue:write"
  ]
}
```

要求：

- 仅管理员可信会话可调用。
- Core 再次校验 scopes allowlist、principal 归属和申请状态。
- 申请过期、已拒绝、已批准或已消费时，不得重复批准。
- 对跨设备流程，管理界面必须显示请求上下文，不能只显示一个短码。
- 高风险 scopes 不得在默认选择中出现；后续独立授权和逐次确认不属于普通设备配对。

### 6.5 领取凭据

`POST /core/v1/devices/registrations/credential`

仅在申请已批准且尚未消费时，终端使用秘密轮询凭据领取一次设备凭据。领取动作必须原子化且幂等语义明确；不得通过公开 registrationId 领取。

### 6.6 当前设备身份

`GET /core/v1/me`

继续作为当前凭据对应设备的认证信息端点；返回 Core 的 `deviceId`、`principalId`、设备状态和已授予 scopes。不得把终端自报字段直接当作权威字段。

### 6.7 能力发现

`GET /core/v1/capabilities`

返回当前认证设备可用的服务端 API 能力、协议版本和功能标记。必须使用认证设备上下文；客户端不得仅依赖硬编码常量判断服务端能力。

### 6.8 登出、撤销和删除

- Web `POST /logout`：清除当前浏览器会话 Cookie/凭据，不应默认等同于永久撤销整个设备。
- 管理端设备撤销：撤销 Core 设备/凭据，立即使该设备所有会话失效。
- 删除设备记录与审计历史应区分；撤销事件必须保留必要审计信息。
- 重新配对应产生新的凭据与明确的新信任关系；不能复用已撤销 Token。

## 7. 凭据策略

### Web

- 使用 Secure、HttpOnly、SameSite Cookie。
- 不把 Core Token 放进 localStorage、sessionStorage、前端状态、URL 或构建产物。
- 配对成功后设置会话 Cookie；登出清理当前会话。
- 若 Web 浏览器需要多个独立设备身份，每个浏览器配置文件应有独立逻辑终端标识和独立会话。

### 原生客户端

- Windows Credential Manager / DPAPI、macOS Keychain、Android Keystore 等平台安全存储，按平台采用成熟实现。
- 不把凭据明文写入普通配置文件或日志。

### 受限硬件

- 优先采用平台已有安全元件/受保护存储。
- 设备私钥证明、DPoP 或其他密钥绑定机制作为后续能力，不自创签名格式或挑战应答密码学。
- 若硬件无法安全保存长期凭据，必须明确降低权限并评估风险，不因“设备能连上”就默认信任。

## 8. Scopes 与能力分层

至少区分：

1. 终端声明能力：设备硬件/软件声称支持什么。
2. Core 服务端能力：当前 Core 版本实际提供什么 API。
3. 设备已授予 scopes：该设备被允许访问什么。
4. 当前运行时能力状态：麦克风/摄像头/机器人执行器此刻是否可用、是否被用户允许。

这四者不能互相替代。

v1 默认只允许基本对话所需 scopes。Memory scopes 必须明确审批。摄像头、麦克风、位置、运动控制、MCP、文件、代码和系统操作必须独立权限模型，未来按风险等级增加逐次确认。

## 9. 数据模型建议

在现有 SQLite 中增量演进，不引入新数据库。具体表名以实现审计为准，建议表达以下实体：

- `device_registrations`：待审批注册申请、terminalId、元数据、请求 scopes、状态、过期时间、挑战 verifier、幂等键。
- `devices`：Core deviceId、principalId、terminalId 绑定、展示元数据、状态、创建/最近活动时间。
- `device_credentials`：凭据 verifier/hash、凭据版本、创建时间、过期/撤销时间、最后使用时间。
- `device_audit_events`：注册、批准、拒绝、签发、认证、轮换、撤销和恢复事件。

不要为了符合此建议而机械增加四张表；应先审计现有 schema，复用已有设备、配对码、Token 哈希和审计表，只有真实缺失的字段/实体才做 migration。

## 10. 实施阶段

### D0：协议审查与威胁建模

- 核对现有 schema、DeviceService、配对 HTTP 路由、Cookie、登出、撤销和审计实现。
- 列出已有能力、缺口、迁移风险和不兼容点。
- 对短码猜测、跨设备钓鱼、重放、凭据泄露、principal 混淆、terminalId 冲突、重复请求、撤销延迟和恢复流程做威胁建模。
- 输出实现计划与测试矩阵，不改生产行为。

### D1：服务端注册协议

- 先实现 registration 状态机和服务端事务边界。
- 加入协议版本、terminalId 绑定、短时一次性申请、幂等和限流。
- 不改变旧 Web 配对流程，直到新旧兼容策略和迁移测试通过。

### D2：Web Satellite 首个适配器

- Web 使用稳定逻辑 terminalId 发起注册。
- 页面展示待审批/拒绝/过期/已配对等准确状态。
- 继续使用 HttpOnly Cookie。
- 不再将 Nestor 本地 terminalId 误认为 Core deviceId；两者映射必须显式。

### D3：管理端设备管理与生命周期

- 查看设备、principal、terminalId、scopes、最近活动和状态。
- 支持拒绝、撤销、凭据轮换、丢失恢复和重新配对。
- 明确 logout 与 revoke 的不同语义。

### D4：一致性与验收

- 自动化协议契约测试。
- 并发重复批准/领取测试。
- 过期、重放、猜测限流、跨 principal 隔离、撤销即时失效测试。
- Docker 构建、启动/持久化 Smoke Test。
- Web 浏览器真实配对、刷新、重启、登出、撤销、重新配对验收。
- 再接入 Windows/Android；硬件终端最后接入。

## 11. 验收标准

- 同一协议版本可供不同类型终端复用。
- 设备注册申请不等于已信任设备。
- terminalId、registrationId、pairingCode、deviceId、deviceCredential 和 principalId 语义清晰且不可混用。
- 未批准、过期、拒绝、撤销和已消费申请不能签发凭据。
- 并发重复请求不会产生重复设备或重复凭据。
- Core scopes 是唯一授权依据，客户端声明能力不能扩大权限。
- Web Token 不暴露给 JavaScript、日志、URL 或静态构建产物。
- 跨设备授权有反钓鱼缓解措施；短码不被当作独立信任证明。
- 登出只清除当前会话；设备撤销会使该设备所有凭据/会话失效。
- 数据迁移可重复验证，旧设备状态和历史审计不会被静默丢弃。
- CI、容器 Smoke Test 和真实设备验收全部通过后，才能标记为完成。

## 12. 参考资料

- RFC 8628 — OAuth 2.0 Device Authorization Grant: https://www.rfc-editor.org/rfc/rfc8628
- RFC 10027 / BCP 247 — Best Current Practice for Security of Cross-Device Flows: https://www.rfc-editor.org/rfc/rfc10027
- RFC 9449 — OAuth 2.0 Demonstrating Proof of Possession (DPoP): https://www.rfc-editor.org/rfc/rfc9449
- OAuth 2.1 Internet-Draft: https://datatracker.ietf.org/doc/draft-ietf-oauth-v2-1/
- OWASP Session Management Cheat Sheet: https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html
- OWASP REST Security Cheat Sheet: https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html

## 13. 与现有 Core 实现的兼容边界（D0 审计后补充）

现有 Core 已有设备配对与认证基础，但尚未实现本文提出的完整统一注册协议。当前真实行为与目标协议之间的差异、可复用能力及风险，见 [core-device-identity-d0-audit.md](./core-device-identity-d0-audit.md)。

v1 第一阶段不应直接把本文第 6 节所有注册申请、管理 HTTP 审批和轮询端点一次性实现。应按 D0 审计结果收敛为最小兼容演进：

1. 保留当前本地管理员 TTY 创建一次性配对码的授权入口。
2. 在现有 Web 配对端点上增加严格版本化的终端身份声明，并在配对成功时由 Core 建立 terminalId 与 deviceId/principalId 的绑定。
3. 配对码所绑定的 principal、设备名称和 scopes 仍由 Core 管理员创建；客户端不能扩大 scopes，也不能静默覆盖管理员确认的设备名称。
4. 对旧设备以明确的 legacy/unknown 元数据迁移，不生成虚假的 terminalId。
5. 完成 Web 设备注册、认证、撤销、恢复闭环后，再为确有需要的受限硬件增加 RFC 8628 风格设备码授权流程。
6. 只有在出现多个独立会话、凭据轮换或密钥绑定需求时，才增量拆分 device credential/session 数据模型。

Web v1 的具体字段格式、terminalId 命名空间、capabilities 白名单和 legacy 兼容边界，统一以 [D2 Web 配对契约](./core-device-identity-d2-web-pairing-contract.md) 为实施依据。

当前 POST /core/v1/logout 的语义是撤销当前设备凭据并清除 Cookie，不是只清除浏览器会话。v1 暂时保留此强撤销行为，并在产品文案中称为“解除此设备配对/撤销此设备”。未来若引入独立 session 层，才设计仅结束当前会话的 logout；不得在没有 session 撤销模型时静默弱化当前语义。

当前配对限流是进程内存 Map，并按 Core 直接看到的 request.ip 计数。Core 当前设置 trustProxy: false。在任何代理配置变更前，必须核实真实代理链；不得直接信任任意 X-Forwarded-For。第一阶段应测试同一反向代理下多个浏览器的限流影响，再决定可信代理配置或服务端持久化限流方案。

因此，本文中的通用 registrationId/polling/admin HTTP endpoints 仍属于后续平台扩展提案，不应被误认为当前已经实现，也不是 Web 第一阶段的强制范围。
