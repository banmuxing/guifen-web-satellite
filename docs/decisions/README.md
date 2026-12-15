# 架构决策记录（ADR）索引

ADR 用于记录影响长期架构、数据所有权、安全边界或外部依赖的决定。小型实现细节不必创建 ADR。

## 记录规则

每份 ADR 包含：状态（proposed/accepted/deprecated）、日期、背景、候选方案、决定、理由、代价/风险、未选方案、重新评估条件。

## 初始决策主题

| 编号 | 主题 | 当前决策摘要 | 状态 |
|---|---|---|---|
| [ADR-0001](0001-core-satellite-separation.md) | Core 与 Satellite 分离 | Core 持有身份/记忆/决策；Satellite 持有终端采集/表达/设备生命周期 | accepted |
| [ADR-0002](0002-model-provider-abstraction.md) | 模型供应商中立 | 通过 Provider Adapter 接入模型；模型不是身份本身 | accepted |
| [ADR-0003](0003-sqlite-memory-authority.md) | SQLite 为 Core 权威持久化 | Core 当前以 SQLite + WAL 持有对话/记忆权威数据；删除抑制另有可验证账本 | accepted |
| [ADR-0004](0004-token-context-budget.md) | Token 与上下文预算 | 按需检索、有限上下文、用量账本、预算/限流/熔断；确定性任务由程序完成 | accepted |
| [ADR-0005](0005-device-authentication-boundary.md) | 设备认证与最小权限 | 配对设备使用显式 Scope；默认不授予 Memory 权限；写操作受校验与审计保护 | accepted |

> 本索引先固定已讨论并已进入当前设计/实现的决策主题。后续可按主题拆分独立 ADR 文件；若实现证据与决策不一致，应先更新 ADR 再改变架构。
