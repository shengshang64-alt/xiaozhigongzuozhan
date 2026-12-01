#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""从共享库模版页抽页并填字，保留原图和结构（纯 OOXML，不依赖 COM）。

标准输出只打 JSON 计数与状态，不打印页面正文、不写机构名。
"""
from __future__ import annotations

import argparse
import base64
import json
import shutil
import sys
import zipfile
from io import BytesIO
from pathlib import Path

import xml.etree.ElementTree as ET
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE, PP_PLACEHOLDER


def shape_text(shape) -> str:
    if getattr(shape, "has_text_frame", False):
        return "\n".join(p.text for p in shape.text_frame.paragraphs).strip()
    return ""


def set_paragraphs(text_frame, lines: list[str]) -> None:
    paras = list(text_frame.paragraphs)
    if not paras:
        return
    if not lines:
        paras[0].text = ""
        return
    paras[0].text = lines[0]
    # 复用已有段落格式，多余段落清空，不够则克隆最后一段
    for i in range(1, len(paras)):
        paras[i].text = lines[i] if i < len(lines) else ""
    for i in range(len(paras), len(lines)):
        p = text_frame.add_paragraph()
        p.text = lines[i]


def find_title_shape(slide):
    for shape in slide.shapes:
        try:
            if shape.is_placeholder and shape.placeholder_format.type == PP_PLACEHOLDER.TITLE:
                return shape
        except Exception:
            continue
    # 退回最靠上的文本框
    text_shapes = [s for s in slide.shapes if getattr(s, "has_text_frame", False)]
    if not text_shapes:
        return None
    return min(text_shapes, key=lambda s: int(getattr(s, "top", 0) or 0))


def find_body_shape(slide, title_shape) -> object | None:
    for shape in slide.shapes:
        if shape is title_shape:
            continue
        try:
            if shape.is_placeholder and shape.placeholder_format.type in {
                PP_PLACEHOLDER.BODY,
                PP_PLACEHOLDER.OBJECT,
                PP_PLACEHOLDER.VERTICAL_BODY,
            }:
                return shape
        except Exception:
            continue
    candidates = [
        s
        for s in slide.shapes
        if s is not title_shape and getattr(s, "has_text_frame", False) and not is_picture(s)
    ]
    if not candidates:
        return None
    return max(candidates, key=lambda s: len(shape_text(s)))


def is_picture(shape) -> bool:
    try:
        return shape.shape_type == MSO_SHAPE_TYPE.PICTURE
    except Exception:
        return False


def extract_first_picture(slide) -> bytes | None:
    for shape in slide.shapes:
        if not is_picture(shape):
            continue
        try:
            blob = shape.image.blob
            if blob:
                return blob
        except Exception:
            continue
    return None


def fill_slide(slide, title: str, bullets: list[str], notes: str) -> dict:
    title_shape = find_title_shape(slide)
    if title_shape is not None and title:
        set_paragraphs(title_shape.text_frame, [title])
    body = find_body_shape(slide, title_shape)
    if body is not None and bullets:
        set_paragraphs(body.text_frame, bullets)
    if notes:
        try:
            slide.notes_slide.notes_text_frame.text = notes
        except Exception:
            pass
    pic = extract_first_picture(slide)
    has_pic = pic is not None
    return {
        "hasPictures": has_pic,
        "imageB64": base64.b64encode(pic).decode("ascii") if pic else None,
        "filledTitle": bool(title_shape is not None and title),
        "filledBody": bool(body is not None and bullets),
    }


P_NS = "http://schemas.openxmlformats.org/presentationml/2006/main"
R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
ET.register_namespace("p", P_NS)
ET.register_namespace("r", R_NS)
ET.register_namespace("a", "http://schemas.openxmlformats.org/drawingml/2006/main")


def drop_other_slides(pptx_path: Path, keep_index: int) -> None:
    """用 OOXML 只保留一页，避免把整份模版文件交给前端。"""
    buf = BytesIO(pptx_path.read_bytes())
    zin = zipfile.ZipFile(buf, "r")
    pres = zin.read("ppt/presentation.xml")
    root = ET.fromstring(pres)
    sld_id_lst = root.find(f"{{{P_NS}}}sldIdLst")
    if sld_id_lst is None:
        zin.close()
        return
    sld_ids = list(sld_id_lst)
    if keep_index < 0 or keep_index >= len(sld_ids):
        zin.close()
        return
    keep = sld_ids[keep_index]
    for child in list(sld_id_lst):
        if child is not keep:
            sld_id_lst.remove(child)
    new_pres = ET.tostring(root, encoding="UTF-8", xml_declaration=True)
    out = BytesIO()
    with zipfile.ZipFile(out, "w") as zout:
        for item in zin.infolist():
            data = new_pres if item.filename == "ppt/presentation.xml" else zin.read(item.filename)
            zout.writestr(item, data)
    zin.close()
    pptx_path.write_bytes(out.getvalue())


def run(src: Path, page_no: int, title: str, bullets: list[str], notes: str, dest: Path, keep_only: bool) -> dict:
    if not src.exists():
        return {"ok": False, "reason": "模版文件不存在"}
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(src, dest)
    prs = Presentation(str(dest))
    idx = page_no - 1
    if idx < 0 or idx >= len(prs.slides):
        return {"ok": False, "reason": "模版页码超出范围"}
    slide = prs.slides[idx]
    filled = fill_slide(slide, title, bullets, notes)
    prs.save(str(dest))
    if keep_only:
        try:
            drop_other_slides(dest, idx)
            # After text fill, slide order is unchanged, keep_index still idx.
            # If drop_other_slides fails, dest still has the full copy with the page filled.
        except Exception:
            pass
    data = dest.read_bytes()
    return {
        "ok": True,
        "pageNo": page_no,
        "hasPictures": filled["hasPictures"],
        "filledTitle": filled["filledTitle"],
        "filledBody": filled["filledBody"],
        "imageB64": filled["imageB64"],
        "pptxB64": base64.b64encode(data).decode("ascii"),
        "bytes": len(data),
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--src", required=True)
    parser.add_argument("--page", type=int, required=True)
    parser.add_argument("--title", default="")
    parser.add_argument("--bullets", default="[]")
    parser.add_argument("--notes", default="")
    parser.add_argument("--dest", required=True)
    parser.add_argument("--keep-only", action="store_true")
    args = parser.parse_args()
    try:
        bullets = json.loads(args.bullets)
        if not isinstance(bullets, list):
            bullets = []
        bullets = [str(x) for x in bullets][:8]
    except Exception:
        bullets = []
    result = run(Path(args.src), int(args.page), args.title, bullets, args.notes, Path(args.dest), args.keep_only)
    json.dump(result, sys.stdout, ensure_ascii=False)
    return 0 if result.get("ok") else 2


if __name__ == "__main__":
    raise SystemExit(main())
