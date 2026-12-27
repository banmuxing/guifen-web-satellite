# Growth Memory 与自主学习参考项目专项研究（2026-12-27）

## 结论摘要

桂芬儿下一步应优先补齐“任务完成 → 用户验收 → 后续结果 → 经验提炼 → 复用验证”的闭环，而不是先引入新记忆数据库、向量服务或自主定时反思。

本轮研究后建议：

1. **保留 Core SQLite 为唯一权威事实源。** Growth event、原始证据引用、审计记录和 Memory 来源关系继续由 Core 管理；不要为了知识图谱而现在引入 Neo4j 等独立数据库。
2. **把成功与失败分开建模。** 失败/中断说明哪里出问题；用户逐项验收的完整计划说明哪些执行步骤确实通过；两者不能混成一个笼统的“成功率”。
3. **把“计划完成”与“现实目标达成”分开。** 步骤被用户确认，只能证明这些步骤通过验收；后续还要有延迟随访或外部结果证据，才能判断长期效果。
4. **把事实记忆与程序性经验分开。** 事实记忆回答“发生了什么”；程序性经验回答“下次遇到同类问题，怎样做更可靠”。后者必须能回链到多次经历，并经过复用验证。
5. **反思只生成候选，不自动改写身份或权限。** 背景整理可以提出建议，但应用到长期记忆、人格或工具授权前必须经过既有审核边界。

## 候选项目审查

### 1. MemoryPalace（mycyg/memory-palace）

- 官方入口：[GitHub](https://github.com/mycyg/memory-palace)。
- 重点机制：来源记录与派生摘要分开；事件、状态、承诺、程序和 outcome 具有明确来源；SQLite 是运行时真值，索引可重建；修订、纠正和撤回会影响当前有效状态。
- 设计文档强调 append-only 原始事件层、派生索引层和有预算的上下文注入层；原始对话由宿主保存，事件引用来源而不是复制正文。
- 许可：项目 README 标注 MIT。
- 对桂芬儿的价值：**最高优先级的记忆数据治理参考**。重点借鉴来源不可混淆、事件与 lesson 分离、outcome 可追溯、派生层可重建；不直接引入它的 Python 服务，避免 Core 出现第二个记忆权威。

### 2. Kin Mind（mycyg/kin-mind）

- 官方入口：[GitHub](https://github.com/mycyg/kin-mind)。
- 重点机制：把用户陈述、工具结果和模型推断区分开；保留角色约定、承诺及其履行结果；自我行为解释作为待验证假设，而不是事实；可以在结果发生前记录预测，再用用户陈述或操作记录核验，并保留反例与未决结果。
- README 描述了 `agent_version`，用于绑定模型、指令和记忆策略版本，避免把不同版本的行为混成同一个统计样本。
- 许可：AGPL-3.0；并且项目集成于 DeepSeek Harness，不能把它视为可直接嵌入 Core 的独立模块。
- 对桂芬儿的价值：**最贴近长期自我认知和行为效果评估**。优先借鉴“预测先于结果、证据后验核对、保留反例、版本化评估”的方法；不直接复制代码，避免 AGPL 与运行时耦合。

### 3. Hermes Agent（NousResearch/hermes-agent）

- 官方入口：[GitHub](https://github.com/NousResearch/hermes-agent)；[Skills 文档](https://github.com/NousResearch/hermes-agent/blob/main/apps/docs/content/en/user-guide/features/skills.md)。
- 重点机制：区分常驻的简短事实记忆与按需加载的程序性 Skills；后台复盘可以提出或暂存 Skill 修改；可启用写入审批门，阻止未经审核的后台修改。
- 文档明确强调 Skills 应沉淀可复用的流程规则和原因，而不是把 PR 编号、日期和事故叙述堆成日志。
- 对桂芬儿的价值：**程序性经验沉淀参考**。未来可以让反思候选形成“适用条件 + 操作步骤 + 失败机制 + 来源经历”的 lesson/skill，而不是把整段对话写进长期记忆。

### 4. Letta（Letta）

- 官方入口：[Memory & Dreaming 文档](https://docs.letta.com/configuration/memory)。
- 重点机制：MemFS 是可检查、可修改、带 Git 历史的记忆文件系统；Dreaming 使用后台子代理整理近期经历并更新记忆；支持第二轮审核，但该审核不等同于用户逐条批准。
- 对桂芬儿的价值：借鉴记忆版本历史、整理与对话主流程解耦；不照搬自动写入模式。桂芬儿的长期记忆变更仍应走 proposed/unconfirmed 和用户确认。

### 5. Graphiti（Memory-Agents/graphiti）

- 官方入口：[GitHub](https://github.com/Memory-Agents/graphiti)。
- 重点机制：增量整合经历；明确记录事件发生时间与系统摄取时间（双时态）；事实和关系可随时间失效或被新事实取代；派生事实回链原始 episode；支持语义、关键词和图遍历混合检索。
- 代价：完整部署依赖图数据库或其他图后端，默认还涉及模型与向量服务。
- 对桂芬儿的价值：借鉴双时态、事实有效期和来源链。**现阶段不引入图数据库**；现有 SQLite 时间戳、来源引用和审计表足以先建立可靠闭环。

### 6. Synthetic Heart（XargonWan/Synthetic_Heart）

- 官方入口：[GitHub](https://github.com/XargonWan/Synthetic_Heart)。
- 重点机制：持久人格、记忆、情绪状态和 G.R.I.L.L.O. 周期性内部活动；项目展示了自我反思、好奇心和记忆整理的调度思路。
- 维护规模信号：仓库页面显示较长提交历史和多模块结构，但这不等于适合直接部署。
- **许可红线：** 仓库采用 GPLv3，并附加 `LICENSE_ADDENDUM.md`，其中包含角色身份、商业使用和集成方面的额外限制。不能把它当作普通 GPL 项目直接复制代码；任何代码复用都需要先做专项许可审查。
- 对桂芬儿的价值：只观察周期性内部任务的架构思路；不复用其角色、代码或人格设定。

### 7. Persisto Mate（m-rui001/Persisto-Mate）

- 官方入口：[GitHub](https://github.com/m-rui001/Persisto-Mate)。
- 重点机制：模型通过 `remember` / `ponder` 自主选择哪些内容成为记忆；记忆会随时间衰减并因回忆而强化；项目还探索情绪状态、生物钟和睡眠梦境。
- README 明确自述为个人研究 fork、不是维护中的产品，并明确没有权限系统或沙箱；其部分能力会产生额外模型调用。
- 许可：GitHub 仓库页面标注 MIT，但 README 对 fork 与上游代码的范围有特别说明；复用任何新增代码前仍需逐目录核验版权与许可证范围。
- 对桂芬儿的价值：可以观察“模型主动提出记忆候选”和记忆衰减机制；**不采用其无权限/无沙箱信任边界**，也不把情绪或睡眠模拟当成成长证据。

### 8. Morrow（ariaprism/Morrow）

- 候选入口：[GitHub](https://github.com/ariaprism/Morrow)。
- 重点机制：轻量常驻数字伴侣、Persona/Memory/Summary、闲暇时的后台活动、便笺和主动联系。
- 仓库页面标注 MIT；页面显示提交历史较短（13 commits），更适合作为早期产品探索，而不是成熟基础设施。
- 名称存在歧义：搜索还发现了其他 Morrow 项目；当前条目暂按 `ariaprism/Morrow` 记录，不能断言它一定是最初提到的那个项目。
- 对桂芬儿的价值：中长期观察主动联系与空闲时段活动；当前不作为 Core 成长机制的基础。

### 9. Animon

- 当前无法唯一确认用户最初提到的 Animon 对应哪个仓库或产品。
- 本轮检索到的 `Animon AI` 是图像转视频服务，其公告称 Web/API 服务于 2026-01-28 结束；这不能证明它就是原先要研究的 Animon。
- 决策：**暂不纳入技术选型，也不据此认定用户原候选项目已经停运**；待获得准确仓库或官网地址后再审查。

## 对照桂芬儿现状：建议的成长闭环

### A. 已有基础

- Growth events 已支持来源类型、来源引用、验证状态、自动采集幂等和审计。
- Reflection 已支持多经历来源绑定、候选记忆、unconfirmed 状态和用户确认。
- Task Plan 已有明确计划 hash、步骤证据引用、用户逐步验收和完成事件。

### B. 当前推进中的第一块正向证据

- PR [#337](https://github.com/banmuxing/guifen-web-satellite/pull/337) 已合并，merge commit `2bbedc8ab561ed16af7f325c1ec56ef326360256`：仅当 Core 任务计划所有步骤都有证据引用且均被用户明确验收时，记录 `activity_completed`。
- 不记录普通成功模型调用/工具调用，不复制目标文本、步骤正文或结果摘要；跳过步骤、部分完成或仅到终态均不计为成功经历。测试同时验证了事件可被现有 MemorySourceResolver 作为已核验 `agent_experience` 来源使用。
- PR CI #1586 与合并后 Core CI #1589 均完整通过（依赖审计、构建/测试、Dockerfile/Compose 健康检查一致性、镜像构建与容器持久化 smoke test）；GHCR 发布 #461 成功。镜像 `ghcr.io/banmuxing/guifen-core:sha-2bbedc8ab561ed16af7f325c1ec56ef326360256` 已发布，Digest `sha256:7acba311efb7559bab9122f8893482821586b6faf368012bcca466e2939588e7`。生产 v34 仍不包含该改动，须用户更新 Core 后才进入生产。

### C. 后续阶段建议（不在本 PR 一次性扩张）

1. **结果随访：** 为需要观察效果的任务预先定义可观察的成功条件与检查窗口；后续由用户确认或可追溯工具证据记录 outcome。
2. **事前预测：** 只对明确需要预测的行为/任务保存预测、时间、置信度、模型/策略版本；预测必须在结果出现前落账，禁止事后补写预测。
3. **效果评估：** 区分计划完成率、用户验收率、现实目标达成率、返工/复发率；未知结果保留为 unknown，不折算成成功或失败。
4. **经验提炼：** 多个独立来源支持同一 lesson 后才提出程序性经验；候选包含适用范围、机制解释、反例、来源 ID 和策略版本。
5. **复用验证：** 后续同类任务中验证 lesson 是否改善结果；无改善或出现反例时降低置信度、撤回或修订派生记忆。
6. **治理：** Reflection 只提出候选；Memory 仍需用户确认；Identity、权限、工具授权和主动外联策略不由模型自行修改。

## 研究来源

- [MemoryPalace README](https://github.com/mycyg/memory-palace)
- [MemoryPalace DESIGN](https://github.com/mycyg/memory-palace/blob/main/DESIGN.md)
- [Kin Mind README / MemoryPalace 1.0](https://github.com/mycyg/kin-mind)
- [Hermes Agent Skills](https://github.com/NousResearch/hermes-agent/blob/main/apps/docs/content/en/user-guide/features/skills.md)
- [Letta Memory & Dreaming](https://docs.letta.com/configuration/memory)
- [Graphiti README](https://github.com/Memory-Agents/graphiti)
- [Synthetic Heart README](https://github.com/XargonWan/Synthetic_Heart/blob/develop/README.md)
- [Synthetic Heart LICENSE](https://github.com/XargonWan/Synthetic_Heart/blob/develop/LICENSE) 与 [LICENSE_ADDENDUM](https://github.com/XargonWan/Synthetic_Heart/blob/develop/LICENSE_ADDENDUM.md)
- [Persisto Mate README](https://github.com/m-rui001/Persisto-Mate)
- [Morrow README](https://github.com/ariaprism/Morrow)
- [Animon AI 服务结束公告](https://note.com/animon_ai/n/ne0582a7b6056)

## 本报告的限制

这是基于官方仓库首页、README、设计文档和许可证入口的架构级初审，不是完整逐文件代码审计、漏洞审计或法律意见。除明确标注外，不代表已安装、运行、复用或通过生产验证。