# minist · MiniTavern

> **上游仓库** · [atlaswong2018-hash/minist](https://github.com/atlaswong2018-hash/minist)  
> 本开源版基于上游项目整理，采用 Cloudflare 单 Worker 部署。

在自己的 Cloudflare 账号上部署一个个人 AI 酒馆。浏览器用 IndexedDB 保存角色、世界书、预设和聊天记录。你可以直连模型供应商，也可以让同一个 Worker 中转流式请求，或手动同步数据到云端。

支持 PNG / JSON 角色卡、世界书、预设导入和手机端使用。[示例目录](examples/README.md)里有可直接导入的角色「小满」和配套世界书。

## 网页部署

**[打开 GitHub 关联部署教程](DEPLOY.md)** · [Fork 仓库](https://github.com/tanqi625/minist-public/fork) · [进入 Cloudflare](https://dash.cloudflare.com/)

在 GitHub Fork 本仓库，进入 Cloudflare 的 **Workers 和 Pages → 创建应用程序 → 来自 Git 仓库 → 使用 GitHub 继续**。选择自己的 minist-public 仓库，点「下一步」。清空可选的构建命令，保留默认部署命令和根目录，关闭预览构建，点击「部署」。Cloudflare 根据根目录的 [wrangler.toml](wrangler.toml) 自动构建，用一个 Worker 提供静态资源和 API，并创建 KV 与 D1。R2 图片存储可选。

默认仅开放页面和健康检查。使用本地直连时可以关闭云同步。需要中转或同步时，请先对整个正式域名启用 Cloudflare Access，仅允许自己的邮箱，再设置文本变量 ACCESS_READY 为 true。

## 许可与致谢

采用 [GNU AGPL v3](LICENSE)。人物卡解析逻辑改编自 [SillyTavern](https://github.com/SillyTavern/SillyTavern)。感谢原项目及社区贡献者。
