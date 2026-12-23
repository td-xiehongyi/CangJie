# 鉴实业务预期转换与页面复测验证

2026-12-14（UTC+8）在 `D:\MyProject\鉴实` 检查 Git `main@d801ef3` 上的本地改动。启动配置标识为 `main-2026-10-14`。本页记录开发验证。上手步骤见[购物车练习](../QUICK_START.md#从一句预期生成页面方案)，支持的写法见[预期转换说明](../WORKFLOW_V12.md#从业务预期生成页面方案)。此前的[多条件判定](phase1-2026-12-14.md)与[接入、录制及复用](browser-sources-2026-12-14.md)保留原有统计。

## 预期怎样成为检查条件

以 `点击“加入购物车”后，购物车数量应增加 1 件` 为例。本机生成一个点击步骤和一个相对数量条件。加载操作预览需要单独授权。预览帮助确定哪个是按钮、哪个是数量，增量只取自原文。用户核对后填入方案，保存和正式检查仍需分别操作。测试页故意一次加两件，报告显示操作前 0、预期 1、实际 2。修正页面后按同一方案复测通过。

- 从手动输入、已保存的业务说明或当前已确认规则读取。规则采用完整的 `expectedBehavior`，检查项目、规则版本、内容摘要、确认状态和引用的来源。只含结果的原文可沿用用户已有的操作。原文明确指定的操作或检查条件与方案不一致、变化条件缺操作或部分语句无法转换时，不接受关联方案。修改操作、来源或条件会解除原文关联。
- 生成本身不访问目标站点、不调用模型、不保存方案、不授予运行权限。针对同名目标，在 390 像素的 Edge 窗口核对手动选择、更改后重新确认，以及已有步骤的保留。生成逻辑仅覆盖有限中文句式，条件分支、服务端写入等要求需分开处理。
- 在生成、保存、开始运行和复测时核对来源。写入运行结果前再次核对。集成测试在本机页面运行期间改动业务说明，记录及各条件均为证据不足，原因为 `BROWSER_INTENT_CHANGED`。失效版本不能启动新的关联检查。原记录及重复请求仍可按原内容读取。这些检查不会持续监听外部改动。
- 运行记录和完整修复材料保留原文。团队摘要不复制该原文和填写值。测试只用合成数据。未评估生产数据的适用性。

附加组合验证覆盖 5 种起始操作、6 种分隔方式、16 组条件。480 种组合经生成、映射、序列化、主机校验后与预期一致。每组再追加一条要求写入数据库的语句，480 组全部阻止填入。另从下文三轮共 81 份真实页面记录重建方案，逐份核对方案和摘要。还从快速开始、工作流和交付说明中取出 8 条不同的示例。对需要人工选择的目标补充合成定位后，全部通过转换和主机校验。组合验证与常规测试分开记录。

## 在仅安装生产依赖的工作台复测

在空白目录安装开发验证包，核对 TypeScript 核心的通过、差异、证据不足三个分支，真实 Edge 购物车记录为 0、1、2，页面错误 0。随后分别从 UI 导入两个自建测试项目。测试工具与样例构建器运行在外层开发副本。两次均核对宿主所需的 TypeScript、Playwright Core 与契约从安装目录解析，安装目录中没有 Vite。

| 合成页面 | 原文涉及的操作与条件 | 注入差异 | 恢复后 |
| --- | --- | --- | --- |
| Vue 3.5.43 预约 | 点击确认办理，核对余量、状态和经办人 | 余量 3→1，预期 2。待办理→已办理、经办人小李不变均符合 | 余量 3→2，3 项均通过 |
| React 和 React DOM 19.3.0，Vite 8.3.4 构建入库表单 | 勾选确认入库，在受控输入框填写“青柠，甲；乙”，按回车提交 | 库存 2→4，预期 3。勾选、输入值和已录入内容均符合，引号内的标点完整 | 库存 2→3，4 项均通过 |

两次均通过已授权预览按中文名称选择元素，生成一次、保存一次。关掉窗口并重启宿主后重新选择项目，旧画面、录制授权和运行授权均未恢复。两次运行各自重新核对文件并授权。修复后构建摘要变化，方案摘要不变，父记录指向原差异，截图与记录逐份核对。未出现页面脚本错误，未请求模型、候选、发布或负载接口。

本段证据路径从 `output/ui-refresh/phase4-pack-final/` 起算。Vue 用的是前次[本机留存的运行库](browser-sources-2026-12-14.md)，执行时核对 SHA-256。React 使用离线锁定依赖在新测试目录构建。可在该副本根目录执行 `node qa-vue-intent.mjs` 或 `node qa-react-intent.mjs`，需保留 `delivery.log` 指向的安装目录和对应测试资源。两份记录为 `vue-intent-M4TrGL/verified.json` 与 `react-intent-EaXzZE/verified.json`。脚本和本机测试目录不随产品发行。

## 上限、数据隔离与证据不足

在 `phase4-pack-final` 执行 `node qa-boundaries.mjs`，通过真实 Edge 及页面执行模块验证一份达上限的方案。它连续点击 9 次，再勾选、填写和回车，共 12 步。八项条件同时核对数字增量、小数余额、经办人、状态、输入值、勾选、可见条目数和文字包含。另测第 13 步、第 9 项条件和超过 8000 字的原文，均被拒绝。

同一方案的四轮结果依次为全部通过、仅数量不符、仅汇总元素消失而证据不足、恢复后全部通过。缺失目标时其余 7 项仍有通过记录，整轮不会给出通过。初次与恢复后的截图相同。三次预览中仅相同项目和快照复用进程，页面有检测上轮 Cookie 和存储残留的逻辑。七次调用共启动 6 个 Edge 进程，每次返回均无存活的页面上下文，观察到最多 3 个空进程正在退出，关闭后本次会话的剩余连接为 0。结果在 `phase4-pack-final/limits-Ncxe4c/verified.json`。

## 三个独立页面与运行耗时

沿用[前次页面来源](browser-sources-2026-12-14.md)中已留存的 7 份文件，每次先核对脚本中固定的 Git blob 摘要。没有访问上游网站或改动原文件。在各独立开发副本根目录构建后执行以下命令。最后一个参数 `intent` 表示先转换中文预期，再核对是否与原先手写的步骤和条件相同。

```powershell
$original = 'D:\MyProject\鉴实\output\ui-refresh\public-sites\original'
node scripts/verify-browser-sites.mjs $original build intent
node scripts/verify-browser-sites.mjs $original local intent
node scripts/verify-browser-sites.mjs $original source intent
```

每个入口测试 3 个网站，各做原版、注入错误、恢复原版 3 次。9 组均为通过 → 发现差异 → 通过。购物清单新增条目依次为青柠、错误条目、青柠，饮水页余量为 1.75L、1.5L、1.75L，答题页依次进入第二题、停在第一题、进入第二题。差异为测试副本主动注入。

| 单个入口每轮 9 次的运行耗时中位数 | 调整前 | 调整后 | 最终构建复核 |
| --- | ---: | ---: | ---: |
| 离线源码 | 8975 ms | 2512 ms | 2647 ms |
| 静态构建 | 8932 ms | 2431 ms | 2592 ms |
| 本机 HTTP | 2988 ms | 2763 ms | 2841 ms |

三列分别来自 `phase4-sites`、`phase4-sites-final` 和 `phase4-pack-final`。各副本中的 `public-{source,build,local}.log` 首行给出证据目录。逐一核对 81 份记录的条件、结果、截图、原文、来源摘要、方案摘要与复测关系。跨轮对照仅对本机地址的随机端口做归一化。三个版本对应的 27 组截图摘要逐一相同。各轮是重复验证，不能累计为 81 个不同业务场景。

表格取 `run.elapsedMs`，从执行模块开始计时，包括操作和 1.8 秒观察窗口，不含项目导入、工作台请求往返或返回后的空进程退出。调整前的静态页面运行还同步等待浏览器退出。独立计时中，源码和构建页面关闭后退出仍需约 6.5 秒。保持原离线地址和观察窗口，改为先确认上下文关闭，再允许空进程在后台退出。若清理失败，等待关闭并停止正常判定。正式运行与复测始终启动新进程。等待退出的进程达到 3 个时，下一次启动要先等到一个退出。关闭工作台仍等待所有退出任务。

诊断日志见 `phase4-dev/timing-stage.log`、`timing-close-options.log`、`timing-synthetic-origins.log` 和 `timing-stage-new.log`。调整后的独立计时中，等待浏览器退出仍耗时 6488 ms。结果只说明这台机器上的返回等待时间有变化。同期另有开发检查运行，尤其本机 HTTP 入口的小幅波动不能外推为实际吞吐量或稳定收益。

### 本机客户端取回截图的实际用时

同一份合成入库页从 3 变为 4。通过真实工作台接口，每组先运行一次，接着连续复测三次，每次取回截图，最后读取历史并关闭宿主。两种条件各按旧版、最终版、最终版、旧版顺序运行四组。每种条件下单个版本有 8 次计时。均在已导入项目、已保存方案后开始，完整时间包含两组各自的退出，不含安装、导入和建站。

| 检查方式 | 发起请求至取回截图的中位时间 | 两组共 8 次含关闭的总时间 |
| --- | ---: | ---: |
| 最终值为 4 | 8949.5 → 2453.5 ms | 71.681 → 35.730 秒 |
| 操作前后增加 1 | 4636.5 → 4379.5 ms | 37.320 → 35.714 秒 |

增量检查保留操作前和操作后两个各 1.8 秒的观察窗口。独立的 4 次分段复测中，增量检查的浏览器退出只耗时 291–393 ms。最终值试验中，最终版关闭宿主仍需 6431–6436 ms，连续第 4 次取回截图分别用了 4109 和 4080 ms。两种判定的收益差异很大。采用何种判定取决于业务要求，不能用最终值替代对实际变化的检查。

在 `phase4-dev` 用 `node qa-client-fixed.mjs`、`node qa-client-timing.mjs` 和 `node qa-client-stages.mjs` 测量，使用 `phase4-sites` 和 `phase4-pack-final` 两个副本，原始数据分别为 `client-fixed-8NsyOw`、`client-timing-S9QHUp`、`client-stages-SJsIqa` 下的 `verified.json` 和运行目录。共 36 条记录的起点、预期、实际值和截图摘要均一致。另在这两个副本各执行 `node qa-timing-stage.mjs`，分段复核见各目录的 `timing-recheck.log`。

## 前一阶段的方案能否接着使用

用最终开发包在独立目录读取上一阶段的 10 个测试项目。来源为 `phase2-dev/public-{source,build,local}.log` 指向的测试数据和 `phase2-dev/delivery-flow-ktCIfb` 的已保存 Vue 方案。核对 28 条旧记录、28 张截图、18 条父记录关联及 1 个已保存方案。旧版没有预期原文，加载时未增加关联或改写原判定。

将 3 个离线源码、3 个静态构建和 1 个 Vue 项目按旧方案复测，7 个均通过。方案、来源摘要、各项判定和截图与旧记录一致。重复同一请求各返回既有记录，历史中只新增 7 条。另 9 条旧的本机 HTTP 记录仅验证读取，未访问此前使用的端口。复测前后 96 个原始文件的摘要相同。脚本为 `phase4-pack-final/qa-legacy-plans.mjs`，在该副本根目录用 Node 执行。结果在 `phase4-pack-final/legacy-2QlKuE/verified.json`。

## 候选任务收尾时的一次全量失败

首次工作台全量回归 93/94 通过。`phase4-edge/edge-all.log` 第 22 项在 1280 像素宽度下读到候选被拒绝，立即提交确认的新任务时收到 `CANDIDATE_BUSY`。对应追踪文件保留在该副本的 `output/ui-refresh/test-results`。

候选终态写入早于核心关闭和任务互斥释放。用可控等待点复现这个间隙，修正前断言读到了过早的拒绝状态。现在释放前公开状态显示收尾中，继续阻止重复提交。释放后恢复真实原因或允许复核，原记录和预算不变。先后记录在 `phase4-dev/candidate-race-red.log`、`candidate-race-fix.log` 和 `candidate-race-final.log`。先对桌面和窄屏各复跑两次，4/4 通过。补齐页面提示后又跑了 19 项 Node 专项与 3 项 Edge 专项，均通过。

开发早期的 `phase4-dev/red-intent.log` 是尚无生成模块时的缺模块错误，`first-intent.log` 记录了区分预览步骤与正式方案时的类型错误。两者均保留，后续以构建及行为测试复核。

## 环境和复核方法

执行者为 Codex。Windows x64 10.0.26100，Node.js 24.19.0、npm 11.17.0、TypeScript 5.9.3、Playwright 1.64.0、Edge 159.0.4402.55、k6 2.3.0。使用合成业务数据、测试审核身份、确定性模型替身和本机 HTTP 服务。`CANGJIE_NATIVE_S4=1` 相关路径执行实际 TypeScript 核心。生成页面草稿不需要产品模型密钥。

从实际工作区根目录构建并运行 `node scripts/doctor.mjs`，确认默认 TypeScript 核心可用。其余命令分别在独立工作副本根目录运行，依赖由锁文件和离线 npm 缓存通过 `npm ci --ignore-scripts` 准备。工作台需系统 Edge，真实负载用例需本机 k6。交付相关测试使用 `CANGJIE_PACKAGE_NPM_CACHE` 和副本中的 `.local-tools/npm-release-cache`。下表的本机路径相对项目的 `output/ui-refresh/`。专项和两次全量有重叠，不合并统计。

| 命令 | 本轮开发检查 | 日志或报告 |
| --- | --- | --- |
| `npm run check` | 工作区和独立副本构建通过 | `phase4-dev/workspace-check-final.log`、`phase4-pack-final/isolated-check.log` |
| `npm run verify -- browser` | 44/44 通过，0 跳过，约 150 秒 | `phase4-dev/suite-browser-final.log` |
| `npm test` | 663/663 通过，0 跳过、0 取消、0 待办，约 1000 秒 | `phase4-node-final/node-all.log` |
| `npm run verify -- workbench` | 94/94 通过，0 跳过，0 重试，约 604 秒 | `phase4-edge-final/edge-all.log`、`phase4-edge-final/output/ui-refresh/browser-results.json` |
| `node tests/browser/delivery-typescript.mjs` | 仅生产依赖的空白安装、核心判定和购物车运行通过 | `phase4-pack-final/delivery.log` |

首次 Node 全量 662/662 通过，见 `phase4-node/node-all.log`。收尾状态增加一项界面断言后重跑，最终结果列于上表。最终版包括可控的候选任务恢复测试、之前失败过的 `registration-incomplete-query`、真实 k6 固定目标和 T9 交付重启检查。工作台机器报告逐项核对了页面预期转换的 3 项用例、原先失败的第 22 项及第 81、82 项三规则和四规则的实际 k6、证据与重启流程。不同副本的部分验证时间重叠，实际负载只核对行为和证据，不作为容量基准。

在原始工作区根目录运行以下本机复核命令。它们依赖上述留存副本与日志，读取产物而不重新运行网页。仓库中的默认测试无需这些本机副本。

```powershell
node output/ui-refresh/phase4-dev/qa-user-examples.mjs
node output/ui-refresh/phase4-dev/qa-roundtrip.mjs
node output/ui-refresh/phase4-dev/qa-perf-audit.mjs
node output/ui-refresh/phase4-dev/qa-client-audit.mjs
node output/ui-refresh/phase4-dev/qa-package-audit.mjs
```

工作区与 `phase4-dev`、`phase4-node-final`、`phase4-edge-final`、`phase4-pack-final` 的应用、契约、样例、模板、测试、脚本和根配置共 375 个非文档文件一致，含 83 个 Node 测试文件。排序后的路径和内容摘要数组的 SHA-256 为 `6d93b908594ab197a2359b21dfc97f03fe6a562dd2c75b846942e01f1285b88a`。另核对 82 个构建文件和 345 项交付清单，开发资源 19 项独立存放。清单 SHA-256 为 `3e539f2779fd24339b68f6e0d8c1ab91945c06380f89c8652dbdfaabd2bfceed`。摘要只用于核对本轮内容的一致性。

本轮仅覆盖可观察的页面结果，不验证真实服务端写入、权限或持久化。真实用户试用、产品模型质量、实际人员审核、异机交付、生产容量和 T10 正式对照仍待单独验收。未提交、推送或发布。
