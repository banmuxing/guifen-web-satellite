# D2 Web Satellite 配对契约与字段决策

状态：实施前契约决策；尚未修改运行时代码、数据库或生产环境。
所属分支：`core/main`
关联：[D1 数据模型](./core-device-identity-d1-data-model.md)、[D1.5 测试计划](./core-device-identity-d1-implementation-test-plan.md)、[统一配对协议 v1](./device-registration-pairing-protocol-v1.md)

## 1. 本文目的

把 Web Satellite 首阶段所需的配对字段收敛为确定契约，避免服务端与前端各自猜测字段含义。首阶段仍使用管理员在 Core 本机 TTY 创建的一次性配对码，不实现通用 registration/polling/admin HTTP 流程。

本文是实施依据，不表示 runtime 已实现或生产已验收。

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
| pairing code 无效、过期或已消费 | 400 | 保留现有稳定配对码错误语义 |
| 同 principal 下 terminalId 已有活动绑定 | 409 | `DEVICE_TERMINAL_ALREADY_PAIRED` |
| 请求频率超限 | 429 | 保留现有限流错误语义 |

错误响应不得泄露已绑定设备的名称、deviceId、principalId 或 scopes。具体 HTTP 映射须与当前 Fastify error handler 一并实现并测试，不能仅在文档中假设。

## 9. 明确不做

- 不新增通用 registrationId、跨设备审批、轮询和 OAuth/OIDC 服务。
- 不把 terminalId 当认证凭据，不新增浏览器可读 Token。
- 不把 capabilities 自动映射成 scopes。
- 不改 Caddy、Nginx 网络、Nestor 语音主链路。
- 不拆分设备/凭据/会话表。
- 不自动撤销冲突设备。
- 不在 D2 顺手实现普通 logout；当前 logout 仍是撤销设备凭据的强操作。
- 不执行生产数据库迁移或部署。

## 10. 实施前待核实事项

- 当前 Fastify 配对路由的 JSON schema 与错误处理器要逐项对照本契约，确保 legacy 字段兼容不会放宽其他未知字段。
- 需确定 clientVersion 的构建注入来源；若项目暂时没有可靠发布版本变量，字段可以省略，不能编造版本号。
- migration 应保存的 terminal metadata 字段与 D1 schema 命名保持一致；避免 platform JSON 复杂化，首阶段 platform 只保存枚举字符串。
- service error、HTTP error 与测试断言统一使用一个常量，不要在 route 和 service 重复维护不同拼写。
- 开始 runtime PR 前，先确认用户授权进入代码实施；本契约本身不构成生产迁移或部署授权。
