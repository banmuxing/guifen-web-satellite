# Core Backend Integration Plan

日期：2026-12-16  
所属分支：`satellite/main`  
状态：Core 主链路已实现；请求重载恢复与真实设备验收进行中

## 1. 目标

让 Web Satellite 的文字和语音交互最终通过 Core 运行，同时保留可替换后台适配器边界。Core 是身份、人格、记忆、认知和授权的权威中枢；Satellite 负责 UI、设备生命周期、麦克风、KWS/VAD、ASR、TTS、播放打断和本地队列。

不把音频采集搬进 Core，不在迁移期双发，不静默切换后台，不把 Nestor 0.7.0 的纯文本回调包装成 requestId 严格关联。

## 2. 当前代码事实（2026-12-16）

### Satellite

- `src/App.vue` 通过 `BackendSessionController` 显式选择 Nestor 或 Core；切换时销毁旧会话并重新初始化。
- Core 模式由 `CoreBackendAdapter` + `CoreApiClient` 访问同源 `/core/v1` API；Nestor 仍走独立 legacy adapter。
- 文字输入和 finalized ASR 语音轮次进入同一所选后台会话，不双发、不静默回退。
- Core Adapter 已接入 App 主链路；当前 requestId + REST status-query，不支持 event resume。
- Core pending-turn 启动发现、原 requestId 恢复和 accepted 安全续接已合并并通过 CI；processing/indeterminate 仅查询不重发。真实设备验收尚未完成。
- Nestor 的配对码和连接生命周期属于 Nestor adapter，不可直接复用为 Core 设备认证。

### Core

- 已有设备认证与 scopes；对话 API 通过设备凭证与 `dialogue:read` / `dialogue:write` 控制访问。
- 已有 REST：
  - `POST /core/v1/conversations`
  - `GET /core/v1/conversations`
  - `GET /core/v1/conversations/:conversationId/messages`
  - `POST /core/v1/conversations/:conversationId/messages`（requestId 幂等键）
  - `GET /core/v1/requests/:requestId`
  - `GET /core/v1/turns`
  - `GET /core/v1/turns/:turnId`
- 写请求校验允许 Origin、设备认证、scope 和速率限制。
- 同 requestId + 同 payload 重放会复用既有轮次；不同 payload 冲突。
- 请求状态可为 accepted、processing、completed、failed、indeterminate。completed 可取回完整 assistantMessage。
- 已新增受认证的 `GET /core/v1/capabilities`，声明 requestId 幂等、statusQuery=true、eventResume=false。
- 当前没有事件流、eventId、streamCursor、delta 持久化/续传 API。

## 3. 核心协议决策

### 第一阶段：REST status-query adapter

不先引入 WebSocket、Redis、消息队列或新服务。用现有 REST API 做第一版 Core adapter：

1. 通过已实现的 `GET /core/v1/capabilities` 获取服务端声明；客户端不得硬编码猜测能力。
2. 当前声明为 `mode: request-id`、`protocolVersion: 1`、`idempotency: true`、`statusQuery: true`、`eventResume: false`；该声明不等于完整协议 v1 conformance 已通过。
3. 发送时创建唯一 requestId，使用现有 POST 消息端点。
4. POST 返回 completed 时，适配器把完整 assistantMessage 映射为一个完整输出（sequence 0）和 completed（finalSequence 0）；不伪造 token streaming。
5. POST 网络超时/连接断开/HTTP 202 时保持 uncertain，通过 GET request status 查询原 requestId。
6. completed 查询返回原回复；failed 映射为保守的 execution-failed（不得因模型调用已开始/结果不明而授权重试）。
7. accepted/processing/indeterminate、HTTP 404、服务暂时不可用、格式错误都不得映射为 not-executed；维持 uncertain 并允许后续再次查询。
8. 不支持 wake notification 的严格请求通道；唤醒仍作为 Satellite 本地行为，不混入用户消息 FIFO。

注意：现有 Core GET request status 的 404 不能直接证明请求从未被接受，因为状态查询可能与原始 POST 并发到达。除非服务端未来增加权威请求登记/查询语义，否则 404 只表示当前查询未找到，客户端必须保持 uncertain。

### 第二阶段：Core 设备配对与会话管理 UI

- 已在 Satellite `CoreTextPanel` 中实现独立 Core pairing flow，不复用 Nestor 配对码。
- 配对使用 Core 的 HttpOnly Secure SameSite Cookie；长期 token 不进入 localStorage、源码、日志或聊天。
- 配对码由 Core LAN 管理中心生成，短时有效且只显示一次；用户在 Satellite 页面完成兑换。管理界面不依赖 Unraid CLI。
- 默认只授予 dialogue scopes；Memory UI 仅在用户单独批准并授予 memory scopes 后启用。
- Core LAN 管理中心、管理员会话、设备列表、权限选择、一次性配对码和撤销功能已进入实现；真实设备配对验收仍待部署后执行。

### 第三阶段：文字主链路切换（代码已实现）

- CoreTextPanel 提供配对/设备管理；主页面通过统一会话控制器接入 Core。
- Core/Nestor 由用户显式选择；默认仍为 Nestor，禁止双发和静默回退。
- 会话、历史、幂等提交和状态查询由 Core API 管理。
- UI 区分 queued、sending、waiting-reply、completed、failed、uncertain；Core failed 与 uncertain 均阻塞后续队列，需用户明确处理。
- 页面重载后的服务端 pending turn 重建与 accepted 安全续接已合并并通过 CI；待真实设备验收。

### 第四阶段：语音接入

- 复用现有 `UserTurnManager` / `MessageDeliveryManager` / ASR/KWS/VAD/TTS，不重写音频采集。
- 将 finalized speech turn 与手动文本统一送入同一 Core delivery manager。
- 先在 Core status-query adapter 下验证 FIFO 和恢复，再评估是否需要真正事件流。
- 连续指令、ASR 乱序、超时、背压、打断、断线、Core 重启和 uncertain 恢复全部通过设备验收后才设 Core 为默认。

## 4. 明确不做

- 不把 Nestor 纯文本回调伪装成 requestId event。
- 不把 404 或网络异常解释为请求未执行。
- 不在无用户授权时生成配对码、扩大 Memory scopes 或激活 Identity。
- 不迁移生产数据库，不改 Caddy 网络，不新增独立消息队列服务。
- 不在第一阶段引入 token streaming 或全局 event bus。
- 不因历史 PR #9 已关闭且未合并而假设其实现已进入主线。

## 5. 验收顺序

1. Core pending-turn API 路由测试：原 userMessage 与 requestId 仅向已认证且具备 dialogue:read scope 的设备返回。
2. Core Cognition restart test：accepted 且无 invocation 时以相同 requestId/payload 安全续接；pending invocation 重启后 indeterminate 且不重试。
3. Satellite adapter/manager 测试：pending 发现、原 requestId 重建、accepted 续接、processing/indeterminate 不重发、failed 阻塞/跳过。
4. CI 通过后部署 SHA 镜像，完成真实设备配对、文字/语音、刷新、网络中断、Core 重启和重复请求验收。
5. 连续语音多指令回归测试，确认自然语言上下文不被停顿规则擅自拆分。
6. 完整协议 v1 conformance 另行验收；当前 Core 没有 event resume，不宣称支持 eventResume。

## 6. 生产边界

本设计文档不改变运行代码。真实 DeepSeek 调用与设备验收仍需 Identity 由用户单独提交并激活、设备配对完成且用户允许真实请求。开发和 CI 可使用 mock provider，不要求提前激活人格。


## Core 管理中心与配对体验

设备创建和授权由 Core 局域网管理中心统一完成：`http://<Unraid-LAN-IP>:8788/admin`。管理员在 Core 中选择 Principal、设备名称与 scopes，生成五分钟有效的一次性配对码；Satellite 只负责输入配对码、兑换设备凭证、展示本终端授权状态和退出撤销本设备凭证。浏览器不再要求用户通过 Unraid CLI 生成配对码。

Satellite 在 Core 认证网络请求失败时，会额外调用不含敏感信息的 `GET /core/v1/connectivity` 进行诊断：若探测也失败，界面提示 Core/同源代理链路不可达；若探测成功，则提示 Core 可达但认证请求异常。诊断不读取或暴露设备 Cookie。
