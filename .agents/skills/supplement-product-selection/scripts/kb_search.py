#!/usr/bin/env python3
"""在本地营养知识库里按关键词找原文，并带上「文档 + 页码」。

用法：
    python3 kb_search.py "copper oxide" "iron bioavailability" --limit 5
    python3 kb_search.py "vitamin b12" --repo /Users/zhaochen/Documents/SevenKitchen

输出：每条一段，格式
    [1] SACN5_15.pdf（nrc-...-SACN5-15）第 10 页
        ...原文片段...

知识库位置：<repo>/docs/knowledge-base/source-layer/*.json（每个文档一个文件，
含 sections[].pageNo 与 paragraphs[].text）。页码由段落所属 section 决定。
"""
import argparse
import glob
import html
import json
import os
import re
import sys


def find_repo(explicit: str | None) -> str:
    candidates = [explicit, os.getcwd(), "/Users/zhaochen/Documents/SevenKitchen"]
    for base in candidates:
        if not base:
            continue
        path = os.path.join(base, "docs", "knowledge-base", "source-layer")
        if os.path.isdir(path):
            return base
    print("找不到知识库：请用 --repo 指定 SevenKitchen 仓库根目录", file=sys.stderr)
    sys.exit(2)


def load_docs(repo: str):
    pattern = os.path.join(repo, "docs", "knowledge-base", "source-layer", "*.json")
    for path in sorted(glob.glob(pattern)):
        if os.path.basename(path).startswith("_"):
            continue
        try:
            data = json.load(open(path, encoding="utf-8"))
        except Exception:
            continue
        if not isinstance(data, dict) or "paragraphs" not in data:
            continue
        section_page = {
            section.get("id"): section.get("pageNo") for section in data.get("sections", [])
        }
        yield {
            "docId": data.get("docId") or os.path.basename(path),
            "title": data.get("title") or data.get("docId") or os.path.basename(path),
            "section_page": section_page,
            "paragraphs": data["paragraphs"],
        }


def clean(text: str, limit: int = 320) -> str:
    text = html.unescape(re.sub(r"\s+", " ", text or "")).strip()
    return text[:limit] + ("…" if len(text) > limit else "")


# 参考文献条目：「作者, A., …」开头且带年份，对判断形态没用，直接跳过
REFERENCE_ENTRY = re.compile(r"^[A-Z][A-Za-z\-']+,\s+[A-Z]\.", re.UNICODE)


def is_reference(text: str) -> bool:
    head = (text or "").strip()[:220]
    return bool(REFERENCE_ENTRY.match(head)) and bool(re.search(r"(19|20)\d{2}", head))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("queries", nargs="+")
    parser.add_argument("--limit", type=int, default=5)
    parser.add_argument("--repo")
    args = parser.parse_args()

    repo = find_repo(args.repo)
    needles = [q.lower() for q in args.queries]
    hits = []

    for doc in load_docs(repo):
        for paragraph in doc["paragraphs"]:
            raw = paragraph.get("text") or ""
            text = raw.lower()
            if not text:
                continue
            if is_reference(raw):
                continue
            if any(needle in text for needle in needles):
                page = doc["section_page"].get(paragraph.get("sectionId"))
                hits.append((doc, paragraph, page))
                if len(hits) >= args.limit * 12:
                    break

    if not hits:
        print("知识库里没有命中。换同义词再试（例如 chelate / organic / oxide / bioavailability）。")
        return

    for index, (doc, paragraph, page) in enumerate(hits[: args.limit], start=1):
        where = f"第 {page} 页" if page else "无页码（电子书，引用时写章节）"
        print(f"[{index}] {doc['title']}（{doc['docId']}）{where}")
        print(f"    {clean(paragraph.get('text'))}")
        print()


if __name__ == "__main__":
    main()
