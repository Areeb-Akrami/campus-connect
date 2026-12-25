import json
import sys
import pymupdf

with pymupdf.open(sys.argv[1]) as document:
    for page in document:
        print(json.dumps({"page": page.number + 1, "total": len(document),
                          "text": page.get_text("text", sort=True).replace(chr(0), "")}), flush=True)
        if page.number % 16 == 0:
            pymupdf.TOOLS.store_shrink(100)
