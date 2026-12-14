# SevenKitchen Backend

NestJS + Prisma + PostgreSQL 后端服务（统一 API 前缀 `/api/v1`）。

> 本文件仅作模块入口。项目规则、协作流程、部署授权与字段约定一律以根目录 [AGENTS.md](../AGENTS.md) 与 [README.md](../README.md) 为准。

## 常用命令

```bash
cd backend
npm install
npm run start:check:miniapp   # 先检查本地后端是否已可用
npm run start:dev:miniapp     # 本地联调（默认 http://127.0.0.1:3011）
npx tsc --noEmit              # 自检（联调期间不要跑 npm run build）
npm test                      # 单元测试
```

## 关键参考

- 字段唯一真源：`backend/prisma/schema.prisma`（变更只走 Prisma migration）
- 命名与验证规范：[docs/DATABASE_NAMING_CONVENTIONS.md](../docs/DATABASE_NAMING_CONVENTIONS.md)
- API 契约与 Swagger：[docs/05_API_Specs.md](../docs/05_API_Specs.md)（本地 Swagger：`http://127.0.0.1:3011/api/docs`）
- 架构与域地图：[docs/07_Core_Architecture.md](../docs/07_Core_Architecture.md)
- 生产部署：`bash backend/scripts/remote_deploy_v2.sh`（须先合并 `main`）
