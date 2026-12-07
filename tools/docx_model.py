"""Minimal, dependency-free DOCX reader used by the build tools.

Reads word/document.xml straight from the zip and turns the body into a flat
list of semantic blocks:

    {"t": "p",   "style": str|None, "num": bool, "level": int,
     "runs": [[text, bold, italic, href], ...]}
    {"t": "tbl", "rows": [[cell_text, ...], ...],
     "rich": [[[[para_block, ...], ...], ...], ...]}

Only the standard library is used so the script can run under `python -I`.
"""
import re
import sys
import zipfile
import xml.etree.ElementTree as ET

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"

STAR2 = re.compile(r"\*\*([^*\n]{1,120}?)\*\*")
STAR1 = re.compile(r"\*([^*\n]{1,120}?)\*")


def q(tag, ns=W):
    return "{%s}%s" % (ns, tag)


def read_rels(z):
    """Map r:id -> target URL for hyperlinks."""
    try:
        root = ET.fromstring(z.read("word/_rels/document.xml.rels"))
    except KeyError:
        return {}
    out = {}
    for rel in root:
        rid = rel.get("Id")
        target = rel.get("Target")
        if rid and target:
            out[rid] = target
    return out


def run_props(r):
    rpr = r.find(q("rPr"))
    bold = italic = False
    if rpr is not None:
        b = rpr.find(q("b"))
        if b is not None and b.get(q("val"), "true") not in ("0", "false"):
            bold = True
        i = rpr.find(q("i"))
        if i is not None and i.get(q("val"), "true") not in ("0", "false"):
            italic = True
        if rpr.find(q("vanish")) is not None:
            return False, False
    return bold, italic


def clean_literal(runs):
    """Authors sometimes typed *italics* / **bold** markers that Word never
    converted. Turn those literal markers into real formatting; drop stray **."""
    out = []

    def push(text, bold, italic, href):
        if not text:
            return
        if out and out[-1][1] == bold and out[-1][2] == italic and out[-1][3] == href:
            out[-1][0] += text
        else:
            out.append([text, bold, italic, href])

    for text, bold, italic, href in runs:
        if "*" not in text:
            push(text, bold, italic, href)
            continue
        done = False
        for rx, as_bold, as_italic in ((STAR2, True, italic), (STAR1, bold, True)):
            if not rx.search(text):
                continue
            pos = 0
            for m in rx.finditer(text):
                push(text[pos:m.start()], bold, italic, href)
                push(m.group(1), as_bold, as_italic, href)
                pos = m.end()
            push(text[pos:].replace("**", ""), bold, italic, href)
            done = True
            break
        if not done:
            push(text.replace("**", ""), bold, italic, href)
    return out


def para_runs(p, rels):
    """Return [[text, bold, italic, href], ...] for a paragraph, merging neighbours."""
    runs = []

    def add(text, bold, italic, href=None):
        if not text:
            return
        if runs and runs[-1][1] == bold and runs[-1][2] == italic and runs[-1][3] == href:
            runs[-1][0] += text
        else:
            runs.append([text, bold, italic, href])

    def walk(node):
        for child in node:
            if child.tag == q("r"):
                bold, italic = run_props(child)
                for t in child:
                    if t.tag == q("t") and t.text:
                        add(t.text, bold, italic)
                    elif t.tag == q("tab"):
                        add("\t", bold, italic)
                    elif t.tag in (q("br"), q("cr")):
                        add("\n", bold, italic)
            elif child.tag == q("hyperlink"):
                href = rels.get(child.get(q("id", R)))
                for r in child.findall(q("r")):
                    bold, italic = run_props(r)
                    for t in r.findall(q("t")):
                        if t.text:
                            add(t.text, bold, italic, href)
            elif child.tag in (q("ins"), q("smartTag"), q("sdt"), q("sdtContent")):
                walk(child)

    walk(p)
    return clean_literal(runs)


def plain(runs):
    return "".join(r[0] for r in runs).strip()


def para_block(p, rels):
    ppr = p.find(q("pPr"))
    style = None
    numbered = False
    level = 0
    if ppr is not None:
        ps = ppr.find(q("pStyle"))
        if ps is not None:
            style = ps.get(q("val"))
        numpr = ppr.find(q("numPr"))
        if numpr is not None:
            numbered = True
            il = numpr.find(q("ilvl"))
            if il is not None:
                level = int(il.get(q("val"), "0"))
    return {"t": "p", "style": style, "num": numbered, "level": level, "runs": para_runs(p, rels)}


def table_block(tbl, rels):
    rows = []
    rich = []
    for tr in tbl.findall(q("tr")):
        cells = []
        rich_rows = []
        for tc in tr.findall(q("tc")):
            paras = [para_block(p, rels) for p in tc.findall(q("p"))]
            for nested in tc.findall(q("tbl")):  # flatten nested tables
                for p in nested.iter(q("p")):
                    paras.append(para_block(p, rels))
            cells.append("\n".join(plain(x["runs"]) for x in paras).strip())
            rich_rows.append(paras)
        rows.append(cells)
        rich.append(rich_rows)
    return {"t": "tbl", "rows": rows, "rich": rich}


def load(path):
    with zipfile.ZipFile(path) as z:
        root = ET.fromstring(z.read("word/document.xml"))
        rels = read_rels(z)
    body = root.find(q("body"))
    blocks = []
    for child in body:
        if child.tag == q("p"):
            b = para_block(child, rels)
            if plain(b["runs"]) or b["style"]:
                blocks.append(b)
        elif child.tag == q("tbl"):
            blocks.append(table_block(child, rels))
    return blocks


def marked(runs):
    """Paragraph text with **bold** and *italic* markers (for inspection)."""
    out = ""
    for text, bold, italic, href in runs:
        if bold and text.strip():
            out += "**" + text + "**"
        elif italic and text.strip():
            out += "*" + text + "*"
        else:
            out += text
    return out


def dump(path, start, end):
    blocks = load(path)
    for i in range(start, min(end, len(blocks))):
        b = blocks[i]
        if b["t"] == "p":
            print("[%d p %s] %s" % (i, b["style"], marked(b["runs"])[:900]))
        else:
            print("[%d TBL %dx%d]" % (i, len(b["rows"]), max(len(r) for r in b["rows"])))
            for r, row in enumerate(b["rich"]):
                for c, cell in enumerate(row):
                    for p in cell:
                        print("    r%dc%d | %s" % (r, c, marked(p["runs"])[:520]))


def export(path):
    """Compact human-readable export (no padded table lines) for review / authoring."""
    out = []
    for i, b in enumerate(load(path)):
        if b["t"] == "p":
            out.append("[%d] %s" % (i, marked(b["runs"])))
        else:
            out.append("[%d] TBL %dx%d" % (i, len(b["rows"]), max(len(r) for r in b["rows"])))
            for row in b["rich"]:
                cells = [" // ".join(marked(p["runs"]) for p in cell if plain(p["runs"])) for cell in row]
                out.append("   | " + " || ".join(cells))
    return "\n".join(out)


def main(argv):
    sys.stdout.reconfigure(encoding="utf-8")
    path = argv[1]
    mode = argv[2] if len(argv) > 2 else "outline"
    if mode == "export":
        with open(argv[3], "w", encoding="utf-8") as f:
            f.write(export(path))
        print("written", argv[3])
        return
    if mode == "dump":
        dump(path, int(argv[3]), int(argv[4]))
        return
    blocks = load(path)
    if mode == "styles":
        counts = {}
        for b in blocks:
            key = b["t"] + ":" + str(b.get("style"))
            if b["t"] == "p" and b["num"]:
                key += ":num"
            counts[key] = counts.get(key, 0) + 1
        for k in sorted(counts, key=lambda k: -counts[k]):
            print(counts[k], k)
        return
    for i, b in enumerate(blocks):
        if b["t"] == "p":
            txt = plain(b["runs"])
            print("%4d p   style=%-14s num=%-5s | %s" % (i, b["style"], b["num"], txt[:110]))
        else:
            dims = "%dx%d" % (len(b["rows"]), max(len(r) for r in b["rows"]))
            first = b["rows"][0][0].replace("\n", " / ")[:90]
            print("%4d TBL %-6s          | %s" % (i, dims, first))


if __name__ == "__main__":
    main(sys.argv)
