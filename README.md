# 鉴实 · AI 辅助开发的业务验收与回归测试工具

把写完的功能变成可以重复检查的业务预期。开发者核对规则，鉴实在本机执行、展示预期与实际差异，修复后按原方案复测。AI 可选用，结论依照实际观察和明确的判定规则给出。

2026-12-23，基于 `main@d801ef3` 的本地开发版本。默认验证核心已迁至 TypeScript，原仓颉实现保留作对照。产品仍处于开发预览阶段。页面检查支持构建产物、本机网站、页面录制、本地方案复用和业务预期转换。此前的迁移见[工作台改造记录](docs/PRODUCTIZATION.md)，各次验证范围见[证据索引](docs/evidence/README.md)。

## 启动

在 Windows x64 上安装 Node.js 24.x，在项目根目录打开 PowerShell 并运行以下命令。

```powershell
npm ci --ignore-scripts
npm run start:oneclick
```

需要 Node.js 24.x。也可双击根目录 `Start-JianShi.cmd`；入口核对依赖、重新构建后启动；原 `Start-CangJie.cmd` 保留兼容。已构建的开发目录可用 `npm start`。默认地址为 **http://127.0.0.1:4317**，以控制台实际显示为准；运行期间保留控制台，Ctrl+C 停止后台。

启动配置见 [main-version.json](main-version.json)。`main-2026-10-14` 是配置标识。API Key 仅在本机“设置”页输入，主动勾选记住后才存入 Windows 凭据管理器。默认启动不需要仓颉 SDK。页面检查另需 Microsoft Edge，目标负载另需 k6，详见[快速开始](docs/QUICK_START.md)。

## 三个工作区

| 工作区 | 下一步 |
| --- | --- |
| 项目概览 | 导入源码，查看支持条件或创建独立练习副本。 |
| 业务检查 | 可录制页面操作、人工指定预期，按项目保存方案。接口检查则先确认业务预期，再准备环境与方案。 |
| 结果与复测 | 先定位失败项，核对实际观察、预期与证据。可下载修复材料、生成团队摘要或按原方案复测。 |

**首次体验**　创建购物车练习副本 → 导入源码 → 检查页面交互 → 载入购物车练习 → 核对后运行。无需模型、账号或后端服务。[查看练习步骤](docs/QUICK_START.md#离线购物车练习)

**检查自己的页面**　导入项目后选“检查页面交互”，可用离线源码、项目内的静态构建产物，或已启动的本机 HTTP 测试网站。可先录制操作，也可从业务预期生成步骤和条件，核对每个目标后填入方案。保存方案、录制预览和正式运行分别操作。[选择接入方式](docs/QUICK_START.md#检查自己的页面)

**从中文预期生成多角色方案**　在工作台登记可信的 Django REST 与 SQLite 测试版本，支持切换和回退。可选择本项目已确认的规则，或手动填写预期，在“多角色联合验收”输入流程。默认在本机解析，也可先核对发送内容，再让模型生成业务检验 IR。本机将同一套业务步骤绑定到当前项目的表单、接口和数据库列。执行前可保存方案和 IR，复测无需再调用模型。[接入和示例](docs/language-workflow.md) · [IR 与编译流程](docs/business-ir.md) · [跨项目验证](docs/evidence/business-ir-2026-12-18.md)

例如，两人分别创建了同名数据。写下“每个人的个人列表应有且仅有自己创建的全部记录”，工作台会列出每个账号应看到的记录、不能看到的记录和总数。运行时按创建回执里的编号区分同名数据。[试用三账号示例](docs/language-workflow.md#用一句话检查账号隔离) · [性能与验收结果](docs/evidence/isolation-2026-12-23.md)

**验证预设多角色流程**　导入指定版本的 Gitea 或三个兼容样例，选择“多角色联合验收”。在独立测试实例中按回执编号核对页面、REST 与 SQLite，分别验证立即、限时或刷新后一致。[准备及操作](docs/QUICK_START.md#多角色联合验收) · [验证记录](docs/evidence/joint-2026-12-15.md)

**离线试一次跨角色审批**　导入 `samples/materials`，打开“多角色联合验收”，填入批准或驳回示例，核对方案后运行。页面、接口和 SQLite 会分别检查原申请编号、所有者、数量、审批状态与库存。详见[领料接入和页面约定](docs/express-inventory.md)。

**修复后怎么复测**　保留原记录，更新被测代码，核对来源变化和未变的方案，再授权复测。结果可导出 Markdown 和 JSON。需要编程助手读取结果或按原方案执行一次时，见[CLI、MCP、Skill 与本机 CI](docs/locked-retest.md)。

**从业务预期开始**　在页面交互检查里点“从业务预期生成”，可直接输入“点击‘加入购物车’后，购物车数量应增加 1 件”，也可读取已保存的业务说明或已确认且来源有效的项目规则。在本机按有限句式转换，生成时不访问目标站点、不调用模型。无法完整转换的句子会标明原因。[查看写法与复测限制](docs/WORKFLOW_V12.md#从业务预期生成页面方案)

接口工作流保留 01—11 编号及历史链接。06—08 合并展示在 05，12 是用户主动启用的复测分支。准备测试副本、向模型发送内容、执行检查和复测分别确认。

分析可预览全文，也可先发送索引、再按授权读取片段。接口检查主要支持已核对的 Node.js 24、Express 5、HTTP JSON 和 SQLite 项目。动态规则编译目前限于已审查的工单关闭语义。页面检查独立验证本轮可见行为，无法据此判断数据库写入或线上容量。详见[操作流程](docs/WORKFLOW_V12.md)。

## 文档入口

| 目的 | 入口 |
| --- | --- |
| 安装、启动、模型设置和数据目录 | [快速开始](docs/QUICK_START.md) |
| 各步骤操作、阻断处理和保存边界 | [当前流程](docs/WORKFLOW_V12.md) |
| 按界面执行并记录正式人工验收 | [人工验收指南](docs/MAIN_MANUAL_ACCEPTANCE.md) |
| 运行三个可交互样例 | [样例说明](samples/README.md) |
| 新目录交付与演示材料 | [交付指南](docs/delivery-guide.md)、[演示提纲](docs/demo-outline.md) |
| 已确认需求与核心机制 | [需求稿](docs/业务与容量验证系统需求与设计讨论稿.md)、[候选契约](docs/superpowers/specs/2026-10-11-candidate-template-lifecycle.md)、[源码分析设计](docs/superpowers/specs/2026-10-14-code-grounded-business-discovery.md) |
| 架构目标和未关闭实施要求 | [架构设计](docs/superpowers/specs/2026-10-14-extensible-verification-architecture.md)、[首版计划](docs/superpowers/plans/2026-10-11-website-verification.md)、[源码分析计划](docs/superpowers/plans/2026-10-14-code-grounded-business-discovery.md)、[v1.2计划](docs/superpowers/plans/2026-10-15-workflow-v12.md) |
| 证据口径与历史记录 | [文档约定](docs/DOCUMENTATION_RULES.md)、[证据索引](docs/evidence/README.md) |

## 本机开发回归

在 Windows 源码根目录使用 Node.js 24。安装项目依赖后，`npm run test:smoke` 构建契约和宿主，检查中文解析、澄清、库存与修复材料。完整回归推荐 `npm run test:isolated`，可追加 `-- --node-only` 或 `-- --ui-only`。需要 Git、Edge、项目本地 k6 和已有的 `.local-tools/npm-cache` 离线依赖。独立副本包含当前受测目录中未忽略的新文件，保留在 `output/ui-refresh/suite-*`，日志与 `snapshot.json` 均在其中。原 `npm test` 会在当前目录重新生成部分旧记录。

## 已有验证与开放事项

2026-12-23 的[修复复测与模型抽检](docs/evidence/versions-2026-12-23.md)记录 linkding 原版、修复测试副本、回退版本的 57/58 → 58/58 → 57/58，Gitea 只授权一次的复测，领料审批的三端同错反例，以及 10 次在线合成文案请求的有效与失败样本。开发检查使用测试身份，真实用户与正式双审核仍待验证。

2026-12-15 用 [linkding 的三个真实业务对象](docs/evidence/natural-2026-12-15.md)验证中文联验。16 份原文生成 13 组首验与原方案复测，另 3 份因歧义、冲突或条件分支在预览时拦截。共享页保持打开时，原文要求的 3 秒内自动同步两轮均为 57/58，主动刷新后两轮均为 58/58。分组隔离、同名标签改名及重启后回读符合预期。普通账号与单表流程的接入边界见[中文联验说明](docs/language-workflow.md)。

2026-12-15 在 Windows x64 使用真实 Gitea 1.26.4、四个合成账号和独立 SQLite。收货地址工单改名并关闭后，立即读取和 3 秒内自动同步两种要求的首验、复测均为 59/63，主动刷新后两轮均为 63/63。差异出现在保留的详情页、两个状态列表与计数。未修改 Gitea，3 秒为本次选取的业务标准。另验证 18 组受控样例和 8 次时间对照。该阶段开发回归 Node 733/733、Edge 96/96，详见[多角色联合验收记录](docs/evidence/joint-2026-12-15.md)。

2026-12-14 在 Windows x64 使用 TypeScript 核心完成本机开发检查。构建通过，端口修正后 Node 643/643、Edge 91/91 通过。使用合成业务数据、测试审核身份和确定性模型替身。首次全量失败、修复前后的证据及适用范围见[页面接入与录制验证](docs/evidence/browser-sources-2026-12-14.md)。

2026-10-17提交前记录：完整构建、单元92/92、相关Edge27/27、编号导航1/1、目标负载集成16/16及分析至导出重开专项通过。各组范围有重叠，不累加为总数；专项包含确定性模型和测试审核身份。完整 `npm test` 触及900秒外层上限，未取得全量通过结论。见[提交核验记录](docs/evidence/remote-push-2026-10-17.md)。

[第一阶段开发验证](docs/evidence/phase1-2026-12-14.md)与本轮范围有重叠，不能累加。真实用户试用、生产模型质量、正式业务和技术双审核、原生窗口与读屏、其他电脑兼容性、生产容量及 T10 两组对照仍需独立验证。

开发验证入口为 `npm run check`、`npm test`、`npm run verify -- workbench` 和可选的 `npm run test:parity`。`npm test` 自动收录 `tests/browser`、`tests/contracts`、`tests/integration`、`tests/unit` 目录下的 `*.test.mjs`。页面执行器专项使用 `npm run verify -- browser`，工作台端到端测试仍单独运行。部分旧测试会写入生成证据，请在独立工作副本中运行。真实 k6 测试应避开同时构建或其他高负载任务。详见[证据索引](docs/evidence/README.md)。

`npm run package` 在 `output/delivery` 中创建开发交付目录，要求已构建的 TypeScript 核心。`node scripts/package.mjs --source-only` 可生成需要另行构建核心的源码开发包。两者均未正式发布。
