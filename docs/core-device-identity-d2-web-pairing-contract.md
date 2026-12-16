# D2 Web Satellite 配对契约与字段决策

状态：Core Web 终端身份 v1 已通过 PR #21 合并到 core/main；Satellite 配套改造正在独立 Draft PR #22 中进行。生产数据库尚未迁移，未部署。
所属分支：`core/main`
关联：[D1 数据模型](./core-device-identity-d1-data-model.md)、[D1.5 测试计划](./core-device-identity-d1-implementation-test-plan.md)、[统一配对协议 v1](./device-registration-pairing-protocol-v1.md)

## 1. 本文目的

把 Web Satellite 首阶段所需的配对字段收敛为确定契约，避免服务端与前端各自猜测字段含义。首阶段仍使用管理员在 Core 本机 TTY 创建的一次性配对码，不实现通用 registration/polling/admin HTTP 流程。Core 实现已合并；Satellite 端正在独立分支按本契约补齐。

本文是 Web v1 实现与验收依据。Core 服务端实现已进入 core/main；Satellite 客户端配套实现见独立 PR #22，尚待 CI 和审查。生产环境仍未升级。

## 2. Web v1 请求契约

`POST /core/v1/pair` 请求：

```json
{
  "protocolVersion": 1,
  "terminalId": "guifen-web-xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx",
  "terminalType": "web",
  "platform": "browser",
  "clientVersion": "应用发布版本",
  "capabilities": ["dialogue"],
  "pairingCode": "管理员生成的一次性配对码"
}
```

### 字段定义

| 字段 | 必填 | 规则 | 权威性 |
|---|---:|---|---|
| protocolVersion | v1 必填；legacy 缺省 | JSON integer，当前仅接受 1 | Core 校验 |
| terminalId | v1 必填；legacy 缺省 | 1–96 ASCII 字符；格式见下文 | 终端声明，不是凭据 |
| terminalType | v1 必填 | 当前 Web 仅允许 `web` | Core 校验 |
| platform | v1 必填 | 当前 Web 固定 `browser` | 终端声明 |
| clientVersion | 可选 | 1–64 字符，限制字符集 | 终端声明 |
| capabilities | 可选 | 最多 16 项、每项最多 40 字符、去重 | 终端声明，不授予权限 |
| pairingCode | 所有路径必填 | 现有 32 字符 base64url 规则 | Core 校验的短时秘密 |

客户端不得再发送 `deviceName`。过渡期 Core HTTP schema 可以接受旧客户端的 `deviceName` 字段以避免旧版本被 schema 拒绝，但 service 必须忽略它，始终采用管理员在 pairing code 中指定的名称。待旧客户端退役后再移除兼容字段。

## 3. terminalId 规范

Web 继续复用现有 `getOrCreateDeviceId()` 生成的 localStorage ID，不另建一套标识：

`guifen-web-<UUIDv4>`

精确格式：

```regex
^guifen-web-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$
```

Core 通用 validator 暂按平台前缀预留：

- 总长度 1–96 字符。
- 仅允许小写 ASCII 字母、数字和连字符。
- 必须以平台命名空间前缀开头，后接 UUIDv4。
- 前缀建议：`guifen-web`、`guifen-windows`、`guifen-android`、`guifen-hardware`。
- Web v1 只接受 `guifen-web` 前缀；其他前缀只有相应客户端适配器进入开发时才启用。
- 不接受终端自行提交 Core `deviceId` 或 `principalId`。

terminalId 可被伪造、复制或清除。它只用于逻辑终端连续性与冲突检测，不用于认证、权限判断或证明真实硬件。

## 4. capabilities 白名单与边界

首阶段定义可识别的声明值：

- `dialogue`
- `audio.input`
- `audio.output`
- `camera.capture`
- `location.read`
- `motion.control`

Web Satellite 当前只发送 `dialogue`。未来终端可以声明其实现支持的能力，但 Core 不应据此授予 scopes，也不应因未知能力值扩大授权。

v1 对未知 capability 的策略：拒绝请求并返回稳定的 validation error，而不是静默忽略，避免拼写错误或双方理解不一致。最多 16 项、不得重复、每项最多 40 字符。Capabilities 仅是终端自述，UI 必须与 Core scopes、服务端 API 能力和实时硬件权限状态分开呈现。

## 5. platform 与 clientVersion

- Web 的 `platform` 固定为 `browser`，不读取 User-Agent 来决定授权。
- 不收集完整 User-Agent、设备序列号、硬件指纹或地理位置。
- `clientVersion` 由构建版本注入；不得包含 API Key、构建秘密或个人信息。
- `clientVersion` 只用于兼容性诊断，不参与身份判断或授权。

## 6. Legacy 兼容

- 不带 `protocolVersion` 且不带 terminal metadata 的旧配对请求进入明确 legacy 路径，新增 metadata 列保持 NULL。
- 缺少部分 v1 必填字段但声明 `protocolVersion: 1` 的请求必须拒绝，不得降级为 legacy。
- 未知 protocolVersion 必须拒绝，不得按旧版本解析。
- 旧请求即使带 `deviceName`，服务端仍采用配对码中管理员批准的名称。
- 新 Satellite 使用 v1 请求；升级客户端不得更换已保存且格式有效的 terminalId。

## 7. Service 事务约束

在现有 `BEGIN IMMEDIATE` 事务内依次执行：

1. 成功取得写锁后生成唯一的 `now` 时间点。
2. 查找有效且未消费的 pairing code（使用该 `now`）。
3. 验证同一 principal 下不存在相同 terminalId 且未撤销、未过期的设备。
4. 只有冲突检查通过后，才消费 pairing code。
5. 创建 Core 生成的 deviceId、随机 device credential hash、服务端批准 scopes 和终端 metadata。
6. 写 paired audit event；审计 metadata 不包含 pairing code、明文 Token 或 Cookie。
7. 提交事务后由 HTTP 层设置现有 HttpOnly Secure SameSite=Strict Cookie。

若终端冲突，整个事务回滚，配对码仍可重试（在其有效期内）。若两个请求并发注册同一 terminalId，必须恰好一个成功。

## 8. HTTP 错误语义建议

| 条件 | HTTP | error |
|---|---:|---|
| 缺少 v1 字段 / 格式错误 / 未知 capability | 400 | `DEVICE_PAIRING_REQUEST_INVALID` |
| 未知协议版本 | 400 | `DEVICE_PROTOCOL_VERSION_UNSUPPORTED` |
| pairing code 无效、过期或已消费 | 401 | `PAIRING_CODE_INVALID_OR_EXPIRED` |
| 同 principal 下 terminalId 已有活动绑定 | 409 | `DEVICE_TERMINAL_ALREADY_PAIRED` |
| 请求频率超限 | 429 | 保留现有限流错误语义 |

错误响应不得泄露已绑定设备的名称、deviceId、principalId 或 scopes。实际 Fastify 路由已按上述映射实现并由 device.identity.v10.routes.test.ts 验证。注意：配对码字段格式本身不符合 JSON schema（例如长度/字符集错误）时由 Fastify schema 层返回 400；只有格式正确但不存在、过期或已消费的配对码才返回 401。未知 capability 等语义校验由 DeviceService 统一返回 DEVICE_PAIRING_REQUEST_INVALID。

## 9. 明确不做

- 不新增通用 registrationId、跨设备审批、轮询和 OAuth/OIDC 服务。
- 不把 terminalId 当认证凭据，不新增浏览器可读 Token。
- 不把 capabilities 自动映射成 scopes。
- 不改 Caddy、Nginx 网络、Nestor 语音主链路。
- 不拆分设备/凭据/会话表。
- 不自动撤销冲突设备。
- 不在 D2 顺手实现普通 logout；当前 logout 仍是撤销设备凭据的强操作。
- 不执行生产数据库迁移或部署。

## 10. 实施核对结果与后续约束

D2.1/D2.2 在 PR #21 中已核实并合并至 core/main：
- Fastify 配对路由保留 additionalProperties=false；旧 deviceName 只为兼容接收，服务端忽略；legacy 与 v1 不完整请求明确分流。
- clientVersion 为可选字段；当前 Satellite 不发送该字段，不伪造构建版本。
- v10 migration 字段与 D1 数据模型一致；platform 以枚举字符串保存，索引为普通非唯一索引。
- service 与 HTTP route 使用一致的稳定错误码语义，并由自动化测试验证；后续可考虑集中常量，当前不构成权限或协议阻塞项。

D2.3 最终源码交叉审查已通过，详见 [审查记录](./core-device-identity-d2.3-final-source-review.md)。审查通过只代表可提交合并讨论；本契约不授权合并、GHCR 发布、生产数据库迁移或部署。

## 11. D2.1 / D2.2 实现状态（Core PR #21）

Core 主分支已实现：
- v10 migration 增加 nullable terminal metadata，历史设备不回填伪造 ID。
- Core 使用管理员配对码绑定的 principal、设备名称和 scopes；客户端 deviceName 仅为旧客户端兼容字段，服务端忽略。
- v1 Web 终端声明在 Core 写事务内验证、冲突检查、消费配对码、创建设备记录和审计事件。
- 终端冲突返回 409；不消费第二张配对码，也不泄露已有设备资料。
- Satellite 端配对适配已在独立 PR #22 开始实施：复用 getOrCreateDeviceId() 的稳定浏览器 terminalId，发送协议 v1，不发送 deviceName；尚待 CI 和审查。
- 两个独立 Node 进程并发提交不同配对码/同一 terminalId、并发消费同一配对码，以及 SQLite 写锁等待跨过设备/配对码过期边界，均有真实文件数据库自动化测试。

Core PR #21 合并前 CI 验收见 [PR #21](https://github.com/banmuxing/guifen-web-satellite/pull/21)，包含 Core 225/225 tests、依赖审计、Docker build、容器启动与持久化 Smoke Test，以及当时配套 Satellite 检查/测试/构建。当前 Satellite 端配对改造由 [PR #22](https://github.com/banmuxing/guifen-web-satellite/pull/22) 独立验收。

PR #21 已合并；PR #22 尚未合并。当前仍未发布本次 Core v10 正式镜像、未执行 Unraid 生产数据库迁移或容器升级。
