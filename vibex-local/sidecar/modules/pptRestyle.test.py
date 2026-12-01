# -*- coding: utf-8 -*-
"""旧稿换装：只用假数据，不含真实机构/人物/金额。"""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from io import BytesIO
from pathlib import Path

from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE
from pptx.util import Inches, Pt

# 与模块同目录导入
sys.path.insert(0, str(Path(__file__).resolve().parent))
import pptRestyle as R


def _add_text(slide, text, left=0.8, top=0.6, w=8, h=1.0, size=24):
    box = slide.shapes.add_textbox(Inches(left), Inches(top), Inches(w), Inches(h))
    tf = box.text_frame
    tf.clear()
    run = tf.paragraphs[0].add_run()
    run.text = text
    run.font.size = Pt(size)
    return box


def build_fake_source(path: Path) -> None:
    prs = Presentation()
    layout = prs.slide_layouts[6]  # blank
    cover = prs.slides.add_slide(layout)
    _add_text(cover, "平台分三层承载全部业务", top=2.2, size=32)
    _add_text(cover, "建设规划汇报", top=3.4, size=16)

    agenda = prs.slides.add_slide(layout)
    _add_text(agenda, "目录", top=0.4, size=28)
    for i, title in enumerate(
        ["建设背景", "总体架构", "分期路径", "实施保障", "预期成效", "风险与对策", "下一步安排", "交流讨论"],
        1,
    ):
        _add_text(agenda, f"{i}. {title}", top=0.6 + i * 0.35, h=0.35, size=16)

    content = prs.slides.add_slide(layout)
    _add_text(content, "分三期落地先试点后推广", top=0.4, size=26)
    _add_text(content, "一期打通路径，二期扩大范围，三期全面推广。", top=1.6, size=16)

    section = prs.slides.add_slide(layout)
    _add_text(section, "02 · 实施规划", top=2.4, size=28)

    ending = prs.slides.add_slide(layout)
    _add_text(ending, "谢谢聆听", top=2.6, size=32)
    _add_text(ending, "欢迎交流指正", top=3.6, size=16)
    prs.save(str(path))


class RestyleInspectTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.src = Path(self.tmp.name) / "source.pptx"
        build_fake_source(self.src)

    def tearDown(self):
        self.tmp.cleanup()

    def test_infer_roles_and_agenda_split(self):
        result = R.inspect_source(self.src)
        self.assertTrue(result["ok"])
        self.assertEqual(result["pageCount"], 5)
        self.assertEqual(result["agendaCapacity"], 5)
        roles = [p["role"] for p in result["pages"]]
        self.assertEqual(roles, ["cover", "agenda", "content", "section", "ending"])
        self.assertEqual(result["pages"][0]["title"], "平台分三层承载全部业务")
        agenda = result["pages"][1]
        self.assertEqual(agenda["agendaItemCount"], 8)
        self.assertEqual(agenda["agendaSplitPages"], 2)
        self.assertTrue(any("拆成 2 页" in w for w in agenda["warnings"]))

    def test_normalize_role_aliases(self):
        self.assertEqual(R.normalize_role("封面"), "cover")
        self.assertEqual(R.normalize_role("section_divider"), "section")
        self.assertEqual(R.normalize_role("内容页"), "content")


class RestyleApplyTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.src = Path(self.tmp.name) / "source.pptx"
        self.tpl = Path(self.tmp.name) / "template.pptx"
        self.out = Path(self.tmp.name) / "out.pptx"
        build_fake_source(self.src)
        Presentation().save(str(self.tpl))  # 11 个默认版式，足够占位

    def tearDown(self):
        self.tmp.cleanup()

    def test_apply_preserves_titles_and_splits_agenda(self):
        plan = [
            {"index": 0, "role": "cover"},
            {"index": 1, "role": "agenda"},
            {"index": 2, "role": "content"},
            {"index": 3, "role": "section"},
            {"index": 4, "role": "ending"},
        ]
        result = R.apply_restyle(self.src, self.tpl, plan, self.out)
        self.assertTrue(result["ok"])
        # 5 源页，目录 8 项拆 2 页 → 6 页产出
        self.assertEqual(result["sourcePages"], 5)
        self.assertEqual(result["outputPages"], 6)
        out = Presentation(str(self.out))
        self.assertEqual(len(out.slides), 6)
        texts = ["\n".join(R.slide_text_lines(s)) for s in out.slides]
        joined = "\n".join(texts)
        self.assertIn("平台分三层承载全部业务", joined)
        self.assertIn("分三期落地先试点后推广", joined)
        self.assertIn("谢谢聆听", joined)
        self.assertIn("建设背景", texts[1])
        self.assertIn("下一步安排", texts[2])  # 第 6–8 项在第二张目录
        self.assertIn("交流讨论", texts[2])
        # 不改写标题措辞
        self.assertIn("分三期落地先试点后推广", texts[3])

    def test_apply_does_not_rewrite_body(self):
        plan = [{"index": i, "role": r} for i, r in enumerate(["cover", "agenda", "content", "section", "ending"])]
        R.apply_restyle(self.src, self.tpl, plan, self.out)
        out = Presentation(str(self.out))
        body = "\n".join("\n".join(R.slide_text_lines(s)) for s in out.slides)
        self.assertIn("一期打通路径，二期扩大范围，三期全面推广。", body)


if __name__ == "__main__":
    unittest.main(verbosity=2)
