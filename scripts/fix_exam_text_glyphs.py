"""全10年分（3,450問）の過去問JSONからPDFフォント由来の文字化け（下付き数字・縦線ハイフン・ギリシャ文字化け）を一括正規化するスクリプト。"""

from __future__ import annotations

import json
import logging
import re
from pathlib import Path

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger(__name__)

PROJECT_ROOT = Path(__file__).resolve().parent.parent
EXAMS_DIR = PROJECT_ROOT / "docs" / "data" / "exams"

SUBSCRIPT_TRANS = str.maketrans("₀₁₂₃₄₅₆₇₈₉︲", "0123456789-")

GREEK_FIXES: list[tuple[str, str]] = [
    ("a-リノレン酸", "α-リノレン酸"),
    ("c-リノレン酸", "γ-リノレン酸"),
    ("a-フェトプロテイン", "α-フェトプロテイン"),
    ("a-サンショオール", "α-サンショオール"),
    ("c-グルタミルトラン", "γ-グルタミルトラン"),
    ("b-ヒドロキシステロ", "β-ヒドロキシステロ"),
]


def normalize_text(text: str) -> str:
    """下付き数字・縦書きダッシュ・Symbolフォント由来のギリシャ文字化けを修正する。"""
    if not text:
        return text
    out = text.translate(SUBSCRIPT_TRANS)
    for bad, good in GREEK_FIXES:
        out = out.replace(bad, good)
    return out


def main() -> None:
    """全試験回のJSONを更新し、残存文字化け0件を検証する。"""
    modified_questions = 0
    for path in sorted(EXAMS_DIR.glob("exam_*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        file_changed = 0
        for q in data["questions"]:
            changed = False
            for field in ("stem", "text", "snippet"):
                old_val = q.get(field)
                if isinstance(old_val, str):
                    new_val = normalize_text(old_val)
                    if new_val != old_val:
                        q[field] = new_val
                        changed = True
            for choice in q.get("choices") or []:
                old_c = choice.get("text")
                if isinstance(old_c, str):
                    new_c = normalize_text(old_c)
                    if new_c != old_c:
                        choice["text"] = new_c
                        changed = True
            if changed:
                file_changed += 1
                modified_questions += 1

        path.write_text(
            json.dumps(data, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        logger.info("更新完了: %s（修正: %d問）", path.name, file_changed)

    # 検証：can_shuffle=True の問題に残存がないか確認
    remain_sub = 0
    remain_greek = 0
    for path in sorted(EXAMS_DIR.glob("exam_*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        for q in data["questions"]:
            if not q.get("can_shuffle"):
                continue
            combined = (q.get("stem") or "") + " " + " ".join(c.get("text", "") for c in (q.get("choices") or []))
            if re.search(r"[₀-₉︲]", combined):
                remain_sub += 1
            if re.search(r"(?:^|[\s、。（(])[abc][\-−][ァ-ヴー]", combined):
                remain_greek += 1

    logger.info("合計修正問題数: %d問（残存 下付き/縦線: %d件, ギリシャ文字化け: %d件）", modified_questions, remain_sub, remain_greek)


if __name__ == "__main__":
    main()
