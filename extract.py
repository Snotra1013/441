"""從上傳的 Word / PDF / txt 取出純文字。"""
import io

from docx import Document
from pypdf import PdfReader

MAX_CHARS = 8000


class ExtractError(ValueError):
    """可以直接顯示給使用者看的錯誤訊息。"""


def _from_docx(data):
    doc = Document(io.BytesIO(data))
    parts = [p.text for p in doc.paragraphs]
    for table in doc.tables:
        for row in table.rows:
            parts.append("　".join(cell.text for cell in row.cells))
    return "\n".join(parts)


def _from_pdf(data):
    reader = PdfReader(io.BytesIO(data))
    return "\n".join(page.extract_text() or "" for page in reader.pages)


def _from_txt(data):
    for encoding in ("utf-8-sig", "cp950"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    raise ExtractError("無法辨識文字編碼，請另存為 UTF-8 再上傳")


READERS = {".docx": _from_docx, ".pdf": _from_pdf, ".txt": _from_txt}


def extract_text(filename, data):
    """回傳 (文字, 是否被截斷)。"""
    ext = "." + filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ext == ".doc":
        raise ExtractError("不支援舊版 .doc，請在 Word 另存為 .docx")
    if ext not in READERS:
        raise ExtractError("只支援 .docx、.pdf、.txt")
    try:
        text = READERS[ext](data)
    except ExtractError:
        raise
    except Exception as exc:
        raise ExtractError("檔案讀取失敗，可能已損壞或有密碼保護") from exc

    text = "\n".join(line.strip() for line in text.splitlines() if line.strip())
    if not text:
        raise ExtractError("檔案裡沒有可讀取的文字（掃描成圖片的 PDF 無法讀取）")
    return text[:MAX_CHARS], len(text) > MAX_CHARS
