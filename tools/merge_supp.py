"""Merge hand-authored supplement parts into content/supplements.json.

Usage:  python -I -X utf8 tools/merge_supp.py [src_dir] [out_file]

src_dir holds one JSON file per authored chunk named <version>_<anything>.json
(e.g. v3_part1.json). Question blocks are merged by question id; the "appendix"
quiz block is kept under the key "appendix"; match_pairs are concatenated.
"""
import glob
import json
import os
import sys


def main():
    src = sys.argv[1] if len(sys.argv) > 1 else "tools/supplements_src"
    out = sys.argv[2] if len(sys.argv) > 2 else "content/supplements.json"
    result = {}
    for path in sorted(glob.glob(os.path.join(src, "*.json"))):
        version = os.path.basename(path).split("_", 1)[0]
        data = json.load(open(path, encoding="utf-8"))
        version = data.get("version", version)
        bucket = result.setdefault("critical" if version == "v4" else "core", {"questions": {}, "match_pairs": []})
        for qid, block in data.get("questions", {}).items():
            bucket["questions"].setdefault(qid, {"quiz": [], "timeline": [], "numbers": [], "concepts": []})
            for key, items in block.items():
                bucket["questions"][qid].setdefault(key, []).extend(items)
        bucket["match_pairs"].extend(data.get("match_pairs", []))
    for bucket in result.values():
        for block in bucket["questions"].values():
            for key in ("timeline", "numbers", "concepts"):
                if not block.get(key):
                    block.pop(key, None)
    with open(out, "w", encoding="utf-8") as f:
        json.dump(result, f, ensure_ascii=False, separators=(",", ":"))
    for version, bucket in result.items():
        print("%s: %d questions, %d quiz, %d match sets" % (
            version, len(bucket["questions"]),
            sum(len(q.get("quiz", [])) for q in bucket["questions"].values()), len(bucket["match_pairs"])))


main()
