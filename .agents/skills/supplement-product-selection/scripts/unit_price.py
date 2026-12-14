#!/usr/bin/env python3
"""把「每瓶多少钱」换算成「每 1000 单位有效成分多少钱」，按便宜到贵排序。

用法（从 ih_search 的 JSON 传进来）：
    python3 ih_search.py "copper" --limit 12 | python3 unit_price.py
    python3 ih_search.py "copper" --limit 12 | python3 unit_price.py --serving-units 2

口径：
- 矿物质按**元素量**（标签上的 elemental amount），不按化合物总量；
- 鱼油按 EPA+DHA 合计；
- 维生素按标示量（A/D/E 用 IU）；
- 含量与粒数只从**商品标题**里读；标题没写就标「标题没写含量」，不算单价（不猜）。
- 默认假设「每份 = 1 粒/片」，如果标签写 2 粒，用 --serving-units 2 重算。

输出是 Markdown 表，直接贴进结论。
"""
import argparse
import json
import re
import sys

AMOUNT = re.compile(
    r"([\d,]+(?:\.\d+)?)\s*(mg|mcg|µg|ug|g|iu|billion|亿)",
    re.IGNORECASE,
)
COUNT = re.compile(
    r"(\d[\d,]*)\s*(?:[A-Za-z]+\s+){0,2}(tablets?|capsules?|soft\s*gels?|veg(?:gie)?\s*caps?|vegcaps?|lozenges?|pastilles?|gummies?|count|片|粒|胶囊)",
    re.IGNORECASE,
)

TO_MG = {"g": 1000.0, "mg": 1.0, "mcg": 0.001, "µg": 0.001, "ug": 0.001}


def parse_name(name: str) -> tuple[float | None, str, int | None]:
    """从标题里读「每粒含量」与「一瓶多少粒」。读不到就返回 None。"""
    amount = unit = None
    for match in AMOUNT.finditer(name):
        value = float(match.group(1).replace(",", ""))
        unit_text = match.group(2).lower()
        # 跳过 "120 Tablets" 里被误认的数字：只有带 mg/mcg/g/iu/billion 才算含量
        if unit_text in TO_MG or unit_text in {"iu", "billion", "亿"}:
            amount, unit = value, unit_text
            break

    count = None
    for match in COUNT.finditer(name):
        count = int(match.group(1).replace(",", ""))
    return amount, unit or "", count


def to_mg(amount: float, unit: str) -> float | None:
    if unit in TO_MG:
        return amount * TO_MG[unit]
    return None


def convert(amount: float, unit: str, basis_unit: str) -> float | None:
    """把含量换算到统一的比价单位（mg / mcg / g / iu）。"""
    if unit in {"iu", "billion", "亿"} or basis_unit in {"iu", "billion", "亿"}:
        return amount if unit == basis_unit else None
    mg = to_mg(amount, unit)
    if mg is None:
        return None
    return mg / TO_MG[basis_unit] if basis_unit in TO_MG else None


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--serving-units", type=float, default=1.0)
    parser.add_argument("--basis-unit", choices=["mg", "mcg", "g", "iu"], help="比价单位，默认取表里最常见的")
    args = parser.parse_args()

    try:
        items = json.load(sys.stdin)
    except json.JSONDecodeError:
        print("输入不是 JSON；先跑 ih_search.py", file=sys.stderr)
        sys.exit(2)

    parsed = []
    for item in items:
        amount, unit, count = parse_name(item.get("name", ""))
        parsed.append((item, amount, unit, count))

    # 比价单位跟着商品走：铜用 mg，B12/硒用 mcg，维 D 用 IU
    units = [unit for _, amount, unit, _ in parsed if amount is not None and unit]
    basis_unit = args.basis_unit or (max(set(units), key=units.count) if units else "mg")

    rows = []
    for item, amount, unit, count in parsed:
        price = item.get("priceCny")
        per_1000 = None
        note = ""
        basis = convert(amount, unit, basis_unit) if amount is not None else None

        if amount is None or count is None or not price:
            note = "标题没写含量或粒数，不算单价"
        elif basis is None:
            note = f"单位 {unit} 与比价单位 {basis_unit} 不一致"
        elif basis <= 0:
            note = "标题里的含量读成 0，不算单价"
        else:
            servings = count / args.serving_units
            per_serving_price = price / servings
            per_1000 = per_serving_price / basis * 1000
            note = f"按每份 {args.serving_units:g} 粒估算"

        rows.append(
            {
                "name": item.get("name", ""),
                "url": item.get("url", ""),
                "price": price,
                "count": count,
                "amount": None if amount is None else f"{amount:g}{unit}",
                "per1000": None if per_1000 is None else round(per_1000, 2),
                "note": note,
            }
        )

    priced = sorted([r for r in rows if r["per1000"] is not None], key=lambda r: r["per1000"])
    unpriced = [r for r in rows if r["per1000"] is None]

    print(f"按 **每 1000 {basis_unit}** 比价\n")
    print("| 商品 | 到手价 | 规格 | 每份含量 | 每 1000 单位 | 说明 |")
    print("|---|---|---|---|---|---|")
    for row in priced + unpriced:
        per1000 = "—" if row["per1000"] is None else f"¥{row['per1000']}"
        price = "—" if row["price"] is None else f"¥{row['price']}"
        count = "—" if row["count"] is None else f"{row['count']}"
        amount = row["amount"] or "—"
        print(f"| {row['name']} | {price} | {count} | {amount} | {per1000} | {row['note']} |")


if __name__ == "__main__":
    main()
