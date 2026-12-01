#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""旧稿换装：把已有 PPT 套到智业浅色母版（纯 OOXML，不依赖 COM）。

机制参考 GordenPPTSkill 路径 B（空白母版页 + 迁移业务形状/图片 + 统一配色），
但本脚本自包含，不引入 skill 目录、不调用 qa_zoe_remake.py。
目录卡位按现网已核实的 5 个，超出拆页，不改标题措辞，不改机构名/人物/金额。
标准输出只打 JSON 计数与告警码，不打印页面正文。
"""
from __future__ import annotations

import argparse
import copy
import json
import re
import sys
import zipfile
from io import BytesIO
from pathlib import Path

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE, MSO_SHAPE_TYPE, PP_PLACEHOLDER
from pptx.util import Pt

AGENDA_CAPACITY = 5

# 与现网内置「智业官方浅色母版」slide_layouts 索引一致（builtinTemplates.ts）
LAYOUT_INDEX = {
    "cover": 0,
    "agenda": 1,
    "section": 2,
    "content": 3,
    "ending": 5,
}

ZOE_TITLE = RGBColor(0x1F, 0x3A, 0x68)
ZOE_BODY = RGBColor(0x33, 0x41, 0x55)
ZOE_MUTED = RGBColor(0x64, 0x74, 0x8B)
ZOE_SUBTITLE = RGBColor(0x4E, 0x59, 0x69)
ZOE_ACCENT = RGBColor(0x2B, 0x5C, 0xA0)
ZOE_LIGHT_FILL = RGBColor(0xEA, 0xF2, 0xFC)
ZOE_LIGHT_FILL_2 = RGBColor(0xF6, 0xFA, 0xFF)
ZOE_BORDER = RGBColor(0xC7, 0xD7, 0xEA)

ENDING_MARKERS = ("谢谢", "感谢聆听", "感谢观看", "thank you", "thanks", "q&a", "结束语")
AGENDA_MARKERS = re.compile(r"目录|contents|agenda|\btoc\b", re.I)
SECTION_MARKERS = re.compile(r"章节|篇章|篇目|过渡页|part\s*\d", re.I)
CRED_RE = re.compile(r"资质|证书|认证|执业许可|执业证")
PERSON_RE = re.compile(r"人物|团队|联系人")
ORG_RE = re.compile(r"案例")
BUSINESS_MARKERS = ("业务", "建设", "方案", "流程", "指标", "架构", "现状", "规划", "平台")

ROLE_LABELS = {
    "cover": "封面",
    "agenda": "目录",
    "section": "章节过渡",
    "content": "内容页",
    "ending": "封底",
}


def shape_text(shape) -> str:
    if getattr(shape, "has_text_frame", False):
        return "\n".join(p.text for p in shape.text_frame.paragraphs).strip()
    if getattr(shape, "has_table", False):
        return "\n".join(cell.text for row in shape.table.rows for cell in row.cells).strip()
    return ""


def slide_text_lines(slide) -> list[str]:
    lines: list[str] = []
    for shape in sorted(slide.shapes, key=lambda s: (int(getattr(s, "top", 0) or 0), int(getattr(s, "left", 0) or 0))):
        text = shape_text(shape)
        if not text:
            continue
        for line in [x.strip() for x in text.splitlines() if x.strip()]:
            key = re.sub(r"\s+", "", line)
            if key and key not in {re.sub(r"\s+", "", x) for x in lines}:
                lines.append(line)
    return lines


def pick_title(slide) -> str:
    lines = slide_text_lines(slide)
    for shape in slide.shapes:
        try:
            if shape.is_placeholder and shape.placeholder_format.type == PP_PLACEHOLDER.TITLE:
                t = shape_text(shape)
                if t:
                    return t.splitlines()[0][:200]
        except Exception:
            pass
    return (lines[0] if lines else "")[:200]


def is_picture(shape) -> bool:
    try:
        return shape.shape_type == MSO_SHAPE_TYPE.PICTURE
    except Exception:
        return False


def has_relationship_object(shape) -> bool:
    try:
        if shape.shape_type in {MSO_SHAPE_TYPE.CHART, MSO_SHAPE_TYPE.MEDIA}:
            return True
    except Exception:
        pass
    try:
        return bool(getattr(shape, "has_chart", False))
    except Exception:
        return False


def looks_like_ending_slide(slide) -> bool:
    lines = slide_text_lines(slide)
    joined = " ".join(lines).strip().lower()
    if not joined or not any(m in joined for m in ENDING_MARKERS):
        return False
    text_shape_count = sum(1 for shape in slide.shapes if shape_text(shape).strip())
    has_table_or_chart = any(
        getattr(shape, "has_table", False) or has_relationship_object(shape) for shape in slide.shapes
    )
    business = sum(1 for m in BUSINESS_MARKERS if m in joined)
    has_business_body = (
        has_table_or_chart
        or len(lines) > 6
        or text_shape_count > 5
        or len(re.sub(r"\s+", "", joined)) > 150
        or (business >= 2 and len(joined) > 60)
    )
    return not has_business_body


def infer_role(idx: int, total: int, slide) -> str:
    title = pick_title(slide)
    head = title or " ".join(slide_text_lines(slide)[:3])
    if AGENDA_MARKERS.search(head or ""):
        return "agenda"
    if SECTION_MARKERS.search(title or ""):
        return "section"
    if re.match(r"^\d{1,2}\s*[·.\-]\s*\S", title or "") and len(slide_text_lines(slide)) <= 4:
        return "section"
    if looks_like_ending_slide(slide):
        return "ending"
    if idx == 0:
        lines = slide_text_lines(slide)
        blob = " ".join(lines)
        if len(blob) < 80 and not any(k in (title or "") for k in ("架构", "现状", "方案", "分析")):
            return "cover"
    if idx == total - 1 and looks_like_ending_slide(slide):
        return "ending"
    return "content"


def infer_flags(title: str, lines: list[str]) -> list[str]:
    blob = f"{title}\n" + "\n".join(lines[:20])
    flags = []
    if ORG_RE.search(blob):
        flags.append("org")
    if PERSON_RE.search(blob):
        flags.append("person")
    if CRED_RE.search(blob):
        flags.append("credential")
    return flags


def extract_agenda_items(slide) -> list[str]:
    items: list[str] = []
    for line in slide_text_lines(slide):
        s = re.sub(r"\s+", " ", line).strip()
        if not s or AGENDA_MARKERS.search(s) or re.fullmatch(r"\d{1,2}", s):
            continue
        if re.fullmatch(r"\d{1,2}[.、．]\s*.*", s):
            s = re.sub(r"^\d{1,2}[.、．]\s*", "", s).strip()
        if s and s not in items:
            items.append(s)
    return items


def flag_warnings(flags: list[str]) -> list[str]:
    msgs = []
    if "credential" in flags:
        msgs.append("该页可能含资质或证书，请核对是否过期；换装只统一版式，不会改正文。")
    if "person" in flags:
        msgs.append("该页可能含人物信息，换装保留原文，不会改写姓名或联系方式。")
    if "org" in flags:
        msgs.append("该页可能含机构或案例信息，换装保留原文，不会改写机构名或金额。")
    return msgs


def inspect_source(path: Path) -> dict:
    prs = Presentation(str(path))
    total = len(prs.slides)
    pages = []
    for i, slide in enumerate(prs.slides):
        title = pick_title(slide) or f"第 {i + 1} 页"
        lines = slide_text_lines(slide)
        role = infer_role(i, total, slide)
        flags = infer_flags(title, lines)
        warnings = flag_warnings(flags)
        skipped = []
        for shape in slide.shapes:
            if has_relationship_object(shape):
                skipped.append("chart-or-media")
                break
        if "chart-or-media" in skipped:
            warnings.append("本页含图表或媒体，OOXML 换装无法迁移，确认后请在导出稿中手工补回。")
        agenda_items = extract_agenda_items(slide) if role == "agenda" else []
        agenda_pages = 0
        if role == "agenda" and agenda_items:
            agenda_pages = (len(agenda_items) + AGENDA_CAPACITY - 1) // AGENDA_CAPACITY
            if len(agenda_items) > AGENDA_CAPACITY:
                warnings.append(f"目录 {len(agenda_items)} 项，将按 {AGENDA_CAPACITY} 个卡位拆成 {agenda_pages} 页，不会丢条目。")
        pages.append({
            "index": i,
            "role": role,
            "roleLabel": ROLE_LABELS.get(role, role),
            "title": title[:200],
            "flags": flags,
            "warnings": warnings,
            "agendaItemCount": len(agenda_items),
            "agendaSplitPages": agenda_pages,
            "hasUnmovedObject": "chart-or-media" in skipped,
        })
    return {
        "ok": True,
        "pageCount": total,
        "agendaCapacity": AGENDA_CAPACITY,
        "pages": pages,
    }


def remove_all_slides(prs) -> None:
    sldIdLst = prs.slides._sldIdLst
    for sld in list(sldIdLst):
        prs.part.drop_rel(sld.rId)
        sldIdLst.remove(sld)


def clear_slide_level_shapes(slide, *, keep_title_placeholder: bool = False) -> None:
    sp_tree = slide.shapes._spTree
    for shape in list(slide.shapes):
        if keep_title_placeholder:
            try:
                if shape.is_placeholder and shape.placeholder_format.type == PP_PLACEHOLDER.TITLE:
                    continue
            except Exception:
                pass
        sp_tree.remove(shape._element)


def find_title_placeholder(slide):
    for shape in slide.shapes:
        try:
            if shape.is_placeholder and shape.placeholder_format.type == PP_PLACEHOLDER.TITLE:
                return shape
        except Exception:
            continue
    return None


def append_shape_xml(dst_slide, src_shape) -> None:
    new_el = copy.deepcopy(src_shape._element)
    dst_slide.shapes._spTree.insert_element_before(new_el, "p:extLst")


def copy_picture(dst_slide, src_shape) -> bool:
    try:
        pic = dst_slide.shapes.add_picture(
            BytesIO(src_shape.image.blob),
            src_shape.left,
            src_shape.top,
            width=src_shape.width,
            height=src_shape.height,
        )
        try:
            pic.rotation = src_shape.rotation
        except Exception:
            pass
        return True
    except Exception:
        return False


def rgb_brightness(rgb) -> int | None:
    if rgb is None:
        return None
    try:
        return int(rgb[0]) * 299 // 1000 + int(rgb[1]) * 587 // 1000 + int(rgb[2]) * 114 // 1000
    except Exception:
        return None


def shape_fill_rgb(shape):
    try:
        return shape.fill.fore_color.rgb
    except Exception:
        return None


def is_dark_shape(shape) -> bool:
    brightness = rgb_brightness(shape_fill_rgb(shape))
    return brightness is not None and brightness < 90


def restyle_text(slide, slide_height) -> None:
    for shape in slide.shapes:
        if not getattr(shape, "has_text_frame", False):
            continue
        text = shape_text(shape)
        if not text:
            continue
        try:
            if shape.is_placeholder and shape.placeholder_format.type == PP_PLACEHOLDER.TITLE:
                # 标题只统一字体，不改措辞（保持结论句）
                for para in shape.text_frame.paragraphs:
                    for run in para.runs:
                        run.font.name = "微软雅黑"
                        run.font.color.rgb = ZOE_TITLE
                        run.font.bold = True
                continue
        except Exception:
            pass
        is_title = int(getattr(shape, "top", 0) or 0) < slide_height * 0.25 or len(text) <= 24
        for para in shape.text_frame.paragraphs:
            for run in para.runs:
                run.font.name = "微软雅黑"
                run.font.color.rgb = ZOE_TITLE if is_title else ZOE_BODY
                if is_title:
                    run.font.bold = True


def restyle_shapes(slide, slide_width, slide_height) -> None:
    for shape in list(slide.shapes):
        text = shape_text(shape)
        if not is_dark_shape(shape):
            continue
        try:
            shape.fill.solid()
            shape.fill.fore_color.rgb = ZOE_LIGHT_FILL if text else ZOE_LIGHT_FILL_2
        except Exception:
            pass
        try:
            if shape.line:
                shape.line.color.rgb = ZOE_BORDER
        except Exception:
            pass


def add_textbox(slide, left, top, width, height, text: str, size: int, color=ZOE_BODY, bold=False) -> None:
    box = slide.shapes.add_textbox(left, top, width, height)
    tf = box.text_frame
    tf.word_wrap = True
    tf.clear()
    run = tf.paragraphs[0].add_run()
    run.text = text
    run.font.name = "微软雅黑"
    run.font.size = Pt(size)
    run.font.color.rgb = color
    run.font.bold = bold


def add_agenda_slot(slide, left, top, width, height, number: int, text: str) -> None:
    card = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, left, top, width, height)
    card.fill.solid()
    card.fill.fore_color.rgb = ZOE_LIGHT_FILL_2
    card.line.color.rgb = ZOE_BORDER
    num_box = slide.shapes.add_textbox(left + int(width * 0.04), top + int(height * 0.18), int(width * 0.18), int(height * 0.64))
    tf = num_box.text_frame
    tf.clear()
    run = tf.paragraphs[0].add_run()
    run.text = f"{number:02d}"
    run.font.name = "Arial"
    run.font.size = Pt(20)
    run.font.bold = True
    run.font.color.rgb = ZOE_ACCENT
    text_box = slide.shapes.add_textbox(left + int(width * 0.24), top + int(height * 0.18), int(width * 0.70), int(height * 0.64))
    tf = text_box.text_frame
    tf.word_wrap = True
    tf.clear()
    run = tf.paragraphs[0].add_run()
    run.text = text
    run.font.name = "微软雅黑"
    run.font.size = Pt(16 if len(text) <= 16 else 14)
    run.font.bold = True
    run.font.color.rgb = ZOE_TITLE


def write_agenda_slide(slide, items: list[str], start_no: int, slide_width, slide_height) -> None:
    add_textbox(slide, int(slide_width * 0.08), int(slide_height * 0.12), int(slide_width * 0.72), int(slide_height * 0.08), "目录", 28, ZOE_TITLE, True)
    batch = items[:AGENDA_CAPACITY]
    if not batch:
        return
    left = int(slide_width * 0.10)
    width = int(slide_width * 0.80)
    top0 = int(slide_height * 0.26)
    gap = int(slide_height * 0.018)
    available = int(slide_height * 0.90) - top0 - gap * (len(batch) - 1)
    card_h = max(int(slide_height * 0.08), available // len(batch))
    for i, item in enumerate(batch):
        y = top0 + i * (card_h + gap)
        add_agenda_slot(slide, left, y, width, card_h, start_no + i, item)


def write_cover(slide, source_slide, slide_width, slide_height) -> None:
    lines = slide_text_lines(source_slide)
    if not lines:
        return
    add_textbox(slide, int(slide_width * 0.11), int(slide_height * 0.33), int(slide_width * 0.72), int(slide_height * 0.12), lines[0], 34, ZOE_TITLE, True)
    if len(lines) > 1:
        add_textbox(slide, int(slide_width * 0.11), int(slide_height * 0.47), int(slide_width * 0.72), int(slide_height * 0.08), lines[1], 18, ZOE_BODY, False)
    if len(lines) > 2:
        add_textbox(slide, int(slide_width * 0.11), int(slide_height * 0.64), int(slide_width * 0.72), int(slide_height * 0.08), "  ·  ".join(lines[2:6]), 13, ZOE_MUTED, False)


def write_ending(slide, source_slide, slide_width, slide_height) -> None:
    lines = slide_text_lines(source_slide) or ["谢谢聆听"]
    add_textbox(slide, int(slide_width * 0.18), int(slide_height * 0.39), int(slide_width * 0.64), int(slide_height * 0.12), lines[0], 34, ZOE_TITLE, True)
    if len(lines) > 1:
        add_textbox(slide, int(slide_width * 0.18), int(slide_height * 0.53), int(slide_width * 0.64), int(slide_height * 0.08), "  ·  ".join(lines[1:4]), 15, ZOE_MUTED, False)


def write_section(slide, source_slide, slide_width, slide_height) -> None:
    lines = slide_text_lines(source_slide)
    if not lines:
        return
    title = lines[0]
    section_no = "PART"
    if re.match(r"\d{1,2}(\s*[·.\-]\s*)?.+", title):
        parts = re.split(r"\s*[·.\-]\s*", title, maxsplit=1)
        if len(parts) == 2 and parts[1].strip():
            section_no, title = parts[0].strip(), parts[1].strip()
    add_textbox(slide, int(slide_width * 0.14), int(slide_height * 0.34), int(slide_width * 0.18), int(slide_height * 0.10), section_no, 18, ZOE_MUTED, True)
    add_textbox(slide, int(slide_width * 0.14), int(slide_height * 0.45), int(slide_width * 0.66), int(slide_height * 0.12), title, 32, ZOE_TITLE, True)
    if len(lines) > 1:
        add_textbox(slide, int(slide_width * 0.14), int(slide_height * 0.59), int(slide_width * 0.66), int(slide_height * 0.08), "  ·  ".join(lines[1:4]), 15, ZOE_BODY, False)


def copy_content_shapes(dst, src, skipped: list[dict], page_index: int, title_text: str) -> None:
    title_key = re.sub(r"\s+", "", title_text or "")
    title_used = False
    for shape in list(src.shapes):
        if has_relationship_object(shape):
            skipped.append({"page": page_index, "code": "chart-or-media", "reason": "图表或媒体无法通过 OOXML 换装迁移"})
            continue
        if is_picture(shape):
            if not copy_picture(dst, shape):
                skipped.append({"page": page_index, "code": "picture-copy-failed", "reason": "图片未能复制"})
            continue
        text = shape_text(shape)
        if title_key and not title_used and re.sub(r"\s+", "", text) == title_key:
            title_used = True
            continue
        try:
            if shape.is_placeholder and shape.placeholder_format.type == PP_PLACEHOLDER.TITLE:
                continue
        except Exception:
            pass
        append_shape_xml(dst, shape)


def get_layouts(template: Presentation):
    max_index = max(LAYOUT_INDEX.values())
    if len(template.slide_layouts) <= max_index:
        raise ValueError(f"模板版式不足（需要至少 {max_index + 1} 个，实际 {len(template.slide_layouts)}），请改用内置智业浅色母版。")
    return {role: template.slide_layouts[index] for role, index in LAYOUT_INDEX.items()}


def normalize_role(value: str) -> str:
    v = (value or "").strip().lower()
    mapping = {
        "cover": "cover",
        "封面": "cover",
        "agenda": "agenda",
        "目录": "agenda",
        "section": "section",
        "section_divider": "section",
        "章节": "section",
        "章节过渡": "section",
        "content": "content",
        "内容": "content",
        "内容页": "content",
        "ending": "ending",
        "封底": "ending",
        "结束页": "ending",
    }
    return mapping.get(value, mapping.get(v, "content"))


def repack_without_duplicate_zip_entries(src: Path, dst: Path) -> None:
    with zipfile.ZipFile(src, "r") as zin:
        infos = zin.infolist()
        latest = {info.filename: info for info in infos}
        with zipfile.ZipFile(dst, "w", compression=zipfile.ZIP_DEFLATED) as zout:
            for name in dict.fromkeys(info.filename for info in infos):
                info = latest[name]
                zout.writestr(info, zin.read(info.filename))


def apply_restyle(source_path: Path, template_path: Path, plan: list[dict], output_path: Path) -> dict:
    source = Presentation(str(source_path))
    out = Presentation(str(template_path))
    layouts = get_layouts(out)
    remove_all_slides(out)
    skipped: list[dict] = []
    role_by_index = {}
    for item in plan:
        if not isinstance(item, dict):
            continue
        try:
            idx = int(item.get("index"))
        except Exception:
            continue
        role_by_index[idx] = normalize_role(str(item.get("role") or "content"))

    width, height = out.slide_width, out.slide_height
    out_count = 0
    for i, src_slide in enumerate(source.slides):
        role = role_by_index.get(i) or infer_role(i, len(source.slides), src_slide)
        if role == "agenda":
            items = extract_agenda_items(src_slide)
            if not items:
                items = [pick_title(src_slide) or "目录"]
            for batch_i in range(0, max(1, len(items)), AGENDA_CAPACITY):
                batch = items[batch_i:batch_i + AGENDA_CAPACITY]
                dst = out.slides.add_slide(layouts["agenda"])
                clear_slide_level_shapes(dst, keep_title_placeholder=False)
                write_agenda_slide(dst, batch, batch_i + 1, width, height)
                out_count += 1
            continue

        layout = layouts.get(role, layouts["content"])
        dst = out.slides.add_slide(layout)
        keep_title = role == "content"
        clear_slide_level_shapes(dst, keep_title_placeholder=keep_title)
        if role == "cover":
            write_cover(dst, src_slide, width, height)
        elif role == "ending":
            write_ending(dst, src_slide, width, height)
        elif role == "section":
            write_section(dst, src_slide, width, height)
        else:
            title = pick_title(src_slide)
            ph = find_title_placeholder(dst)
            if ph is not None and title:
                ph.text_frame.text = title
            copy_content_shapes(dst, src_slide, skipped, i, title)
            restyle_shapes(dst, width, height)
            restyle_text(dst, height)
        out_count += 1

    output_path.parent.mkdir(parents=True, exist_ok=True)
    raw = output_path.with_name(output_path.stem + ".raw.pptx")
    out.save(str(raw))
    repack_without_duplicate_zip_entries(raw, output_path)
    try:
        raw.unlink()
    except Exception:
        pass
    return {
        "ok": True,
        "sourcePages": len(source.slides),
        "outputPages": out_count,
        "skippedCount": len(skipped),
        "skipped": skipped[:40],
        "agendaCapacity": AGENDA_CAPACITY,
    }


def default_template_candidates() -> list[Path]:
    here = Path(__file__).resolve()
    return [
        here.parents[3] / "public" / "ppt-templates" / "zoe-light-internal.pptx",
        here.parents[2] / "public" / "ppt-templates" / "zoe-light-internal.pptx",
        Path("public/ppt-templates/zoe-light-internal.pptx"),
    ]


def find_default_template() -> Path | None:
    env = ( __import__("os").environ.get("XIAOZHI_PPT_ZOE_TEMPLATE") or "").strip()
    if env and Path(env).is_file():
        return Path(env)
    for p in default_template_candidates():
        if p.is_file():
            return p
    return None


def main() -> int:
    ap = argparse.ArgumentParser(description="Restyle an existing PPT onto the Zhiye light master")
    sub = ap.add_subparsers(dest="cmd", required=True)

    p_ins = sub.add_parser("inspect")
    p_ins.add_argument("--source", type=Path, required=True)

    p_app = sub.add_parser("apply")
    p_app.add_argument("--source", type=Path, required=True)
    p_app.add_argument("--template", type=Path, default=None)
    p_app.add_argument("--plan", type=Path, required=True)
    p_app.add_argument("--output", type=Path, required=True)

    args = ap.parse_args()
    if args.cmd == "inspect":
        if not args.source.is_file():
            print(json.dumps({"ok": False, "reason": "找不到源 PPT"}, ensure_ascii=False))
            return 2
        result = inspect_source(args.source)
        json.dump(result, sys.stdout, ensure_ascii=False)
        sys.stdout.write("\n")
        print(f"INSPECT pages={result['pageCount']}", file=sys.stderr, flush=True)
        return 0

    template = args.template or find_default_template()
    if not template or not Path(template).is_file():
        print(json.dumps({"ok": False, "reason": "找不到智业浅色母版模板"}, ensure_ascii=False))
        return 2
    if not args.source.is_file():
        print(json.dumps({"ok": False, "reason": "找不到源 PPT"}, ensure_ascii=False))
        return 2
    try:
        plan_data = json.loads(args.plan.read_text(encoding="utf-8"))
    except Exception:
        print(json.dumps({"ok": False, "reason": "角色确认清单无法解析"}, ensure_ascii=False))
        return 2
    pages = plan_data.get("pages") if isinstance(plan_data, dict) else plan_data
    if not isinstance(pages, list):
        print(json.dumps({"ok": False, "reason": "角色确认清单格式不对"}, ensure_ascii=False))
        return 2
    try:
        result = apply_restyle(args.source, Path(template), pages, args.output)
    except Exception as e:
        print(json.dumps({"ok": False, "reason": f"换装失败：{type(e).__name__}"}, ensure_ascii=False))
        return 2
    json.dump(result, sys.stdout, ensure_ascii=False)
    sys.stdout.write("\n")
    print(f"APPLY source={result['sourcePages']} output={result['outputPages']} skipped={result['skippedCount']}", file=sys.stderr, flush=True)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
