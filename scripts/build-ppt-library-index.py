#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""售前共享 PPT 库 · 页级索引（本机产物，禁止入库）。

用法：
    python scripts/build-ppt-library-index.py [--library-dir PATH] [--index-dir PATH] [--skip-thumbs]

索引与缩略图默认写到 %LOCALAPPDATA%/xiaozhigongzuozhan/ppt-library-index/。
标准输出只打文件名、页数和进度，不打印页面标题或正文（其中可能含机构/人物/金额）。
"""
from __future__ import annotations

import argparse
import hashlib
import time
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

MARKER_FILE = "00-PPT模板（首页、目录页、过渡页、尾页）.pptx"
EXCLUDE_FILES = {"2022023售前培训之PPT制作技巧分享.pptx"}
YEAR_RE = re.compile(r"(20[0-2]\d)")
CRED_RE = re.compile(r"资质|证书|认证|执业许可|执业证")
ROLE_AGENDA_RE = re.compile(r"目录|CONTENTS|agenda|toc", re.I)
ROLE_SECTION_RE = re.compile(r"章节|篇章|篇目|part\s*\d|chapter", re.I)
ROLE_ENDING_RE = re.compile(r"谢谢|感谢聆听|THANKS|Q&A|结束语|再见", re.I)
ARCH_RE = re.compile(r"架构|分层|总览|总体设计")
FLOW_RE = re.compile(r"流程|分期|路径|步骤|里程碑")
KPI_RE = re.compile(r"指标|KPI|达标|对比|对照")

CHAPTER_RULES = (
    ("00-PPT模板", "template-official", "官方角色页（母版）"),
    ("ppt模板-浅色", "template-light", "浅色模板（母版）"),
    ("01-政策背景", "policy-background", "政策背景"),
    ("01医院简介", "hospital-profile", "医院简介、现状及分析"),
    ("02-医院介绍", "hospital-intro", "医院介绍"),
    ("02建设依据", "build-basis", "建设依据、目标和架构"),
    ("03-总体设计", "overall-design", "总体设计"),
    ("04-总体架构", "overall-architecture", "总体架构"),
    ("05-现状分析", "status-analysis", "现状分析"),
    ("06-优惠政策", "preferential-policy", "优惠政策"),
    ("07-地方案例", "local-cases", "地方案例"),
    ("08-人物介绍", "team-intro", "人物介绍"),
    ("09-实施规划", "implementation", "实施规划"),
    ("11-评级实施", "rating-implementation", "评级实施"),
    ("12-标准解读", "standard-reading", "标准解读"),
)


def default_index_dir() -> Path:
    override = os.environ.get("XIAOZHI_PPT_LIBRARY_INDEX_DIR", "").strip()
    if override:
        return Path(override)
    local = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
    return Path(local) / "xiaozhigongzuozhan" / "ppt-library-index"


def discover_library_dir() -> Path | None:
    env = os.environ.get("XIAOZHI_PPT_LIBRARY_DIR", "").strip()
    if env:
        p = Path(env)
        if (p / MARKER_FILE).is_file():
            return p
    cfg = default_index_dir() / "config.json"
    if cfg.is_file():
        try:
            data = json.loads(cfg.read_text(encoding="utf-8"))
            p = Path(str(data.get("libraryDir") or ""))
            if (p / MARKER_FILE).is_file():
                return p
        except Exception:
            pass
    roots = []
    for raw in (
        r"D:\重要文件",
        r"C:\Users\Administrator\Documents",
        r"C:\Users\Administrator\Desktop",
        str(Path.home() / "Documents"),
        str(Path.home() / "Desktop"),
    ):
        p = Path(raw)
        if p.is_dir():
            roots.append(p)
    skip = {".git", "node_modules", ".pnpm-store", "AppData", "$RECYCLE.BIN", "System Volume Information"}
    for root in roots:
        for dirpath, dirnames, filenames in os.walk(root):
            depth = Path(dirpath).relative_to(root).parts
            if len(depth) > 6:
                dirnames[:] = []
                continue
            dirnames[:] = [d for d in dirnames if d not in skip and not d.startswith(".")]
            if MARKER_FILE in filenames:
                return Path(dirpath)
    return None


def file_sha256(path: Path, chunk: int = 1024 * 1024) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            b = f.read(chunk)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def chapter_of(file_name: str) -> tuple[str, str, str]:
    for prefix, key, label in CHAPTER_RULES:
        if file_name.startswith(prefix) or prefix in file_name:
            kind = "template" if key == "template" else "content"
            return kind, key, label
    if "模板" in file_name:
        return "template", "template", "模板页"
    return "content", "other", "其他"


def pick_title(slide) -> str:
    # Prefer official title placeholder, else the top-most non-empty text.
    cands = []
    for shape in slide.shapes:
        text = ""
        try:
            if shape.has_text_frame:
                text = "\n".join(p.text.strip() for p in shape.text_frame.paragraphs if p.text and p.text.strip())
        except Exception:
            text = ""
        text = (text or "").strip()
        if not text:
            continue
        top = 0
        try:
            top = int(shape.top)
        except Exception:
            top = 0
        is_title = False
        try:
            is_title = bool(shape.has_text_frame and shape.is_placeholder and "TITLE" in str(shape.placeholder_format.type).upper())
        except Exception:
            is_title = False
        cands.append((0 if is_title else 1, top, text.replace("\n", " ")))
    if not cands:
        return ""
    cands.sort()
    title = cands[0][2]
    return title[:200]


def shape_counts(slide) -> dict:
    counts = {"text": 0, "pic": 0, "table": 0, "chart": 0, "group": 0}
    for shape in slide.shapes:
        name = type(shape).__name__.lower()
        try:
            if shape.has_table:
                counts["table"] += 1
                continue
        except Exception:
            pass
        try:
            if shape.has_chart:
                counts["chart"] += 1
                continue
        except Exception:
            pass
        try:
            if shape.shape_type is not None and int(shape.shape_type) == 13:  # PICTURE
                counts["pic"] += 1
                continue
        except Exception:
            pass
        try:
            if shape.shape_type is not None and int(shape.shape_type) == 6:  # GROUP
                counts["group"] += 1
                continue
        except Exception:
            pass
        try:
            if shape.has_text_frame:
                counts["text"] += 1
        except Exception:
            pass
        _ = name
    return counts


def slide_text(slide) -> str:
    parts = []
    for shape in slide.shapes:
        try:
            if shape.has_text_frame:
                for p in shape.text_frame.paragraphs:
                    t = (p.text or "").strip()
                    if t:
                        parts.append(t)
        except Exception:
            continue
        try:
            if shape.has_table:
                for row in shape.table.rows:
                    for cell in row.cells:
                        t = (cell.text or "").strip()
                        if t:
                            parts.append(t)
        except Exception:
            continue
    return "\n".join(parts)


def infer_role(title: str, text: str, file_kind: str, page_no: int, page_count: int) -> str:
    head = f"{title}\n{text[:80]}"
    if ROLE_AGENDA_RE.search(head):
        return "agenda"
    if ROLE_SECTION_RE.search(title):
        return "section"
    if ROLE_ENDING_RE.search(title) or (page_no == page_count and ROLE_ENDING_RE.search(head)):
        return "ending"
    if file_kind == "template" and page_no == 1:
        return "cover"
    if page_no == 1 and len(text) < 80 and not any(k in title for k in ("架构", "现状", "方案", "分析")):
        return "cover"
    return "content"


def infer_layout(title: str, counts: dict) -> str:
    if ARCH_RE.search(title):
        return "architecture"
    if FLOW_RE.search(title):
        return "flow"
    if counts["chart"] > 0 or KPI_RE.search(title):
        return "chart" if counts["chart"] else "kpi"
    if counts["table"] > 0:
        return "table"
    if counts["pic"] >= 2 and counts["text"] <= 6:
        return "image-text"
    if counts["group"] >= 3 or counts["text"] >= 6:
        return "cards"
    if counts["pic"] >= 1:
        return "image-text"
    return "content"


def infer_year(file_name: str, text: str) -> int | None:
    years = []
    for src in (file_name, text[:2000]):
        for m in YEAR_RE.finditer(src):
            y = int(m.group(1))
            if 1990 <= y <= 2026:
                years.append(y)
    return max(years) if years else None


def infer_flags(chapter: str, title: str, text: str) -> list[str]:
    flags = []
    blob = f"{title}\n{text[:1500]}"
    if chapter == "cases" or "案例" in title:
        flags.append("org")
    if chapter == "team" or "人物" in title or "团队" in title:
        flags.append("person")
    if CRED_RE.search(blob):
        flags.append("credential")
    return flags


def find_soffice() -> Path | None:
    env = os.environ.get("ZX_SOFFICE_PATH") or os.environ.get("SOFFICE_PATH")
    cands = [
        env,
        r"C:\Program Files\LibreOffice\program\soffice.com",
        r"C:\Program Files\LibreOffice\program\soffice.exe",
        r"C:\Program Files (x86)\LibreOffice\program\soffice.com",
        r"C:\Program Files (x86)\LibreOffice\program\soffice.exe",
        "/usr/bin/soffice",
        "/usr/local/bin/soffice",
        "/Applications/LibreOffice.app/Contents/MacOS/soffice",
        shutil.which("soffice"),
    ]
    for c in cands:
        if not c:
            continue
        p = Path(c)
        if not p.is_file():
            continue
        # Windows 控制台转换必须用 soffice.com，soffice.exe 常无输出、无 PDF。
        if sys.platform.startswith("win"):
            com = p.with_suffix(".com")
            if com.is_file():
                return com
        return p
    return None


WIN_LONG_PREFIX = chr(92) * 2 + '?' + chr(92)

def win_long(path: Path) -> str:
    s = str(path.resolve())
    if sys.platform.startswith('win') and not s.startswith(WIN_LONG_PREFIX):
        return WIN_LONG_PREFIX + s
    return s


def rmtree_force(path: Path) -> None:
    if not path.exists():
        return
    shutil.rmtree(win_long(path), ignore_errors=True)
    if not path.exists():
        return
    if sys.platform.startswith("win"):
        subprocess.run(["cmd", "/c", "rmdir", "/s", "/q", win_long(path)], check=False, capture_output=True)
    shutil.rmtree(path, ignore_errors=True)


def short_lo_root() -> Path:
    return Path(os.environ.get("TEMP") or tempfile.gettempdir()) / "xzlo"


def pptx_to_pdf(soffice: Path, pptx: Path, out_dir: Path, profile: Path, timeout: int = 900) -> Path | None:
    """Copy to a short ASCII work path. UserInstallation must stay short: LO profile
    trees exceed Windows MAX_PATH if nested under the 64-char hash index work dir."""
    rmtree_force(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    profile.mkdir(parents=True, exist_ok=True)
    source = out_dir / "source.pptx"
    try:
        shutil.copy2(pptx, source)
    except OSError as e:
        print(f"WARN copy failed {pptx.name}: {type(e).__name__}", flush=True)
        return None
    uri = profile.resolve().as_posix()
    if not uri.startswith("/"):
        uri = "/" + uri
    cmd = [
        str(soffice),
        "--headless",
        "--norestore",
        "--nolockcheck",
        f"-env:UserInstallation=file:///{uri.lstrip('/')}",
        "--convert-to",
        "pdf",
        "--outdir",
        str(out_dir),
        str(source),
    ]
    try:
        proc = subprocess.run(cmd, check=False, timeout=timeout, capture_output=True)
    except subprocess.TimeoutExpired:
        print(f"WARN timeout converting {pptx.name}", flush=True)
        return None
    pdf = out_dir / "source.pdf"
    if not (pdf.is_file() and pdf.stat().st_size > 0):
        # soffice.com 偶发先退、soffice.bin 后写完，短暂轮询。
        for _ in range(20):
            if pdf.is_file() and pdf.stat().st_size > 0:
                break
            time.sleep(0.25)
    if pdf.is_file() and pdf.stat().st_size > 0:
        return pdf
    print(f"WARN pdf missing {pptx.name} exit={proc.returncode}", flush=True)
    return None


def render_thumbs(pdf_path: Path, dest_dir: Path, page_count: int) -> dict[int, str]:
    import fitz  # PyMuPDF

    dest_dir.mkdir(parents=True, exist_ok=True)
    doc = fitz.open(str(pdf_path))
    rels: dict[int, str] = {}
    try:
        n = min(doc.page_count, page_count)
        for i in range(n):
            page = doc[i]
            width = page.rect.width or 1
            scale = 400 / width
            pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False)
            name = f"{i + 1:03d}.jpg"
            out = dest_dir / name
            pix.save(str(out), jpg_quality=80)
            rels[i + 1] = name
    finally:
        doc.close()
    return rels


def load_existing(index_path: Path) -> dict:
    if not index_path.is_file():
        return {"version": 1, "files": [], "pages": []}
    try:
        return json.loads(index_path.read_text(encoding="utf-8"))
    except Exception:
        return {"version": 1, "files": [], "pages": []}


def main() -> int:
    ap = argparse.ArgumentParser(description="Build local page-level index for the shared PPT library")
    ap.add_argument("--library-dir", default="")
    ap.add_argument("--index-dir", default="")
    ap.add_argument("--skip-thumbs", action="store_true")
    args = ap.parse_args()

    try:
        from pptx import Presentation
    except Exception as e:
        print("ERROR python-pptx missing:", e, file=sys.stderr)
        return 2

    lib = Path(args.library_dir) if args.library_dir else discover_library_dir()
    if not lib or not lib.is_dir():
        print("ERROR library not found. Set XIAOZHI_PPT_LIBRARY_DIR or pass --library-dir.", file=sys.stderr)
        return 2
    if not (lib / MARKER_FILE).is_file():
        print("ERROR marker file not in library dir:", MARKER_FILE, file=sys.stderr)
        return 2

    index_dir = Path(args.index_dir) if args.index_dir else default_index_dir()
    index_dir.mkdir(parents=True, exist_ok=True)
    thumbs_root = index_dir / "thumbs"
    lo_root = short_lo_root()
    lo_profile = lo_root / "p"
    # 清掉上一轮误把 LO 配置写进超长 hash 目录后留下的残骸
    rmtree_force(index_dir / "work")
    index_path = index_dir / "slides_index.json"
    status_path = index_dir / "status.json"
    config_path = index_dir / "config.json"

    config_path.write_text(
        json.dumps({"libraryDir": str(lib), "updatedAt": datetime.now(timezone.utc).isoformat()}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    def write_status(state: str, **extra):
        body = {"state": state, "updatedAt": datetime.now(timezone.utc).isoformat(), **extra}
        status_path.write_text(json.dumps(body, ensure_ascii=False, indent=2), encoding="utf-8")

    write_status("building", libraryDir=str(lib))
    existing = load_existing(index_path)
    old_files = {str(f.get("name")): f for f in existing.get("files") or [] if isinstance(f, dict)}
    old_pages_by_hash = {}
    for p in existing.get("pages") or []:
        if isinstance(p, dict) and p.get("fileHash"):
            old_pages_by_hash.setdefault(p["fileHash"], []).append(p)

    soffice = None if args.skip_thumbs else find_soffice()
    if not args.skip_thumbs and not soffice:
        print("WARN LibreOffice not found, indexing text only", flush=True)
    elif soffice:
        print(f"SOFFICE {soffice.name}", flush=True)

    files_meta = []
    pages_out = []
    pptx_files = sorted([f for f in lib.glob("*.pptx") if f.is_file()], key=lambda p: p.name)
    print(f"LIBRARY files={len(pptx_files)} dir_ok index={index_dir}", flush=True)

    for pptx in pptx_files:
        kind, chapter, chapter_label = chapter_of(pptx.name)
        size = pptx.stat().st_size
        digest = file_sha256(pptx)
        if pptx.name in EXCLUDE_FILES:
            files_meta.append({
                "name": pptx.name,
                "hash": digest,
                "bytes": size,
                "excluded": True,
                "kind": "training",
                "pageCount": None,
            })
            print(f"SKIP training {pptx.name} bytes={size}", flush=True)
            continue

        cached = old_files.get(pptx.name)
        reuse = bool(cached and cached.get("hash") == digest and old_pages_by_hash.get(digest))
        if reuse:
            reused = old_pages_by_hash[digest]
            # If thumbs were missing last time and we can build them now, try.
            missing_thumbs = [p for p in reused if not p.get("thumbRel")]
            if missing_thumbs and soffice:
                reuse = False
            else:
                files_meta.append({
                    "name": pptx.name,
                    "hash": digest,
                    "bytes": size,
                    "excluded": False,
                    "kind": kind,
                    "pageCount": len(reused),
                })
                pages_out.extend(reused)
                print(f"REUSE {pptx.name} pages={len(reused)}", flush=True)
                continue

        try:
            prs = Presentation(str(pptx))
        except Exception as e:
            print(f"WARN cannot open {pptx.name}: {type(e).__name__}", flush=True)
            continue
        page_count = len(prs.slides)
        print(f"INDEX {pptx.name} pages={page_count} kind={kind}", flush=True)

        thumb_rels: dict[int, str] = {}
        if soffice:
            work = lo_root / "w" / digest[:12]
            pdf = pptx_to_pdf(soffice, pptx, work, lo_profile)
            if pdf:
                dest = thumbs_root / digest
                try:
                    rendered = render_thumbs(pdf, dest, page_count)
                    for no, name in rendered.items():
                        thumb_rels[no] = f"thumbs/{digest}/{name}"
                    print(f"THUMBS {pptx.name} count={len(thumb_rels)}", flush=True)
                except Exception as e:
                    print(f"WARN thumbs failed {pptx.name}: {type(e).__name__}", flush=True)
            rmtree_force(work)

        for i, slide in enumerate(prs.slides, 1):
            title = pick_title(slide)
            text = slide_text(slide)
            counts = shape_counts(slide)
            year = infer_year(pptx.name, text)
            rec = {
                "id": f"{digest[:16]}-p{i:03d}",
                "fileName": pptx.name,
                "fileHash": digest,
                "pageNo": i,
                "title": title or f"第 {i} 页",
                "excerpt": text[:400],
                "chapter": chapter,
                "chapterLabel": chapter_label,
                "fileKind": kind,
                "role": infer_role(title, text, kind, i, page_count),
                "layoutTag": infer_layout(title, counts),
                "year": year,
                "flags": infer_flags(chapter, title, text),
                "shapeCounts": counts,
            }
            if i in thumb_rels:
                rec["thumbRel"] = thumb_rels[i]
            pages_out.append(rec)

        files_meta.append({
            "name": pptx.name,
            "hash": digest,
            "bytes": size,
            "excluded": False,
            "kind": kind,
            "pageCount": page_count,
        })

    payload = {
        "version": 1,
        "libraryDir": str(lib),
        "builtAt": datetime.now(timezone.utc).isoformat(),
        "pageCount": len(pages_out),
        "fileCount": len([f for f in files_meta if not f.get("excluded")]),
        "files": files_meta,
        "pages": pages_out,
    }
    tmp = index_path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    tmp.replace(index_path)
    write_status("ready", pageCount=len(pages_out), fileCount=payload["fileCount"])
    print(f"DONE pages={len(pages_out)} files={payload['fileCount']} thumbs={sum(1 for p in pages_out if p.get('thumbRel'))}", flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
