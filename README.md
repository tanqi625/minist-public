# minist · MiniTavern

> **上游仓库** · [atlaswong2018-hash/minist](https://github.com/atlaswong2018-hash/minist)  
> 本开源版基于上游项目整理，面向 Cloudflare Workers 个人部署。

在自己的 Cloudflare 账号上部署一个个人 AI 酒馆。浏览器用 IndexedDB 保存角色、世界书、预设和聊天记录。你可以直连模型供应商，也可以让同一个 Worker 中转流式请求，或手动同步数据到云端。

支持 PNG / JSON 角色卡、世界书、预设导入和手机端使用。[示例目录](examples/README.md)里有可直接导入的角色「小满」和配套世界书。

## 网页部署（推荐）

[中文配音视频 · 1 分 43 秒](release/minist-pages-tutorial.mp4) · [手动点击部署教程](DEPLOY-PAGES.md) · [下载 minist-pages.zip](release/minist-pages.zip)

在 Cloudflare 的 **Workers 和 Pages** 点 **创建应用程序**。若选「上传您的静态文件」后进入 Worker 上传页，点「返回」→「继续前往 Pages」。在「拖放文件」下点「开始使用」，创建项目，上传原样 ZIP，点「部署站点」。本地直连无需安装开发工具。

## 开发者备选方案 · Workers 命令行部署

已使用上面的 Pages 方案可跳过本节。

这份教程面向个人使用。**一个 Worker 同时提供前端和 API**，无需另建 Pages 项目。源码可以公开，部署后的个人站点请限制为仅自己访问。前端保留已有 SCF 服务的兼容选项，本仓库只提供 Cloudflare 后端。

### 1. 准备账号和源码

登录 [Cloudflare 控制台](https://dash.cloudflare.com/)，进入 Workers & Pages。首次使用时按提示设置 workers.dev 子域名。打开 R2，按提示启用服务，确认账户的计费条件。模型供应商另行计费。

安装 [Node.js](https://nodejs.org/) 22.12 或更高版本。解压源码，在含有根目录 package.json 的文件夹打开终端，执行以下命令。Windows PowerShell 如果阻止运行 npm.ps1，可把 npm 和 npx 写成 npm.cmd 和 npx.cmd。

~~~sh
npm ci
npx wrangler login
npx wrangler whoami
~~~

在浏览器完成授权，核对终端列出的 Cloudflare 账号。后续命令都在仓库根目录执行。

### 2. 创建三个专用资源

~~~sh
npx wrangler kv namespace create SillyKV
npx wrangler d1 create minist-db
npx wrangler r2 bucket create minist-images
~~~

| 资源 | 用途 | 需要记录 |
| --- | --- | --- |
| KV | 同步快照、角色和预设 | namespace 的 id |
| D1 | 独立聊天记录接口，首次访问自动建表 | database_id |
| R2 | 图片文件 | 存储桶名称 |

复制 [配置模板](packages/worker-cloudflare/wrangler.example.toml) 为同目录的 wrangler.toml。也可以执行这条跨平台命令，目标文件已存在时会停止，避免覆盖已有配置。

~~~sh
node -e "const fs=require('node:fs'),p='packages/worker-cloudflare/wrangler';fs.copyFileSync(p+'.example.toml',p+'.toml',fs.constants.COPYFILE_EXCL)"
~~~

在新文件里把 YOUR_KV_ID 和 YOUR_D1_ID 分别换成上一步的两个 ID。如果用了其他数据库名或桶名，同步修改 database_name 和 bucket_name。保留 SillyKV、SillyDB、SillyR2 三个 binding 名称。若账号已有同名 Worker，请先修改顶部 name，避免覆盖旧站点。

### 3. 首次发布并限制访问

保持 ACCESS_READY = "false"，执行以下命令。

~~~sh
npm run deploy
~~~

记录终端给出的 https://minist-personal.你的子域名.workers.dev 地址。首次发布只开放静态页面和 /api/health，其他个人 API 返回 403。完成下面的保护步骤后再输入模型密钥。

1. 在 Workers & Pages 打开刚发布的 Worker，进入 Settings → Domains & Routes，在生产 workers.dev 地址旁的菜单中启用 Cloudflare Access。首次使用时按提示建立 Zero Trust 团队。
2. 在 Zero Trust 的 Access 应用中查看该站点的策略。使用 Allow 和 Emails，只允许自己的邮箱，移除范围更宽的策略。保护整个域名，包括 /api/* 和 /v1/*。
3. 用无痕窗口打开首页和 /api/me，确认未登录时都要求登录。若能直接看到网页或 JSON，请先检查域名和策略。模板关闭了预览地址。不要另开未经保护的访问入口。
4. 在本地 wrangler.toml 把 ACCESS_READY 改为 "true"，再次运行 npm run deploy。登录后访问 /api/me，确认返回的 source 为 access。再用未登录窗口复查访问限制。

该开关仅用于控制上线顺序。Worker 依赖 Cloudflare Access 在入口验证身份，读取其注入的邮箱头，本身不独立验证 JWT。仅向本人开放，勿将其用作多人共享服务。更换域名时先关闭开关，再为新入口配置保护。

参考 [Cloudflare 的 Workers 访问控制说明](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/) 和 [启用 Access 的步骤](https://developers.cloudflare.com/changelog/post/2025-10-03-one-click-access-for-workers/)。

### 4. 发出第一条消息

1. 打开站点，点「去设置」→「管理供应商」。填写供应商提供的 HTTPS 地址、模型 ID 和 API Key。兼容 OpenAI 的地址可以填到 /v1，程序会补齐 /chat/completions。
2. 聊天方式选 Cloudflare Worker，中转地址留空，使用当前站点。支持浏览器跨域调用的供应商也可选直连。
3. 打开「角色」，导入 [小满](examples/characters/sample-xiaoman.json)，选中角色后发送一条消息。
4. 如果需要跨设备恢复，单独把云同步后端设为 Cloudflare Worker，地址也留空。在「同步」页确认身份后上传，再在另一台设备用同一邮箱登录并恢复。覆盖前先导出本地备份。

模型请求会把对话上下文发给供应商。使用中转时密钥随请求经过自己的 Worker。同步备份排除供应商密钥，但包含个人聊天内容。不要提交个人配置、聊天导出文件或密钥。清除站点数据可能丢失本地记录。

## 常见问题

- **同步返回 403**　检查 Access 登录状态、生产域名、ACCESS_READY 以及修改后是否重新部署。前端和 API 使用同一地址。
- **模型返回 401 或 404**　检查供应商密钥、模型名和接口路径。供应商地址应指向模型服务，中转地址可留空。
- **找不到 dist**　在仓库根目录使用 npm run deploy，它会先构建前端，再上传 Worker 和资源。
- **更新版本**　保留本地 wrangler.toml，更新源码后依次运行 npm ci 和 npm run deploy。保持 Worker 名称和资源绑定一致。

## 开发与验证

~~~sh
npm run dev:tavern
npm test
npm run typecheck
npm run build
npx wrangler deploy --dry-run --config packages/worker-cloudflare/wrangler.example.toml
~~~

维护者可在构建成功后用 Python 3 运行 pack-pages.py 重新生成 release/minist-pages.zip。开发服务器只启动前端。测试默认跳过两项依赖外部预设的用例，可通过 MEOW_PRESET 指定本地预设 JSON 路径。最后一条命令仅验证打包，不创建云资源。

## 许可与致谢

采用 [GNU AGPL v3](LICENSE)。人物卡解析逻辑改编自 [SillyTavern](https://github.com/SillyTavern/SillyTavern)。感谢原项目及社区贡献者。

