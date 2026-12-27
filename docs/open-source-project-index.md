# 同类开源项目参考与技术借鉴：项目索引

- **版本：** v0.2（阶段 0 项目索引基线）
- **建立日期：** 2026-12-22
- **维护分支：** `satellite/main`
- **项目原则：** 先检索成熟开源方案，再决定自行实现；优先复用、适配和借鉴，避免重复造轮子。
- **证据状态：** 本索引是候选项目目录，不等于逐仓库完成源码审计、许可证审查或生产适用性认证。阶段 0 已对核心优先项目及补充候选执行 GitHub 仓库元数据存在性抽查；其余条目仍需在逐项研究时核对。仓库存在不代表项目活跃、成熟或安全。

## 0. 使用说明

本项目池用于发现、比较和跟踪优秀开源项目。任何候选项目均不得自动成为桂芬儿的运行依赖。

研究流程：发现 → 核验官方来源/许可证/维护状态 → 阅读架构与关键源码 → 对照桂芬儿现状 → 隔离验证 → 决策。决策统一分为：直接借鉴、独立复用、适配接入、暂缓观察、不予采用。

架构底线：
- Core 是身份、人格、长期记忆、认知、权限与决策的权威中枢。
- Satellite 是可替换的感知和交互终端。
- 外部项目不得绕过 Core 的身份、记忆治理、授权和审计。
- 研究或测试通过不代表获得生产部署授权。
- 优先复用成熟协议和组件，不为追求项目数量而引入重复服务。

## 1. 数字生命、虚拟角色与 AI 伴侣

重点：角色表现、Live2D/VRM/3D、实时语音、表情动作、情绪表达和多模态交互。

| 项目 | 官方仓库/入口 | 研究重点 |
|---|---|---|
| AIRI | https://github.com/moeru-ai/airi | 数字生命、实时多模态、Live2D/VRM |
| Open-LLM-VTuber | https://github.com/Open-LLM-VTuber/Open-LLM-VTuber | Live2D、语音交互、打断 |
| AI-Vtuber | https://github.com/Ikaros-521/AI-Vtuber | AI虚拟主播和平台互动 |
| SillyTavern | https://github.com/SillyTavern/SillyTavern | 角色卡、世界书、角色对话体验 |
| RisuAI | https://github.com/kwaroran/RisuAI | 多模型角色对话 |
| xiaoke.ai / AIHuman | https://github.com/Voidmort/xiaokeai-aihuman | 3D数字人、虚拟形象与交互 |
| Waifu-RT3D | https://github.com/WestonGFX/waifu-rt3d | 3D角色、实时语音和动作交互 |
| VTube Studio | https://github.com/DenchiSoft/VTubeStudio | Live2D角色驱动生态与接口参考；需区分软件本体和公开接口代码 |
| Inochi2D | https://github.com/Inochi2D/inochi2d | 开源2D角色动画运行时 |
| VRM Specification | https://github.com/vrm-c/vrm-specification | 3D角色格式与生态标准 |
| Three.js | https://github.com/mrdoob/three.js | Web 3D渲染 |
| Babylon.js | https://github.com/BabylonJS/Babylon.js | Web 3D引擎和交互 |

## 2. 个人 AI 助手、常驻 Agent

重点：常驻运行、长期记忆、主动任务、多渠道、技能系统、工具执行和安全边界。

| 项目 | 官方仓库/入口 | 研究重点 |
|---|---|---|
| Nestor | https://github.com/nestor-home/nestor | 家庭助手、多终端、记忆和任务；需关注 Preview 成熟度 |
| OpenClaw | https://github.com/openclaw/openclaw | 常驻个人助手、多渠道和工具生态 |
| Hermes Agent | https://github.com/NousResearch/hermes-agent | 持久记忆、技能积累、定时任务 |
| nanobot | https://github.com/HKUDS/nanobot | 轻量个人 Agent |
| ZeroClaw | https://github.com/zeroclaw-labs/zeroclaw | Rust、轻量和自托管 Agent |
| IronClaw | https://github.com/nearai/ironclaw | 工具隔离、凭据和安全执行 |
| Agent Zero | https://github.com/agent0ai/agent-zero | 自主任务和工具环境 |
| Khoj | https://github.com/khoj-ai/khoj | 个人知识库、研究和自动化 |
| Leon | https://github.com/leon-ai/leon | 私有数字助手和技能扩展 |
| Open Interpreter | https://github.com/OpenInterpreter/open-interpreter | 自然语言控制计算机 |
| MIRA | https://github.com/Vexillon-ai/MIRA | 个人 AI 助手、多渠道和主动交互 |
| PersonalClaw | https://github.com/PersonalClaw/PersonalClaw | 个人 Agent、记忆与技能系统 |
| Sentient | https://github.com/existence-master/sentient | 本地个人助手、语音和主动能力 |
| LightClaw | https://github.com/orcakit/lightclaw | 个人 Agent、记忆和模型路由 |
| OpenAgent | https://github.com/the-open-agent/openagent | Agent、知识检索和工具执行 |
| OpenHands | https://github.com/All-Hands-AI/OpenHands | 软件开发 Agent 和执行环境 |

## 3. Agent 编排、规划与任务执行

重点：状态机、长任务、可恢复执行、多 Agent 协作、结构化工具调用。

| 项目 | 官方仓库/入口 | 研究重点 |
|---|---|---|
| LangGraph | https://github.com/langchain-ai/langgraph | 有状态 Agent、持久化和恢复 |
| LangChain | https://github.com/langchain-ai/langchain | 模型与工具生态 |
| LlamaIndex | https://github.com/run-llama/llama_index | 数据接入、检索和 Agent |
| CrewAI | https://github.com/crewAIInc/crewAI | 多 Agent 角色协作 |
| AutoGen | https://github.com/microsoft/autogen | 多 Agent 对话和协作 |
| Semantic Kernel | https://github.com/microsoft/semantic-kernel | Agent、插件和编排 |
| PydanticAI | https://github.com/pydantic/pydantic-ai | 类型安全 Agent 开发 |
| Haystack | https://github.com/deepset-ai/haystack | RAG 与 Agent 流水线 |
| Dify | https://github.com/langgenius/dify | AI 应用与工作流 |
| Flowise | https://github.com/FlowiseAI/Flowise | 可视化流程编排 |
| Langflow | https://github.com/langflow-ai/langflow | 可视化 AI 工作流 |
| n8n | https://github.com/n8n-io/n8n | 事件触发和自动化 |
| Rasa | https://github.com/RasaHQ/rasa | 对话状态和意图管理 |
| SuperAGI | https://github.com/TransformerOptimus/SuperAGI | 自主 Agent、工具与任务管理；需核对当前维护活跃度 |

## 4. 长期记忆、知识图谱与 RAG

重点：记忆形成、更新、冲突、时间关系、检索、删除和可追溯性。

| 项目 | 官方仓库/入口 | 研究重点 |
|---|---|---|
| Letta / MemGPT | https://github.com/letta-ai/letta | 有状态 Agent 和长期记忆 |
| Mem0 | https://github.com/mem0ai/mem0 | 记忆提取、更新和检索 |
| Zep | https://github.com/getzep/zep | 对话记忆和上下文 |
| Graphiti | https://github.com/getzep/graphiti | 时序知识图谱和关系记忆 |
| Cognee | https://github.com/topoteretes/cognee | 知识图谱和 AI 记忆 |
| LightRAG | https://github.com/HKUDS/LightRAG | 图增强检索 |
| RAGFlow | https://github.com/infiniflow/ragflow | 文档理解和 RAG |
| HippoRAG | https://github.com/OSU-NLP-Group/HippoRAG | 联想式知识检索 |
| Supermemory | https://github.com/supermemoryai/supermemory | 个人知识与长期记忆检索 |
| Chroma | https://github.com/chroma-core/chroma | 向量数据库 |
| Qdrant | https://github.com/qdrant/qdrant | 向量检索数据库 |
| Milvus | https://github.com/milvus-io/milvus | 大规模向量数据库 |

## 5. 语音助手、ASR、TTS 与实时音频

重点：唤醒词、VAD、ASR、TTS、全双工、低延迟、打断和终端协议。

| 项目 | 官方仓库/入口 | 研究重点 |
|---|---|---|
| OpenVoiceOS | https://github.com/OpenVoiceOS | 开源语音助手生态 |
| Willow | https://github.com/Willow-Voice | 私有语音助手和硬件终端；核对官方组织仓库 |
| Wyoming | https://github.com/rhasspy/wyoming | 语音服务通信协议 |
| Wyoming Satellite | https://github.com/rhasspy/wyoming-satellite | 远程语音终端 |
| Rhasspy | https://github.com/rhasspy/rhasspy | 离线语音助手架构；原仓库归档状态需核验 |
| Piper | https://github.com/rhasspy/piper | 本地语音合成；维护归属/后续分支需核验 |
| whisper.cpp | https://github.com/ggml-org/whisper.cpp | 本地语音识别 |
| faster-whisper | https://github.com/SYSTRAN/faster-whisper | 高效语音识别 |
| sherpa-onnx | https://github.com/k2-fsa/sherpa-onnx | 离线 ASR/TTS/唤醒词 |
| Vosk | https://github.com/alphacep/vosk-api | 离线语音识别 |
| Kokoro | https://github.com/hexgrad/kokoro | 轻量语音合成模型 |
| CosyVoice | https://github.com/FunAudioLLM/CosyVoice | 多语言语音生成 |
| F5-TTS | https://github.com/SWivid/F5-TTS | 语音合成和音色建模 |
| Fish Speech | https://github.com/fishaudio/fish-speech | 表现力语音合成 |
| LiveKit Agents | https://github.com/livekit/agents | 实时语音/视频 Agent |
| Pipecat | https://github.com/pipecat-ai/pipecat | 实时音频/视频 Agent 流水线 |
| Ultravox | https://github.com/fixie-ai/ultravox | 实时语音对话模型 |
| Moshi | https://github.com/kyutai-labs/moshi | 实时双向语音交互 |

## 6. 智能家居、家庭中枢与设备接入

重点：设备抽象、状态事件、自动化、MQTT、Matter、Zigbee、权限和本地执行。

| 项目 | 官方仓库/入口 | 研究重点 |
|---|---|---|
| Home Assistant | https://github.com/home-assistant/core | 智能家居核心平台 |
| openHAB | https://github.com/openhab/openhab-core | 跨品牌自动化 |
| Domoticz | https://github.com/domoticz/domoticz | 设备和传感器管理 |
| Gladys Assistant | https://github.com/GladysAssistant/Gladys | 自托管家庭助手 |
| Node-RED | https://github.com/node-red/node-red | 事件驱动和流程编排 |
| ESPHome | https://github.com/esphome/esphome | ESP32/ESP8266 设备接入 |
| Tasmota | https://github.com/arendst/Tasmota | 智能设备固件 |
| Zigbee2MQTT | https://github.com/Koenkk/zigbee2mqtt | Zigbee 设备接入 |
| Z-Wave JS | https://github.com/zwave-js/zwave-js | Z-Wave 设备接入 |
| Matter / connectedhomeip | https://github.com/project-chip/connectedhomeip | Matter 标准实现 |
| Eclipse Mosquitto | https://github.com/eclipse-mosquitto/mosquitto | MQTT 消息中间件 |
| Home Assistant MCP | https://github.com/homeassistant-ai/ha-mcp | MCP 与 Home Assistant 集成 |

## 7. 机器人、具身智能与现实世界行动

重点：机器人中间件、感知、导航、动作规划、仿真和本地安全闭环。

| 项目 | 官方仓库/入口 | 研究重点 |
|---|---|---|
| ROS 2 | https://github.com/ros2/ros2 | 机器人基础软件平台 |
| LeRobot | https://github.com/huggingface/lerobot | 低成本机器人学习和控制 |
| OpenVLA | https://github.com/openvla/openvla | 视觉-语言-动作模型 |
| MoveIt 2 | https://github.com/moveit/moveit2 | 机械臂运动规划 |
| Navigation2 | https://github.com/ros-navigation/navigation2 | 自主导航 |
| Isaac ROS | https://github.com/NVIDIA-ISAAC-ROS | GPU 加速机器人感知 |
| Gazebo | https://github.com/gazebosim | 机器人仿真 |
| InMoov | https://github.com/inmoov | 开源人形机器人 |
| Reachy 2 | https://github.com/pollen-robotics/reachy2 | 开源服务机器人 |
| InMoov ROS 2 | https://github.com/aalonsopuig/Inmoov_ROS2 | 人形机器人与 ROS 2 集成参考 |
| ROSpider | https://github.com/Hiwonder/ROSpider | ROS 2 六足机器人、导航与视觉 |
| ROBOTIS OP3 | https://github.com/ROBOTIS-GIT/ROBOTIS-OP3 | 开源人形机器人硬件与控制参考 |
| OpenBot | https://github.com/ob-f/OpenBot | 手机驱动低成本机器人 |

## 8. 视觉感知、环境理解与多模态

重点：图像处理、目标检测、人体/手势、摄像头分析、深度估计和本地视觉。

| 项目 | 官方仓库/入口 | 研究重点 |
|---|---|---|
| OpenCV | https://github.com/opencv/opencv | 图像处理和计算机视觉 |
| Ultralytics | https://github.com/ultralytics/ultralytics | 目标检测、分割和姿态 |
| MediaPipe | https://github.com/google-ai-edge/mediapipe | 人脸、手势和人体追踪 |
| InsightFace | https://github.com/deepinsight/insightface | 人脸分析；需审查隐私和用途边界 |
| ComfyUI | https://github.com/comfyanonymous/ComfyUI | 图像生成工作流 |
| Frigate | https://github.com/blakeblackshear/frigate | 本地摄像头 AI 检测 |
| Depth Anything | https://github.com/DepthAnything | 单目深度估计 |

## 9. 聊天终端、多模型平台与本地推理

重点：终端交互、管理 UI、多模型适配、本地模型运行和知识库体验。

| 项目 | 官方仓库/入口 | 研究重点 |
|---|---|---|
| Open WebUI | https://github.com/open-webui/open-webui | 自托管 AI 聊天平台 |
| LobeChat | https://github.com/lobehub/lobehub | 多模型聊天和插件 |
| LibreChat | https://github.com/danny-avila/LibreChat | 多模型聊天和工具 |
| AnythingLLM | https://github.com/Mintplex-Labs/anything-llm | RAG、Agent 和文档知识库 |
| Big-AGI | https://github.com/enricoros/big-AGI | 多模型 AI 工作台 |
| NextChat | https://github.com/ChatGPTNextWeb/NextChat | 轻量聊天终端 |
| Jan | https://github.com/janhq/jan | 本地 AI 桌面应用 |
| llama.cpp | https://github.com/ggml-org/llama.cpp | 本地大模型推理 |
| Ollama | https://github.com/ollama/ollama | 本地模型运行 |
| vLLM | https://github.com/vllm-project/vllm | 高吞吐模型推理 |
| LiteLLM | https://github.com/BerriAI/litellm | 多模型供应商统一接口、任务路由、预算与故障策略 |\n| Promptfoo | https://github.com/promptfoo/promptfoo | 多模型评测、断言、CI 回归与安全测试 |\n| Langfuse | https://github.com/langfuse/langfuse | LLM Trace、数据集实验、评测器和评分工作流 |

## 10. 协议、工具互操作与基础设施

重点：工具标准、Agent互操作、可靠任务、事件总线、实时通信和搜索。

| 项目/标准 | 官方仓库/入口 | 研究重点 |
|---|---|---|
| Model Context Protocol | https://github.com/modelcontextprotocol | AI 工具和上下文接入协议 |
| Agent2Agent | https://github.com/a2aproject/A2A | Agent 间协作通信 |
| OpenAPI Specification | https://github.com/OAI/OpenAPI-Specification | HTTP API 描述标准 |
| WebRTC | https://github.com/w3c/webrtc-pc | 实时音视频标准 |
| NATS | https://github.com/nats-io/nats-server | 事件消息系统 |
| Temporal | https://github.com/temporalio/temporal | 长任务可靠执行和恢复 |
| Redis | https://github.com/redis/redis | 缓存、队列和状态存储 |
| SearXNG | https://github.com/searxng/searxng | 自托管搜索引擎 |

## 11. 项目发现目录

以下目录可用于持续发现候选项目；目录中的项目也必须逐个核验。

- Awesome Personal AI Assistants: https://github.com/elyase/awesome-personal-ai-assistants
- Awesome Personal Agents: https://github.com/upgundecha/awesome-personal-agents
- Awesome AI VTubers: https://github.com/proj-airi/awesome-ai-vtubers

## 12. 初始研究优先级

### P0：先研究架构和关键实现
AIRI、Nestor、OpenClaw、Hermes Agent、Letta、Mem0、Graphiti、Open-LLM-VTuber、Pipecat、Home Assistant、LangGraph、IronClaw。

### P1：围绕近期能力建设研究
OpenVoiceOS、Wyoming、sherpa-onnx、PydanticAI、Cognee、LightRAG、ESPHome、Node-RED、Frigate、Open WebUI、LiteLLM、Temporal。

### P2：中长期储备
ROS 2、LeRobot、OpenVLA、MoveIt 2、Gazebo、Reachy 2、VRM、Inochi2D、MediaPipe、Depth Anything。

优先级是研究顺序，不是采用排名，也不意味着已完成验证。

## 13. 逐项目研究档案模板

每个项目研究后补齐：

- 项目名称、官方仓库和官方文档：
- 研究日期、默认分支、核对 commit/tag/release：
- 许可证及依赖许可证：
- 最近提交/发布、维护活跃度、维护者：
- 项目定位、成熟度、部署方式和资源需求：
- 重点源码模块、数据模型、API/协议：
- 与桂芬儿现有实现的差异：
- 可借鉴设计、可复用代码和适配成本：
- 隔离验证环境、步骤、测试结果：
- 安全、隐私、供应链和许可证风险：
- 最终结论：直接借鉴 / 独立复用 / 适配接入 / 暂缓观察 / 不予采用：
- 对应桂芬儿模块、后续任务和复核条件：

## 14. 长期维护规则

1. 新问题优先检索本索引和相关成熟开源项目，再决定自行开发。
2. 新增项目必须有官方仓库链接、分类、研究价值和来源核验状态。
3. 研究记录必须固定到具体 commit/tag/release，避免“项目名相同但代码已变化”。
4. 许可证必须在复制代码、引入依赖或分发前核验；不能只看仓库是否公开。
5. 关键依赖要检查维护活跃度、漏洞、安全公告、构建链和供应链风险。
6. 对项目的功能描述与采用结论必须有源码、文档或测试证据。
7. 不允许因为某项目热门就引入重复的数据库、Agent运行时或常驻服务。
8. 所有生产集成仍须遵循桂芬儿既有授权、备份、测试和回滚要求。

**长期目标：站在成熟开源社区的肩膀上成长，把时间花在桂芬儿独有的身份、记忆、认知和体验上，而不是重复实现社区已经解决得很好的基础能力。**

## 15. 阶段 0：项目索引建立记录（2026-12-22）

### 15.1 本阶段交付范围

- 将前期收集的候选项目统一归入本索引，按技术领域分类，保留官方仓库入口和研究重点。
- 补入此前清单中遗漏的数字生命、个人 Agent、长期记忆和机器人候选：xiaoke.ai / AIHuman、Waifu-RT3D、VTube Studio、MIRA、PersonalClaw、Sentient、LightClaw、OpenAgent、SuperAGI、Supermemory、InMoov ROS 2、ROSpider、ROBOTIS OP3。
- 保留项目发现目录，作为后续持续扩展的入口。
- 为每个项目保留逐项研究档案字段；本索引不把候选收录等同于采用。

### 15.2 仓库入口抽查结果

已通过 GitHub 仓库元数据接口确认以下重点仓库可访问，记录其默认分支和归档状态作为阶段 0 的基础证据：

| 仓库 | 抽查结果 | 默认分支 / 状态 |
|---|---|---|
| moeru-ai/airi | 存在 | main / 未归档 |
| nestor-home/nestor | 存在 | main / 未归档；项目自身 Preview 成熟度另行评估 |
| openclaw/openclaw | 存在 | main / 未归档 |
| NousResearch/hermes-agent | 存在 | main / 未归档 |
| HKUDS/nanobot | 存在 | main / 未归档 |
| zeroclaw-labs/zeroclaw | 存在 | master / 未归档 |
| nearai/ironclaw | 存在 | main / 未归档 |
| agent0ai/agent-zero | 存在 | main / 未归档 |
| khoj-ai/khoj | 存在 | master / 未归档 |
| letta-ai/letta | 存在 | main / 未归档 |
| mem0ai/mem0 | 存在 | main / 未归档 |
| getzep/graphiti | 存在 | main / 未归档 |
| Open-LLM-VTuber/Open-LLM-VTuber | 存在 | main / 未归档 |
| pipecat-ai/pipecat | 存在 | main / 未归档 |
| home-assistant/core | 存在 | dev / 未归档 |
| langchain-ai/langgraph | 存在 | main / 未归档 |
| pydantic/pydantic-ai | 存在 | main / 未归档 |
| OpenVoiceOS/OpenVoiceOS | 存在 | main / 未归档 |
| rhasspy/piper | 存在 | master / 已归档 |
| huggingface/lerobot | 存在 | main / 未归档 |
| WestonGFX/waifu-rt3d | 存在 | master / 未归档 |
| Vexillon-ai/MIRA | 存在 | main / 未归档 |
| PersonalClaw/PersonalClaw | 存在 | main / 未归档 |
| existence-master/sentient | 存在 | main / 未归档 |
| orcakit/lightclaw | 存在 | main / 未归档 |
| supermemoryai/supermemory | 存在 | main / 未归档 |
| DenchiSoft/VTubeStudio | 存在 | master / 未归档 |
| aalonsopuig/Inmoov_ROS2 | 存在 | main / 未归档 |
| Hiwonder/ROSpider | 存在 | Jetson_Nano_ROS2 / 未归档 |
| Voidmort/xiaokeai-aihuman | 存在 | main / 未归档 |
| the-open-agent/openagent | 存在 | main / 未归档 |
| TransformerOptimus/SuperAGI | 存在 | main / 未归档 |
| ROBOTIS-GIT/ROBOTIS-OP3 | 存在 | master / 未归档 |

**注意：** 仓库元数据存在性抽查不等于 README、代码、许可证、依赖、最近提交、发布记录或安全公告已完成审查。Piper 当前仓库已归档，保留为历史技术参考，不作为默认新部署建议。Willow 的官方仓库入口在本阶段未能确认，因此不把组织主页误记为已核验项目；后续找到明确官方仓库再登记。

### 15.3 阶段 0 验收边界

- [x] 建立统一项目索引文件和分类目录。
- [x] 将此前候选清单纳入分类项目池，并补齐遗漏候选。
- [x] 建立项目研究优先级和逐项研究档案模板。
- [x] 对核心及补充候选执行 GitHub 仓库入口抽查，并标记已归档项目。
- [ ] 全量项目的许可证、维护活跃度、最近发布和安全状态逐一核验（转入逐项目深度研究）。
- [ ] 逐项目阅读源码、隔离运行、性能与安全测试（转入后续研究阶段）。

**阶段 0 结论：项目索引基线已建立，可进入逐项目深度研究；不宣称候选池中的所有项目已完成技术审计或可用于生产。**

## 16. AIRI 深度研究记录（2026-12-22）

- **研究报告：** [AIRI 深度研究报告](./research/airi-deep-research.md)
- **研究对象：** `moeru-ai/airi`，基线 commit `15ccd04a7ffe50ff94c28d12e35b44c65c3453c4`，Release `v0.16.2`。
- **结论：** 高价值架构参考；选择性吸收设计；暂不将 AIRI 作为桂芬儿运行时依赖。
- **重点借鉴：** Agent Turn/Round/Tool Receipt 状态建模、统一语音生命周期、角色身份与渲染器分离、插件权限声明与授权分离。
- **明确不照搬：** AIRI 当前客户端 IndexedDB 权威记忆路线；桂芬儿继续由 Core 持有唯一权威记忆。
- **重要观察：** Memory Alaya 仍为 WIP；`memory-pgvector` 当前入口尚未体现完整向量记忆实现；插件平台文档标记 Active design，语音插件没有通用资源配额。
- **研究边界：** 本轮完成源码与架构阅读，未本地构建、未运行全量测试、未进行安全渗透或性能认证。
- **后续：** 将四项可借鉴设计整理为桂芬儿内部设计提案；后续研究 OpenClaw / Hermes Agent 时，继续沿用同一审查模板。

## 17. P5：模型路由与持续评测专项研究（2026-12-23）

### 17.1 研究对象与仓库状态

| 项目 | 核对基线 | 许可证 | 维护状态 | 结论 |
|---|---|---|---|---|
| LiteLLM | `BerriAI/litellm`，默认分支 main；仓库 API 显示未归档，2026-12-23 有更新 | 主仓库 LICENSE 声明非 enterprise 路径为 MIT；enterprise 目录按独立许可证 | 活跃；必须逐目录检查 enterprise 边界 | 借鉴 Router 的候选过滤、模型组、策略选择、失败分类、单一重试控制器和路由事件；不引入 Python Proxy、PostgreSQL/Redis 或完整网关 |
| Promptfoo | `promptfoo/promptfoo`，默认分支 main；未归档，2026-12-23 有更新 | MIT | 活跃；GitHub 官方仓库说明其开源并持续维护 | 借鉴多 Provider 对比、assertions、CI/CD 输出与 red-team 用例；Core 先保留自有 Node 测试/JSON 数据集，不增加 CLI 依赖 |
| Langfuse | `langfuse/langfuse` 与 `langfuse/langfuse-js`，默认分支 main；未归档，2026-12-23 有更新 | Langfuse 主仓库 GitHub API 根级许可证为 NOASSERTION；仓库 LICENSE 对 ee 外范围声明 MIT Expat，ee 路径独立许可；JS SDK 仓库为 MIT | 活跃；必须检查目录许可边界 | 只借鉴 JS SDK Experiment / RunnerContext 的任务编排、实验身份和评测概念；不引入外部遥测平台，不把私有对话/记忆发送到第三方 |

> 仓库元数据更新时间与项目代码更新时间只作为维护活跃度线索；没有对所有依赖执行完整安全审计，也没有本地构建或运行三个项目的全量测试。

### 17.2 重点设计结论

**LiteLLM Router**
- 路由先做候选解析和过滤，再应用 strategy 选择部署；模型组和 deployment 分离。
- failure kind、HTTP status、Retry-After 决定重试与 fallback；Router 是唯一重试循环，避免 SDK 和上层重复重试。
- fallback 与同组重试是不同语义；路由事件记录源、目标、顺序和层级。
- Core 采用其策略边界，不照搬 Python 运行时、Proxy、Redis/数据库服务或虚拟 Key 体系。

**Promptfoo**
- 测试数据、Provider、Prompt 和 assertions 可以配置化，支持 JSON/HTML/JUnit 报告与 CI。
- 本地运行默认直接连接模型供应商，必须显式控制 API Key 和费用。
- Core 当前 100 条能力基线是人工评分协议，不是自动 golden-answer；先用纯 Mock 的确定性路由测试守住策略，再另行授权真实模型评测。

**Langfuse**
- 数据集、实验条件、评测器、评分和 Trace 是不同对象；离线实验用于部署前比较，线上评分用于发现新失败样例。
- 主仓库采用 open-core：MIT Expat 范围与 ee 独立许可范围必须分开核验。
- Core 采用这些概念，不引入额外 PostgreSQL/ClickHouse/Redis 及后台服务，避免形成第二套数据权威或把隐私数据外发。

### 17.3 桂芬儿 P5 适配原则

- Core 自己做确定性任务分类、能力筛选、预算门控和路由决策；LLM 不决定自身权限或费用边界。
- 自动路由默认关闭，必须由 LAN 管理员显式启用。
- 当前只在价格已核验的 DeepSeek Flash/Pro 之间尝试任务复杂度路由。
- DeepSeek Flash 与 Pro 的官方模型说明均确认支持 Tool Calls，因此 Core 函数工具可在二者间按任务复杂度路由；原生联网因模型能力绑定仍保持管理员选择，其他未核价供应商不参与自动路由。不确定结果不跨 Provider 重发。
- 路由审计只记录策略版本、任务类型、复杂度、Provider/Model、选择原因和 attempt，不保存 Prompt 或记忆正文。
- 真实模型评测必须有明确费用预算和单独授权；CI 只运行 Mock/确定性测试，不产生真实模型费用。

### 17.4 官方研究入口

- LiteLLM Router concepts: https://docs.litellm.ai/docs/router/learn/concepts
- LiteLLM reliability: https://docs.litellm.ai/docs/router/learn/reliability
- LiteLLM strategies: https://docs.litellm.ai/docs/router/learn/strategies
- Promptfoo repository: https://github.com/promptfoo/promptfoo
- Promptfoo CI/CD: https://www.promptfoo.dev/docs/integrations/ci-cd/
- Langfuse evaluation overview: https://langfuse.com/docs/evaluation/overview
- Langfuse experiments: https://langfuse.com/docs/evaluation/get-started/evaluate-experiments


### 17.5 P5.3 源码与测试级复核（2026-12-23）

本轮不止阅读项目文档，进一步核对了以下上游实现与测试：

**Promptfoo（MIT）**
- `src/evaluator/engine.ts`：评测任务编排与 Provider 执行边界。
- `src/evaluator/resultProcessing.ts`：结果投影/处理边界。
- `test/evaluator/execution.test.ts`：执行流程回归测试。
- 采用：数据集、执行器、评分器分离；有界执行；逐题结果与运行级报告分开。
- 不采用：Promptfoo CLI/Provider 插件运行时、托管服务或额外依赖。

**Langfuse JS SDK（MIT）**
- `packages/client/src/experiment/ExperimentManager.ts`：Experiment 任务与逐条执行。
- `packages/client/src/experiment/RunnerContext.ts`：实验上下文与元数据关联。
- `tests/unit/ExperimentManager.test.ts`：实验标识、并发与执行行为测试。
- 采用：稳定 run/experiment identity、task callback 与 evaluator 分离、逐项失败隔离、有界并发。
- 不采用：Langfuse 服务端、外部 Trace 存储、EE 目录代码或第三方遥测。

**映射到 Core P5.3（PR #271，已合并）**
- 提供 callback-driven evaluation runner，默认并发 1、上限 4；逐题失败隔离，不自动重试，保持 100 题顺序。
- 运行计划固定 Core commit、数据集版本/SHA-256、Provider/Model/设置、Prompt Policy、路由模式与工具 Mock 状态。
- 执行回执与人工评分分离；四维 0–4 整数评分；完成前校验全部 case ID/category、类别分数和 hard-fail 计数。
- 同一数据集 SHA-256 才能比较版本；输出类别/总体分数、hard-fail、可比较成本与延迟差值。
- 计划和响应工件必须放在仓库外的受限目录；run record 仅保留工件引用和汇总，不嵌入 Prompt/答案正文。
- CI 只使用 fake executor；当前没有内置的真实 Provider 执行适配器，也没有运行真实 100 题基线。P5.4 自动反馈/回归门禁必须等待真实人工复核数据。

源码审查边界：已阅读上述列出的源码和测试文件，核对 GitHub 仓库许可证元数据；未在本地构建或运行 Promptfoo/Langfuse 全量测试，未进行安全渗透或性能认证，也未复制其代码。

## 18. Growth Memory 与自主学习专项研究（2026-12-27）

- 专项报告：[Growth Memory 与自主学习参考项目专项研究](docs/research/growth-learning-reference-review-2026-12-27.md)。
- 新增/核验候选：MemoryPalace、Kin Mind、Persisto Mate、Synthetic Heart、Morrow；Animon 暂无法唯一确认身份。
- 横向参考：Hermes Agent 的程序性 Skills 与写入审批、Letta 的 Git-backed memory/dreaming、Graphiti 的双时态来源图。
- 初步判断：MemoryPalace 最适合借鉴来源与事件治理；Kin Mind 最适合借鉴预测—结果核验和自我行为评估；Hermes Agent 最适合借鉴可复用程序性经验与审核门。
- 采用边界：优先借鉴设计，不引入新的记忆权威；Synthetic Heart 的附加许可需专项审查，Kin Mind 为 AGPL-3.0，Persisto Mate 明确是无权限/无沙箱的个人研究 fork；Morrow 仍属早期项目。
- 桂芬儿下一阶段：从用户逐项验收的完整任务计划采集正向证据，再补结果随访、事前预测、反例保留和 lesson 复用验证；不得把计划完成夸大为现实目标达成。
