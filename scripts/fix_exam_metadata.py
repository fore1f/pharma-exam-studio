"""全10年分（3,450問）の過去問JSONに正確な選択肢数（max_choice）と連問グループ情報を反映するスクリプト。"""

from __future__ import annotations

import json
import logging
import re
from collections import Counter
from pathlib import Path
from typing import Any

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger(__name__)

PROJECT_ROOT = Path(__file__).resolve().parent.parent
EXAMS_DIR = PROJECT_ROOT / "docs" / "data" / "exams"

LEAD_RANGE_RE = re.compile(r"問\s*(\d{1,3})\s*[-−―‐－〜～]\s*(\d{1,3})")
UNIT_AFTER_DIGIT_RE = re.compile(
    r"^(日|回|時間|週間|ヶ月|か月|年|歳|mg|mL|g|L|％|%|cm|mm|μg|μL|個|錠|包|回分|人|種|倍|分|秒|点|枚|例|件|報|群|時|月|週|度|kcal|mEq|IU|単位)(?:[\s、。,\.\)）]|$)"
)


def detect_exact_max_choice(q: dict[str, Any]) -> int:
    """問題データから正確な選択肢数（4〜8）を判定する。"""
    choices = q.get("choices") or []
    if choices:
        return max(int(c["orig"]) for c in choices)

    txt = q.get("text") or ""
    qno = int(q["q_no"])
    m_self = re.search(rf"問\s*{qno}(?!\s*[-−―‐－〜～])", txt)
    body = txt[m_self.start() :] if m_self else txt

    # ページ番号フッター（― 2― / ―　―\n2）を除去
    lines: list[str] = []
    skip_next_num = False
    for raw in body.split("\n"):
        s = raw.strip()
        if re.match(r"^[―ー\-]\s*\d*\s*[―ー\-]$", s):
            if not re.search(r"\d", s):
                skip_next_num = True
            continue
        if skip_next_num and re.match(r"^\d{1,3}$", s):
            skip_next_num = False
            continue
        skip_next_num = False
        lines.append(s)

    joined = "\n".join(lines)
    m_erabe = re.search(r"(選べ|選びなさい)", joined)
    after = joined[m_erabe.end() :] if m_erabe else joined
    after_lines = [l.strip() for l in after.split("\n") if l.strip()]

    text_opt_nums: set[int] = set()
    standalone_after: set[int] = set()
    has_zero_axis = False
    has_high_axis = False

    for line in after_lines:
        if line == "0":
            has_zero_axis = True
        if re.match(r"^(9|10|12|15|20|50|100)$", line):
            has_high_axis = True
        if re.match(r"^[1-8]$", line):
            standalone_after.add(int(line))
        m = re.match(r"^([1-8])[\s　]+(\S.*)$", line)
        if m:
            num = int(m.group(1))
            rest = m.group(2)
            if UNIT_AFTER_DIGIT_RE.match(rest):
                continue
            text_opt_nums.add(num)

    # 分数表記などで5番目が単独行 "5" になるケースを補完
    combined_text = set(text_opt_nums)
    if {1, 2, 3, 4}.issubset(text_opt_nums) and not (has_zero_axis and has_high_axis):
        if 5 in standalone_after and 5 not in text_opt_nums:
            combined_text.add(5)

    mc_text = 0
    for k in range(1, 9):
        if k in combined_text:
            mc_text = k
        else:
            break

    ans = q.get("answers") or []
    max_a = max((int(a) for a in ans), default=0)

    if mc_text >= 4:
        return max(mc_text, max_a)

    # 表・図の選択肢番号（単独行や横並び）を検出
    standalone_nums = set(standalone_after) | set(text_opt_nums)
    for line in after_lines:
        if re.match(r"^[1-8](?:[\s　]+[1-8]){2,}$", line):
            for d in re.split(r"[\s　]+", line):
                standalone_nums.add(int(d))

    if has_zero_axis and has_high_axis:
        return max(5, max_a)

    mc_standalone = 0
    for k in range(1, 9):
        if k in standalone_nums:
            mc_standalone = k
        else:
            break

    if mc_standalone >= 4:
        return max(mc_standalone, max_a)

    return max(5, max_a)


def detect_lead_info(q: dict[str, Any]) -> tuple[str, str, int, int]:
    """連問グループ情報（lead_group, lead_range, lead_index, lead_total）を抽出する。"""
    txt = q.get("text") or ""
    qno = int(q["q_no"])
    exam = int(q["exam"])
    m = LEAD_RANGE_RE.search(txt)
    if m:
        start_no, end_no = int(m.group(1)), int(m.group(2))
        if start_no <= qno <= end_no and 1 <= (end_no - start_no) <= 5:
            group_id = f"{exam}-{start_no:03d}-{end_no:03d}"
            label = f"問{start_no}-{end_no}"
            return group_id, label, (qno - start_no + 1), (end_no - start_no + 1)
    return "", "", 0, 0


def main() -> None:
    """全試験回のJSONを更新し、集計結果をログ出力する。"""
    mc_counter: Counter[int] = Counter()
    changed_mc = 0
    linked_q_count = 0
    group_ids: set[str] = set()

    for path in sorted(EXAMS_DIR.glob("exam_*.json")):
        data = json.loads(path.read_text(encoding="utf-8"))
        for q in data["questions"]:
            old_mc = q.get("max_choice", 5)
            new_mc = detect_exact_max_choice(q)
            if new_mc != old_mc:
                changed_mc += 1
            q["max_choice"] = new_mc
            mc_counter[new_mc] += 1

            lg, lrange, lidx, ltot = detect_lead_info(q)
            q["lead_group"] = lg
            q["lead_range"] = lrange
            q["lead_index"] = lidx
            q["lead_total"] = ltot
            if lg:
                linked_q_count += 1
                group_ids.add(lg)

        path.write_text(
            json.dumps(data, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        logger.info("更新完了: %s", path.name)

    logger.info("選択肢数分布: %s（変更件数: %d問）", dict(sorted(mc_counter.items())), changed_mc)
    logger.info("連問グループ: %dセット（計%d問）", len(group_ids), linked_q_count)


if __name__ == "__main__":
    main()
