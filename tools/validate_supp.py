"""Validate hand-authored supplement files against the source text.

Usage:  python -I -X utf8 tools/validate_supp.py <supplement.json> <source.txt>

Every "evidence" string must be a verbatim quote of the source document so the
checker can guarantee quizzes, timelines and number cards never invent facts.
Exit code 1 when any error is found.
"""
import json
import re
import sys

QS = {"q1", "q2", "q3", "q5", "q6", "q7", "q8", "q9", "q10", "q11", "q12", "q13", "q14", "q15"}


def norm(s):
    s = s.replace("\u201c", '"').replace("\u201d", '"').replace("\u2018", "'").replace("\u2019", "'")
    s = s.replace("\u2013", "-").replace("\u2014", "-").replace("\xa0", " ")
    s = s.replace("*", "")
    s = re.sub(r"\s+", " ", s)
    return s.strip()


def main():
    sup_path, txt_path = sys.argv[1], sys.argv[2]
    src = norm(open(txt_path, encoding="utf-8").read())
    errors = []
    try:
        data = json.load(open(sup_path, encoding="utf-8"))
    except Exception as e:  # noqa: BLE001
        print("JSON PARSE ERROR:", e)
        sys.exit(1)

    def ev(where, e, lo=25, hi=240):
        if not isinstance(e, str) or not e.strip():
            errors.append("%s: evidence rong" % where)
            return
        if len(e) < lo or len(e) > hi:
            errors.append("%s: evidence dài %d ky tu (can %d-%d)" % (where, len(e), lo, hi))
        if norm(e) not in src:
            errors.append("%s: evidence KHONG khop nguyen van: %r" % (where, e[:90]))

    qs = data.get("questions", {})
    for qid, q in qs.items():
        if qid not in QS:
            errors.append("ma cau khong hop le: %r" % qid)
            continue
        quiz = q.get("quiz", [])
        if len(quiz) < 5:
            errors.append("%s: can it nhat 5 cau truc nghiem (co %d)" % (qid, len(quiz)))
        for i, item in enumerate(quiz):
            w = "%s quiz[%d]" % (qid, i)
            if not isinstance(item.get("q"), str) or len(item["q"]) < 15:
                errors.append("%s: cau hoi qua ngan" % w)
            opts = item.get("options")
            if not isinstance(opts, list) or len(opts) != 4 or any(not isinstance(o, str) or not o.strip() for o in opts):
                errors.append("%s: can dung 4 lua chon khong rong" % w)
            elif len(set(norm(o) for o in opts)) != 4:
                errors.append("%s: lua chon bi trung" % w)
            a = item.get("answer")
            if not isinstance(a, int) or not 0 <= a <= 3:
                errors.append("%s: answer phai la 0-3" % w)
            if not isinstance(item.get("why"), str) or len(item["why"]) < 10:
                errors.append("%s: thieu 'why'" % w)
            ev(w, item.get("evidence"))
        tl = q.get("timeline", [])
        for i, evn in enumerate(tl):
            w = "%s timeline[%d]" % (qid, i)
            y = evn.get("year")
            if not isinstance(y, int) or not 1000 <= y <= 2035:
                errors.append("%s: year khong hop le: %r" % (w, y))
            if not isinstance(evn.get("label"), str) or not evn["label"].strip() or len(evn["label"]) > 90:
                errors.append("%s: label rong hoac qua dai (>90)" % w)
            if not isinstance(evn.get("event"), str) or len(evn["event"]) < 8:
                errors.append("%s: event qua ngan" % w)
            ev(w, evn.get("evidence"))
            if isinstance(y, int) and isinstance(evn.get("evidence"), str) and str(y) not in evn["evidence"]:
                errors.append("%s: evidence khong chua nam %d" % (w, y))
        if tl and len(tl) < 4:
            errors.append("%s: timeline can it nhat 4 su kien (co %d)" % (qid, len(tl)))
        for i, n in enumerate(q.get("numbers", [])):
            w = "%s numbers[%d]" % (qid, i)
            v = n.get("value")
            if not isinstance(v, str) or not v.strip():
                errors.append("%s: value rong" % w)
            if not isinstance(n.get("meaning"), str) or len(n["meaning"]) < 8:
                errors.append("%s: meaning qua ngan" % w)
            ev(w, n.get("evidence"))
            if isinstance(v, str) and isinstance(n.get("evidence"), str) and v not in n["evidence"].replace("*", ""):
                errors.append("%s: evidence khong chua gia tri %r" % (w, v))
        for i, c in enumerate(q.get("concepts", [])):
            w = "%s concepts[%d]" % (qid, i)
            if not isinstance(c.get("term"), str) or not c["term"].strip():
                errors.append("%s: term rong" % w)
            if not isinstance(c.get("def"), str) or len(c["def"]) < 15:
                errors.append("%s: def qua ngan" % w)
            ev(w, c.get("evidence"), 15, 240)

    for i, g in enumerate(data.get("match_pairs", [])):
        w = "match_pairs[%d]" % i
        if not isinstance(g.get("title"), str) or not g["title"].strip():
            errors.append("%s: thieu title" % w)
        pairs = g.get("pairs", [])
        if len(pairs) < 4:
            errors.append("%s: can it nhat 4 cap" % w)
        for j, p in enumerate(pairs):
            if not isinstance(p.get("left"), str) or not p["left"].strip() or not isinstance(p.get("right"), str) or not p["right"].strip():
                errors.append("%s pair[%d]: left/right rong" % (w, j))
            ev("%s pair[%d]" % (w, j), p.get("evidence"))

    if errors:
        print("FAIL %d loi:" % len(errors))
        for e in errors[:80]:
            print(" -", e)
        sys.exit(1)
    nq = sum(len(q.get("quiz", [])) for q in qs.values())
    nt = sum(len(q.get("timeline", [])) for q in qs.values())
    print("OK  cau=%d  truc_nghiem=%d  timeline=%d  so_lieu=%d" % (
        len(qs), nq, nt, sum(len(q.get("numbers", [])) for q in qs.values())))


main()
