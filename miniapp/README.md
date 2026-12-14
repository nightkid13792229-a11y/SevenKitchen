# SevenKitchen MiniApp

uni-app（Vue 3 + TypeScript）微信小程序，同时承载顾客端与员工端页面。

> 本文件仅作模块入口。开发、联调、预览与体验版上传硬规则一律以根目录 [AGENTS.md](../AGENTS.md) 与 [README.md](../README.md) 为准。

## 常用命令

```bash
cd miniapp
npm install
npm run preview           # 联调预览 → dist/dev/mp-weixin
npm run build:mp-weixin   # 发布构建 → dist/build/mp-weixin
npm run test              # 单元测试
```

## 关键约定

- 本地开发默认 API 地址：`http://127.0.0.1:3011/api/v1`
- 微信开发者工具打开目录：联调打开 `miniapp/dist/dev/mp-weixin`，发布构建打开 `miniapp/dist/build/mp-weixin`
- 小程序只上传体验版，不发布正式版；统一在仓库根执行 `bash scripts/upload-trial.sh "说明"`（须先合并 `main`）
- 员工端 UI 规范：[docs/员工端UI规范.md](../docs/员工端UI规范.md)
