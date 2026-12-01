"""Prints {title: page_number(1-based)} for the PDF outline as JSON, plus total pages. Usage: python pdf-outline.py file.pdf"""

import json
import sys

from pypdf import PdfReader

r = PdfReader(sys.argv[1])
out = {}


def walk(items):
    for it in items:
        if isinstance(it, list):
            walk(it)
        else:
            try:
                out[it.title.strip()] = r.get_destination_page_number(it) + 1
            except Exception:
                pass


walk(r.outline)
print(json.dumps({"pages": len(r.pages), "outline": out}))
