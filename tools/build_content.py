"""Build content JSON files for the website from the V3 and V4 docx sources.

Usage:  python -I -X utf8 tools/build_content.py <v3.docx> <v4.docx> [content_dir]

Both documents share one skeleton:
  cover -> info table -> grading criteria -> strategy steps -> 5 propositions
  -> quickref table -> PART I/II/III markers -> 14 questions (Câu 1..15, no 4)
     each: header | thesis | speaking map | body (headings/paragraphs/tables)
           | conclusion | follow-up Q&A
  -> appendix (3 sections)

Output: <outdir>/v3.json and <outdir>/v4.json with runs kept as
[text, bold, italic, href] tuples so the site can render rich text losslessly.
"""
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from docx_model import load, plain  # noqa: E402  (same tools/ directory)

QS = [1, 2, 3, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]


def rj(runs):
    """runs -> compact json, dropping empty texts."""
    out = []
    for t, b, i, h in runs:
        t = t.strip("\n")
        if t:
            out.append([t, bool(b), bool(i), h])
    return out


def cell_json(paras):
    return [rj(p["runs"]) for p in paras if plain(p["runs"])]


def tbl_json(b):
    rows = [[cell_json(c) for c in row] for row in b["rich"]]
    return {"cols": max(len(r) for r in rows), "rows": rows}


def one_cell(b):
    """Return the paragraph list of a 1x1 table (or None)."""
    if b["t"] == "tbl" and len(b["rows"]) == 1 and len(b["rows"][0]) == 1:
        return b["rich"][0][0]
    return None


def first_text(b):
    if b["t"] == "p":
        return plain(b["runs"])
    c = one_cell(b)
    if c:
        for p in c:
            t = plain(p["runs"])
            if t:
                return t
        return ""
    return b["rows"][0][0].replace("\n", " ").strip()


HEADING_RE = re.compile(r"^(?:\d+\.|[A-D]\.)\s")


def is_heading(p):
    txt = plain(p["runs"])
    return (not p["num"] and not txt.startswith("▪") and HEADING_RE.match(txt)
            and not txt.endswith(":") or
            (not p["num"] and not txt.startswith("▪") and HEADING_RE.match(txt)
             and txt.endswith(":")))


def split_lead(text):
    """'**1. Lead:** rest' or '**1. Lead** rest' -> (lead, rest)."""
    m = re.match(r"^\s*(?:▪\s*)?(\d+|[A-D])[\.\)]\s*(.+)$", text)
    if not m:
        return None, text
    rest = m.group(2)
    # bold lead ends at first ": **" boundary or "** " — we work on plain text:
    if ":" in rest:
        lead, body = rest.split(":", 1)
        return lead.strip(), body.strip()
    return None, rest.strip()  # no bold lead: keep the text, the list shows the number


def parse_followups(paras):
    out = []
    cur = None
    lines = []
    for p in paras:
        lines.extend(plain(p["runs"]).split("\n"))
    for t in lines:
        t = t.strip()
        if not t:
            continue
        if t.startswith("Hỏi"):
            if cur:
                out.append(cur)
            cur = {"q": re.sub(r"^Hỏi \d+:\s*", "", t), "a": ""}
        elif t.startswith("Đáp"):
            if cur:
                cur["a"] = re.sub(r"^Đáp:\s*", "", t)
        elif cur and t:
            cur["a"] += " " + t
    if cur:
        out.append(cur)
    return out


def parse_question(blocks, i, header_cell):
    """Parse one question starting at header table index i."""
    q = {"card": {}, "body": []}
    paras = [plain(p["runs"]) for p in header_cell if plain(p["runs"])]
    m = re.match(r"^CÂU (\d+)\s*\|\s*(.+)$", paras[0])
    q["num"] = int(m.group(1))
    q["id"] = "q%d" % q["num"]
    q["card"]["kicker"] = m.group(2).strip()
    if len(paras) > 1:
        q["card"]["prompt"] = paras[1]
    i += 1
    while i < len(blocks):
        b = blocks[i]
        t = first_text(b)
        if b["t"] == "tbl" and re.match(r"^(CÂU \d+|PHỤ LỤC|GHI CHÚ)", t):
            break
        cell = one_cell(b)
        if cell is not None:
            title = plain(cell[0]["runs"]) if cell else ""
            if title.startswith("LUẬN ĐIỂM MỞ ĐẦU"):
                q["thesis"] = "\n".join(plain(p["runs"]) for p in cell[1:]) or plain(cell[0]["runs"]).split("\n", 1)[-1]
                # thesis body = all paragraphs after the label
                q["thesis"] = "\n".join(plain(p["runs"]) for p in cell[1:]).strip()
                if not q["thesis"]:  # label and body in one paragraph
                    q["thesis"] = plain(cell[0]["runs"]).split("\n", 1)[1].strip()
                i += 1
                continue
            if title.startswith("SƠ ĐỒ Ý NÓI NHANH"):
                items = [plain(p["runs"]) for p in cell[1:]]
                if not items:
                    items = [x.strip() for x in plain(cell[0]["runs"]).split("\n")[1:] if x.strip()]
                q["map"] = items
                i += 1
                continue
            if title.startswith("CÂU CHỐT"):
                q["conclusion"] = "\n".join(plain(p["runs"]) for p in cell[1:]).strip()
                if not q["conclusion"]:
                    q["conclusion"] = plain(cell[0]["runs"]).split("\n", 1)[1].strip()
                i += 1
                continue
            if title.startswith("CÂU HỎI PHỤ"):
                q["followups"] = parse_followups(cell[1:] if len(cell) > 1 else [])
                if not q["followups"]:
                    q["followups"] = parse_followups(
                        [{"runs": p["runs"]} for p in cell])
                i += 1
                continue
        if b["t"] == "p":
            txt = plain(b["runs"])
            if txt == "PHẦN I" or txt == "PHẦN II" or txt == "PHẦN III":
                break
            if txt.startswith("▪"):
                if q["body"] and "ul" in q["body"][-1]:
                    q["body"][-1]["ul"].append(rj(b["runs"]))
                else:
                    q["body"].append({"ul": [rj(b["runs"])]})
            elif is_heading(b):
                q["body"].append({"h": txt})
            else:
                q["body"].append({"p": rj(b["runs"])})
        else:
            q["body"].append({"table": tbl_json(b)})
        i += 1
    return q, i


def clean_cell(t):
    return re.sub(r"\s*\n\s*", " ", t).strip()


def parse(docx_path):
    blocks = load(docx_path)
    doc = {}

    # ---- locate question header tables -------------------------------
    q_starts = []
    for i, b in enumerate(blocks):
        if b["t"] == "tbl":
            t = first_text(b)
            m = re.match(r"^CÂU (\d+)\s*\|", t)
            if m and int(m.group(1)) in QS:
                q_starts.append(i)
            elif t.startswith("GHI CHÚ VỀ CÂU 4"):
                q_starts.append(("note", i))
    assert q_starts and q_starts[0][0] if isinstance(q_starts[0], tuple) else True

    # ---- front matter (blocks before first question) ------------------
    first_q = next(x for x in q_starts if not isinstance(x, tuple))
    doc["title"] = plain(blocks[1]["runs"])
    doc["subtitle"] = plain(blocks[2]["runs"])
    doc["tagline"] = plain(blocks[3]["runs"]).replace("|", "·")

    info = {}
    b = blocks[4]
    for row in b["rows"][1:]:
        if len(row) >= 2:
            info[clean_cell(row[0]).strip("*").strip()] = clean_cell(row[1])
    doc["info"] = [{"label": k, "text": v} for k, v in info.items()]

    crit = one_cell(blocks[5])
    doc["criteria"] = {
        "title": plain(crit[0]["runs"]),
        "items": [],
    }
    for p in crit[1:]:
        t = plain(p["runs"])
        lead, rest = split_lead(t)
        doc["criteria"]["items"].append({"lead": lead, "text": rest})

    doc["strategy"] = []
    for b in blocks[6:11]:
        t = plain(b["runs"])
        m = re.match(r"^▪\s*Bước (\d),\s*(.+?):\s*(.+)$", t, re.S)
        if m:
            doc["strategy"].append({"n": int(m.group(1)), "title": m.group(2).strip(),
                                    "text": m.group(3).strip()})

    prop = one_cell(blocks[11])
    doc["propositions"] = {"title": plain(prop[0]["runs"]), "items": []}
    for p in prop[1:]:
        t = plain(p["runs"])
        m = re.match(r"^(\d+)\.\s*(.+)$", t, re.S)
        lead, rest = split_lead(t)
        doc["propositions"]["items"].append({"lead": lead, "text": rest})

    # quickref = table 16x3 shortly before first part marker
    doc["quickref"] = []
    for b in blocks[:first_q]:
        if b["t"] == "tbl" and len(b["rows"]) == 16:
            doc["quickref"] = [dict(zip(["num", "focus", "case"],
                                        [clean_cell(c) for c in row]))
                               for row in b["rows"][1:]]
    doc["version_label"] = "V3" if "V3" in doc["title"] or "HOÀN CHỈNH" in doc["title"] else "V4"
    if "DUY VẬT BIỆN CHỨNG" in doc["title"]:
        doc["version_label"] = "V4"

    # ---- questions ----------------------------------------------------
    questions = {}
    parts = {}
    last_q = None
    for idx, start in enumerate(q_starts):
        if isinstance(start, tuple):
            cell = one_cell(blocks[start[1]])
            note = "\n".join(plain(p["runs"]) for p in cell[1:]).strip() or plain(cell[0]["runs"]).split("\n", 1)[-1].strip()
            if last_q is not None:
                questions[last_q]["note"] = note
            continue
        i = start
        q, i = parse_question(blocks, i, one_cell(blocks[i]))
        questions[q["id"]] = q
        last_q = q["id"]
    # parts: scan paragraphs "PHẦN X" + following title/description
    for i, b in enumerate(blocks):
        if b["t"] == "p" and plain(b["runs"]) in ("PHẦN I", "PHẦN II", "PHẦN III"):
            key = plain(b["runs"]).split()[-1]
            parts[key] = {
                "title": plain(blocks[i + 1]["runs"]),
                "desc": plain(blocks[i + 2]["runs"]),
            }

    # assign questions to parts
    order = list(questions.keys())
    boundaries = {}
    for i, b in enumerate(blocks):
        if b["t"] == "p" and plain(b["runs"]) in ("PHẦN I", "PHẦN II", "PHẦN III"):
            boundaries[plain(b["runs"]).split()[-1]] = i
    for qid, q in questions.items():
        bi = next(i for i, b in enumerate(blocks)
                  if b["t"] == "tbl" and first_text(b).startswith("CÂU %d " % q["num"]))
        part = None
        for key in ("I", "II", "III"):
            if key in boundaries and boundaries[key] < bi:
                part = key
        q["part"] = part

    # ---- appendix ------------------------------------------------------
    app = {}
    for i, b in enumerate(blocks):
        if b["t"] == "tbl" and first_text(b).startswith("PHỤ LỤC"):
            cell = one_cell(b)
            app["kicker"] = plain(cell[0]["runs"])
            app["prompt"] = plain(cell[1]["runs"]) if len(cell) > 1 else ""
            app["sections"] = []
            j = i + 1
            cur = None
            while j < len(blocks):
                bj = blocks[j]
                tj = first_text(bj)
                if bj["t"] == "tbl" and re.match(r"^(CÂU \d+|GHI CHÚ)", tj):
                    break
                cell = one_cell(bj)
                if cell is not None and plain(cell[0]["runs"]).startswith("CÂU CHỐT"):
                    break
                if bj["t"] == "p":
                    txt = plain(bj["runs"])
                    if txt.startswith(("PHẦN", "MỤC LỤC", "CHIẾN LƯỢC")):
                        break
                    cur = {"title": txt, "table": None}
                    app["sections"].append(cur)
                elif bj["t"] == "tbl" and cur is not None:
                    cur["table"] = tbl_json(bj)
                j += 1
            break
    doc["appendix"] = app
    doc["questions"] = [questions["q%d" % n] for n in QS]
    doc["parts"] = parts
    return doc


def sanity(doc, src_chars):
    assert len(doc["questions"]) == 14, len(doc["questions"])
    for q in doc["questions"]:
        for k in ("card", "thesis", "map", "conclusion", "followups", "part", "body"):
            assert q.get(k), (q["id"], k)
        assert len(q["map"]) >= 3, q["id"]
    assert len(doc["quickref"]) == 15
    assert doc["parts"].keys() >= {"I", "II", "III"}
    assert doc["appendix"].get("sections"), "appendix"


def count_chars(doc):
    n = 0

    def walk(x):
        nonlocal n
        if isinstance(x, str):
            n += len(x)
        elif isinstance(x, list):
            for y in x:
                walk(y)
        elif isinstance(x, dict):
            for y in x.values():
                walk(y)
    walk(doc)
    return n


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    v3p, v4p = sys.argv[1:3]
    outdir = sys.argv[3] if len(sys.argv) > 3 else "content"
    for path, name in ((v3p, "core"), (v4p, "critical")):
        doc = parse(path)
        txt_path = sys.argv[4] if len(sys.argv) > 4 else None
        sanity(doc, 0)
        out = json.dumps(doc, ensure_ascii=False, separators=(",", ":"))
        with open("%s/%s.json" % (outdir, name), "w", encoding="utf-8") as f:
            f.write(out)
        chars = count_chars(doc)
        print("%s: %d questions, %.1f KB json, %d chars content" %
              (name, len(doc["questions"]), len(out.encode("utf-8")) / 1024, chars))


if __name__ == "__main__":
    main()
