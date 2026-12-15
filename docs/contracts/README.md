# 跨分支接口契约索引

本目录由项目治理分支维护契约目录与兼容规则；具体接口定义、类型、测试和实现位于 Core/Satellite 分支。

## 当前契约域

| 契约域 | 负责方 | 内容 |
|---|---|---|
| Core HTTP API | Core | 配对、设备认证、对话、会话状态、Memory API |
| Device Scope | Core | dialogue 与 memory 等权限范围；默认最小权限 |
| Backend Protocol | Core + Satellite | requestId、eventId、streamCursor、事件顺序、恢复与幂等 |
| Backend Adapter | Satellite | 后台能力适配，不将具体 SDK 泄漏到 UI/音频核心 |
| Audio/Device Capability | Satellite | 音频输入、麦克风生命周期、KWS/VAD/ASR/TTS Provider |
| Speech Turn & Delivery | Satellite + Core | 采集顺序、ASR 结果、FIFO、请求归属与不确定状态 |

## 契约变更规则

1. 先描述调用方、提供方、数据结构、失败语义和安全边界。
2. 版本化接口；兼容性破坏必须升级主版本或明确迁移窗口。
3. 变更前评估双方影响，不允许只修改一端并假定另一端自然兼容。
4. 提供契约测试/一致性测试；至少覆盖成功、拒绝、超时、重复、乱序、断线恢复和权限不足。
5. 记录 Core 与 Satellite 各自的实现版本、CI 状态和生产验收状态。
6. legacy 适配器必须明确标注能力缺口；不支持严格关联的后端不能宣称支持严格 requestId。

## 相关实现文档

- Core 分支：设备配对与 Memory Scope、Core API、对话与记忆设计文档。
- Satellite 分支：`docs/backend-protocol-v1-conformance.md`、`docs/user-turn-and-message-delivery.md`。
