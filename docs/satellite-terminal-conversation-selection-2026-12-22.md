# Satellite 当前会话按终端持久化（2026-12-22）

## 目的

Core 的会话与长期记忆仍按 Principal 共享；浏览器终端只保存自己的当前打开会话选择。一个浏览器切换聊天，不应改变另一个浏览器正在查看的会话。

## 本次修正

- deviceIdentity 为每个浏览器提供稳定 terminal/device ID。
- 当前会话选择使用 guifen-satellite-active-conversation:<deviceId> 存储键，不使用 Principal 级共享键。
- CoreBackendAdapter 在终端恢复已保存选择（显式选择）、显式新建、显式切换，以及首次消息触发的延迟建会话后，都会通知终端当前会话变化；初始发现的“最近会话”不会覆盖浏览器已有的保存选择。
- BackendSessionController 将该事件传递给 Satellite 页面；页面立即持久化对应 deviceId 的当前会话。
- 刷新会话列表时也同步保存当前选择，覆盖回复完成后的刷新路径。
- Core 仍是会话列表、消息历史、标题与 Memory 的唯一权威存储；浏览器 localStorage 只保存一个 conversationId，不保存聊天正文或记忆。

## 验收边界

- 自动化测试覆盖 Adapter 初始化、创建、切换及首次消息延迟创建时的会话变更通知，并覆盖 SessionController 的事件转发。
- 两个真实浏览器同时打开不同会话、互相切换且刷新后保持各自选择，仍需在部署后的真实浏览器环境验收。
- 本次不改 Core 数据库，不改变 Principal 共享会话的授权语义，也不触碰生产容器。
