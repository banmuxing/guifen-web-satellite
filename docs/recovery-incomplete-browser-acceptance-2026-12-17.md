# 2026-12-17：恢复不完整状态的真实浏览器安全验收

## 结论

<badge color="success">隔离浏览器验收通过</badge>

本记录覆盖 Satellite 在 Core 待恢复请求超过本地安全容量时的 fail-closed 保护。测试使用独立 Core、独立 SQLite、独立 Docker network 和独立 TLS Gateway；没有连接生产 Core 数据库，也没有经过生产 Caddy。

## 代码与发布

### PR #110：禁止恢复不完整时启动语音输入

- PR：https://github.com/banmuxing/guifen-web-satellite/pull/110
- 合并提交：`b1f89e95618ec7d5e6f39d56f516d4d2e59a96ab`
- 修复：恢复不完整时禁止启动手动录音和自主监听；已运行的输入允许停止；在事件处理器与识别文本派发入口再次检查状态，防止绕过 UI 保护。
- 回归测试覆盖按钮禁用与处理器 guard。
- PR CI：`50008605539`；合并后 Validate：`50008699327`；镜像发布：`50008699293`，均成功。
- 发布镜像：`ghcr.io/banmuxing/guifen-web-satellite:sha-b1f89e9`。

### PR #111：明确显示手动录音禁用状态

- PR：https://github.com/banmuxing/guifen-web-satellite/pull/111
- 合并提交：`f50632abed05889c1818ec863c1378d4d5ca30ca`
- 修复：手动录音按钮在恢复不完整时采用明显的禁用视觉样式，并显示说明“恢复期间已暂停手动录音；待恢复请求核实完成后才能重新开启。”
- 回归测试覆盖禁用样式、not-allowed 光标、说明区域及提示文案。
- PR CI：`50010641498`；合并后 Validate：`50011142404`；镜像发布：`50011142679`，均成功。
- 最新发布镜像：`ghcr.io/banmuxing/guifen-web-satellite:sha-f50632a`；`satellite-edge` 标签同步更新。
- 本记录不填写未核实的镜像 digest。

## 隔离环境与真实浏览器验收

- 隔离 Compose 项目：`guifen-recovery-overflow`。
- 浏览器入口：`https://192.168.0.2:18078`，由独立 TLS Gateway 提供。
- Core 测试数据：1 个临时 Principal、1 个 conversation、9 条 dummy `accepted` 请求；Satellite 本地恢复容量为 8。
- Core 使用临时 SQLite named volume；测试不挂载生产 appdata、不调用真实模型、不创建 active Identity、不写入 Memory、不授予 MCP/外部工具权限。
- 测试栈 Satellite 从最初的 `sha-8a3bd5e` 更新为 `sha-b1f89e9`，再更新为 `sha-f50632a`。用户通过 `docker inspect` 确认最终容器实际镜像为 `ghcr.io/banmuxing/guifen-web-satellite:sha-f50632a`。

### 验收结果

用户确认最终浏览器验收通过：

1. Core 连接正常。
2. 9 条隔离测试请求仍保留。
3. “待恢复请求未能完整装载，所有新指令已暂停”告警持续显示。
4. 自主监听入口处于禁用状态。
5. 手动录音按钮具有明确的灰色禁用视觉反馈。
6. 手动录音旁显示恢复期间暂停说明。
7. 手动录音按钮实际带有 HTML `disabled` 属性；此前只读 Console 检查返回 `disabled: true`。
8. 未点击或启动任何音频入口，未授予麦克风权限，未发送语音。

## 安全结论与边界

该专项形成多层保护：

`Core recovery state → Satellite recovery snapshot → UI disabled state → event-handler guard → recognized-text dispatch guard`

容量溢出时保持整批 fail-closed：不部分恢复、不派发、不自动重发、不丢弃待核实请求，并暂停新的指令输入。

本次只验证隔离环境中的 9 条请求溢出场景和浏览器安全界面。它不代表真实异常崩溃、生产断网、运行中模型请求中断或所有终端/浏览器的兼容性验收。

## 生产部署状态

- 最新镜像已发布，但**没有部署到生产 Satellite**。
- 生产 Satellite 仍保持原有镜像与配置；本专项没有升级或重启生产 Satellite。
- 未修改生产 Core、生产 SQLite、Caddy、外层反向代理或设备权限。
- 未清理隔离测试数据；9 条 dummy 请求仍保留，作为本次验收证据。
- 不要在该隔离环境再次运行 seed、清空 pending requests、开启麦克风或自主监听。后续若要清理测试栈，应作为单独操作确认范围后执行。

## 收尾状态

- [x] Core FIFO / indeterminate 屏障自动化测试已合并（Core PR #90）。
- [x] Satellite 容量溢出整批 fail-closed 测试已合并（PR #91）。
- [x] 恢复快照结构与一致性校验已合并（PR #92）。
- [x] 恢复不完整时语音入口与派发保护已合并（PR #110）。
- [x] 手动录音禁用视觉反馈与说明已合并（PR #111）。
- [x] 隔离环境真实浏览器验收通过。
- [x] 发布镜像 SHA 已记录。
- [ ] 生产 Satellite 部署与生产验收：未授权、未执行，保持待定。
