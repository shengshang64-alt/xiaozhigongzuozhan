#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
WPS COM 能力自检（方案 C·C 线，2026-11-17）。

被 sidecar 的 GET /health/wps 调用：探测 WPS（Kwpp.Application）是否可用。
之所以独立成文件而不是内联 `python -c`：内联多行代码在 Windows 下受引号转义与
控制台编码双重影响，实测会出现「明明 WPS 可用却报不可用」的误判；
落盘脚本 + PYTHONIOENCODING=utf-8 才稳定。

输出（仅一行 JSON）：
  {"ok": true,  "version": "12.0"}     WPS 可用
  {"ok": false, "version": null, "reason": "..."}  WPS 不可用
"""

from __future__ import annotations

import json
import sys

try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass


def main() -> int:
    ok = False
    version = None
    reason = None
    try:
        import pythoncom
        import win32com.client
    except Exception as e:
        print(json.dumps({"ok": False, "version": None, "reason": f"pywin32_unavailable: {e}"}, ensure_ascii=False))
        return 0

    try:
        pythoncom.CoInitialize()
    except Exception as e:
        print(json.dumps({"ok": False, "version": None, "reason": f"com_init_failed: {e}"}, ensure_ascii=False))
        return 0

    try:
        try:
            app = win32com.client.Dispatch("Kwpp.Application")
            version = str(app.Version)
            ok = True
            try:
                app.Quit()
            except Exception:
                # WPS 的 Quit 常抛「发生意外」，但不影响能力判定（Dispatch 成功即可用）
                pass
        except Exception as e:
            reason = f"dispatch_failed: {e}"
    finally:
        try:
            pythoncom.CoUninitialize()
        except Exception:
            pass

    payload = {"ok": ok, "version": version}
    if reason:
        payload["reason"] = reason
    print(json.dumps(payload, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
