# 用 Express、TypeScript 和 SQLite 验收领料审批

目标是检查同一申请跨角色流转时，重复提交、越权、审批和库存是否都符合独立的业务预期。示例可以离线运行，不使用模型。当前只支持以下明确约定的领料流程。

## 第一次试用

1. 在鉴实工作台导入 `samples/materials` 的绝对目录。选择完整的观测验证范围，进入“多角色联合验收”。
2. 选择“填入批准示例”，或者按下面七句填写。点击“从原文生成联合方案”。
3. 核对三位参与者、被测文件、审批动作、数量和期末库存。仅对可信源码勾选执行确认。点击“运行联合验收”。
4. 查看“领料审批与库存”中申请人、只读角色和审核员的记录。最后一行应是同一编号、申请人名下的 1 笔已批准领料单，库存 7。再试驳回示例，期末库存应为 10。
5. 修复项目后在同一项目刷新源码索引，选择原记录复测。更改路由或字段映射会改变方案，须重新预览。需要向工具移交时见[授权指南](locked-retest.md)。

```text
申请人、审核员和旁观者分别登录。
申请人确认期初库存为10。
申请人提交一笔领料单，数量为3，状态为待审核。
申请人使用同一请求编号重复提交领料单一次，仍只有1笔。
旁观者尝试批准领料单，应返回403，状态和库存不变。
审核员批准领料单，状态变为已批准，库存从10减少到7。
申请人核对页面、接口和数据库的编号、归属、数量、状态和库存应一致。
```

三个别名需不同。整句更名时各步同步。数量与期初库存须为 1 至 999999 的整数，数量不能超过期初库存。批准后期末值须等于期初值减申请数量，驳回时库存保持不变。改写句式超出语法、缺步骤或算术矛盾会在执行前被拒绝。调节预期不会改变被测站点的初始库存。

**怎么看结果**　如果三端都显示剩余 8，但业务应剩 7，三端一致性可以通过，审批和最终回读仍会各报一次库存错误。相同请求键产生多行或越权成功时会停止后续写操作。无法取得期初库存时结论为证据不足。

## 接入一份可信的测试应用

参照 `samples/materials/jianshi-node.json`。入口在应用内导出 `createTestApp({app, db, accounts})`，接收已启用 JSON 请求体解析的 Express 应用、全新 SQLite 连接和三个临时账号。自行初始化独立表和页面，不要连接业务数据库、外部服务或使用真实密钥。由启动器监听回环地址，应用无需监听端口。参考 `src/site.ts` 和 `public/app.js`。

| 部分 | 约定 |
| --- | --- |
| 清单 | `protocol: 1`、`framework: "express-sqlite"`。入口是 `files` 中的 TS、JS 或 MJS 文件。文件位于子目录，最多 96 份，合计最多 4 MiB。只复制已核对文件，不执行安装、构建命令或任意 SQL 配置。 |
| 身份 | `accounts` 依次为 applicant、reviewer、viewer，含 username、password、role。账号 ID 与 username 相同。登录 POST 接收 username、password，返回每人独立的 access。Bearer 会话下 GET viewer 返回 id、username、role。 |
| 单据 | GET list 返回 `{records:[{id,owner,quantity,state}],stock}`。创建 POST submit 使用 `{quantity,key}`，key 为页面生成的 UUID v4，返回 201 和 `{id}`。重发同一请求返回 200 和原编号。 |
| 审批 | approve、reject 路径各含一个 `{id}`。旁观者 POST 应返回 403，申请人再回读。审核员点击页面按钮，返回 200 和原编号。状态使用待审核、已批准、已驳回。 |
| 数据库 | users 映射 id、username、role。requests 映射 id、owner、quantity、state、key。stock 映射 available，表中仅一行。表名和字段名只允许简单标识符。 |
| 页面 | 登录使用 `#username`、`#password`、`#login button`。加载完成标记 `#workspace[data-ready="true"]`。可见账号 `#actor`、角色 `#role[data-value]`、库存 `#stock`、输入 `#quantity`、提交 `#apply button` 和刷新 `#refresh`。 |
| 行数据 | `#records tr[data-id]` 内包含标识 id、owner、quantity、state 的 `data-field` 单元格，以及审核员可见的 `button[data-decision]`，值为 approve 或 reject。 |

每次创建新副本、临时账号、独立浏览器上下文和 SQLite 数据库。子进程使用受限环境和 Node 文件读写权限。测试会执行所选应用代码，不能把这些限制当成系统级隔离或网络断开保证。只接入已审查的本机测试副本。

可调整接口路径、表名和字段名。现有应用需满足上述工厂、页面、身份和响应约定。尚未覆盖任意站点自动推断、Next.js、PostgreSQL、多仓库、并发抢库存或跨进程幂等。
