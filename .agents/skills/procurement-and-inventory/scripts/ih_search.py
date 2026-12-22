#!/usr/bin/env python3
"""在 iHerb 中国站按关键词搜索，返回「商品名 + 链接 + 人民币价 + 每份价」。

用法：
    python3 ih_search.py "copper" --limit 12
    python3 ih_search.py "methylcobalamin" --limit 10

实现：直连 cn.iherb.com 会被 403，所以走 r.jina.ai 阅读代理。
只返回页面上真实出现的价格；读不到就留空，不估算。
"""
import argparse
import json
import re
import subprocess
import sys
import urllib.parse

PRODUCT_LINK = re.compile(r"\[\]\((https://cn\.iherb\.com/pr/[^)\s\"]+)\s+\"([^\"]+)\"\)")
PRICE = re.compile(r"¥([0-9]+(?:\.[0-9]+)?)\(¥([0-9]+(?:\.[0-9]+)?)/serving\)")
RATING_NAME = re.compile(r"^\d+(?:\.\d+)?/5")


def fetch(url: str) -> str:
    result = subprocess.run(
        ["curl", "-sL", "--max-time", "40", f"https://r.jina.ai/{url}"],
        capture_output=True,
        text=True,
    )
    return result.stdout or ""


def search(keyword: str, limit: int) -> list[dict]:
    url = f"https://cn.iherb.com/search?kw={urllib.parse.quote(keyword)}"
    text = fetch(url)
    if not text.strip():
        return []

    lines = text.splitlines()
    items: list[dict] = []
    seen: set[str] = set()

    for index, line in enumerate(lines):
        match = PRODUCT_LINK.search(line)
        if not match:
            continue
        link, name = match.group(1), match.group(2).strip()
        if RATING_NAME.match(name):
            continue
        product_id = link.rstrip("/").split("/")[-1]
        if product_id in seen:
            continue
        seen.add(product_id)

        price = per_serving = None
        for probe in lines[index : index + 25]:
            hit = PRICE.search(probe)
            if hit:
                price = float(hit.group(1))
                per_serving = float(hit.group(2))
                break

        items.append(
            {
                "name": name,
                "url": link,
                "priceCny": price,
                "pricePerServingCny": per_serving,
            }
        )
        if len(items) >= limit:
            break

    return items


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("keyword")
    parser.add_argument("--limit", type=int, default=12)
    args = parser.parse_args()

    items = search(args.keyword, args.limit)
    if not items:
        print("没搜到，或抓取被挡。换英文关键词（如 copper / methylcobalamin）再试。", file=sys.stderr)
        sys.exit(1)
    print(json.dumps(items, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
