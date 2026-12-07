"""Patch app.js: idempotent binding guards + misc handler fixes.

Run:  python -I -X utf8 tools/patch_app_bindings.py
"""
import re

P = "public/assets/js/app.js"
s = open(P, encoding="utf-8").read()

GUARDED = ['".trk"', '".qa-item .qq"', '".thesis-rehearse"', '".smap"', '".drill"', '".quiz"',
           '"[data-timeline]"', '".num-card"', '".concept"', '"[data-match]"']

lines = s.split("\n")
out = []
n_guard = 0
for line in lines:
    out.append(line)
    st = line.strip()
    # pattern:  $$(SELECTOR).forEach((x) => {
    m = re.match(r"^\$\$\((.+?)\)\.forEach\(\((\w+)\) => \{$", st)
    if m and m.group(1) in GUARDED:
        var = m.group(2)
        indent = line[: len(line) - len(line.lstrip())]
        out.append(indent + '  if (%s.dataset.bound) return; %s.dataset.bound = "1";' % (var, var))
        n_guard += 1
s = "\n".join(out)

reps = [
    ('        t30.classList.toggle("hidden");', '        t30.classList.remove("hidden");'),
    ('    $("#rndBtn").addEventListener("click", pickRandom);', '    $("#rndBtn").onclick = pickRandom;'),
    ('    $("#fRnd").addEventListener("click", pickRandom);', '    $("#fRnd").onclick = pickRandom;'),
    ('    if (criticalOpen) criticalOpen.addEventListener("click", criticalWall);', '    if (criticalOpen) criticalOpen.onclick = criticalWall;'),
    ('    addEventListener("scroll", spy, { passive: true });',
     '    if (!spyLinks.done) { addEventListener("scroll", spy, { passive: true }); spyLinks.done = true; }'),
    ('    const qf = $("#qFilter");\n    qf.oninput =', '    const qf = $("#qFilter");\n    qf.oninput ='),
]
applied = 0
for old, new in reps:
    if old in s and old != new:
        s = s.replace(old, new)
        applied += 1

# qf.oninput is already idempotent (assignment). Done.
open(P, "w", encoding="utf-8").write(s)
print("guards:", n_guard, "applied:", applied)
