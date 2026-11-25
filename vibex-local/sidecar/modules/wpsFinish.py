#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
WPS COM 导出后收尾增强（方案 C·C 线，2026-11-17）。

职责：对 OOXML 保真通道产出的 pptx 做一次「真实排版引擎」收尾——
  ① 用 WPS 打开产物，确认能被真实 Office 引擎解析（兼容性自检）；
  ② 中文字体回退修正：把缺失/回退失败的字体统一回微软雅黑，避免方块字；
  ③ 另存为标准 PPTX（WPS 写出即完成一次真实排版，图表等复杂对象保真）。

说明：母版版式由 OOXML 保真通道（前端 templateFidelity）在生成期就已正确套用，
  本脚本**不重复套版式**——WPS COM 的 CustomLayouts 按名索引不稳定（实测抛
  「发生意外」），重复套版式既冗余又易破坏已对齐的占位符。本脚本只做「兼容性
  自检 + 字体回退 + 标准另存」，价值在于：交付前用真实 WPS 引擎验证产物可打开、
  可正常另存，并修掉字体回退隐患。

设计约束（与 sidecar 模块 wpsExport.js 对应）：
  · 命令行单次调用：python wpsFinish.py <in.pptx> <out.pptx>
  · 输出**仅最后一行**为 JSON：{ok, slides, fixed_fonts, reason?}
  · 任何异常都返回 ok:false + reason，绝不在 stdout 抛 traceback（由调用方回退原字节）
  · 不修改输入文件；输出到独立 out 路径
  · WPS 未安装 / COM 不可用 → ok:false, reason="wps_unavailable"
"""

from __future__ import annotations

import json
import os
import sys

# 强制 UTF-8 输出，避免 Windows 控制台 GBK 把 JSON 里的中文搞坏
try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

# 中文字体回退目标（与 GordenPPTSkill 视觉规则一致：中文优先微软雅黑）
FALLBACK_CN_FONT = "微软雅黑"
# 触发回退的字体名特征（缺失字体/占位字体）
SUSPECT_FONTS = {"", "等线", "等线 Light", "Calibri", "+mn-ea", "+mj-ea"}


def _log(*_args):  # 调试信息一律走 stderr，stdout 只留最终 JSON
    print(*_args, file=sys.stderr)


def finish(in_path: str, out_path: str) -> dict:
    try:
        import pythoncom
        import win32com.client
    except Exception as e:  # pywin32 缺失
        return {"ok": False, "reason": f"pywin32_unavailable: {e}"}

    if not os.path.exists(in_path):
        return {"ok": False, "reason": f"input_not_found: {in_path}"}

    pythoncom.CoInitialize()
    app = None
    pres = None
    fixed_fonts = 0
    slides = 0
    try:
        try:
            app = win32com.client.Dispatch("Kwpp.Application")
        except Exception as e:
            return {"ok": False, "reason": f"wps_unavailable: {e}"}

        # WithWindow=False：后台打开，不弹 WPS 窗口
        try:
            pres = app.Presentations.Open(os.path.abspath(in_path), WithWindow=False)
        except Exception as e:
            return {"ok": False, "reason": f"wps_open_failed: {e}"}

        slides = pres.Slides.Count

        for i in range(1, slides + 1):
            slide = pres.Slides(i)

            # ② 字体回退修正：遍历文本框 run，缺失/占位字体统一回微软雅黑
            try:
                shapes = slide.Shapes
                for si in range(1, shapes.Count + 1):
                    shape = shapes(si)
                    if not getattr(shape, "HasTextFrame", False):
                        continue
                    if not shape.TextFrame.HasText:
                        continue
                    try:
                        font = shape.TextFrame.TextRange.Font
                        name = font.Name
                        # 中文字体回退：NameFarEast 是东亚字体；为空或占位时补微软雅黑
                        try:
                            far_east = font.NameFarEast
                        except Exception:
                            far_east = None
                        if far_east in (None, "") or name in SUSPECT_FONTS:
                            try:
                                font.NameFarEast = FALLBACK_CN_FONT
                                fixed_fonts += 1
                            except Exception:
                                pass
                    except Exception:
                        continue
            except Exception as e:
                _log(f"slide {i} font fix skip: {e}")

        # ④ 另存为标准 PPTX（ppSaveAsOpenXMLPresentation = 24）
        try:
            pres.SaveAs(os.path.abspath(out_path), 24)
        except Exception as e:
            return {"ok": False, "reason": f"wps_save_failed: {e}"}

        return {"ok": True, "slides": slides, "fixed_fonts": fixed_fonts}

    except Exception as e:
        return {"ok": False, "reason": f"wps_finish_error: {e}"}
    finally:
        # 释放 COM：先 Close 演示文稿，再 Quit 应用；任何一步失败都不影响结果
        try:
            if pres is not None:
                pres.Close()
        except Exception:
            pass
        try:
            if app is not None:
                app.Quit()
        except Exception:
            pass
        try:
            pythoncom.CoUninitialize()
        except Exception:
            pass


def main() -> int:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if len(args) < 2:
        print(json.dumps({"ok": False, "reason": "usage: wpsFinish.py <in.pptx> <out.pptx>"}, ensure_ascii=False))
        return 2
    result = finish(args[0], args[1])
    # stdout 只输出最后一行 JSON，供 Node 侧解析
    print(json.dumps(result, ensure_ascii=False))
    return 0 if result.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
