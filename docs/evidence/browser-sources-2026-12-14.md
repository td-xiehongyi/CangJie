# 鉴实页面接入、录制与复测验证

2026-12-14（UTC+8）在 `D:\MyProject\鉴实` 检查 `main@d801ef3` 上的本地改动。启动配置标识为 `main-2026-10-14`。本页记录开发验证，使用方法见[页面接入与录制](../WORKFLOW_V12.md#页面接入与录制)。此前的判定逻辑和静态检查计时见[第一阶段记录](phase1-2026-12-14.md)。

## 已验证的行为

- **源码入口**。从已允许的 HTML 静态引用中识别脚本、样式和模块，提示需构建、缺文件或超限。确认选取后才在 Edge 中加载资源。在本项目 `apps/ui` 上识别到 `src/main.tsx` 需要构建。56 个已索引文件中没有 `dist`，另行读取构建得到 7 项及入口 `index.html`。这个检查仅覆盖入口与资源清单。
- **React 与本机网站**。端到端测试使用 Vite 实际构建 React 库存页。初始 2、要求增加 1，错误实现仍为 2。修正后重新构建，资源名变化，读取新清单后按原条件复测为 3。390 像素宽度下测试无源码 HTML 的本机网站，未经授权、载入或复用方案时均不访问站点，复测单独授权。
- **异步数据**。本机页先显示 2，350 ms 后同源 JSON 返回 5。修正前立即读到占位值并判为证据不足。修正后等待请求完成，再操作并读到 6。对应失败记录在 `phase2-dev/phase23-async-initial.log`，修复回归是浏览器专项第 18 项。仍然存在观察窗口，未来定时器或长期推送不在本次结论内。
- **录制与恢复**。给按钮内文字、输入框、隐藏字段和密码框分别做了选取检查。在 Edge 实测点选、填写、点击、页面脚本报错、撤销、恢复并自行设定预期。失败步骤没有加入方案，旧画面失效。手动改步骤后需要重新授权。临时预览不产生正式运行或持久截图。
- **取消与项目隔离**。用两个独立项目和一个未结束响应的本机测试站检查并发与取消。在首个预览期间第二个请求被拒绝，取消后连接关闭，另一个项目可重新预览。两个项目的正式运行均为 0，已保存方案分别为 1 和 0。另测清单版本过期、读取范围、敏感内容、响应类型、大小、请求数、写请求、跳转及跨域限制。

## 三个独立页面的重复验证

沿用[原始文件说明](../PRODUCTIZATION.md)中的 7 个已留存文件，执行前按脚本内的 Git blob 摘要校验。在新副本根目录执行以下三条命令，将第一行的路径改为实际保存目录。

```powershell
$original = 'D:\MyProject\鉴实\output\ui-refresh\public-sites\original'
node scripts/verify-browser-sites.mjs $original source
node scripts/verify-browser-sites.mjs $original build
node scripts/verify-browser-sites.mjs $original local
```

三种方式分别为源码、同一组静态资源放入 `dist`、在 IPv4 回环地址提供这些测试资源。每种方式、每个项目仅修改独立副本，从原记录连续复测。九组均为通过 → 发现差异 → 通过。三种方式的业务观察一致，27 张截图摘要均与记录相符，18 次复测的父记录和方案摘要正确。没有访问线上站点或修改上游，差异来自刻意注入的错误。

| 项目 | 原版 | 注入错误 | 恢复原版 |
| --- | --- | --- | --- |
| MDN 购物清单，新增条目 | 青柠 | 错误条目 | 青柠 |
| Drink Water，选中第一杯 | 1.75L | 1.5L | 1.75L |
| Quiz App，选择并提交 | 进入第二题 | 留在第一题 | 进入第二题 |

修复测试端口后重跑的日志为 `phase2-dev/public-{source,build,local}.log`，首行给出各自证据目录。每个目录内有 `results.json` 与 `session/browser-runs`。文件与响应摘要仅反映本轮内容的一致性，无法认证来源身份。

## 仅生产依赖的开发副本与 Vue

另用已缓存的 Vue 3.5.43 浏览器运行库搭建合成预约页。测试文件为 111433 字节，SHA-256 为 `41cd1dce54e6396e7aa3fa8a4b60182f383ef73ae448d3f4a352522199dc4a44`。静态构建和本机 HTTP 各测 3 轮，联合核对余量 3→2、待办理→已办理、经办人保持小李。故意多扣一次后，两种方式都只报余量 1 不符合预期，另两项通过。恢复后复测通过。记录见 `phase23-sites/vue-review/c3638012-0ab2-44c7-ae40-5e1326ca4682/results.json`。

在新目录只安装生产依赖，使用同一 Vue 样例从实际工作台录制并保存。首次脚本直接在重启后的空白窗口找方案而超时。核实新窗口默认未选项目后，重跑时主动切回原项目与页面检查。首次测试与后续两个副本的方案内容摘要均相同。重新读取构建文件后，录制和运行均未保留授权，未恢复旧画面。两次预览和一次显式运行得到操作前 3、预期 2、实际 2，页面脚本错误 0。保留首次日志 `phase23-sites/package-journey.log` 和复验 `phase23-sites/package-journey-reopen.log`、`phase23-sites/delivery-flow-wkU3tl/verified.json`。最终开发包再次验证相同行为，见 `phase2-dev/package-journey-final.log` 与 `phase2-dev/delivery-flow-ktCIfb/verified.json`。

## 录制预览耗时

在同一台电脑、同一份合成 HTML 上，记录一次点击、3 个候选和一张截图。每次预览从独立上下文开始，脚本会在检测到上轮浏览器存储时移除按钮。先做一次首次预览，再交替做 5 次新进程和 5 次复用进程，比较各组中位耗时。最终构建复测期间另有独立副本运行 Node 回归，用时只作本机参考。

| 轮次 | 首次预览 | 每次启动和退出 Edge | 复用进程并新建上下文 | 最后关闭进程另计 |
| --- | ---: | ---: | ---: | ---: |
| 调整期间 | 1145 ms | 7542 ms | 733 ms | 243 ms |
| 最终构建 | 1098 ms | 7617 ms | 754 ms | 235 ms |

所有采样的截图摘要和候选相同。只允许同一项目、同一源码快照的连续预览复用进程，空闲 30 秒后关闭。正式运行和复测仍独立启动进程。数据在 `phase2-dev/preview-measurement.json` 与 `phase2-dev/preview-final.json`。本结果不适用于正式检查耗时、生产容量或其他机器。

## 样例端口与一次全量失败

首次 `npm test` 为 640/642，失败子项为 `registration-incomplete-query`，父组也计失败。其余项目未报错。原始日志 `phase23-node/node-all.log` 只有 `fetch failed`，没有该次端口与底层错误，首次故障原因仍无法确证。

这台 Windows 的 IPv4 TCP 自动端口范围为 1024–15000。通过测试替身让系统自动分配路径返回 6667，原样例进程启动后，对真实 `/health` 的请求出现 `fetch failed` 和 `bad port`。修复前的对照在 `phase2-dev/phase23-port-control.log`。自动启动的 HTTP 样例和测试服务改用宿主既有的高位回环端口分配。用例失败时加记请求方法、测试地址和原因，不记录请求体或凭据，也不重试业务请求。原有显式端口与业务断言保持不变。最终全量复跑中，原失败项与父组均通过。

同样的自动端口模拟下，现在可以读到真实报名样例的种子版本。端口与业务样例合计 24/24 通过，见 `phase2-dev/phase23-port-verify.log`。该修复覆盖自动分配，不会将用户输入的网址切换到其他端口，也无法消除释放端口后再启动子进程的竞争窗口。

## 构建与回归

执行者为 Codex。Windows x64 10.0.26100，Node.js 24.19.0、npm 11.17.0、TypeScript 5.9.3、Playwright 1.64.0、Edge 159.0.4402.55、k6 2.3.0。使用合成测试数据、测试审核身份和确定性模型替身。相关用例设置 `CANGJIE_NATIVE_S4=1` 调用实际 TypeScript 核心。未使用生产模型、线上服务或真人签署。

从项目根目录运行构建。其余命令在独立工作副本根目录运行，使用同一锁文件、离线依赖和本机 Edge。先用 `npm ci --ignore-scripts` 准备开发依赖，交付测试另需可用的 `CANGJIE_PACKAGE_NPM_CACHE` 和 `.local-tools/npm-release-cache`。真实 k6 的两组负载分开执行。下列路径相对本机 `output/ui-refresh/`，原始记录留在副本中。

| 命令 | 开发检查结果 | 日志 |
| --- | --- | --- |
| `npm run check` | 契约、宿主、样例、参考实现、TypeScript 核心与 UI 构建通过 | `phase2-dev/workspace-check.log` |
| `npm run verify -- browser` | 25/25 通过 | `phase2-dev/phase23-browser-final.log` |
| `npm test` | 643/643 通过，0 跳过、0 取消、0 待办，约 915 秒 | `phase23-node-final/node-all.log` |
| `npm run verify -- workbench` | 91/91 通过，0 跳过、0 不稳定、0 报告错误，约 559 秒 | `phase23-edge/edge-all.log` |
| `node tests/browser/delivery-typescript.mjs` | 仅生产依赖运行目录通过，核心返回通过、失败、未知三种判定，购物车初始 0、预期 1、实际 2，正确发现差异，页面错误 0 | `phase2-dev/delivery-final.log` |

工作台机器报告见 `phase23-edge/output/ui-refresh/browser-results.json`，其中第 78 与 79 项包含三规则和四规则的实际 k6、证据与服务重启检查。专项与全量存在重叠，不累加。开发过程的入口与录制排查日志在 `phase2-dev`，其中 `phase23-recovery.log` 为加强错误恢复后的单项复验，`record-cancel-zfvozU/result.json` 为单独取消试验。另以新版复读早期 9 条页面记录，核对了 9 张截图、6 次复测关联以及旧方案的最终值规则。

四项附加试验的脚本随本机日志保留，不纳入默认测试统计。从 `phase2-dev` 执行 `node qa-preview-repeat.mjs` 和 `node qa-record-cancel.mjs`，从 `phase23-sites` 执行 `node qa-vue-review.mjs` 和 `node qa-journey-reopen.mjs`。Vue 脚本读取本机 npm 缓存，重启脚本使用该副本的 `delivery.log`、实际安装目录与前述已核对的 Vue 样例。对最终开发包的重开检查从 `phase2-dev` 执行 `node qa-journey-final.mjs`，读取 `delivery-final.log` 和上述 Vue 测试副本。复跑结果使用新路径。

按路径和 SHA-256 对照工作区、`phase2-dev`、`phase23-node-final` 与 `phase23-edge`。应用、契约、测试、样例、模板、脚本和根配置共 367 个非文档文件一致，含 80 个 Node 测试文件。对排序后的路径与摘要数组取 SHA-256 得 `f5c5229ad0e1610d826ce3e9f0af56cb8e1c752d85245c8e1a245bbcbdd4c9e2`。另核对 80 个 JS、CSS、HTML 构建文件，与上述副本及 `phase23-sites` 一致。最终开发包清单中 337 个文件在安装前后逐一匹配。另核对原文件与打包脚本对启动命令、契约配置、公开规则和说明的处理。清单文件 SHA-256 为 `170094af6918ded1cb7d09d4c48b3d91a9bf30cbe8aba88f6064bb939bf65c75`。

页面检查仅观察本轮可见结果。需登录、需写接口、依赖热更新或超出资源限制的网站仍需专用测试环境。真实用户试用、生产模型质量、双人审核、异机交付、生产容量和 T10 正式对照均需单独验收。未发布交付包。
