# 桂芬儿 Core 1.0 内部目录与依赖边界

> 状态：阶段 0.2 设计基线（已按阶段 0 交叉审查收口）  
> 范围：Core 独立服务的代码组织、模块职责、依赖方向与部署边界。  
> 注意：本文是目标设计，不表示目录、模块或服务已经实现。

## 1. 当前仓库现状与重要边界

当前仓库根目录是 Vue 3 + TypeScript + Vite 的 Web Satellite 工程。根目录 `package.json` 管理 Satellite 的构建、测试和浏览器依赖。

现有 `src/core/` 是 Satellite 的平台无关能力契约目录，包含终端能力、音频载荷和后台适配协议等。它不是桂芬儿智能中枢，不能把 Core 1.0 服务代码放进这里，也不应重命名或挪动现有目录来制造概念上的统一。

Core 1.0 应在仓库根目录下新增独立工程 `core-service/`：

- 自己的 `package.json`、锁文件、TypeScript 配置、测试和 Dockerfile。
- 自己的服务入口和依赖树。
- 自己的数据库迁移和配置校验。
- 独立构建、启动、停止、升级和回滚。
- 运行数据放在容器外的持久化挂载目录。

根目录现有 Satellite Dockerfile、Nginx 配置、ASR/TTS 服务和 Caddy 网络保持原状，除非未来有独立评审和明确批准。

## 2. 目标目录结构

以下为 Core 1.0 目标结构。可以随实现细化，但模块边界与依赖方向不得被破坏。

```text
guifen-web-satellite/
├── src/                              # 现有 Web Satellite
│   ├── core/                         # Satellite 能力契约，保留原职责
│   ├── interaction/
│   ├── adapters/
│   ├── services/
│   └── terminal/
│
├── core-service/                     # 独立的桂芬儿 Core 服务
│   ├── src/
│   │   ├── bootstrap/                # 配置加载、依赖装配、启动协调
│   │   ├── modules/
│   │   │   ├── identity/
│   │   │   │   ├── domain/
│   │   │   │   ├── application/
│   │   │   │   └── ports/
│   │   │   ├── dialogue/
│   │   │   │   ├── domain/
│   │   │   │   ├── application/
│   │   │   │   └── ports/
│   │   │   ├── memory/
│   │   │   │   ├── domain/
│   │   │   │   ├── application/
│   │   │   │   └── ports/
│   │   │   ├── cognition/
│   │   │   │   ├── domain/
│   │   │   │   ├── application/
│   │   │   │   └── ports/
│   │   │   ├── model/
│   │   │   │   ├── domain/
│   │   │   │   ├── application/
│   │   │   │   └── ports/
│   │   │   └── continuity/
│   │   │       ├── domain/
│   │   │       ├── application/
│   │   │       └── ports/
│   │   ├── transport/
│   │   │   └── http/                 # HTTP 路由、请求校验、响应映射
│   │   ├── infrastructure/
│   │   │   ├── persistence/          # SQLite 等持久化实现
│   │   │   ├── model-providers/      # 云模型 SDK / HTTP 适配
│   │   │   ├── security/             # 凭据校验、密钥处理
│   │   │   └── logging/
│   │   └── server.ts                 # 进程入口
│   ├── migrations/                   # 数据库迁移
│   ├── tests/
│   │   ├── unit/
│   │   ├── integration/
│   │   └── architecture/
│   ├── package.json
│   ├── tsconfig.json
│   ├── Dockerfile
│   └── README.md
│
├── docs/
│   ├── architecture.md               # Satellite 现有架构
│   ├── core-protocol.md              # Core ↔ 终端通信契约
│   └── core-internals.md             # 本文
│
└── Dockerfile                        # 现有 Satellite 构建，不与 Core 混用
```

模块内部的 `domain`、`application`、`ports` 是职责边界，不是要求每个小功能都创建一堆文件。只有当真实复杂度出现时才细分，不为了目录整齐而过度抽象。

## 3. 六个核心模块的职责契约

### 3.1 Identity｜身份与人格

负责：

- 桂芬儿稳定身份、人格底色、价值观和表达规范。
- 人格配置版本与变更记录。
- 用户关系上下文中属于身份/人格定义的部分。
- 为 Cognition 提供受控的身份上下文。

不负责：

- 调用模型供应商 SDK。
- 直接管理聊天消息历史。
- 把模型生成的猜测自动写成用户事实。
- 保存设备 API Key 或承担终端配对的全部 HTTP 流程。

### 3.2 Dialogue｜对话管理

负责：

- 用户、会话、消息和轮次的领域模型。
- 消息顺序、会话归属和上下文窗口所需的对话数据。
- 接受用户消息、创建助手消息和维护轮次关联。
- 向 Cognition 提供当前请求需要的对话上下文。

不负责：

- 决定长期记忆政策。
- 直接调用具体模型 SDK。
- 处理 HTTP 路由或浏览器状态。
- 将所有历史消息无限制地拼接进模型请求。

### 3.3 Memory｜记忆管理

负责：

- 工作记忆、事务记忆、生活与关系记忆的管理。
- 记忆候选提取、检索、去重、更新、来源、时间和可信度。
- 用户确认、纠正、删除和记忆生命周期规则。
- 向 Cognition 提供与当前问题相关的记忆。

不负责：

- 自行决定模型供应商。
- 直接处理 HTTP 请求。
- 将未经核实的推测当作用户事实。
- 每次对话都无条件保存或全量注入记忆。

### 3.4 Cognition｜思考与组织

负责：

- 协调身份、对话上下文和相关记忆。
- 理解用户意图并选择适当的处理路径。
- 决定是否需要调用模型，以及调用哪个抽象能力。
- 组织回复，并向 Memory 提交符合规则的记忆候选。
- 处理普通交流与复杂任务之间的流程分流。

不负责：

- 直接访问 SQLite 表。
- 直接导入某个模型供应商 SDK。
- 取代 Identity、Dialogue 或 Memory 的领域规则。
- 对终端或用户暴露私有内部推理轨迹。

Cognition 是协调层，不是所有逻辑的垃圾桶。新规则应放在拥有该业务概念的模块中，再由 Cognition 组合使用。

### 3.5 Model｜模型适配

负责：

- 定义与供应商无关的模型调用契约。
- 实现云端模型 Provider 适配。
- 统一超时、取消、错误映射、用量统计和输出格式。
- 允许后续增加或替换模型，而不改变 Identity、Dialogue 和 Memory 的领域逻辑。

不负责：

- 保存桂芬儿人格或长期记忆。
- 决定何时调用模型。
- 在终端暴露服务端密钥。
- 让 Cognition 依赖某个供应商的专有响应结构。

### 3.6 Continuity｜连续性与可靠性

负责：

- 请求身份、幂等键和请求状态。
- 请求接收、处理、完成、失败和结果恢复。
- 防止重复请求重复生成或重复执行。
- 网络断开、服务重启、迟到结果和未知执行结果处理。
- 保证最终回复持久化后才报告完成。

不负责：

- 生成对话内容。
- 决定人格或记忆政策。
- 代替 Dialogue 管理消息和轮次领域规则。

Continuity 与 Dialogue 协作，但两者概念不同：Dialogue 管理“说了什么”，Continuity 管理“这次处理走到哪里、是否能安全恢复”。

## 4. 依赖方向

Core 采用模块化单体，内部遵循依赖倒置：

```text
HTTP / 未来其他传输适配器
            |
            v
应用用例 / Application
            |
            v
模块领域规则 / Domain
            ^
            |
模块定义的 Ports（接口）
            ^
            |
Infrastructure（接口实现）
            |
            +---- SQLite
            +---- 云模型 Provider
            +---- 凭据与安全实现
            +---- 日志与监控
```

具体规则：

1. Domain 不导入 Fastify、SQLite、供应商 SDK 或浏览器 API。
2. Application 通过本模块或其他模块公开的接口完成工作，不直接访问基础设施实现。
3. Ports 由需要该能力的模块定义；Infrastructure 提供实现并在启动装配时注入。
4. HTTP Handler 只负责认证上下文、输入校验、调用应用用例和映射响应，不承载记忆或人格规则。
5. Cognition 只能通过模块公开的应用接口或端口协调 Identity、Dialogue、Memory、Model。
6. 一个模块不得读取另一个模块的数据库表或私有目录。
7. 禁止循环依赖。跨模块协作由应用服务/用例组合，不通过互相导入内部实现解决。
8. 日志、时钟、ID 生成等通用能力只保留必要的最小共享接口，避免形成无边界的 `common` 大杂烩。

## 5. 组合根与启动流程

`bootstrap/` 是唯一的主要依赖装配位置：

- 加载并校验环境配置。
- 创建数据库连接和迁移器。
- 创建安全、日志和模型 Provider 实例。
- 将基础设施实现注入模块应用服务。
- 创建 HTTP 服务并注册路由。
- 启动健康检查与优雅关闭流程。

模块内部不得自行读取任意环境变量、创建全局数据库连接或在 import 时启动后台任务。依赖应显式传入，便于测试和替换。

## 6. 工程与部署隔离

### 6.1 工程隔离

- `core-service/package.json` 只管理 Core 依赖。
- 根目录 `package.json` 继续管理 Satellite 依赖。
- Core 有独立 TypeScript 编译配置、测试命令和构建命令。
- 不为了共享少量类型而让 Core 依赖 Vue/Vite 工程。
- Core API 的权威语义以 `docs/core-protocol.md` 为准；后续可通过生成或校验方式同步终端类型，但不能让两个工程在运行时形成不必要的依赖。

### 6.2 Docker 隔离

最终部署为两个独立容器：

| 容器 | 责任 | 生命周期 |
|---|---|---|
| Satellite | Web 页面、终端交互、ASR/TTS 编排与设备能力 | 独立升级和重启 |
| Core | 身份、人格、对话、记忆、认知、模型适配与连续性 | 独立升级和重启 |

Core 数据目录通过 Unraid appdata 独立挂载到容器外。容器重建、镜像更新和回滚不能删除持久化数据。

不把 Core 数据写入镜像层，不把数据库放在容器临时目录，也不与 Satellite 共用可写数据库目录。

ASR、Edge-TTS、Windows ASR、云模型仍是外部服务或适配目标，不因 Core 建立而被搬进 Core 容器。

### 6.3 网络边界

- Core 与 Satellite 通过阶段 0.1 定义的协议通信。
- 初期 HTTPS 请求/响应；后续按需扩展 SSE / WebSocket。
- 不改变现有 Caddy 网络模式。
- Core 容器不要求与 Satellite 共享文件系统。
- 未来其他终端可在认证后直接连接 Core，不必经过 Web Satellite。
- 机器人本地实时控制不依赖 Core 网络请求。

## 7. 测试边界

每个模块都应有独立单元测试，重点覆盖领域规则和错误路径。

集成测试至少覆盖：

- Cognition 通过公开接口协调 Identity、Dialogue、Memory 和 Model。
- Model Provider 可替换，领域模块不依赖供应商 SDK。
- 持久化适配器可以替换或在测试中使用隔离数据库。
- Continuity 的幂等、重复请求、完成结果恢复和重启恢复。
- HTTP 层认证、用户隔离、输入校验和错误映射。
- 模块之间无循环依赖、无越权数据库访问。

架构测试应检查：

- Domain 不导入基础设施或传输层。
- Core 不导入 Vue、Vite、Nestor SDK、浏览器音频 API。
- 六个模块的公开接口边界得到遵守。
- 不存在循环依赖。
- Core 的构建和测试可独立于 Satellite 执行。

## 8. 阶段 0.2 验收结论

- [x] 明确现有 `src/core/` 属于 Satellite，不能与 Core 服务混用。
- [x] 明确独立 `core-service/` 工程边界。
- [x] 明确六个模块的职责和禁止越界事项。
- [x] 明确 Domain / Application / Ports / Infrastructure 依赖方向。
- [x] 明确唯一主要组合根和依赖注入原则。
- [x] 明确独立 package、构建、测试和 Docker 生命周期。
- [x] 明确 Core 数据独立持久化，不与 Satellite 共用可写目录。
- [x] 明确不改变现有 Caddy、ASR、Edge-TTS 和 Satellite Docker 职责。
- [x] 明确模块级、集成级和架构级测试要求。

**验收状态：目录与依赖边界设计已完成；Core 工程目录、模块代码、Docker 和数据库尚未创建。**

## 9. 阶段 0 交叉审查后的模块协作规则

- Dialogue 为每个会话维护服务端顺序；同一会话同一时刻最多一个活动处理轮次，后续已接受消息持久化排队。
- 不同会话可并行处理；并发上限由应用层协调，并受模型 Provider 限流约束。
- Continuity 负责请求与外部调用状态恢复，但不宣称数据库与云模型之间存在分布式原子事务。
- Model 适配器应暴露供应商幂等能力（若存在）、调用关联标识、超时/取消与结果状态；Cognition 不依赖供应商私有结构。
- 调用结果不确定时由 Continuity 持久化 `unknown` 状态并阻止自动盲目重放；是否安全重试需依据“确定未发出”或供应商确认的幂等保障。
- 健康检查由 transport/http 暴露：`/health/live` 检查进程，`/health/ready` 检查数据库、迁移与必要配置；Docker 使用 readiness 检查。

## 10. 阶段 0.2 验收结论

- [x] 明确现有 `src/core/` 属于 Satellite，不能与 Core 服务混用。
- [x] 明确独立 `core-service/` 工程边界。
- [x] 明确六个模块的职责和禁止越界事项。
- [x] 明确 Domain / Application / Ports / Infrastructure 依赖方向。
- [x] 明确唯一主要组合根和依赖注入原则。
- [x] 明确独立 package、构建、测试和 Docker 生命周期。
- [x] 明确 Core 数据独立持久化，不与 Satellite 共用可写目录。
- [x] 明确不改变现有 Caddy、ASR、Edge-TTS 和 Satellite Docker 职责。
- [x] 明确模块级、集成级和架构级测试要求。

**验收状态：目录与依赖边界设计已完成；Core 工程目录、模块代码、Docker 和数据库尚未创建。**

