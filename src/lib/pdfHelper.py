#!/usr/bin/env python3
"""
pdfHelper.py - Python-powered fast PDF page renderer, image cropper, and dimension inspector.
Replaces legacy Ghostscript and ImageMagick dependencies with fast native PyMuPDF and Pillow.
Provides 100% reliable execution on Windows and cross-platform environments.
"""

import sys
import os
import json
import pymupdf
from PIL import Image, ImageStat

def get_dimensions(image_path: str):
    with Image.open(image_path) as im:
        w, h = im.size
        print(json.dumps({"width": w, "height": h}))

def get_mean_brightness(image_path: str):
    with Image.open(image_path) as im:
        stat = ImageStat.Stat(im)
        mean_val = sum(stat.mean) / len(stat.mean) / 255.0
        print(json.dumps({"meanBrightness": mean_val}))

def render_page(pdf_path: str, page_num: int, out_png: str, dpi: int = 180):
    os.makedirs(os.path.dirname(os.path.abspath(out_png)), exist_ok=True)
    doc = pymupdf.open(pdf_path)
    if page_num < 1 or page_num > len(doc):
        raise ValueError(f"Page {page_num} out of bounds (1-{len(doc)})")
    page = doc.load_page(page_num - 1)
    pix = page.get_pixmap(dpi=dpi)
    pix.save(out_png)
    print(json.dumps({"width": pix.width, "height": pix.height}))

def crop_image(in_png: str, out_png: str, ymin: int, xmin: int, ymax: int, xmax: int, pad_x: int = 0, pad_y: int = 0):
    os.makedirs(os.path.dirname(os.path.abspath(out_png)), exist_ok=True)
    with Image.open(in_png) as im:
        iw, ih = im.size
        # Normalize coordinates if <= 1000
        if ymax <= 1000 and xmax <= 1000:
            top = max(0, int((ymin / 1000.0) * ih) - pad_y)
            left = max(0, int((xmin / 1000.0) * iw) - pad_x)
            bottom = min(ih, int((ymax / 1000.0) * ih) + pad_y)
            right = min(iw, int((xmax / 1000.0) * iw) + pad_x)
        else:
            top = max(0, int(ymin) - pad_y)
            left = max(0, int(xmin) - pad_x)
            bottom = min(ih, int(ymax) + pad_y)
            right = min(iw, int(xmax) + pad_x)
        
        if right <= left:
            right = min(iw, left + 40)
        if bottom <= top:
            bottom = min(ih, top + 40)
            
        cropped = im.crop((left, top, right, bottom))
        # Ensure RGB
        if cropped.mode in ("RGBA", "P"):
            bg = Image.new("RGB", cropped.size, (255, 255, 255))
            if cropped.mode == "RGBA":
                bg.paste(cropped, mask=cropped.split()[3])
            else:
                bg.paste(cropped)
            cropped = bg

        cropped.save(out_png)
        cw, ch = cropped.size
        stat = ImageStat.Stat(cropped)
        mean_val = sum(stat.mean) / len(stat.mean) / 255.0
        has_content = cropped.convert("L").point(lambda p: 255 if p < 245 else 0).getbbox() is not None
        print(json.dumps({"width": cw, "height": ch, "meanBrightness": mean_val, "isBlank": not has_content}))

def crop_rect(in_png: str, out_png: str, x: int, y: int, w: int, h: int):
    os.makedirs(os.path.dirname(os.path.abspath(out_png)), exist_ok=True)
    with Image.open(in_png) as im:
        iw, ih = im.size
        left = max(0, x)
        top = max(0, y)
        right = min(iw, left + max(20, w))
        bottom = min(ih, top + max(20, h))
        cropped = im.crop((left, top, right, bottom))
        if cropped.mode in ("RGBA", "P"):
            bg = Image.new("RGB", cropped.size, (255, 255, 255))
            if cropped.mode == "RGBA":
                bg.paste(cropped, mask=cropped.split()[3])
            else:
                bg.paste(cropped)
            cropped = bg
        cropped.save(out_png)
        cw, ch = cropped.size
        stat = ImageStat.Stat(cropped)
        mean_val = sum(stat.mean) / len(stat.mean) / 255.0
        has_content = cropped.convert("L").point(lambda p: 255 if p < 245 else 0).getbbox() is not None
        print(json.dumps({"width": cw, "height": ch, "meanBrightness": mean_val, "isBlank": not has_content}))

def autotrim_box(in_png: str, x: int = 0, y: int = 0, w: int = 0, h: int = 0):
    with Image.open(in_png) as im:
        iw, ih = im.size
        if w > 0 and h > 0:
            rx = max(0, min(iw, x))
            ry = max(0, min(ih, y))
            rw = max(10, min(iw - rx, w))
            rh = max(10, min(ih - ry, h))
            region = im.crop((rx, ry, rx + rw, ry + rh))
            gray = region.convert("L")
            mask = gray.point(lambda p: 255 if p < 240 else 0)
            bbox = mask.getbbox()
            if not bbox:
                print(json.dumps({}))
                return
            r_left, r_top, r_right, r_bottom = bbox
            print(json.dumps({
                "cx": rx + r_left,
                "cy": ry + r_top,
                "cw": r_right - r_left,
                "ch": r_bottom - r_top,
                "pw": iw,
                "ph": ih
            }))
            return

        gray = im.convert("L")
        mask = gray.point(lambda p: 255 if p < 240 else 0)
        bbox = mask.getbbox()
        if not bbox:
            print(json.dumps({}))
            return
        left, top, right, bottom = bbox
        print(json.dumps({
            "cx": left,
            "cy": top,
            "cw": right - left,
            "ch": bottom - top,
            "pw": iw,
            "ph": ih
        }))

def crop_captioned_figure(pdf_path, page_num, number, output):
    """Only accept a caption bracketed by rules and a bounded illustration."""
    import re
    with pymupdf.open(pdf_path) as doc:
        page = doc[page_num - 1]
        blocks = page.get_text("blocks")
        caption = next((b for b in blocks if re.match(
            r"^\s*Fig(?:ure)?\.?\s*" + re.escape(number) + r"(?![\d.]\d)", b[4], re.I)), None)
        if caption is None:
            return
        rules = [d["rect"] for d in page.get_drawings()
                 if d["rect"].width > page.rect.width * .38 and d["rect"].height < 4]
        top = max((r for r in rules if 0 <= caption[1]-r.y0 <= 15), key=lambda r:r.y0, default=None)
        if top is None:
            return
        bottom = min((r for r in rules if r.y0 > caption[3]+32 and
                      abs(r.x0-top.x0)<4 and abs(r.x1-top.x1)<4), key=lambda r:r.y0, default=None)
        if bottom is None or bottom.y1-top.y0 > page.rect.height*.72:
            return
        if any(len(b[4].strip()) > 220 and caption[3]<b[1]<bottom.y0 for b in blocks):
            return
        box = pymupdf.Rect(top.x0-4, top.y0-4, bottom.x1+4, bottom.y1+4)
        pix = page.get_pixmap(clip=box, dpi=200)
        pix.save(output)
        print(json.dumps({"width":pix.width, "height":pix.height}))

def extract_pages_batch(pdf_path: str, start_page: int, end_page: int, include_graphics: bool = True):
    """Extract text and lightweight graphic signals for a bounded page range [start_page, end_page] (1-indexed)."""
    doc = pymupdf.open(pdf_path)
    try:
        total = len(doc)
        lo = max(1, start_page)
        hi = min(total, end_page)
        out_pages = []
        for pno in range(lo, hi + 1):
            page = doc.load_page(pno - 1)
            blocks = [b for b in (page.get_text("blocks") or []) if len(b) >= 7 and b[6] == 0 and str(b[4]).strip()]
            blocks.sort(key=lambda b: (round(float(b[1]), 1), round(float(b[0]), 1)))
            text = "\n\n".join(str(b[4]).strip() for b in blocks) if blocks else (page.get_text("text") or "")
            image_count = 0
            vector_count = 0
            if include_graphics:
                try:
                    image_count = len(page.get_images(full=False))
                except Exception:
                    image_count = 0
                try:
                    vector_count = len(page.get_drawings())
                except Exception:
                    vector_count = 0
            out_pages.append({
                "pdfPage": pno,
                "text": text,
                "imageCount": image_count,
                "vectorPathCount": vector_count,
            })
        print(json.dumps({"totalPages": total, "pages": out_pages}, ensure_ascii=False))
    finally:
        doc.close()

def extract_lines_batch(pdf_path: str, start_page: int, end_page: int):
    """Extract horizontal reading-order lines by clustering words on baseline y (preserves VTU Q.1/a./marks tables)."""
    doc = pymupdf.open(pdf_path)
    try:
        total = len(doc)
        lo = max(1, start_page)
        hi = min(total, end_page)
        out_pages = []
        for pno in range(lo, hi + 1):
            page = doc.load_page(pno - 1)
            words = page.get_text("words") or []
            rows = []
            for w in sorted(words, key=lambda t: (round((t[1] + t[3]) / 2.0, 1), t[0])):
                yc = (w[1] + w[3]) / 2.0
                if rows and abs(yc - rows[-1][0]) <= 3.5:
                    rows[-1][1].append(w)
                    rows[-1][0] = sum((x[1] + x[3]) / 2.0 for x in rows[-1][1]) / len(rows[-1][1])
                else:
                    rows.append([yc, [w]])
            lines = []
            for _, ws in rows:
                ws.sort(key=lambda t: t[0])
                line = " ".join(t[4] for t in ws).strip()
                if line:
                    lines.append(line)
            out_pages.append({
                "pdfPage": pno,
                "text": "\n".join(lines),
                "imageCount": 0,
                "vectorPathCount": 0,
            })
        print(json.dumps({"totalPages": total, "pages": out_pages}, ensure_ascii=False))
    finally:
        doc.close()

def get_pdf_info(pdf_path: str):
    doc = pymupdf.open(pdf_path)
    try:
        print(json.dumps({"totalPages": len(doc), "isEncrypted": bool(doc.is_encrypted)}))
    finally:
        doc.close()

def main():
    if len(sys.argv) < 2:
        print("Usage: pdfHelper.py <render|crop|crop_rect|dims|brightness|trim|figure|info|extract_batch> ...")
        sys.exit(1)
        
    cmd = sys.argv[1]
    if cmd == "info":
        get_pdf_info(sys.argv[2])
    elif cmd == "words":
        with pymupdf.open(sys.argv[2]) as doc:
            page = doc[int(sys.argv[3]) - 1]
            print(json.dumps({"width": page.rect.width, "height": page.rect.height,
                              "words": [word[:5] for word in page.get_text("words")]}))
    elif cmd == "subset":
        with pymupdf.open(sys.argv[2]) as original, pymupdf.open() as subset:
            for number in sys.argv[3].split(","):
                index = int(number) - 1
                if index < 0 or index >= len(original):
                    raise ValueError("Invalid OCR page")
                subset.insert_pdf(original, from_page=index, to_page=index)
            sys.stdout.buffer.write(subset.tobytes(garbage=1))
    elif cmd == "extract_lines":
        extract_lines_batch(sys.argv[2], int(sys.argv[3]), int(sys.argv[4]))
    elif cmd == "extract_batch":
        inc_g = (sys.argv[5] != "0") if len(sys.argv) > 5 else True
        extract_pages_batch(sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), inc_g)
    elif cmd == "figure":
        crop_captioned_figure(sys.argv[2], int(sys.argv[3]), sys.argv[4], sys.argv[5])
    elif cmd == "dims":
        get_dimensions(sys.argv[2])
    elif cmd == "brightness":
        get_mean_brightness(sys.argv[2])
    elif cmd == "render":
        pdf_path = sys.argv[2]
        page_num = int(sys.argv[3])
        out_png = sys.argv[4]
        dpi = int(sys.argv[5]) if len(sys.argv) > 5 else 180
        render_page(pdf_path, page_num, out_png, dpi)
    elif cmd == "crop":
        in_png = sys.argv[2]
        out_png = sys.argv[3]
        ymin = int(sys.argv[4])
        xmin = int(sys.argv[5])
        ymax = int(sys.argv[6])
        xmax = int(sys.argv[7])
        pad_x = int(sys.argv[8]) if len(sys.argv) > 8 else 0
        pad_y = int(sys.argv[9]) if len(sys.argv) > 9 else 0
        crop_image(in_png, out_png, ymin, xmin, ymax, xmax, pad_x, pad_y)
    elif cmd == "crop_rect":
        in_png = sys.argv[2]
        out_png = sys.argv[3]
        x = int(sys.argv[4])
        y = int(sys.argv[5])
        w = int(sys.argv[6])
        h = int(sys.argv[7])
        crop_rect(in_png, out_png, x, y, w, h)
    elif cmd == "trim":
        in_png = sys.argv[2]
        x = int(sys.argv[3]) if len(sys.argv) > 3 else 0
        y = int(sys.argv[4]) if len(sys.argv) > 4 else 0
        w = int(sys.argv[5]) if len(sys.argv) > 5 else 0
        h = int(sys.argv[6]) if len(sys.argv) > 6 else 0
        autotrim_box(in_png, x, y, w, h)
    else:
        print(f"Unknown command: {cmd}")
        sys.exit(1)

if __name__ == "__main__":
    main()
