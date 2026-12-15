"""Inline the frames into the prototype: kaynak.html -> barsiz-altyazi.html"""
import base64, pathlib, re
here = pathlib.Path(__file__).parent
src = (here / "kaynak.html").read_text(encoding="utf-8")
def img(m):
    data = base64.b64encode((here / f"{m.group(1)}.jpg").read_bytes()).decode()
    return f"data:image/jpeg;base64,{data}"
out = re.sub(r"\{\{IMG:([a-z-]+)\}\}", img, src)
(here / "barsiz-altyazi.html").write_text(out, encoding="utf-8")
print(len(out) // 1024, "KB")
