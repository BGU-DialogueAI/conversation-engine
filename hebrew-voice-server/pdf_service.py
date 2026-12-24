import asyncio
import re
import time
from typing import Any

import pypdfium2 as pdfium
import uvicorn
from fastapi import FastAPI, File, HTTPException, UploadFile

app = FastAPI(title="Conversation Engine PDF Service")

MAX_PDF_BYTES = 25 * 1024 * 1024  # 25 MB
HEB_RE = re.compile(r"[\u0590-\u05FF]")
LATIN_RE = re.compile(r"[A-Za-z]")
HEB_COMMON = {"של", "את", "על", "הוא", "היא", "לא", "עם", "גם", "זה", "כי", "אם", "או"}
HEB_REVERSED = {w[::-1] for w in HEB_COMMON}


def _extract_sync(pdf_bytes: bytes, filename: str) -> dict[str, Any]:
    started = time.perf_counter()
    pdf = None
    pages_out: list[dict[str, Any]] = []
    empty_pages: list[int] = []

    try:
        pdf = pdfium.PdfDocument(pdf_bytes)
        page_count = len(pdf)

        for index in range(page_count):
            page = pdf[index]
            textpage = None
            try:
                textpage = page.get_textpage()
                raw_text = textpage.get_text_range() or ""
            finally:
                if textpage is not None:
                    textpage.close()
                page.close()

            # Normalize PDFium CRLF newlines
            text = raw_text.replace("\r\n", "\n").replace("\r", "\n").strip()
            page_num = index + 1
            char_count = len(text)
            word_count = len(text.split()) if text else 0

            if char_count == 0:
                empty_pages.append(page_num)

            pages_out.append(
                {
                    "page": page_num,
                    "text": text,
                    "char_count": char_count,
                    "word_count": word_count,
                }
            )
    except Exception as exc:
        raise ValueError(f"Failed to parse PDF: {exc}") from exc
    finally:
        if pdf is not None:
            pdf.close()

    non_empty_blocks = [
        f"--- עמוד {p['page']} ---\n{p['text']}" for p in pages_out if p["text"]
    ]
    combined_text = "\n\n".join(non_empty_blocks)
    plain_text = "\n\n".join(p["text"] for p in pages_out if p["text"])

    total_chars = sum(p["char_count"] for p in pages_out)
    total_words = sum(p["word_count"] for p in pages_out)
    hebrew_chars = len(HEB_RE.findall(plain_text))
    latin_chars = len(LATIN_RE.findall(plain_text))

    warnings: list[str] = []
    if total_chars < 30:
        warnings.append("לא נמצא כמעט טקסט בקובץ — ייתכן שמדובר ב-PDF סרוק (תמונה) שדורש OCR.")
    elif empty_pages:
        pages_str = ", ".join(str(p) for p in empty_pages)
        warnings.append(f"עמודים ללא טקסט מזוהה (ייתכן שתמונות/סריקות): {pages_str}.")

    tokens = set(re.findall(r"[\u0590-\u05FF]{2,}", plain_text))
    normal_hits = len(tokens & HEB_COMMON)
    reversed_hits = len(tokens & HEB_REVERSED)
    if reversed_hits > normal_hits and reversed_hits >= 2:
        warnings.append(
            "זוהתה אפשרות לטקסט עברי הפוך (Visual-Order PDF). בדוק את לשונית התצוגה לפני יצירת בחינה."
        )

    extraction_ms = round((time.perf_counter() - started) * 1000, 1)

    return {
        "filename": filename,
        "size_bytes": len(pdf_bytes),
        "engine": "pypdfium2",
        "extraction_ms": extraction_ms,
        "page_count": len(pages_out),
        "empty_pages": empty_pages,
        "total_chars": total_chars,
        "total_words": total_words,
        "hebrew_chars": hebrew_chars,
        "latin_chars": latin_chars,
        "warnings": warnings,
        "pages": pages_out,
        "combined_text": combined_text,
        "plain_text": plain_text,
    }


@app.get("/pdf/health")
async def health() -> dict[str, str]:
    return {"status": "ready", "engine": "pypdfium2"}


@app.post("/pdf/extract")
async def extract_pdf(file: UploadFile = File(...)) -> dict[str, Any]:
    filename = file.filename or "document.pdf"
    if not filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only .pdf files are supported.")

    pdf_bytes = await file.read()
    if not pdf_bytes:
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")
    if len(pdf_bytes) > MAX_PDF_BYTES:
        raise HTTPException(status_code=413, detail="PDF exceeds 25 MB limit.")
    if not pdf_bytes.startswith(b"%PDF"):
        raise HTTPException(status_code=400, detail="File does not appear to be a valid PDF.")

    try:
        return await asyncio.to_thread(_extract_sync, pdf_bytes, filename)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


if __name__ == "__main__":
    uvicorn.run(app, host="127.0.0.1", port=7865)
