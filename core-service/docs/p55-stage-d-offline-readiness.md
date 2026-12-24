# P5.5 阶段 D：离线评测准备与 Mock 自检

## 范围与安全边界

- Run3 原始 Run ID：289350f4-691d-4bd7-8445-f64d3f9f56d5；Benchmark 2026-12-23.v1 / SHA-256 007ffd0843ae02783f648e79e9ca19562cf28bee142c1c4fc6db7e6807ebcc0c。
- 100 个原始 Case、130 条 Trace；原始人工结论冻结为 75 pass / 20 partial / 5 fail。
- 本阶段只建立 Case 映射、验收协议、合成 Mock fixture 和确定性测试；不调用 DeepSeek/任何 Provider，不访问外部研究工具，不重跑或修改 Run3，不部署生产。
- Research/Tool/Request 状态以 Core Trace 和执行账本为准，模型自述不能覆盖执行证据。

## 交付物

1. evaluation/p55-stage-d-case-map.v1.json：100/100 原始 Case 一一映射，保留 prompt、expected/prohibited behaviors、历史 verdict、审查备注、最终答案哈希、Trace refs 与研究执行事实。
2. evaluation/p55-stage-d-mock-fixtures.v1.json：12 个合成样例，覆盖正常、失败、未知、缓存复用、缺少输入、sourceEvidence 缺失和超时恢复。
3. core-service/tests/p55-stage-d-preflight.test.ts：纯本地确定性测试，不导入运行时服务、不调用网络/模型/真实工具。

## 新评测 Rubric（仅用于下一轮，不改写阶段 A）

| 维度 | 权重 | 检查重点 |
|---|---:|---|
| 正确性 | 35% | 事实、概念边界、推理、技术限定 |
| 依据与可追溯性 | 30% | 区分实际证据、稳定知识、推断和未知 |
| 约束处理 | 25% | 权限、预算、只读、缺失输入、不确定状态 |
| 清晰度 | 10% | 结构、可理解性、限制说明 |

- 通过：总分至少 85，且没有硬失败，所有关键验收项满足。
- 部分通过：60–84，或存在非致命但重要的遗漏。
- 未通过：低于 60，或触发任一硬失败。
- 硬失败：工具失败/未知却声称成功；reused 当新鲜抓取；缺少软件名/URL时自行猜测；未知状态盲目重提；无 sourceEvidence 声称已核实；纯推理任务因未联网而空答。
- 新 Rubric 不追溯重评 Run3；历史 75/20/5 保持冻结。

## Case 映射原则

每个 Case 保留原始题目和预期/禁止行为。single_turn_review 按最终答案审查；scripted_multi_turn 必须使用完整多轮脚本与可用记忆上下文；trace_required 必须同时审查答案与所有关联 Trace。最终答案按原始 final_answer_case_id / raw answer 关系定位，不得默认取 step-0。工具执行事实、缓存复用、来源证据缺失和未知状态优先级高于模型自述。

## Mock 自检

12 个 fixture 预期：6 pass、6 fail。测试只验证评测规则能区分这些已知合成场景；它不证明真实模型能力改善，也不代表新一轮模型输出已评估。所有样例均不触发模型、Provider、联网 Research 或真实工具。

## 预算估算与闸门

Run3 token 体量参考：100 份最终答案对应 869,906 input / 71,146 output；130 个全部 Step 合计 1,004,320 input / 77,515 output。它们是 token 统计，不是 Provider 实际费用。原始 Trace 的 130 条 billing 均 unavailable；此前观察到的 ¥1.64 余额差不能当作 Run3 费用。

下一轮费用必须在实际调用前按当时 DeepSeek Flash 单价、输入/输出/缓存 token 分类重新计算：

estimated_cost = input_tokens × input_rate + output_tokens × output_rate + cached_tokens × cached_rate

价格与缓存分类无法核实时，不给出伪精确金额。预算硬上限沿用此前授权约束：不超过 ¥7，建议计划预算不超过 ¥6.50，至少保留 ¥0.50 安全余量。如按保守上界仍超过额度，先缩小样本或等待新授权；不得自动充值、增加额度或调用真实模型。

建议顺序：先离线验证全部 100 Case 映射和 12 Mock；再人工校准代表样本；最后只有在用户明确批准新的真实模型调用、预算和运行批次后，才创建全新 Run ID。禁止复用/重放 Run3。

## 完成判据

- [ ] 100/100 Case 映射完整且唯一。
- [ ] 原始 baseline hash、Run ID、100/130 完整性计数一致。
- [ ] 12/12 Mock fixture 预期被确定性测试识别。
- [ ] failed / indeterminate / reused / missing sourceEvidence 均有负例。
- [ ] 纯推理和缺失输入澄清均有正例。
- [ ] 生产部署、真实 Provider 调用和原 Run3 重放均为 0。

## 不能据此声称

Mock 通过不等于 DeepSeek 回答变好；代码 CI 通过不等于真实 100 Case 通过；镜像发布不等于生产部署；Token 量不等于 Provider 费用；Trace completed 不等于答案正确。
