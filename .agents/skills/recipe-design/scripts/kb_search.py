#!/usr/bin/env python3
"""SevenKitchen 离线营养知识库检索工具（仅依赖 Python 3 标准库）。

数据来源：
  <repo>/docs/knowledge-base/source-layer/*.json  （原文段落与章节页码）
  <repo>/docs/knowledge-base/tables/*.json        （结构化营养指标表）

用法：
  python3 kb_search.py catalog [--filter kw]
  python3 kb_search.py find "pancreatitis" "low fat" [--doc acvim] [--limit 8]
  python3 kb_search.py read <docId或关键词> [--section ID] [--page N] [--offset 0] [--limit 15]
  python3 kb_search.py table <tableId或关键词> [--limit 5]
"""
import argparse
import collections
import glob
import html
import json
import os
import re
import sys
from typing import Optional

REFERENCE_ENTRY = re.compile(r"^[A-Z][A-Za-z\-']+,\s+[A-Z]\.", re.UNICODE)


def find_repo(explicit: Optional[str]) -> str:
    candidates = [explicit, os.getcwd(), "/Users/zhaochen/Documents/SevenKitchen"]
    for base in candidates:
        if not base:
            continue
        if os.path.isdir(os.path.join(base, "docs", "knowledge-base", "source-layer")):
            return base
    print("找不到知识库目录，请用 --repo 指定 SevenKitchen 仓库根路径", file=sys.stderr)
    sys.exit(2)


def clean_text(text: str, limit: int = 380) -> str:
    normalized = html.unescape(re.sub(r"\s+", " ", text or "")).strip()
    if limit and len(normalized) > limit:
        return normalized[:limit] + "…"
    return normalized


def is_reference(text: str) -> bool:
    head = (text or "").strip()[:220]
    return bool(REFERENCE_ENTRY.match(head)) and bool(re.search(r"(19|20)\d{2}", head))


def iter_docs(repo: str, doc_filter: Optional[str] = None):
    pattern = os.path.join(repo, "docs", "knowledge-base", "source-layer", "*.json")
    needle = (doc_filter or "").lower().strip()
    for path in sorted(glob.glob(pattern)):
        name = os.path.basename(path)
        if name.startswith("_"):
            continue
        if needle and needle not in name.lower():
            continue
        try:
            with open(path, encoding="utf-8") as fh:
                data = json.load(fh)
        except Exception:
            continue
        if not isinstance(data, dict) or "paragraphs" not in data:
            continue
        section_page = {s.get("id"): s.get("pageNo") for s in data.get("sections", [])}
        section_title = {s.get("id"): (s.get("title") or "") for s in data.get("sections", [])}
        yield {
            "file": name,
            "docId": data.get("docId") or name,
            "title": data.get("title") or data.get("docId") or name,
            "pages": data.get("pages"),
            "sections": data.get("sections", []),
            "section_page": section_page,
            "section_title": section_title,
            "paragraphs": data["paragraphs"],
        }


def iter_tables(repo: str):
    pattern = os.path.join(repo, "docs", "knowledge-base", "tables", "*.json")
    for path in sorted(glob.glob(pattern)):
        try:
            with open(path, encoding="utf-8") as fh:
                data = json.load(fh)
        except Exception:
            continue
        if isinstance(data, dict):
            yield data


def cmd_catalog(repo: str, args: argparse.Namespace) -> None:
    counts: collections.Counter[str] = collections.Counter()
    samples: dict[str, list[str]] = collections.defaultdict(list)
    total_docs = 0
    for doc in iter_docs(repo, args.filter):
        total_docs += 1
        prefix = doc["docId"].split("-", 1)[0]
        counts[prefix] += 1
        if len(samples[prefix]) < 2:
            samples[prefix].append(doc["docId"])
    table_count = len(glob.glob(os.path.join(repo, "docs", "knowledge-base", "tables", "*.json")))
    print(f"文档总数：{total_docs}｜结构化表格数：{table_count}")
    for prefix, count in sorted(counts.items(), key=lambda kv: (-kv[1], kv[0])):
        print(f"  - {prefix}: {count} 篇（例：{', '.join(samples[prefix])}）")


def cmd_find(repo: str, args: argparse.Namespace) -> None:
    needles = [q.lower().strip() for q in args.queries if q.strip()]
    hits = []
    for doc in iter_docs(repo, args.doc):
        doc_hay = f"{doc['title']} {doc['docId']}".lower()
        doc_bonus = sum(15 for n in needles if n in doc_hay)
        for para in doc["paragraphs"]:
            raw = para.get("text") or ""
            low = raw.lower()
            if not low or is_reference(raw):
                continue
            matched_terms = [n for n in needles if n in low]
            if not matched_terms:
                continue
            sec_title = (doc["section_title"].get(para.get("sectionId")) or "").lower()
            sec_bonus = sum(10 for n in needles if n in sec_title)
            freq_bonus = sum(min(low.count(n), 6) * 2 for n in matched_terms)
            score = len(matched_terms) * 20 + doc_bonus + sec_bonus + freq_bonus
            page = para.get("pageStart") or doc["section_page"].get(para.get("sectionId"))
            hits.append((score, doc, para, page))
    hits.sort(key=lambda item: (-item[0], item[1]["docId"]))
    if not hits:
        print("未命中。可尝试中英文同义词或用 --doc 指定文档前缀。")
        return

    max_per_doc = args.limit if args.doc else max(1, args.max_per_doc)
    selected = []
    per_doc: collections.Counter[str] = collections.Counter()
    for item in hits:
        doc_id = item[1]["docId"]
        if per_doc[doc_id] >= max_per_doc:
            continue
        per_doc[doc_id] += 1
        selected.append(item)
        if len(selected) >= args.limit:
            break

    for idx, (_score, doc, para, page) in enumerate(selected, start=1):
        where = f"第 {page} 页" if page else f"章节 {para.get('sectionId') or '-'}"
        print(f"[{idx}] {doc['title']}（{doc['docId']}）{where}")
        print(f"    {clean_text(para.get('text') or '')}\n")


def cmd_read(repo: str, args: argparse.Namespace) -> None:
    matched = list(iter_docs(repo, args.doc))
    if not matched:
        print(f"未找到包含 '{args.doc}' 的文档", file=sys.stderr)
        sys.exit(1)
    doc = matched[0]
    paras = []
    for para in doc["paragraphs"]:
        page = para.get("pageStart") or doc["section_page"].get(para.get("sectionId"))
        if args.section and para.get("sectionId") != args.section:
            continue
        if args.page is not None and page != args.page:
            continue
        paras.append((page, para))
    sliced = paras[args.offset : args.offset + args.limit]
    print(f"# {doc['title']}（{doc['docId']}）共 {len(paras)} 段，展示 {len(sliced)} 段\n")
    for page, para in sliced:
        where = f"p.{page}" if page else (para.get("sectionId") or "-")
        print(f"[{where}] {clean_text(para.get('text') or '', limit=1200)}\n")


def print_table(tbl: dict, max_rows: int = 40) -> None:
    print(f"### {tbl.get('tableId')}｜{tbl.get('caption') or ''}")
    meta = [x for x in (tbl.get("doc"), f"p.{tbl['page']}" if tbl.get("page") else None, tbl.get("levelLabel")) if x]
    if meta:
        print("来源：" + " ｜ ".join(str(m) for m in meta))
    cols = tbl.get("columns") or []
    if cols:
        print("列：" + " | ".join(str(c) for c in cols))
    rows = tbl.get("rows") or []
    for row in rows[:max_rows]:
        print("  " + " | ".join("" if v is None else str(v) for v in row))
    if len(rows) > max_rows:
        print(f"  …（共 {len(rows)} 行，已截断）")
    print()


def cmd_table(repo: str, args: argparse.Namespace) -> None:
    needle = args.query.lower().strip()
    exact = []
    fuzzy = []
    for tbl in iter_tables(repo):
        tid = str(tbl.get("tableId") or "")
        if tid.lower() == needle:
            exact.append(tbl)
            continue
        hay = " ".join(
            [
                tid,
                str(tbl.get("caption") or ""),
                str(tbl.get("doc") or ""),
                str(tbl.get("levelLabel") or ""),
                " ".join(str(c) for c in (tbl.get("columns") or [])),
            ]
        ).lower()
        if needle in hay:
            fuzzy.append(tbl)
            continue
        rows = tbl.get("rows") or []
        if any(needle in " ".join(str(v) for v in r).lower() for r in rows[:80]):
            fuzzy.append(tbl)

    results = exact if exact else fuzzy[: args.limit]
    if not results:
        print("未命中表格。可先用 catalog 查看规模或换关键词（如 dry matter / calcium / FEDIAF-III-3a）。")
        return
    for tbl in results:
        print_table(tbl)


def main() -> None:
    common = argparse.ArgumentParser(add_help=False)
    common.add_argument("--repo", help="SevenKitchen 仓库根目录")

    parser = argparse.ArgumentParser(description="SevenKitchen 离线知识库检索", parents=[common])
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("catalog", help="列出知识库文档分组与表格数量", parents=[common])
    p.add_argument("--filter")

    p = sub.add_parser("find", help="关键词检索原文段落（按标题/章节/词频加权排序）", parents=[common])
    p.add_argument("queries", nargs="+")
    p.add_argument("--doc", help="按文件名/docId 前缀过滤")
    p.add_argument("--limit", type=int, default=8)
    p.add_argument("--max-per-doc", type=int, default=2, help="未指定 --doc 时每篇文档最多返回条数")

    p = sub.add_parser("read", help="读取指定文档内容", parents=[common])
    p.add_argument("doc")
    p.add_argument("--section")
    p.add_argument("--page", type=int)
    p.add_argument("--offset", type=int, default=0)
    p.add_argument("--limit", type=int, default=15)

    p = sub.add_parser("table", help="查询结构化营养指标表", parents=[common])
    p.add_argument("query")
    p.add_argument("--limit", type=int, default=5)

    args = parser.parse_args()
    repo = find_repo(args.repo)
    if args.command == "catalog":
        cmd_catalog(repo, args)
    elif args.command == "find":
        cmd_find(repo, args)
    elif args.command == "read":
        cmd_read(repo, args)
    elif args.command == "table":
        cmd_table(repo, args)


if __name__ == "__main__":
    main()
