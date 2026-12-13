#!/usr/bin/env python3
"""PDF / TXT / XML / HTML / EPUB → 页级 JSON（page-layer）。

一条命令：读归档根 `manifest.csv`（来源ID / 相对路径 / SHA256 / 说明），
逐份解析成 `{source, pages, toc}` 的 JSON，供后端导入 `kb_source/kb_page/kb_block/kb_toc`。

设计真源：`docs/knowledge-base/2026-11-11-kb-v3-design.md` §8
计划：`docs/superpowers/plans/2026-11-11-kb-v3-implementation.md` Task 2

用法：
    python3 docs/knowledge-base/tools/build-page-layer.py \
        --archive "$HOME/Documents/SevenKitchen-knowledge-sources" \
        --out docs/knowledge-base/page-layer \
        [--ids-from docs/knowledge-base/source-layer] \
        [--only sacn5-chapters-SACN5-37] [--collection SACN5] [--force]

约定：
- `source.id` 用稳定文档 ID（`source-layer/<docId>.json` 的文件名，如
  `sacn5-chapters-SACN5-37`）；manifest 的 `来源ID` 在本归档里是**归集键**
  （`SACN5` 一份覆盖 69 个文件，159 行只有 22 个唯一值），不能当文档 ID
  ——否则导入时 69 本书会撞成同一个 id。`来源ID` 只用于校验归档归属。
- 只解析 `--ids-from` 目录文件名对应的 docId；默认目录必须是 159 个，
  不是 159 就先停（防止拿错白名单静默漏解析）。
- 生成物不进 git（见 `docs/knowledge-base/.gitignore`）。
"""

import argparse
import csv
import hashlib
import json
import os
import re
import sys
import zipfile
from html import unescape
from pathlib import Path

try:
    import fitz  # PyMuPDF
except ImportError:  # pragma: no cover - 环境问题要直说
    sys.stderr.write("缺少依赖 PyMuPDF（pip install pymupdf）\n")
    raise

REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_IDS_DIR = REPO_ROOT / "docs" / "knowledge-base" / "source-layer"
EXPECTED_DEFAULT_ID_COUNT = 159

# 非 PDF 按 ~3,000 字切伪页（设计 §8.1）
PSEUDO_PAGE_CHARS = 3000
# 表题/图注只在 bbox 邻近距离内取，不跨页、不猜
CAPTION_MAX_DISTANCE = 80.0
CAPTION_PATTERNS = {
    "table": re.compile(r"(?i)\btable\b"),
    "figure": re.compile(r"(?i)\bfigure\b"),
}
# PDF metadata title 里的排版文件名（QuarkXPress / InDesign）不是标题
JUNK_TITLE_RE = re.compile(r"(?i)\.(qxd|indd|pm\d|fm|doc|docx|pdf)\s*$")
SUPPORTED_PDF = ".pdf"


# --------------------------------------------------------------------------- #
# manifest / docId 白名单
# --------------------------------------------------------------------------- #
def read_manifest(archive: Path):
    path = archive / "manifest.csv"
    if not path.is_file():
        raise SystemExit(f"manifest.csv 不存在：{path}")
    with open(path, encoding="utf-8-sig", newline="") as fh:
        reader = csv.DictReader(fh)
        fields = set(reader.fieldnames or [])
        required = {"来源ID", "相对路径", "SHA256", "说明"}
        missing = required - fields
        if missing:
            raise SystemExit(f"manifest.csv 缺少列：{', '.join(sorted(missing))}")
        rows = []
        for raw in reader:
            row = {k: (v or "").strip() for k, v in raw.items() if k is not None}
            if not row.get("相对路径"):
                continue
            rows.append(row)
    if not rows:
        raise SystemExit(f"manifest.csv 没有数据行：{path}")
    return rows


def normalize_relative_path(rel: str) -> str:
    """归档相对路径 → 稳定 docId 的归一化形式。

    `sacn5/chapters/SACN5_37.pdf` → `sacn5-chapters-SACN5-37`
    （`source-layer` 的 docId 就是这条规则，再按历史规则截断 60 字符）。
    """
    stem = os.path.splitext(rel)[0]
    value = stem.replace("\\", "/").replace("/", "-").replace("_", "-")
    return re.sub(r"-{2,}", "-", value)


def build_manifest_index(rows):
    return {row["相对路径"]: normalize_relative_path(row["相对路径"]) for row in rows}


def find_manifest_row(doc_id, rows, normalized):
    """按 docId 找 manifest 行；找不到/歧义都返回 (row, error)。"""
    candidates = []
    for row in rows:
        name = normalized.get(row["相对路径"], "")
        if not name:
            continue
        if name == doc_id or name[:60] == doc_id:
            candidates.append(row)
        elif name.startswith(doc_id) and len(name) > len(doc_id) and not name[len(doc_id)].isalnum():
            candidates.append(row)
    if len(candidates) == 1:
        return candidates[0], None
    if not candidates:
        return None, f"manifest.csv 里找不到与 docId {doc_id!r} 对应的相对路径"
    paths = ", ".join(row["相对路径"] for row in candidates[:5])
    return None, f"docId {doc_id!r} 在 manifest.csv 里有 {len(candidates)} 个候选：{paths}"


def load_doc_ids(directory: Path):
    if not directory.is_dir():
        raise SystemExit(f"docId 目录不存在：{directory}")
    ids = []
    for path in sorted(directory.iterdir()):
        if not path.is_file() or path.suffix.lower() != ".json":
            continue
        if path.name.startswith("_"):  # _stats.json / _expected-counts.json / _excluded-README.json
            continue
        if path.stem.upper() in {"README", "MANIFEST"}:
            continue
        ids.append(path.stem)
    return ids


# --------------------------------------------------------------------------- #
# 文件级工具
# --------------------------------------------------------------------------- #
def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def collection_from_path(rel: str) -> str:
    first = rel.replace("\\", "/").split("/")[0]
    return first.upper()


def clean_title(value) -> str:
    text = (value or "").strip()
    if not text or text.lower() in {"untitled", "无标题"}:
        return ""
    if JUNK_TITLE_RE.search(text):
        return ""
    return text


def pick_title(manifest_row, metadata, file_path: Path) -> str:
    for candidate in (manifest_row.get("说明", ""), (metadata or {}).get("title", "")):
        title = clean_title(candidate)
        if title:
            return title
    return file_path.name


# --------------------------------------------------------------------------- #
# 文本型资料 → 伪页
# --------------------------------------------------------------------------- #
def strip_markup(markup: str) -> str:
    text = re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", markup)
    text = re.sub(r"(?s)<[^>]+>", "\n", text)
    text = unescape(text)
    lines = [re.sub(r"[ \t\f\v]+", " ", line).strip() for line in text.splitlines()]
    return "\n".join(line for line in lines if line)


def split_pseudo_pages(text: str, target: int = PSEUDO_PAGE_CHARS):
    """按 ~target 字切伪页，优先段落/句号/换行边界。"""
    text = (text or "").strip()
    if not text:
        return [""]
    pages = []
    rest = text
    while len(rest) > target:
        window = rest[:target]
        cut = window.rfind("\n\n")
        if cut < target // 2:
            cut = max(
                window.rfind(". "),
                window.rfind("。"),
                window.rfind("! "),
                window.rfind("? "),
                window.rfind("; "),
            )
        if cut < target // 2:
            cut = window.rfind("\n")
        if cut < target // 2:
            cut = target
        chunk = rest[:cut].strip()
        if chunk:
            pages.append(chunk)
        rest = rest[cut:].strip()
    if rest:
        pages.append(rest)
    return pages


def read_text_source(path: Path):
    suffix = path.suffix.lower()
    if suffix in {".txt", ".md", ".csv"}:
        return path.read_text(encoding="utf-8", errors="replace")
    if suffix in {".xml", ".html", ".htm", ".xhtml"}:
        return strip_markup(path.read_text(encoding="utf-8", errors="replace"))
    if suffix == ".epub":
        chunks = []
        with zipfile.ZipFile(path) as archive:
            names = sorted(
                name
                for name in archive.namelist()
                if name.lower().endswith((".xhtml", ".html", ".htm"))
            )
            for name in names:
                chunks.append(strip_markup(archive.read(name).decode("utf-8", errors="replace")))
        return "\n\n".join(chunk for chunk in chunks if chunk)
    raise ValueError(f"不支持的格式：{suffix or '(无扩展名)'}（仅支持 pdf/txt/xml/html/epub）")


def pseudo_pages(text: str):
    pages = []
    for index, chunk in enumerate(split_pseudo_pages(text), start=1):
        pages.append(
            {
                "pageNo": index,
                "text": chunk,
                "charCount": len(chunk),
                "width": None,
                "height": None,
                "imagePath": None,
                "blocks": [],
            }
        )
    return pages


# --------------------------------------------------------------------------- #
# PDF → 页
# --------------------------------------------------------------------------- #
def first_line(text: str) -> str:
    for line in (text or "").splitlines():
        stripped = line.strip()
        if stripped:
            return stripped
    return ""


def nearest_caption(bbox, text_blocks, kind: str):
    """在 bbox 邻近（上/下）的文本块里取首行；不匹配 Table/Figure 就返回 None。"""
    pattern = CAPTION_PATTERNS[kind]
    best = None
    for other_bbox, text in text_blocks:
        horizontally_overlaps = not (other_bbox[2] < bbox[0] or other_bbox[0] > bbox[2])
        if not horizontally_overlaps:
            continue
        if kind == "table":
            # 表题在表格上方
            if other_bbox[3] > bbox[1] + 2:
                continue
            distance = bbox[1] - other_bbox[3]
        else:
            # 图注在图片下方
            if other_bbox[1] < bbox[3] - 2:
                continue
            distance = other_bbox[1] - bbox[3]
        if distance < -2 or distance > CAPTION_MAX_DISTANCE:
            continue
        if best is None or distance < best[0]:
            best = (distance, text)
    if best is None:
        return None
    line = first_line(best[1])
    return line if line and pattern.search(line) else None


def rect_to_bbox(rect):
    return {
        "x0": round(float(rect[0]), 3),
        "y0": round(float(rect[1]), 3),
        "x1": round(float(rect[2]), 3),
        "y1": round(float(rect[3]), 3),
    }


def page_blocks(page, page_no: int, source_id: str):
    """页内块：正文段落 + 表 + 图，按阅读顺序编号。"""
    raw_blocks = []
    text_blocks = []
    try:
        page_dict = page.get_text("dict")
    except Exception:
        page_dict = {"blocks": []}
    for raw in page_dict.get("blocks", []):
        if raw.get("type") != 0:
            continue
        lines = []
        for line in raw.get("lines", []):
            content = "".join(span.get("text", "") for span in line.get("spans", [])).strip()
            if content:
                lines.append(content)
        if not lines:
            continue
        bbox = raw.get("bbox")
        if not bbox:
            continue
        text = "\n".join(lines)
        text_blocks.append((bbox, text))
        raw_blocks.append({"kind": "paragraph", "bbox": bbox, "text": text, "caption": None})

    # 表：find_tables() 的 bbox，不取行列（表格内容看页图）
    try:
        tables = page.find_tables().tables
    except Exception as exc:  # 个别畸形页会让检测器抛错，不拖垮整份文档
        sys.stderr.write(f"  [warn] p{page_no:04d} find_tables 失败：{exc}\n")
        tables = []
    for table in tables:
        bbox = tuple(table.bbox)
        raw_blocks.append(
            {
                "kind": "table",
                "bbox": bbox,
                "text": None,
                "caption": nearest_caption(bbox, text_blocks, "table"),
            }
        )

    # 图：get_images / get_image_rects 的 bbox
    seen_rects = set()
    try:
        images = page.get_images(full=True)
    except Exception:
        images = []
    for image in images:
        xref = image[0]
        try:
            rects = page.get_image_rects(xref)
        except Exception:
            rects = []
        for rect in rects:
            if rect.width <= 1 or rect.height <= 1:
                continue
            key = (round(rect.x0, 1), round(rect.y0, 1), round(rect.x1, 1), round(rect.y1, 1))
            if key in seen_rects:
                continue
            seen_rects.add(key)
            bbox = (rect.x0, rect.y0, rect.x1, rect.y1)
            raw_blocks.append(
                {
                    "kind": "figure",
                    "bbox": bbox,
                    "text": None,
                    "caption": nearest_caption(bbox, text_blocks, "figure"),
                }
            )

    order = {"paragraph": 0, "table": 1, "figure": 2}
    raw_blocks.sort(
        key=lambda item: (
            round(float(item["bbox"][1]), 1),
            round(float(item["bbox"][0]), 1),
            order.get(item["kind"], 9),
        )
    )
    blocks = []
    for index, item in enumerate(raw_blocks, start=1):
        blocks.append(
            {
                "id": f"{source_id}-p{page_no:04d}-b{index:04d}",
                "kind": item["kind"],
                "bbox": rect_to_bbox(item["bbox"]),
                "text": item["text"],
                "caption": item["caption"],
                "orderIndex": index,
            }
        )
    return blocks


# --------------------------------------------------------------------------- #
# 目录清洗、去噪与确定性抽取（与 backend/scripts/knowledge-v3/toc-extractor.ts 保持同源规则）
# --------------------------------------------------------------------------- #
TOC_MAX_TITLE_LEN = 120
TOC_FILE_NAME_RE = re.compile(
    r"(?i)\.(pdf|xml|txt|epub|html?|docx?|qxd|indd|fm|pm\d|jpe?g|png|gif|svg|aspx)\s*$"
)
TOC_RAW_PDF_ID_RE = re.compile(r"(?i)^d\d{5,}_\d+")
TOC_FIGURE_TITLE_RE = re.compile(r"(?i)^(?:Figures?|Figs?\.?|图|圖|附图)\s*\d")
TOC_URL_QUERY_OR_ASPX_RE = re.compile(r"(?i)(?:\.aspx(?:\?|$)|[?&][A-Za-z0-9_]+(?:=|¼))")
TOC_LONG_UNDERSCORE_RE = re.compile(r"_{4,}")
TOC_REFERENCES_ONLY_RE = re.compile(r"(?i)^(?:references|参考文献|參考文獻)$")
TOC_RUNNING_HEADER_PATTERNS = [
    re.compile(r"(?i)^Small Animal Clinical Nutrition\b"),
    re.compile(r"^\d{3,4}\s+[A-Z][a-zA-Z\s,&:'/-]{2,}$"),
    re.compile(r"(?i)^Chapter\s+\d+\s*$"),
    re.compile(r"(?i)^FEDIAF\s+Nutritional Guidelines\b"),
    re.compile(r"^\d+\s+of\s+\d+$"),
    re.compile(r"(?i)^Treatment Recommendation for CKD\b"),
    re.compile(r"(?i)^WSAVA\s*(全球營養準則|犬猫生殖|管理指南|2022年)"),
    re.compile(r"^管理指南\s*\d+$"),
    re.compile(r"(?i)^Page\s*\d*$"),
    re.compile(r"^E\d{1,3}$"),
    re.compile(r"(?i)^wsava\.org$"),
    re.compile(r"(?i)^(https?://|www\.)"),
    re.compile(r"(?i)^doi\s*:"),
    re.compile(r"(?i)^(ISSN|ISBN)\b"),
    re.compile(r"^PMC\d+$"),
    re.compile(r"^JVIM\d+$"),
    re.compile(r"(?i)^CC\s+BY"),
    re.compile(r"(?i)^John Wiley & Sons\b"),
]
TOC_BOILERPLATE_RE = re.compile(
    r"(?i)^(AFFILIATIONS?|CONTRIBUTING REVIEWERS?|CONFLICT OF INTEREST\b.*|OFF-LABEL\b.*"
    r"|HUMAN ETHICS\b.*|INSTITUTIONAL ANIMAL CARE\b.*|ANIMAL ETHICS\b.*"
    r"|ACKNOWLEDGMENTS?|ACKNOWLEDGEMENTS?|FUNDING\b.*|DISCLAIMER\b.*|PHOTO CREDIT\b.*"
    r"|CORRESPONDENCE\b.*|KEYWORDS?\b.*|ABBREVIATIONS?\b.*|ENDNOTES?|BIBLIOGRAPHY"
    r"|TABLE OF CONTENTS|CONTENTS|TABLE OF FIGURES|LIST OF TABLES|LIST OF FIGURES"
    r"|TABLES AND FIGURES|INDEX|COVER|FOOTNOTE|NOTE|NOTES|RATIONALE|JUSTIFICATION"
    r"|RECOMMENDATION|SUPPORTING INFORMATION|SUPPLEMENTARY\b.*"
    r"|目录|目\s*录|目\s*錄|封面|封底|鸣谢|致谢|免责声明|作者贡献|利益冲突)$"
)
TOC_AUTHOR_AFFILIATION_RE = re.compile(
    r"(?i)\b(DVM|VMD|PhD|DACVN|DACVIM|DECVIM|DACVECC|DECVN|BVSc|MRCVS|DABVP"
    r"|MBA|RVT|VTS|CVT|MS,\s*PhD|University|College of Veterinary|Department of"
    r"|Veterinary Hospital|Veterinary Services|Veterinary (?:Diagnostic )?Laborator(?:y|ies)"
    r"|Diagnostic Laborator(?:y|ies)|Gastrointestinal Laboratory|Laboratories|Laboraties"
    r"|Featured Contributor|School of Veterinary|Medical Center|Pet Nutrition)\b"
)
TOC_CN_AFFILIATION_RE = re.compile(r"(邮编|主译|参译|审校|顾问|组译|作者群|作者：|翻译：|扫码了解更多|专业知识与市场活动)")
TOC_CJK_RE = re.compile(r"[\u4e00-\u9fff]")
TOC_CALLOUT_TITLE_RE = re.compile(r"(?i)^(Table|Box|表)\s*[A-Za-z0-9-]+")
TOC_TITLE_CASE_STOPWORDS = {
    "a", "an", "and", "as", "at", "by", "for", "from", "in", "into", "nor",
    "of", "on", "or", "per", "the", "to", "vs", "vs.", "via", "with", "without",
}
TOC_SENTENCE_TAIL_RE = re.compile(
    r"(?i)\b(in|see|listed in|summarized in|shown in|from|of|and|or|by|to|with|for|as|on|at|the|a|an|are|is|were|was|compare|compared|using|into|than|that|which|includes?|including)\s*$"
)
TOC_SACN5_L1_RE = re.compile(
    r"^(INTRODUCTION|CLINICAL IMPORTANCE|PATIENT ASSESSMENT(?:/MONITORING)?|FEEDING PLAN|REASSESSMENT|REFERENCES)$"
)
TOC_SACN5_FACTORS_L1_RE = re.compile(r"(?i)^(Key|Other)\s+Nutritional\s+Factors$")
TOC_SACN5_CASE_RE = re.compile(r"^CASE\s+(\d+[a-z]?-\d+)\b")
TOC_SACN5_CALLOUT_RE = re.compile(r"^(Table|Box)\s+(\d+[a-z]?-\d+)\.\s*(.*)$")
TOC_SACN5_CORE_TABLE_RE = re.compile(
    r"(?i)(key nutritional factors|recommended levels?|risk factors?|causes?|staging|classification|therapeutic foods?|general therapy|copper|metabolic alterations|clinical signs|diagnostic|reassessment)"
)
TOC_SACN5_REPEATED_SUB_RE = re.compile(
    r"^(?:REQUIREMENTS|ABSORPTION AND TRANSPORT|METABOLISM|FUNCTIONS|DEFICIENCY|TOXICITY|SOURCES|ASSESSMENT|RECOMMENDED ALLOWANCES)$"
)
TOC_WSAVA_BOILERPLATE_L2_RE = re.compile(
    r"(?i)^(References|Checklist|Background|Conclusion|Conclusions|Acknowledgments?|Acknowledgements?|Preamble|Glossary)$"
)


def clean_toc_title(raw: str) -> str:
    text = (raw or "")
    text = text.replace("\u00ad", "")
    text = re.sub(r"[\u200b-\u200d\ufeff\x01-\x08\x0b\x0c\x0e-\x1f]", "", text)
    text = re.sub(r"[\uf0b7\uf0a7•▪●]", " ", text)
    text = re.sub(r"[\r\n\t]+", " ", text)
    text = re.sub(r"\s{2,}", " ", text).strip()
    text = re.sub(r"[.…·]{3,}\s*\d{1,4}\s*$", "", text).strip()
    text = re.sub(r"\s*[*†‡§¶]+$", "", text).strip()
    text = re.sub(r"[:;,\s]+$", "", text).strip()
    text = re.sub(r":([A-Z])", r": \1", text)
    text = re.sub(r"([A-Za-z])-\s+([a-z])", r"\1-\2", text)
    text = re.sub(r"\s*(?:\[[^\[\]]*)?\([^()]*$", "", text)
    text = re.sub(r"\s*\[[^\[\]]*$", "", text)
    text = re.sub(r"[:;,\s]+$", "", text).strip()
    if len(text) > TOC_MAX_TITLE_LEN:
        cut = text[:TOC_MAX_TITLE_LEN]
        last_space = cut.rfind(" ")
        text = (cut[:last_space] if last_space > TOC_MAX_TITLE_LEN * 0.6 else cut).strip()
        text = re.sub(r"\s*(?:\[[^\[\]]*)?\([^()]*$", "", text)
        text = re.sub(r"\s*\[[^\[\]]*$", "", text).rstrip(",;: ").strip()
    return text


def _has_unbalanced_delimiters(text: str) -> bool:
    open_parens = len(re.findall(r"[(（]", text))
    close_parens = len(re.findall(r"[)）]", text))
    if open_parens != close_parens:
        return True
    if text.count("[") != text.count("]"):
        return True
    return False


def is_noise_toc_title(raw_title: str) -> bool:
    title = clean_toc_title(raw_title)
    if not title:
        return True
    min_len = 2 if TOC_CJK_RE.search(title) else 3
    if len(title) < min_len or len(title) > TOC_MAX_TITLE_LEN:
        return True
    if TOC_FILE_NAME_RE.search(title) or TOC_RAW_PDF_ID_RE.search(title):
        return True
    if TOC_FIGURE_TITLE_RE.search(title):
        return True
    if re.match(r"^[*†‡§¶#]", title):
        return True
    if TOC_URL_QUERY_OR_ASPX_RE.search(title) or TOC_LONG_UNDERSCORE_RE.search(title):
        return True
    if _has_unbalanced_delimiters(title):
        return True
    if any(p.search(title) for p in TOC_RUNNING_HEADER_PATTERNS):
        return True
    if TOC_BOILERPLATE_RE.match(title):
        return True
    if "@" in title:
        return True
    if TOC_AUTHOR_AFFILIATION_RE.search(title) or TOC_CN_AFFILIATION_RE.search(title):
        return True
    if re.match(r"^[\d\s.,;:()/\-+–—%<>]+$", title):
        return True
    if re.match(r"^[A-Z0-9]{1,4}(/[A-Z0-9]{1,4})+$", title):
        return True
    if re.match(r"^[A-Z]{2,12}\s*\([A-Za-z/%]{1,6}\)$", title):
        return True
    if re.match(r"^[A-Z0-9/,.\-\s]{1,6}$", title) and not re.match(
        r"(?i)^(FAT|IRON|ZINC|DIET|DOGS|CATS|PAIN|AKI|CKD)$", title
    ):
        return True
    if re.match(
        r"(?i)^(Weight\s*\(kg\)|Body\s*Weight|Nutrient|UNIT|Item|Parameter|Hormone|Animals|Subjects|Active|Ingredient|Mineral Source|Score|Activity level|Gender - Activity)$",
        title,
    ):
        return True
    if re.match(r"^[“\"']", title) and (re.search(r"[—–-]\s*[A-Z]", title) or re.search(r"[”\"']\s*[A-Z]", title)):
        return True
    if re.search(r"(?i)\bet al\.?,?\s*\(?\d{4}\)?", title):
        return True
    if re.match(r"^\d+\.\s+[A-Z][a-z]+ [A-Z]{1,3}[,.]", title):
        return True
    if re.match(r"^[a-z]", title):
        return True
    return False


def max_toc_entries_for(collection: str, page_count: int) -> int:
    col = (collection or "").upper()
    if col == "SACN5":
        return 40
    if col == "FEDIAF":
        return 60
    if col == "NRC":
        return 80
    return 60 if page_count > 30 else 30


def _split_clean_lines(text: str):
    out = []
    for line in (text or "").splitlines():
        cleaned = re.sub(r"\u00ad", "", line)
        cleaned = re.sub(r"[\u200b-\u200d\ufeff\x01-\x08\x0b\x0c\x0e-\x1f]", "", cleaned)
        cleaned = re.sub(r"\s+", " ", cleaned).strip()
        if cleaned:
            out.append(cleaned)
    return out


def _detect_running_headers(pages):
    margin_counts = {}
    all_counts = {}
    after_num_counts = {}
    for page in pages:
        lines = _split_clean_lines(page.get("text", ""))
        margin_lines = lines if len(lines) <= 12 else (lines[:6] + lines[-6:])
        for line in {l for l in margin_lines if 4 <= len(l) <= 80}:
            margin_counts[line] = margin_counts.get(line, 0) + 1
        for line in {l for l in lines if 4 <= len(l) <= 80}:
            all_counts[line] = all_counts.get(line, 0) + 1
        seen_after_num = set()
        for idx in range(1, len(lines)):
            if re.match(r"^\d{3,4}$", lines[idx - 1]) and 4 <= len(lines[idx]) <= 80:
                seen_after_num.add(lines[idx])
        for line in seen_after_num:
            after_num_counts[line] = after_num_counts.get(line, 0) + 1

    margin_threshold = max(3, (len(pages) + 3) // 4)
    all_threshold = max(4, (len(pages) * 35 + 99) // 100)
    headers = {line for line, cnt in margin_counts.items() if cnt >= margin_threshold}
    headers |= {line for line, cnt in all_counts.items() if cnt >= all_threshold}
    headers |= {line for line, cnt in after_num_counts.items() if cnt >= 2}
    return headers


def _is_prose_line(line: str) -> bool:
    if not line or len(line) < 32 or not re.search(r"[a-z]", line):
        return False
    if re.match(r"(?i)^\(?[%mgkcaldLμ]+\)?$", line):
        return False
    if re.match(r"^(Table|TABLE|Figure|FIGURE|Box|BOX)\s+\d", line):
        return False
    words = line.split()
    if len(words) < 5:
        return False
    num_tokens = sum(1 for w in words if re.match(r"^[\d.,%<>±–-]+$", w))
    return (num_tokens / len(words)) <= 0.45


def _is_title_case_heading(line: str) -> bool:
    if len(line) < 3 or len(line) > 72 or re.search(r"[.!?,;:]$", line):
        return False
    if not re.search(r"[a-z]", line) or not re.match(r"^[A-Z]", line):
        return False
    if re.match(r"^(Table|TABLE|Figure|FIGURE|Box|BOX|Chapter|See|Note|Source|Adapted|Modified|Key:)\b", line):
        return False
    if re.search(r"\d{4}", line) or re.search(r"(?i)\b(kcal|mg/kg|g/kg|mmol|mEq|IU/kg)\b", line):
        return False
    words = line.split()
    if len(words) > 10:
        return False
    significant = 0
    for idx, word in enumerate(words):
        raw = word.strip("(\"' )\",")
        if not raw:
            continue
        if idx > 0 and raw.lower() in TOC_TITLE_CASE_STOPWORDS:
            continue
        significant += 1
        if not (re.match(r"^[A-Z]", raw) or re.match(r"(?i)^(n-\d|pH|\d+|[αβγ]-|omega-\d)", raw)):
            return False
    return significant > 0


def _is_all_caps_heading(line: str, min_len: int = 4, max_len: int = 70) -> bool:
    if len(line) < min_len or len(line) > max_len or re.search(r"[.?!;]$", line):
        return False
    if TOC_FIGURE_TITLE_RE.search(line):
        return False
    if not re.match(r"^[A-Z][A-Z0-9 ,&/'’\-:()]+$", line):
        return False
    if len(re.findall(r"[A-Z]", line)) < 4:
        return False
    if re.search(r"\b(19|20)\d{2}\b", line):
        return False
    if re.search(r"[A-Z]\d+[A-Z]", line):
        return False
    if re.match(r"^(?:AND|OR|THE|OF|FOR|IN|TO)\b", line):
        return False
    return True


def _join_caption_lines(lines, start_idx: int) -> str:
    caption = lines[start_idx]
    for offset in (1, 2):
        if start_idx + offset >= len(lines):
            break
        trimmed = caption.strip()
        nxt = lines[start_idx + offset]
        if not nxt or len(nxt) > TOC_MAX_TITLE_LEN:
            break
        is_bare = bool(re.match(r"(?i)^(Table|Box)\s+[A-Za-z0-9-]+\.?$", trimmed))
        if re.search(r"[.?!][*†‡]?$", trimmed) and not is_bare:
            break
        if re.match(
            r"^(Table|TABLE|Figure|FIGURE|Box|BOX|Nutrient|UNIT|Energy density|Parameter|Stage|Grade|AKI Grade|Day\s+\d|Score|Activity level|Vitamin|Gender|Factors$|Recommended levels|\d+\.\d+\.)\b",
            nxt,
        ) or re.match(r"^(?:疾病|作者|方法|项目|指标|分类|类别|品种|清洁创|样本数量|母犬|母猫|公犬|公猫||\uf06c)", nxt):
            break
        if any(p.search(nxt) for p in TOC_RUNNING_HEADER_PATTERNS):
            break
        if _is_all_caps_heading(nxt, 6, 60) and not is_bare:
            break
        if trimmed.endswith("-") and not is_bare:
            caption = trimmed[:-1] + nxt
        else:
            caption = f"{trimmed} {nxt}"
        if len(caption) >= TOC_MAX_TITLE_LEN - 2:
            break
    return clean_toc_title(caption)


def _find_continuation_end_page(pages, start_idx: int, kind_word: str, id_token: str) -> int:
    cont_re = re.compile(
        rf"(?i)\b{re.escape(kind_word)}\s+{re.escape(id_token)}\b[^\n]{{0,40}}\bcont(?:inued|\.)"
    )
    end_page = pages[start_idx]["pageNo"]
    for step in (1, 2, 3):
        if start_idx + step >= len(pages):
            break
        nxt_page = pages[start_idx + step]
        if nxt_page["pageNo"] != end_page + 1:
            break
        if cont_re.search(nxt_page.get("text", "")):
            end_page = nxt_page["pageNo"]
        else:
            break
    return end_page


def _extract_sacn5_raw_toc(pages):
    items = []
    seen_cases = set()
    seen_callouts = set()
    seen_on_page = set()
    seen_all_caps = set()
    running_headers = _detect_running_headers(pages)
    zone = "intro"
    last_topic_heading = None
    has_clinical = any(
        "Key Nutritional Factors" in p.get("text", "") or "PATIENT ASSESSMENT" in p.get("text", "")
        for p in pages
    )

    for p_idx, page in enumerate(pages):
        pno = page["pageNo"]
        lines = _split_clean_lines(page.get("text", ""))
        page_has_box = any(re.match(r"^Box\s+\d+[a-z]?-\d+\b", l) for l in lines)
        for i, line in enumerate(lines):
            prev = lines[i - 1] if i > 0 else ""
            nxt = lines[i + 1] if i + 1 < len(lines) else ""
            if line in running_headers and not TOC_SACN5_L1_RE.match(line):
                continue

            m_case = TOC_SACN5_CASE_RE.match(line)
            if m_case:
                case_id = f"CASE {m_case.group(1)}"
                zone = "cases"
                if case_id not in seen_cases:
                    seen_cases.add(case_id)
                    items.append({"title": case_id, "level": 1, "pageFrom": pno, "kind": "section", "priority": 30})
                continue

            if TOC_SACN5_L1_RE.match(line):
                key = (pno, line)
                if key not in seen_on_page:
                    seen_on_page.add(key)
                    items.append({"title": line, "level": 1, "pageFrom": pno, "kind": "section", "priority": 10})
                if line.startswith("PATIENT ASSESSMENT"):
                    zone = "assessment"
                elif line == "FEEDING PLAN":
                    zone = "feeding"
                elif line == "REASSESSMENT":
                    zone = "reassessment"
                elif line == "REFERENCES":
                    zone = "references"
                continue

            m_factors = TOC_SACN5_FACTORS_L1_RE.match(line)
            if m_factors:
                canonical = "Key Nutritional Factors" if m_factors.group(1).lower() == "key" else "Other Nutritional Factors"
                key = (pno, canonical)
                if key not in seen_on_page:
                    seen_on_page.add(key)
                    items.append({"title": line, "level": 1, "pageFrom": pno, "kind": "section", "priority": 10})
                zone = "knf" if m_factors.group(1).lower() == "key" else "onf"
                continue

            if zone != "cases":
                m_call = TOC_SACN5_CALLOUT_RE.match(line)
                if m_call:
                    kind_word, id_token, rest = m_call.group(1), m_call.group(2), m_call.group(3)
                    prev_broken = bool(prev and TOC_SENTENCE_TAIL_RE.search(prev) and not re.search(r"[.?!:]$", prev))
                    if prev_broken:
                        continue
                    if re.match(r"(?i)^(lists?|summarizes?|shows?|presents?|compares?|outlines?|illustrates?|provides?|gives?|describes?|contains?)\b", rest):
                        continue
                    ckey = f"{kind_word} {id_token}"
                    if ckey not in seen_callouts:
                        seen_callouts.add(ckey)
                        caption = _join_caption_lines(lines, i)
                        if not is_noise_toc_title(caption):
                            end_p = _find_continuation_end_page(pages, p_idx, kind_word, id_token)
                            is_core = kind_word == "Table" and bool(TOC_SACN5_CORE_TABLE_RE.search(caption))
                            items.append({
                                "title": caption,
                                "level": 2,
                                "pageFrom": pno,
                                "pageTo": end_p,
                                "kind": "callout",
                                "priority": 15 if is_core else (24 if kind_word == "Table" else 27),
                            })
                    continue

            if zone in ("references", "cases"):
                continue

            prev_ok = (
                not prev
                or bool(re.search(r"[.?!][\"'’)]*$", prev))
                or bool(TOC_SACN5_FACTORS_L1_RE.match(prev))
                or prev == "FEEDING PLAN"
                or prev in running_headers
                or any(p.search(prev) for p in TOC_RUNNING_HEADER_PATTERNS)
                or bool(re.match(r"^\d{3,4}$", prev))
                or prev in ("Macrominerals", "Microminerals", "Fat-Soluble Vitamins", "Water-Soluble Vitamins")
            )

            if zone in ("knf", "onf", "feeding") and _is_title_case_heading(line) and not is_noise_toc_title(line) and _is_prose_line(nxt):
                if prev_ok and (pno, line) not in seen_on_page:
                    seen_on_page.add((pno, line))
                    items.append({
                        "title": clean_toc_title(line),
                        "level": 2,
                        "pageFrom": pno,
                        "kind": "section",
                        "priority": 12 if zone == "knf" else 18,
                    })
                continue

            if not has_clinical and not page_has_box and zone == "intro" and _is_title_case_heading(line) and not is_noise_toc_title(line) and _is_prose_line(nxt) and prev_ok:
                last_topic_heading = clean_toc_title(line)
                continue

            if not has_clinical and not page_has_box and zone not in ("knf", "onf", "feeding") and _is_all_caps_heading(line, 4, 60) and not is_noise_toc_title(line) and _is_prose_line(nxt):
                cleaned = clean_toc_title(line)
                is_rep = bool(TOC_SACN5_REPEATED_SUB_RE.match(cleaned)) or cleaned.lower() in seen_all_caps
                final_title = cleaned
                if is_rep:
                    if last_topic_heading:
                        final_title = clean_toc_title(f"{last_topic_heading}: {cleaned}")
                    elif cleaned.lower() in seen_all_caps:
                        continue
                dedup_key = final_title.lower()
                if (pno, dedup_key) not in seen_on_page and dedup_key not in seen_all_caps:
                    seen_on_page.add((pno, dedup_key))
                    seen_all_caps.add(cleaned.lower())
                    seen_all_caps.add(dedup_key)
                    items.append({
                        "title": final_title,
                        "level": 1,
                        "pageFrom": pno,
                        "kind": "section",
                        "priority": 20,
                    })
    return items


def _extract_generic_raw_toc(pages, page_count: int, collection: str = ""):
    items = []
    seen = set()
    seen_callouts = set()
    running_headers = _detect_running_headers(pages)
    col = (collection or "").upper()
    is_multi_chapter = col in {"NRC", "FEDIAF"} or page_count > 100
    refs_min_page = (page_count * 85) // 100 if is_multi_chapter else (page_count * 45) // 100
    in_refs = False

    for p_idx, page in enumerate(pages):
        pno = page["pageNo"]
        lines = _split_clean_lines(page.get("text", ""))
        for i, line in enumerate(lines):
            if in_refs:
                break
            if line in running_headers or TOC_FIGURE_TITLE_RE.search(line):
                continue
            nxt = lines[i + 1] if i + 1 < len(lines) else ""
            if re.match(r"^(REFERENCES|References|参考文献|參考文獻)$", line) and pno >= refs_min_page:
                if "references" not in seen:
                    seen.add("references")
                    items.append({"title": line, "level": 1, "pageFrom": pno, "kind": "section", "priority": 20})
                in_refs = True
                break
            m_call = re.match(r"^(TABLE|Table|BOX|Box|表)\s*([IVX\d]+[A-Za-z0-9-]*)\b[.:：]?\s*(.*)$", line)
            if (
                m_call
                and not re.match(r"(?i)^(lists?|shows?|provides?|summarizes?)\b", m_call.group(3) or "")
                and not re.match(r"^(?:列出|显示|总结|比较|给出|说明|概述|展示|汇总)", m_call.group(3) or "")
            ):
                kind_w = "Box" if m_call.group(1).lower() == "box" else ("表" if m_call.group(1) == "表" else "Table")
                ckey = f"{kind_w} {m_call.group(2)}"
                if ckey not in seen_callouts:
                    caption = _join_caption_lines(lines, i)
                    if not is_noise_toc_title(caption) and len(caption) >= 6:
                        seen_callouts.add(ckey)
                        end_p = _find_continuation_end_page(pages, p_idx, kind_w if kind_w != "表" else "Table", m_call.group(2))
                        items.append({"title": caption, "level": 2, "pageFrom": pno, "pageTo": end_p, "kind": "callout", "priority": 18})
                continue
            if _is_all_caps_heading(line, 5, 65) and not is_noise_toc_title(line) and _is_prose_line(nxt):
                title = clean_toc_title(line)
                if title.lower() not in seen:
                    seen.add(title.lower())
                    items.append({"title": title, "level": 1, "pageFrom": pno, "kind": "section", "priority": 12})
    return items


def _finalize_raw_toc(raw_items, page_count: int, source_id: str, cap: int, fallback_title: str = ""):
    safe_pages = max(1, int(page_count or 1))
    # 过滤噪声后再裁剪至上限
    raw_items = [item for item in raw_items if not is_noise_toc_title(item.get("title", ""))]
    if len(raw_items) > cap:
        indexed = list(enumerate(raw_items))
        by_prio = sorted(indexed, key=lambda pair: (pair[1].get("priority", 20), pair[0]))
        kept = {idx for idx, _ in by_prio[:cap]}
        raw_items = [item for idx, item in indexed if idx in kept]

    # 排序并按 section / callout 分别计算精确页范围
    ordered = [
        item for _, item in sorted(
            enumerate(raw_items),
            key=lambda pair: (pair[1]["pageFrom"], pair[0]),
        )
    ]
    only_refs = len(ordered) == 1 and bool(TOC_REFERENCES_ONLY_RE.match(clean_toc_title(ordered[0]["title"])))
    if not ordered or only_refs:
        fb = clean_toc_title(fallback_title or "")
        if TOC_FILE_NAME_RE.search(fb):
            fb = re.sub(r"[_-]+", " ", TOC_FILE_NAME_RE.sub("", fb)).strip()
        if not fb or TOC_RAW_PDF_ID_RE.search(fb) or len(fb) < 2:
            fb = f"全文 1..{safe_pages}"
        return [
            {
                "id": f"{source_id}-toc-1",
                "title": fb[:TOC_MAX_TITLE_LEN],
                "level": 1,
                "pageFrom": 1,
                "pageTo": safe_pages,
                "orderIndex": 1,
            }
        ]

    section_indices = [idx for idx, item in enumerate(ordered) if item.get("kind") != "callout"]
    toc = []
    for idx, item in enumerate(ordered):
        page_from = max(1, min(safe_pages, int(item["pageFrom"])))
        level = max(1, int(item.get("level", 1)))
        if item.get("kind") == "callout":
            explicit_to = int(item.get("pageTo") or page_from)
            page_to = max(page_from, min(safe_pages, explicit_to))
        else:
            next_boundary = None
            for s_idx in section_indices:
                if s_idx <= idx:
                    continue
                if int(ordered[s_idx].get("level", 1)) <= level:
                    next_boundary = int(ordered[s_idx]["pageFrom"])
                    break
            if next_boundary is None:
                page_to = safe_pages
            elif next_boundary <= page_from:
                page_to = page_from
            else:
                page_to = max(page_from, min(safe_pages, next_boundary - 1))

        order_index = len(toc) + 1
        toc.append(
            {
                "id": f"{source_id}-toc-{order_index}",
                "title": clean_toc_title(item["title"]) or f"第 {order_index} 节",
                "level": level,
                "pageFrom": page_from,
                "pageTo": page_to,
                "orderIndex": order_index,
            }
        )

    # 父子页码闭合：强制每个 L1 覆盖其下所有 L2 的 pageTo，彻底消除父子页码倒挂
    for i in range(len(toc)):
        if toc[i]["level"] != 1:
            continue
        max_child_to = toc[i]["pageTo"]
        for j in range(i + 1, len(toc)):
            if toc[j]["level"] <= 1:
                break
            if toc[j]["pageTo"] > max_child_to:
                max_child_to = toc[j]["pageTo"]
        toc[i]["pageTo"] = min(safe_pages, max(toc[i]["pageTo"], max_child_to))

    return toc


def build_toc(toc_entries, page_count: int, source_id: str, pages=None, collection: str = "", fallback_title: str = ""):
    col = (collection or "").upper()
    cap = max_toc_entries_for(col, page_count)

    # 1) 清洗原始 PDF 书签（彻底剔除 .pdf 伪目录、裸 Chapter N、书眉、作者/机构噪声）
    cleaned_bookmarks = []
    for level, title, page_no in (toc_entries or []):
        try:
            page_no = int(page_no)
        except (TypeError, ValueError):
            continue
        if page_no < 1 or page_no > page_count:
            continue
        cleaned_title = clean_toc_title(str(title or ""))
        if is_noise_toc_title(cleaned_title):
            continue
        cleaned_bookmarks.append((max(1, int(level or 1)), cleaned_title, page_no))

    # 2) SACN5 始终基于正文页抽取（书签若存在也是 d036114_xxxx.pdf 伪目录）
    if col == "SACN5" and pages:
        raw_items = _extract_sacn5_raw_toc(pages)
        return _finalize_raw_toc(raw_items, page_count, source_id, cap, fallback_title)

    # 3) 若存在干净书签：折叠过深层级、必要时裁剪模板 L2，并为 Table/Box 书签使用独立页码范围
    if cleaned_bookmarks:
        l1_cnt = sum(1 for lvl, _, _ in cleaned_bookmarks if lvl == 1)
        has_l2 = any(lvl == 2 for lvl, _, _ in cleaned_bookmarks)
        if l1_cnt == 1 and has_l2 and len(cleaned_bookmarks) >= 4:
            norm = [
                (lvl - 1, re.sub(r"^(\d+(?:\.\d+)?)\s*\|\s*", r"\1 ", t), p)
                for lvl, t, p in cleaned_bookmarks
                if 2 <= lvl <= 3
            ]
        else:
            norm = [
                (lvl, re.sub(r"^(\d+(?:\.\d+)?)\s*\|\s*", r"\1 ", t), p)
                for lvl, t, p in cleaned_bookmarks
                if lvl <= 2
            ]
        if len(norm) > cap:
            trimmed = [(lvl, t, p) for lvl, t, p in norm if not (lvl == 2 and TOC_WSAVA_BOILERPLATE_L2_RE.match(t))]
            if len(trimmed) >= min(6, len(norm)):
                norm = trimmed
        raw_items = []
        for lvl, t, p in norm:
            is_callout = bool(TOC_CALLOUT_TITLE_RE.match(t))
            raw_items.append({
                "title": t,
                "level": 1 if lvl <= 1 else 2,
                "pageFrom": p,
                "pageTo": p if is_callout else None,
                "kind": "callout" if is_callout else "section",
                "priority": 10 if lvl <= 1 else 20,
            })
        return _finalize_raw_toc(raw_items, page_count, source_id, cap, fallback_title)

    # 4) 无可用书签时，对已知文档集合从页文本抽取结构化目录（导入端仍会以 TS 单一真源二次抽取兜底）
    if pages and col in {"ACVIM", "AAHA", "IRIS", "FEDIAF", "NRC", "MERCK", "WSAVA"}:
        raw_items = _extract_generic_raw_toc(pages, page_count, collection=col)
        if raw_items:
            return _finalize_raw_toc(raw_items, page_count, source_id, cap, fallback_title)

    return _finalize_raw_toc([], page_count, source_id, cap, fallback_title)


def parse_pdf(path: Path, source_id: str, collection: str = "", fallback_title: str = ""):
    doc = fitz.open(path)
    try:
        page_count = doc.page_count
        pages = []
        for index in range(page_count):
            page = doc[index]
            page_no = index + 1
            text = page.get_text("text") or ""
            pages.append(
                {
                    "pageNo": page_no,
                    "text": text,
                    "charCount": len(text),
                    "width": round(float(page.rect.width), 3),
                    "height": round(float(page.rect.height), 3),
                    # 与 render-page-images.py 的输出路径一致
                    "imagePath": f"{source_id}/p{page_no:04d}.jpg",
                    "blocks": page_blocks(page, page_no, source_id),
                }
            )
        metadata = doc.metadata or {}
        toc = build_toc(
            doc.get_toc(),
            page_count,
            source_id,
            pages=pages,
            collection=collection,
            fallback_title=fallback_title or (metadata.get("title") or ""),
        )
        has_text = any(page["text"].strip() for page in pages)
    finally:
        doc.close()
    return pages, toc, metadata, has_text


# --------------------------------------------------------------------------- #
# 单份文档
# --------------------------------------------------------------------------- #
def build_document(archive: Path, doc_id: str, row, collection_override):
    rel = row["相对路径"]
    file_path = archive / rel
    if not file_path.is_file():
        raise FileNotFoundError(f"归档文件不存在：{file_path}")

    expected_sha = row.get("SHA256", "").strip().lower()
    actual_sha = sha256_file(file_path)
    if expected_sha and expected_sha != actual_sha:
        raise ValueError(
            f"SHA256 不一致（manifest={expected_sha[:12]}…, 文件={actual_sha[:12]}…），不导入"
        )

    # 稳定文档 ID：source-layer 文件名（设计 §5.1 / 附录 A 都用这个 ID）
    source_id = doc_id

    collection = (collection_override or collection_from_path(rel)).upper()
    suffix = file_path.suffix.lower()

    if suffix == SUPPORTED_PDF:
        pages, toc, metadata, has_text = parse_pdf(
            file_path,
            source_id,
            collection=collection,
            fallback_title=row.get("说明", ""),
        )
    else:
        text = read_text_source(file_path)
        pages = pseudo_pages(text)
        toc = build_toc(
            [],
            len(pages),
            source_id,
            pages=pages,
            collection=collection,
            fallback_title=row.get("说明", ""),
        )
        metadata = {}
        has_text = True

    title = pick_title(row, metadata, file_path)

    return {
        "source": {
            "id": source_id,
            "collection": collection,
            "title": title,
            "publisher": collection,
            "version": None,
            "publishedYear": None,
            "status": "unknown",
            "license": "internal",
            "checksum": actual_sha,
            "archivePath": rel,
            "pageCount": len(pages),
            "hasTextLayer": bool(has_text),
        },
        "pages": pages,
        "toc": toc,
    }


# --------------------------------------------------------------------------- #
# CLI
# --------------------------------------------------------------------------- #
def parse_args(argv=None):
    parser = argparse.ArgumentParser(
        description="PDF/TXT → 页级 JSON（page-layer）",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("--archive", required=True, help="归档根目录（含 manifest.csv）")
    parser.add_argument("--out", required=True, help="输出目录（每份一个 <sourceId>.json）")
    parser.add_argument(
        "--ids-from",
        default=None,
        help=f"docId 白名单目录，默认 {DEFAULT_IDS_DIR}（必须是 159 个）",
    )
    parser.add_argument("--only", default=None, help="只解析一个 docId")
    parser.add_argument("--collection", default=None, help="覆盖 collection（默认路径第一段大写）")
    parser.add_argument("--force", action="store_true", help="覆盖已存在的 JSON")
    return parser.parse_args(argv)


def main(argv=None):
    args = parse_args(argv)
    archive = Path(args.archive).expanduser().resolve()
    out_dir = Path(args.out).expanduser().resolve()
    if not archive.is_dir():
        sys.stderr.write(f"归档目录不存在：{archive}\n")
        return 2

    using_default_ids = args.ids_from is None
    ids_dir = Path(args.ids_from).expanduser().resolve() if args.ids_from else DEFAULT_IDS_DIR
    doc_ids = load_doc_ids(ids_dir)
    if using_default_ids and len(doc_ids) != EXPECTED_DEFAULT_ID_COUNT:
        sys.stderr.write(
            f"默认 docId 白名单 {ids_dir} 有 {len(doc_ids)} 个，期望 {EXPECTED_DEFAULT_ID_COUNT} 个；先停下来核对。\n"
        )
        return 2
    if not doc_ids:
        sys.stderr.write(f"docId 白名单为空：{ids_dir}\n")
        return 2

    rows = read_manifest(archive)
    normalized = build_manifest_index(rows)
    out_dir.mkdir(parents=True, exist_ok=True)

    targets = doc_ids
    if args.only:
        if args.only not in doc_ids:
            sys.stderr.write(f"--only {args.only!r} 不在 docId 白名单 {ids_dir} 里；先停下来核对。\n")
            return 2
        targets = [args.only]

    parsed = skipped = failed = 0
    for doc_id in targets:
        out_path = out_dir / f"{doc_id}.json"
        if out_path.exists() and not args.force:
            skipped += 1
            print(f"[skip] {doc_id}（已存在 {out_path.name}）")
            continue
        try:
            row, error = find_manifest_row(doc_id, rows, normalized)
            if error:
                raise ValueError(error)
            data = build_document(archive, doc_id, row, args.collection)
            payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
            tmp_path = out_path.with_suffix(".json.tmp")
            tmp_path.write_text(payload, encoding="utf-8")
            tmp_path.replace(out_path)
            parsed += 1
            kinds = {}
            for page in data["pages"]:
                for block in page["blocks"]:
                    kinds[block["kind"]] = kinds.get(block["kind"], 0) + 1
            print(
                f"[ok] {doc_id} pages={data['source']['pageCount']} "
                f"toc={len(data['toc'])} blocks={kinds} -> {out_path}"
            )
        except Exception as exc:  # 单份失败不拖垮整批，但退出码要为非 0
            failed += 1
            print(f"[fail] {doc_id}: {exc}")

    print(f"\n解析完成：parsed={parsed} skipped={skipped} failed={failed}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
