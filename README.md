# 鉴实 · AI 辅助开发的业务验收与回归测试工具

把写完的功能变成可以重复检查的业务预期。开发者核对规则，鉴实在本机执行、展示预期与实际差异，修复后按原方案复测。AI 可选用，结论依照实际观察和明确的判定规则给出。

2026-12-13，基于 `main@14a2bab` 的本地开发版本。默认验证核心已迁至 TypeScript，原仓颉实现保留作对照。产品仍处于开发预览阶段。验证结果与未覆盖范围见[本次改造记录](docs/PRODUCTIZATION.md)。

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
| 业务检查 | 先保存预期，再准备环境与方案。直接打开的 HTML 页面可以单独编排离线操作。 |
| 结果与复测 | 先定位失败项，核对实际观察、预期与证据。可下载修复材料、生成团队摘要或按原方案复测。 |

**首次体验**　创建购物车练习副本 → 导入源码 → 检查页面交互 → 载入购物车练习 → 核对后运行。无需模型、账号或后端服务。[查看练习步骤](docs/QUICK_START.md#离线购物车练习)

接口工作流保留 01—11 编号及历史链接。06—08 合并展示在 05，12 是用户主动启用的复测分支。准备测试副本、向模型发送内容、执行检查和复测分别确认。

分析可预览全文，也可先发送索引、再按授权读取片段。接口检查主要支持已核对的 Node.js 24、Express 5、HTTP JSON 和 SQLite 项目。动态规则编译目前限于已审查的工单关闭语义。离线页面检查独立验证可见行为，无法据此判断数据库写入或线上容量。详见[操作流程](docs/WORKFLOW_V12.md)。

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

## 已有验证与开放事项

2026-10-17提交前记录：完整构建、单元92/92、相关Edge27/27、编号导航1/1、目标负载集成16/16及分析至导出重开专项通过。各组范围有重叠，不累加为总数；专项包含确定性模型和测试审核身份。完整 `npm test` 触及900秒外层上限，未取得全量通过结论。见[提交核验记录](docs/evidence/remote-push-2026-10-17.md)。

2026-12-13 的开发记录与上述历史成绩分开统计。真实用户试用、生产模型质量、正式业务和技术双审核、原生窗口与读屏、其他电脑兼容性、生产容量及 T10 两组对照仍需独立验证。

开发验证入口为 `npm run check`、`npm test`、`npm run verify -- workbench` 和可选的 `npm run test:parity`。部分旧测试会写入生成证据，请在独立工作副本中运行。真实 k6 测试应避开同时构建或其他高负载任务。详见[证据索引](docs/evidence/README.md)。

`npm run package` 在 `output/delivery` 中创建开发交付目录，要求已构建的 TypeScript 核心。`node scripts/package.mjs --source-only` 可生成需要另行构建核心的源码开发包。两者均未正式发布。
