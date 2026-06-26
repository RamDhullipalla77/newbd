"""PDF processing service - converts PDF drawings to images for the viewer."""

import asyncio
import fitz  # PyMuPDF
from pathlib import Path
from typing import Tuple, Optional, List


async def pdf_to_image(
    pdf_path: str,
    output_dir: str,
    page_number: int = 0,
    dpi: int = 200,
) -> Tuple[str, float, float]:
    """Convert a PDF page to a high-resolution PNG image.

    Args:
        pdf_path: Path to the PDF file
        output_dir: Directory to save the output image
        page_number: Zero-indexed page number
        dpi: Resolution for rendering (200 DPI is good for construction drawings)

    Returns:
        Tuple of (output_image_path, width_px, height_px)
    """
    def _sync() -> Tuple[str, float, float]:
        doc = fitz.open(pdf_path)
        if page_number >= len(doc):
            raise ValueError(f"Page {page_number} does not exist. PDF has {len(doc)} pages.")
        page = doc[page_number]
        zoom = dpi / 72
        mat = fitz.Matrix(zoom, zoom)
        pix = page.get_pixmap(matrix=mat, alpha=False)
        pdf_name = Path(pdf_path).stem
        output_filename = f"{pdf_name}_page{page_number + 1}.png"
        output_path = str(Path(output_dir) / output_filename)
        pix.save(output_path)
        w = float(pix.width)
        h = float(pix.height)
        doc.close()
        return output_path, w, h

    return await asyncio.to_thread(_sync)


async def pdf_to_all_pages(
    pdf_path: str,
    output_dir: str,
    dpi: int = 300,
) -> List[Tuple[str, float, float]]:
    """Convert every page of a PDF to a PNG image.

    Returns:
        List of (output_image_path, width_px, height_px) — one entry per page.
    """
    def _sync() -> List[Tuple[str, float, float]]:
        doc = fitz.open(pdf_path)
        zoom = dpi / 72
        mat = fitz.Matrix(zoom, zoom)
        pdf_name = Path(pdf_path).stem
        results: List[Tuple[str, float, float]] = []
        for page_number in range(len(doc)):
            page = doc[page_number]
            pix = page.get_pixmap(matrix=mat, alpha=False)
            output_filename = f"{pdf_name}_page{page_number + 1}.png"
            output_path = str(Path(output_dir) / output_filename)
            pix.save(output_path)
            results.append((output_path, float(pix.width), float(pix.height)))
        doc.close()
        return results

    return await asyncio.to_thread(_sync)


async def get_pdf_info(pdf_path: str) -> dict:
    """Get basic info about a PDF file."""
    doc = fitz.open(pdf_path)
    info = {
        "page_count": len(doc),
        "pages": [],
    }
    for i, page in enumerate(doc):
        rect = page.rect
        info["pages"].append({
            "page_number": i + 1,
            "width_pts": rect.width,
            "height_pts": rect.height,
            "width_inches": rect.width / 72,
            "height_inches": rect.height / 72,
        })
    doc.close()
    return info


async def extract_pdf_text_blocks(pdf_path: str, page_number: int = 0) -> list:
    """Extract text blocks from a PDF page (useful for finding coordinate labels)."""
    doc = fitz.open(pdf_path)
    page = doc[page_number]
    blocks = page.get_text("blocks")
    doc.close()

    return [
        {
            "x0": b[0],
            "y0": b[1],
            "x1": b[2],
            "y1": b[3],
            "text": b[4].strip(),
        }
        for b in blocks
        if b[6] == 0  # Text blocks only (not images)
    ]
