#!/usr/bin/env python3
"""SevenKitchen 外部 Agent 食谱设计官方接口 CLI（仅依赖 Python 3 标准库）。

凭据加载优先级（不会回显密码或 token）：
  1. 环境变量 SEVENKITCHEN_TOKEN（或 SEVENKITCHEN_USERNAME / SEVENKITCHEN_PASSWORD）
  2. ~/.config/sevenkitchen/recipe-auth.json
  3. ~/.config/sevenkitchen/shipping-auth.json
  4. ~/.sevenkitchen-auto-buy/config.json

示例：
  python3 recipe_cli.py panorama --pretty
  python3 recipe_cli.py ingredient-stats --pretty
  python3 recipe_cli.py orders-list --limit 5 --pretty
  python3 recipe_cli.py cover-upload /path/to/cover.png --pretty
  python3 recipe_cli.py api GET "/recipe-designer/drafts/<id>" --pretty
"""
import argparse
import json
import mimetypes
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid
from typing import Any, Optional

CREDENTIAL_CANDIDATES = (
    "~/.config/sevenkitchen/recipe-auth.json",
    "~/.config/sevenkitchen/shipping-auth.json",
    "~/.sevenkitchen-auto-buy/config.json",
)


def normalize_api_base(raw: str) -> str:
    base = (raw or "").strip().rstrip("/")
    if not base:
        return ""
    if not base.endswith("/api/v1"):
        base = f"{base}/api/v1"
    return base


def _pick(data: dict, *keys: str) -> Optional[str]:
    for key in keys:
        val = data.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
    return None


def load_credentials() -> dict:
    env_base = normalize_api_base(os.environ.get("SEVENKITCHEN_API_BASE", ""))
    env_token = os.environ.get("SEVENKITCHEN_TOKEN", "").strip()
    env_user = os.environ.get("SEVENKITCHEN_USERNAME", "").strip()
    env_pass = os.environ.get("SEVENKITCHEN_PASSWORD", "").strip()

    if env_base and (env_token or (env_user and env_pass)):
        return {
            "apiBaseUrl": env_base,
            "token": env_token or None,
            "username": env_user or None,
            "password": env_pass or None,
            "source": "env",
        }

    for candidate in CREDENTIAL_CANDIDATES:
        path = os.path.expanduser(candidate)
        if not os.path.isfile(path):
            continue
        try:
            with open(path, encoding="utf-8") as fh:
                raw = json.load(fh)
        except Exception:
            continue
        if not isinstance(raw, dict):
            continue
        api_obj = raw.get("api") if isinstance(raw.get("api"), dict) else {}
        base = normalize_api_base(
            env_base
            or _pick(raw, "apiBaseUrl", "api_base_url", "baseUrl", "base_url")
            or _pick(api_obj, "apiBaseUrl", "baseUrl", "base_url")
            or ""
        )
        token = env_token or _pick(raw, "token", "accessToken") or _pick(api_obj, "token")
        username = (
            env_user
            or _pick(raw, "username", "adminUsername", "account")
            or _pick(api_obj, "username", "adminUsername")
        )
        password = (
            env_pass
            or _pick(raw, "password", "adminPassword")
            or _pick(api_obj, "password", "adminPassword")
        )
        if base and (token or (username and password)):
            return {
                "apiBaseUrl": base,
                "token": token,
                "username": username,
                "password": password,
                "source": candidate,
            }

    raise RuntimeError(
        "未找到可用凭据：请配置 ~/.config/sevenkitchen/recipe-auth.json"
        "（或复用 shipping-auth.json / SEVENKITCHEN_* 环境变量）"
    )


class SevenKitchenClient:
    def __init__(self, creds: dict):
        self.base = creds["apiBaseUrl"]
        self.token: Optional[str] = creds.get("token")
        self.username: Optional[str] = creds.get("username")
        self.password: Optional[str] = creds.get("password")

    def ensure_token(self) -> str:
        if self.token:
            return self.token
        if not (self.username and self.password):
            raise RuntimeError("凭据缺少 token 或 username/password")
        res = self._send(
            "POST",
            "/auth/admin-login",
            body={"username": self.username, "password": self.password},
            auth=False,
        )
        data = res.get("data") if isinstance(res, dict) else None
        token = (data or {}).get("token") or (data or {}).get("accessToken")
        if not token:
            raise RuntimeError("登录成功但未返回 token")
        self.token = token
        return token

    def _send(
        self,
        method: str,
        path: str,
        params: Optional[dict] = None,
        body: Any = None,
        auth: bool = True,
        timeout: int = 60,
    ) -> Any:
        clean_path = path if path.startswith("/") else f"/{path}"
        if clean_path.startswith("/api/v1/"):
            clean_path = clean_path[len("/api/v1") :]
        url = f"{self.base}{clean_path}"
        if params:
            qs = urllib.parse.urlencode(
                {k: v for k, v in params.items() if v is not None and v != ""},
                doseq=True,
            )
            if qs:
                url = f"{url}?{qs}"

        headers = {"Accept": "application/json"}
        data_bytes = None
        if body is not None:
            data_bytes = json.dumps(body, ensure_ascii=False).encode("utf-8")
            headers["Content-Type"] = "application/json; charset=utf-8"
        if auth:
            headers["Authorization"] = f"Bearer {self.ensure_token()}"

        req = urllib.request.Request(url, data=data_bytes, headers=headers, method=method.upper())
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw_text = resp.read().decode("utf-8")
                return json.loads(raw_text) if raw_text else {}
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")[:1200]
            raise RuntimeError(f"HTTP {exc.code} {method.upper()} {clean_path}: {detail}") from None

    def request(
        self,
        method: str,
        path: str,
        params: Optional[dict] = None,
        body: Any = None,
    ) -> Any:
        return self._send(method, path, params=params, body=body, auth=True)

    def upload_file(self, path: str, file_path: str, field_name: str = "file") -> Any:
        if not os.path.isfile(file_path):
            raise RuntimeError(f"文件不存在：{file_path}")
        filename = os.path.basename(file_path)
        content_type = mimetypes.guess_type(filename)[0] or "application/octet-stream"
        with open(file_path, "rb") as fh:
            file_bytes = fh.read()

        boundary = f"----SevenKitchen{uuid.uuid4().hex}"
        body = (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="{field_name}"; filename="{filename}"\r\n'
            f"Content-Type: {content_type}\r\n\r\n"
        ).encode("utf-8") + file_bytes + f"\r\n--{boundary}--\r\n".encode("utf-8")

        clean_path = path if path.startswith("/") else f"/{path}"
        url = f"{self.base}{clean_path}"
        headers = {
            "Accept": "application/json",
            "Content-Type": f"multipart/form-data; boundary={boundary}",
            "Authorization": f"Bearer {self.ensure_token()}",
        }
        req = urllib.request.Request(url, data=body, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=90) as resp:
                raw_text = resp.read().decode("utf-8")
                return json.loads(raw_text) if raw_text else {}
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", errors="replace")[:1200]
            raise RuntimeError(f"HTTP {exc.code} POST {clean_path}: {detail}") from None


def read_payload(args: argparse.Namespace) -> Any:
    if getattr(args, "file", None):
        with open(args.file, encoding="utf-8") as fh:
            return json.load(fh)
    if getattr(args, "json", None):
        return json.loads(args.json)
    return {}


def add_body_args(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--json", help="JSON 字符串请求体")
    parser.add_argument("--file", help="从 JSON 文件读取请求体")


def parse_query_list(items: Optional[list[str]]) -> dict:
    params: dict[str, Any] = {}
    for entry in items or []:
        if "=" not in entry:
            continue
        k, v = entry.split("=", 1)
        params[k.strip()] = v.strip()
    return params


def build_parser() -> argparse.ArgumentParser:
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--pretty", action="store_true", help="格式化 JSON 输出")

    parser = argparse.ArgumentParser(
        description="SevenKitchen 外部 Agent 食谱设计 CLI",
        parents=[common],
    )
    sub = parser.add_subparsers(dest="command", required=True)

    def cmd(name: str, help_text: str, with_body: bool = False) -> argparse.ArgumentParser:
        p = sub.add_parser(name, help=help_text, parents=[common])
        if with_body:
            add_body_args(p)
        return p

    # --- Catalog & Taxonomy ---
    cmd("panorama", "需求分类与在架产品线全景")
    cmd("taxonomy-tree", "获取需求分类树")
    p = cmd("taxonomy-links-set", "设置系列的需求分类挂载", with_body=True)
    p.add_argument("series_id")

    p = cmd("ingredient-stats", "在架产品线食材使用频次统计")
    p.add_argument("--series-id")
    p.add_argument("--exclude-series-id")
    p.add_argument("--include-draft-days", type=int)

    p = cmd("series-list", "获取食谱系列列表")
    p.add_argument("--query")
    p.add_argument("--design-mode", choices=["CATALOG", "ORDER"])

    cmd("series-create", "创建食谱系列", with_body=True)
    p = cmd("series-rename", "重命名食谱系列", with_body=True)
    p.add_argument("series_id")
    p = cmd("series-catalog-insight", "对比当前系列与在架系列")
    p.add_argument("series_id")
    p.add_argument("--draft-id")
    p = cmd("series-release-readiness", "系列上架前检查")
    p.add_argument("series_id")
    p = cmd("series-release-settings", "保存系列发布呈现设置", with_body=True)
    p.add_argument("series_id")
    p = cmd("series-release-draft", "保存已上架系列的待发布改动草稿", with_body=True)
    p.add_argument("series_id")
    p = cmd("series-release", "上架或发布系列改动", with_body=True)
    p.add_argument("series_id")
    p = cmd("series-unpublish", "下架系列")
    p.add_argument("series_id")
    p = cmd("stage-drafts-create", "为系列创建新生命阶段草稿", with_body=True)
    p.add_argument("series_id")
    p = cmd("stage-copy-ingredients", "跨生命阶段复制原料框架", with_body=True)
    p.add_argument("series_id")
    p.add_argument("life_stage")
    p = cmd("stage-duplicate", "复制生命阶段草稿")
    p.add_argument("series_id")
    p.add_argument("life_stage")

    # --- Metadata & Templates ---
    cmd("health-tags", "获取可用健康标签列表（用于 targetHealthTags 与封面角标）")
    p = cmd("recipe-templates", "搜索可复用的模板食谱")
    p.add_argument("--keyword")
    p.add_argument("--kind")

    # --- Draft & Formulation ---
    p = cmd("ingredient-options", "检索库内可选食材与补剂")
    p.add_argument("--q")
    p.add_argument("--type")
    p.add_argument("--category")
    p.add_argument("--nutrient-key")
    p.add_argument("--scenario")
    p.add_argument("--page", type=int)
    p.add_argument("--page-size", "--limit", dest="page_size", type=int, help="每页条数（默认后端分页）")

    for name, text in (
        ("draft-get", "读取草稿详情"),
        ("clinical-plan-get", "读取营养方案"),
        ("clinical-plan-clear", "清空营养方案"),
        ("production-steps-get", "读取制作步骤"),
        ("nutrition-report-generate", "生成/刷新正式营养报告"),
        ("nutrition-report-get", "读取已保存的营养报告"),
        ("launch-readiness", "单草稿发布/入仓前检查"),
        ("assess", "计算营养评估"),
        ("draft-revisions", "基于正式版创建修订草稿"),
        ("draft-revert", "回退草稿至最新正式版"),
    ):
        p = cmd(name, text)
        p.add_argument("draft_id")

    for name, text in (
        ("draft-update", "更新草稿元信息"),
        ("items-sync", "整表同步原料清单与克重"),
        ("solve-supplements", "自动求解补剂克重"),
        ("clinical-plan-set", "写入营养方案"),
        ("production-steps-set", "保存制作步骤"),
        ("presentation-set", "保存呈现文案、设计思路与封面 URL"),
        ("draft-publish", "将单阶段草稿发布为待上架/就绪版本"),
    ):
        p = cmd(name, text, with_body=True)
        p.add_argument("draft_id")

    # --- Custom Orders & Dogs ---
    p = cmd("orders-list", "列出定制食谱订单")
    p.add_argument("--status")
    p.add_argument("--limit", type=int)
    p.add_argument("--page", type=int)

    for name, text in (
        ("order-detail", "读取定制订单详情"),
        ("order-workspace", "读取订单设计工作台"),
        ("order-submit-designs", "批量提交就绪槽位并交付"),
    ):
        p = cmd(name, text)
        p.add_argument("order_id")

    p = cmd("dog-insight", "读取犬只健康档案、历史与同单食谱")
    p.add_argument("dog_id")
    p.add_argument("--draft-id")
    p.add_argument("--recent-days", type=int)

    p = cmd("dog-notes-set", "更新犬只设计备注", with_body=True)
    p.add_argument("dog_id")

    p = cmd("order-design-blank", "新建空白定制设计槽位", with_body=True)
    p.add_argument("order_id")
    p = cmd("order-design-from-template", "从模板创建定制设计槽位", with_body=True)
    p.add_argument("order_id")

    p = cmd("order-design-delete", "删除未交付设计槽位")
    p.add_argument("order_id")
    p.add_argument("design_id")

    p = cmd("order-design-stage-set", "原地切换定制槽位的生命阶段", with_body=True)
    p.add_argument("order_id")
    p.add_argument("design_id")

    p = cmd("order-stage-ready", "加入本单待提交仓库", with_body=True)
    p.add_argument("order_id")
    p.add_argument("design_id")

    p = cmd("order-stage-and-deliver", "入仓并在份数齐备时直接交付", with_body=True)
    p.add_argument("order_id")
    p.add_argument("design_id")

    p = cmd("aftersale-reopen-design", "售后重开定制设计", with_body=True)
    p.add_argument("aftersale_id")

    p = cmd("order-redeliver-batch", "批量重新交付", with_body=True)
    p.add_argument("order_id")

    # --- Cover upload & generic API ---
    p = cmd("cover-upload", "上传封面图到 COS 并返回 URL")
    p.add_argument("image_path")

    p = cmd("api", "通用官方接口调用兜底", with_body=True)
    p.add_argument("method")
    p.add_argument("path")
    p.add_argument("--query", action="append", help="查询参数 k=v，可重复")

    return parser


def dispatch(client: SevenKitchenClient, args: argparse.Namespace) -> Any:
    c = args.command
    if c == "panorama":
        return client.request("GET", "/admin/recipe-taxonomy/panorama")
    if c == "taxonomy-tree":
        return client.request("GET", "/admin/recipe-taxonomy/tree")
    if c == "taxonomy-links-set":
        return client.request("PUT", f"/admin/recipe-taxonomy/series/{args.series_id}/links", body=read_payload(args))
    if c == "ingredient-stats":
        return client.request(
            "GET",
            "/recipe-designer/catalog/ingredient-stats",
            params={
                "seriesId": args.series_id,
                "excludeSeriesId": args.exclude_series_id,
                "includeDraftDays": args.include_draft_days,
            },
        )
    if c == "series-list":
        return client.request(
            "GET",
            "/recipe-designer/series",
            params={"search": args.query, "designMode": args.design_mode},
        )
    if c == "series-create":
        return client.request("POST", "/recipe-designer/series", body=read_payload(args))
    if c == "series-rename":
        return client.request("PATCH", f"/recipe-designer/series/{args.series_id}", body=read_payload(args))
    if c == "series-catalog-insight":
        return client.request(
            "GET",
            f"/recipe-designer/series/{args.series_id}/catalog-insight",
            params={"draftId": args.draft_id},
        )
    if c == "series-release-readiness":
        return client.request("GET", f"/recipe-designer/series/{args.series_id}/release-readiness")
    if c == "series-release-settings":
        return client.request("PATCH", f"/recipe-designer/series/{args.series_id}/release-settings", body=read_payload(args))
    if c == "series-release-draft":
        return client.request("PATCH", f"/recipe-designer/series/{args.series_id}/release-draft", body=read_payload(args))
    if c == "series-release":
        return client.request("POST", f"/recipe-designer/series/{args.series_id}/release", body=read_payload(args))
    if c == "series-unpublish":
        return client.request("POST", f"/recipe-designer/series/{args.series_id}/unpublish")
    if c == "stage-drafts-create":
        return client.request("POST", f"/recipe-designer/series/{args.series_id}/stage-drafts", body=read_payload(args))
    if c == "stage-copy-ingredients":
        return client.request(
            "POST",
            f"/recipe-designer/series/{args.series_id}/stages/{args.life_stage}/copy-ingredients",
            body=read_payload(args),
        )
    if c == "stage-duplicate":
        return client.request(
            "POST",
            f"/recipe-designer/series/{args.series_id}/stages/{args.life_stage}/duplicate",
        )
    if c == "health-tags":
        return client.request("GET", "/admin/recipes/metadata/health-tags")
    if c == "recipe-templates":
        return client.request(
            "GET",
            "/recipe-designer/recipe-templates",
            params={"keyword": args.keyword, "kind": args.kind},
        )
    if c == "ingredient-options":
        return client.request(
            "GET",
            "/recipe-designer/ingredient-options",
            params={
                "search": args.q,
                "type": args.type,
                "category": args.category,
                "nutrientKey": args.nutrient_key,
                "scenario": args.scenario,
                "page": args.page,
                "pageSize": args.page_size,
            },
        )
    if c == "draft-get":
        return client.request("GET", f"/recipe-designer/drafts/{args.draft_id}")
    if c == "draft-update":
        return client.request("PATCH", f"/recipe-designer/drafts/{args.draft_id}", body=read_payload(args))
    if c == "items-sync":
        return client.request("PUT", f"/recipe-designer/drafts/{args.draft_id}/items/sync", body=read_payload(args))
    if c == "assess":
        return client.request("POST", f"/recipe-designer/drafts/{args.draft_id}/assess")
    if c == "solve-supplements":
        return client.request("POST", f"/recipe-designer/drafts/{args.draft_id}/solve-supplements", body=read_payload(args))
    if c == "clinical-plan-get":
        return client.request("GET", f"/recipe-designer/drafts/{args.draft_id}/clinical-plan")
    if c == "clinical-plan-set":
        return client.request("PUT", f"/recipe-designer/drafts/{args.draft_id}/clinical-plan", body=read_payload(args))
    if c == "clinical-plan-clear":
        return client.request("DELETE", f"/recipe-designer/drafts/{args.draft_id}/clinical-plan")
    if c == "production-steps-get":
        return client.request("GET", f"/recipe-designer/drafts/{args.draft_id}/production-steps")
    if c == "production-steps-set":
        return client.request("PATCH", f"/recipe-designer/drafts/{args.draft_id}/production-steps", body=read_payload(args))
    if c == "presentation-set":
        return client.request("PATCH", f"/recipe-designer/drafts/{args.draft_id}/presentation", body=read_payload(args))
    if c == "nutrition-report-generate":
        return client.request("POST", f"/recipe-designer/drafts/{args.draft_id}/nutrition-report")
    if c == "nutrition-report-get":
        return client.request("GET", f"/recipe-designer/drafts/{args.draft_id}/nutrition-report")
    if c == "draft-publish":
        return client.request("POST", f"/recipe-designer/drafts/{args.draft_id}/publish", body=read_payload(args))
    if c == "launch-readiness":
        return client.request("GET", f"/recipe-designer/drafts/{args.draft_id}/launch-readiness")
    if c == "draft-revisions":
        return client.request("POST", f"/recipe-designer/drafts/{args.draft_id}/revisions")
    if c == "draft-revert":
        return client.request("POST", f"/recipe-designer/drafts/{args.draft_id}/revert-to-latest-official")
    if c == "orders-list":
        return client.request(
            "GET",
            "/admin/custom-recipe/orders",
            params={"status": args.status, "pageSize": args.limit, "page": args.page},
        )
    if c == "order-detail":
        return client.request("GET", f"/admin/custom-recipe/orders/{args.order_id}")
    if c == "order-workspace":
        return client.request("GET", f"/recipe-designer/orders/{args.order_id}/workspace")
    if c == "dog-insight":
        return client.request(
            "GET",
            f"/recipe-designer/dogs/{args.dog_id}/design-insight",
            params={"draftId": args.draft_id, "recentDays": args.recent_days},
        )
    if c == "dog-notes-set":
        return client.request("PATCH", f"/recipe-designer/dogs/{args.dog_id}/design-notes", body=read_payload(args))
    if c == "order-design-blank":
        return client.request("POST", f"/recipe-designer/orders/{args.order_id}/designs/blank", body=read_payload(args))
    if c == "order-design-from-template":
        return client.request("POST", f"/recipe-designer/orders/{args.order_id}/designs/from-template", body=read_payload(args))
    if c == "order-design-delete":
        return client.request("DELETE", f"/recipe-designer/orders/{args.order_id}/designs/{args.design_id}")
    if c == "order-design-stage-set":
        return client.request(
            "PATCH",
            f"/recipe-designer/orders/{args.order_id}/designs/{args.design_id}/stage",
            body=read_payload(args),
        )
    if c == "order-stage-ready":
        return client.request(
            "POST",
            f"/recipe-designer/orders/{args.order_id}/designs/{args.design_id}/ready",
            body=read_payload(args),
        )
    if c == "order-stage-and-deliver":
        return client.request(
            "POST",
            f"/recipe-designer/orders/{args.order_id}/designs/{args.design_id}/stage-and-deliver",
            body=read_payload(args),
        )
    if c == "order-submit-designs":
        return client.request("POST", f"/admin/custom-recipe/orders/{args.order_id}/submit-designs")
    if c == "aftersale-reopen-design":
        return client.request(
            "POST",
            f"/recipe-designer/aftersales/{args.aftersale_id}/reopen-design",
            body=read_payload(args),
        )
    if c == "order-redeliver-batch":
        return client.request(
            "POST",
            f"/admin/custom-recipe/orders/{args.order_id}/redeliver-batch",
            body=read_payload(args),
        )
    if c == "cover-upload":
        return client.upload_file("/admin/recipes/upload-image", args.image_path, field_name="file")
    if c == "api":
        body = read_payload(args) if (args.json or args.file) else None
        return client.request(args.method, args.path, params=parse_query_list(args.query), body=body)
    raise RuntimeError(f"未知命令：{c}")


def main() -> None:
    parser = build_parser()
    args = parser.parse_args()
    try:
        creds = load_credentials()
        client = SevenKitchenClient(creds)
        result = dispatch(client, args)
    except Exception as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        sys.exit(1)

    if args.pretty:
        print(json.dumps(result, ensure_ascii=False, indent=2))
    else:
        print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
