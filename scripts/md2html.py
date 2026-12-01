"""Markdown -> HTML fragment (tables, fenced code, mermaid blocks, heading ids). Usage: python md2html.py in.md out.html"""

import re
import sys

import markdown

src = open(sys.argv[1], encoding="utf8").read()
html = markdown.markdown(src, extensions=["tables", "fenced_code", "sane_lists"], output_format="html5")


def slug(t):
    return re.sub(r"[^a-z0-9]+", "-", re.sub(r"<[^>]+>", "", t).lower()).strip("-")


html = re.sub(
    r'<pre><code class="language-mermaid">(.*?)</code></pre>', lambda m: '<pre class="mermaid">' + m.group(1) + "</pre>", html, flags=re.S
)
html = re.sub(r"<h([12])>(.*?)</h\1>", lambda m: f'<h{m.group(1)} id="{slug(m.group(2))}">{m.group(2)}</h{m.group(1)}>', html)
open(sys.argv[2], "w", encoding="utf8").write(html)
