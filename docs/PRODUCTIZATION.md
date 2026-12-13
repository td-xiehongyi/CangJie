# 鉴实 · 业务验收工作台改造与实测

2026-12-13，Windows x64 本机开发检查。基于 `main@14a2babd6fd2d9091c8298f62ef8e6ad9e6ae42a` 的未提交工作区。配置中的 `main-2026-10-14` 是历史配置标识。本文记录开发验证，未开展正式用户验收、线上容量认证或正式发行。

## 如何体验一次有证据的复测

从[快速开始](QUICK_START.md#离线购物车练习)进入。创建独立练习副本，导入并运行购物车页面检查。加一件商品前数量为 0，预期变为 1，示例实际变为 2。仅在练习副本中修复后，重新读取文件、核对变更并按原检查复测。这样可以分别看到两个结果，且原失败记录仍能查看。练习无需账号、模型或 k6。

## 本次改变了什么

产品优先服务使用 AI 编程工具的个人开发者。核心操作是写清预期、在受控环境验证、按证据修复、复用同一方案。可分享的团队摘要只包含必要结论，实际修复材料则需要使用者自行预览并决定交给谁。

| 工作区 | 开发者现在能做什么 | 限制 |
| --- | --- | --- |
| 项目概览 | 导入目录、切换最近项目、查看支持与缺失条件，创建练习副本 | 检查静态条件不启动被测服务。运行、发送材料和创建副本各自需要确认 |
| 业务检查 | 在缺少环境时先保存预期草稿，准备完成再核对。可选本地页面操作或原接口流程 | 草稿不自动替代已确认方案。接口路径保留业务确认、技术审核与执行授权 |
| 结果与复测 | 先看差异，展开预期、实际观察与证据，查询历史、预览修复材料或下载团队摘要 | 未执行、证据不足与实际不符分开。标准改变或负载条件不一致时限制对比 |
| 设置 | 核对模型、本地工具文件、工作目录和显示密度，离开前提示未保存改动 | 检测到工具文件不代表运行成功。下载或复制材料不会自动发给第三方 |

界面保留中文印章与暖白底色。桌面采用侧栏和分栏，窄屏按任务顺序展开。旧链接与编号的对应关系见[工作流](WORKFLOW_V12.md)。接口流程的 06—08 在 05 内展示，12 由用户主动发起。

## 实现和适用范围

- **默认引擎**　[独立 TypeScript 进程](../apps/core/engine/main.ts)沿用 [JSONL v1](evidence/protocol-v1.md)。规则解释、准入、证据判定与调度保留进程边界。原 10 个仓颉源码文件留在 `apps/core/src`。默认开发、启动和打包不要求仓颉。仓颉对照需额外准备工具链，操作见[快速开始](QUICK_START.md)。
- **界面和持久化**　React 19、TypeScript、Vite、Radix UI、Lucide 和 CSS Modules。TanStack Query 轮询活动任务，标签页隐藏时暂停后台刷新，空闲时降低整体刷新频率。Node.js 24 和 Express 5 继续管理本机服务。SQLite 保存草稿与可重建的历史索引，原运行记录、页面截图及证据仍存本地文件。版本冲突要求重新核对。
- **源码分析**　支持先调整包含和排除范围，再预览全文或索引。全文正文总量上限由 64 KiB 调整到 80 KiB，含元数据和 JSON 转义后的实际请求还受 96 KiB 限制。1 KiB 为 1024 字节。按需模式先发索引，经确认后允许模型在已选范围内请求片段，每段最多 8 KiB，累积发送源码不超过 192 KiB。单次分析还受 8 次请求、12 万 token 和 10 分钟预算限制，重复发送计入预算。范围、文件或接收方变化需要重新核对。实际可分析量与代码和索引长度有关。
- **接口业务**　继续执行已验证的 HTTP JSON 接口、测试账号与数据观察。自动准备仍主要针对 Node.js 24、Express 5、SQLite 和已有验证配置。新动态接口规则仍限已审查的工单关闭语义。表达业务预期不会自动放行脚本执行。
- **页面业务**　[Playwright 执行器](../apps/host/src/browser/run.ts)单独启动临时 Edge 上下文，只接收确认的本地 HTML、CSS、JS 和 MJS 文件，最多 32 个、共 4 MiB。最多 12 次点击、填写或回车，末尾观察文字、包含关系、输入值、勾选状态或可见数量。定位失败、数量为零、观察不稳定、关键依赖受阻、截图缺失或源文件变化等情况会限制判定。只选可信项目和虚构数据，截图可能含页面内容。离线限制不构成运行任意不可信代码的安全保证。
- **负载与协作**　k6 以完整业务检查为单位，按总体和规则展示 p50、p95、p99、错误与达标情况。缺少关键数据、发生丢弃或不满足可比条件时不作同条件改善结论。团队摘要由使用者下载，未引入账号服务器、多人在线编辑或自动外发送达。

## 三个独立页面的对照

在本机读取 7 个公开源文件，每次只复制到独立目录。预先编写一个业务预期，用同一方案顺序运行原始版本、主动注入错误的副本、恢复原文件后的副本。对每组核对方案摘要相同、错误源码摘要不同、恢复后源码摘要相同、三次运行父子关系与截图摘要。测试未访问这三个项目的线上站点，也未对上游写入。注入的错误用于验证检出能力，并非发现原仓库缺陷。

| 页面与检查动作 | 首次导入 | 原始 | 注入错误后 | 恢复后 |
| --- | ---: | --- | --- | --- |
| [MDN 购物清单](https://github.com/mdn/learning-area/blob/main/javascript/apis/document-manipulation/shopping-list-finished.html) 填写并新增条目 | 521 ms | 青柠 | 错误条目 | 青柠 |
| [Drink Water](https://github.com/bradtraversy/50projects50days/tree/master/drink-water) 选中第一杯 | 472 ms | 1.75 L | 1.5 L | 1.75 L |
| [Quiz App](https://github.com/florinpop17/10-projects-10-hours/tree/master/quiz-app) 选择后提交 | 488 ms | 第 2 题 | 仍为第 1 题 | 第 2 题 |

9 次观察全部符合预设，三组都为通过 → 发现差异 → 通过。后两组每次各有 1 次资源拦截。导入用时只测本地接入 API，未计下载、理解代码、人工定位及编写方案的时间。单次浏览器执行 3.089～9.379 秒，本轮还有其他开发检查同时运行。详见[逐次摘要](evidence/browser-trial-2026-12-13.json)。最终开发副本又执行了一遍这 9 次检查，逐一对照源码摘要、方案摘要、实际观察、判定原因与结果，均与首轮一致。每次复测都链接到本组前一次运行。样本仅能说明三个页面的这三条行为，未检查服务端写入、线上网络、真实用户完成率或跨站点通用性。

### 复现页面对照

在有 Windows 版 Edge 的开发环境执行。按下表将原始字节放到一个新目录，保留左列相对路径和换行。脚本核对 Git blob ID，来源更新时会拒绝继续。仓库不包含上游完整文件。运行前在鉴实根目录完成 `npm ci --ignore-scripts` 和 `npm run check`。

```powershell
node scripts/verify-browser-sites.mjs "D:\独立页面样本"
```

脚本只读取输入目录，在 `output/ui-refresh/public-sites/<本轮编号>` 生成操作副本、证据和 `results.json`。重跑的会话编号、用时和部分截图可能不同。摘要比较只用于核对内容一致性。

| 所需文件和来源 | 字节数 | Git blob SHA-1 |
| --- | ---: | --- |
| [`shopping/shopping-list-finished.html`](https://github.com/mdn/learning-area/blob/main/javascript/apis/document-manipulation/shopping-list-finished.html) | 1438 | `da1f376fea2eb53b76603b46c907f60b20571bf0` |
| [`water/index.html`](https://github.com/bradtraversy/50projects50days/blob/master/drink-water/index.html) | 1046 | `ca934e1c5a0366c1ad9889080901d46ccbd7a205` |
| [`water/style.css`](https://github.com/bradtraversy/50projects50days/blob/master/drink-water/style.css) | 1685 | `f4580ab5e4ac94b52976cd3fbfda67fca2eebef2` |
| [`water/script.js`](https://github.com/bradtraversy/50projects50days/blob/master/drink-water/script.js) | 1462 | `12143ae189afa199c1401a110157c4dbc6c38bbe` |
| [`quiz/index.html`](https://github.com/florinpop17/10-projects-10-hours/blob/master/quiz-app/index.html) | 1947 | `5abb1c6947f4c742a8d0b30e98ab7e26bf71fb8a` |
| [`quiz/style.css`](https://github.com/florinpop17/10-projects-10-hours/blob/master/quiz-app/style.css) | 1155 | `ea10cde8733bd0f4a2e44ae93a339c241d06c675` |
| [`quiz/script.js`](https://github.com/florinpop17/10-projects-10-hours/blob/master/quiz-app/script.js) | 2496 | `c74625b3cd44ae37f8c6d94dadc7ad52c3ab707b` |

## 本机开发检查记录

执行者为自动化开发测试。系统为 Windows x64 构建 26100，Node.js 24.19.0、npm 11.17.0、TypeScript 5.9.3、Playwright 1.64.0、Microsoft Edge 159.0.4402.55、k6 2.3.0。仅双核心对照和原版基线使用本地仓颉 1.0.5 及 stdx 1.0.5.1。产品运行模型由确定性本地服务模拟，使用合成账号和测试审核身份，未调用真实模型服务。页面由本机 Edge 实际操作，HTTP 和目标负载中包含本机真实回环服务及 k6 进程。

开发副本取本工作区的源码、依赖锁文件和测试资源。每个主套件使用独立目录，重新安装锁定依赖，未从旧环境复制项目数据、构建产物或仓颉 SDK。下列检查有重叠，分别报告，不能加总。

| 检查 | 开发结果和覆盖边界 |
| --- | --- |
| 原版参照 | 取自 `git archive 14a2bab`，原版构建、契约及单元 206/206、三个代表性 Edge 文件 8/8。仅作为迁移前的局部参照 |
| 冷构建及环境检查 | 空构建目录执行 `npm run build:core`、`npm run check`。根目录 `npm run doctor` 检测到默认 TypeScript 核心 |
| 启动及窄屏检查 | 调用 `scripts/launch.mjs` 完成实际准备步骤，使用临时端口和无头 Edge 代替系统默认浏览器。首次打开首页、键盘进入设置并返回，未记录外部请求、POST 请求或脚本错误。两个页面在 320、360、390、412、768、1024、1280、1366 px 都没有页面横向溢出或未命名按钮。未实测 Windows 双击行为，也未完成全面无障碍验收 |
| 新旧核心 | `npm run test:parity` 5/5。真实进程比较事件、表达式、证据缺失、取消、超时、准入、发布、负载与错误输入，覆盖范围见[对照测试](../tests/contracts/engine-parity.mjs) |
| 契约、单元及补充检查 | 契约与单元 213/213，编号流程 1/1，额外样例、冻结资源、模型响应和异常分类 19/19 |
| 本地服务与核心 | `npm test` 549/549，无取消和跳过。此副本先于最后的字段命名和负载展示调整，6 个界面文件有差异。核心和宿主与最终版本一致 |
| 最终 Node 文件集 | 串行执行全部 75 个 `*.test.mjs` 文件，619/619 通过，无失败、取消、跳过或待实现项。包含默认命令未收录的用例和上述部分检查 |
| Edge 工作台 | 最终源码 `npm run verify -- workbench` 86/86。覆盖首次接入、页面和接口操作、授权、恢复、修复复测、指标及窄屏。包含真实 Edge 与模拟接口，不能替代人工试用 |
| 开发交付包 | `node tests/browser/delivery-typescript.mjs` 调用打包器并核验运行包 312 个文件、开发资源 19 个文件。复制至新中文路径，仅安装生产依赖，检查关键依赖从交付副本解析。运行包内独立核心实际返回通过、失败和证据不足三类判定。启动后完成购物车操作，观察值 0、1、2 分别为操作前、预期和实测，未出现页面脚本异常。使用同一台 Windows 机器，未作异机验收 |

[本轮核验摘要](evidence/productization-2026-12-13.json)附本地日志的相对路径、文件摘要、先前失败记录和最终结果。每次在新目录运行主要套件。本机开发日志保留在 Git 忽略的 `output/ui-refresh/` 和 `.local-tools/` 下。

### 文件核对与本地证据

核对了最终工作区、工作台回归、生产依赖检查和两次完整 Node 回归。四个副本的 195 个应用相关文件及 `tests/` 下 156 个文件均与工作区相同。原 10 个仓颉源码、28 个参考文件、18 个测试资源及 4 个模板与 Git 基线逐字节一致。原 34 份证据 JSON 和 T10 的 `private-manifest.json` 仅有 Windows 签出换行差异。T10 另外 13 个冻结文件按原始字节核对通过。

本机可直接打开 `output/ui-refresh/verified/index.html` 查看 20 张 Edge 实测截图。核对了图册及图片摘要，也复核了独立交付包清单内 312 个文件的大小和摘要。测试完成后只清理了测试副本的 35 套重复依赖与 31 份 k6，合计 6.47 GB 文件内容。两处测试目录下的其余文件、目录链接以及主工作区 7 个关键文件在清理前后核对一致。各副本如需重跑，按下节重新安装依赖，按需准备 k6。

### 复核命令

在 Windows 的独立开发副本根目录执行，先准备 Node.js、Edge、k6 和本机可用的 npm 缓存或网络。套件会创建数据、生成开发产物，部分旧测试会写入副本的示例证据，避免直接覆盖保留的证据。原版与双引擎对照另需准备仓颉。负载测试期间避免同时进行其他构建或负载。

```powershell
npm ci --ignore-scripts
npm run build:core
npm run check
npm run doctor
$env:CANGJIE_NATIVE_S4 = '1'
npm test
npm run verify -- workbench
node --experimental-test-module-mocks --test --test-reporter=tap --test-reporter-destination=stdout --test-reporter=spec --test-reporter-destination=details.log --test-concurrency=1 --test-timeout=180000 tests/browser/*.test.mjs tests/contracts/*.test.mjs tests/integration/*.test.mjs tests/unit/*.test.mjs
node --experimental-test-module-mocks --test --test-reporter=tap --test-concurrency=1 tests/contracts/*.test.mjs tests/unit/*.test.mjs
node --test tests/browser/workflow-v12.test.mjs
node --experimental-test-module-mocks --test --test-concurrency=1 tests/browser/sample-websites.test.mjs tests/integration/comparison-fixture.test.mjs tests/integration/model-reliability.test.mjs
node tests/browser/delivery-typescript.mjs
```

`CANGJIE_NATIVE_S4` 是旧测试保留的开关，值为 1 时相关场景使用已选择的真实核心。选择核心本身用 `JIANSHI_ENGINE`，未设置时使用 TypeScript。另在具备仓颉的源码目录运行 `npm run test:parity`。生产依赖检查使用 `npm ci --omit=dev --ignore-scripts --prefer-offline`，未要求全程断网安装。

### 调试期间遇到的问题

- 原版初次提取到内部工具目录时触发项目路径限制。将同样的文件移到普通独立开发目录后重跑，未放宽项目路径限制。
- CSS Modules 和 Query 接入后，旧服务端渲染测试缺少样式模块和上下文，已统一[测试渲染环境](../tests/support/render-ui.mjs)。首次并行 Node 全套中另有一项候选恢复测试达到原 60 秒上限。该测试仍在搜索旧导航的阶段数字，已改用“业务检查”与实际步骤入口，原 60 秒限制不变。修复后两份专项测试共 23/23 通过，其中候选暂停后继续使用原方案，未新增模型调用。
- Windows 初始签出将 T10 的 13 个文本文件转换为 CRLF，导致冻结摘要不符。已在 `.gitattributes` 限定为 LF，并逐个核对 Git 对象原始字节。冻结清单、判定标准和历史成绩未变。
- 早期并行跑完整回归时，两个目标负载场景只发起 31/32 和 30/32 次，按原规则返回发压受限、证据不足。单独跑浏览器组时也复现了丢发。现已将每轮独立启动的执行、模板验证和资格审核三个进程合为同一轮的一个独立进程。每轮仍需重新读取来源、审核、证据及停用状态。整组测试的父进程等待时间调整为 30 分钟，单用例超时与通过标准未放宽。
- 第一次串行覆盖 75 个测试文件时返回 617/619。工单重复提交样例 `ticket-duplicate` 向本机服务发起请求时出现一次 `fetch failed`，子测试与父组各计一次失败。原日志未包含底层原因。该样例所在的 19 项测试按原断言与超时连续单独执行了三轮，每轮均为 19/19。另建副本重新构建，并增加一份详细输出，完整复跑 619/619 通过。未改动检查逻辑，仍不能排除偶发的本机请求问题。

### 发压受限后的复测

使用本机工单测试副本，每秒 4 次完整业务检查，持续 8 秒，虚拟用户上限 4，延迟阈值 3000 ms，允许错误率 0%。每次业务检查包含多个 HTTP 动作。预检单独统计，三规则与四规则场景的全部结算分别包括 3 次和 4 次预检。

| 独立进程复用后的专项检查 | 已完成目标次数 | P50 | P95 | P99 | 丢弃 | 未知 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 三规则 | 32 / 32 | 306 ms | 702 ms | 812 ms | 0 | 0 |
| 四规则 | 32 / 32 | 233 ms | 362 ms | 679 ms | 0 | 0 |

专项复测用例 `tests/e2e/target-load.spec.ts` 2/2 通过，实际启动 k6 并重启工作台核对结果。最终 Edge 套件又按相同标准复测，两组各完成 32/32、丢弃和未知均为 0，三规则和四规则 P95 分别为 726 ms 和 655 ms。最终界面分别显示 35 次和 36 次全部结算，含 3 次或 4 次预检。负载场景不同，用时会随本机资源变化。这些数字只说明各自的指定目标，不能用于比较不同业务组合的性能或推断容量上限。

## 仍待真实环境确认

1. [新手试用](NOVICE_TRIAL.md)已更新操作指引，尚无真实参与者。自动化购物车和工单检查都不能作为有人独立完成的记录。
2. T10 核对了冻结样例和预设差异。正式对照实验、真实审核和[主版本人工验收](MAIN_MANUAL_ACCEPTANCE.md)尚未执行。
3. 真实模型的建议质量、跨机器安装、复杂动态网站与线上容量结论均未验证。本次未提交、推送或发布。
