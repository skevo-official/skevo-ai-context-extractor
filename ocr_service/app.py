import hmac
import json
import logging
import os
from contextlib import asynccontextmanager
from functools import lru_cache
from io import BytesIO
from threading import Lock
from typing import Any

import numpy as np
from fastapi import FastAPI, File, Header, HTTPException, UploadFile
from PIL import Image, UnidentifiedImageError
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

logger = logging.getLogger("ocr-service")
MAX_IMAGE_BYTES = int(os.getenv("MAX_IMAGE_BYTES", "4000000"))
MAX_IMAGE_PIXELS = int(os.getenv("MAX_IMAGE_PIXELS", "25000000"))
SUPPORTED_FORMATS = {"PNG", "JPEG", "WEBP"}
inference_lock = Lock()


class OCRResponse(BaseModel):
    text: str
    confidence: float = Field(ge=0, le=1)
    truncated: bool = False


@lru_cache(maxsize=1)
def get_ocr_engine() -> Any:
    from paddleocr import PaddleOCR

    return PaddleOCR(
        lang=os.getenv("OCR_LANG", "en"),
        use_doc_orientation_classify=False,
        use_doc_unwarping=False,
        use_textline_orientation=False,
    )


def result_data(result: Any) -> dict[str, Any]:
    data = getattr(result, "json", None)
    if callable(data):
        data = data()
    if isinstance(data, str):
        data = json.loads(data)
    if not isinstance(data, dict):
        raise ValueError("PaddleOCR returned an invalid result")
    nested = data.get("res", data)
    if not isinstance(nested, dict):
        raise ValueError("PaddleOCR returned an invalid result")
    return nested


def recognize(image_bytes: bytes) -> OCRResponse:
    try:
        image = Image.open(BytesIO(image_bytes))
        if image.format not in SUPPORTED_FORMATS:
            raise HTTPException(status_code=415, detail="Only PNG, JPEG, and WEBP are supported.")
        if image.width * image.height > MAX_IMAGE_PIXELS:
            raise HTTPException(status_code=413, detail="Image dimensions are too large.")
        image_array = np.asarray(image.convert("RGB"))
    except UnidentifiedImageError as exc:
        raise HTTPException(status_code=415, detail="Unsupported image format.") from exc
    except Image.DecompressionBombError as exc:
        raise HTTPException(status_code=413, detail="Image dimensions are too large.") from exc

    try:
        with inference_lock:
            results = get_ocr_engine().predict(input=image_array)
        texts: list[str] = []
        scores: list[float] = []
        for result in results:
            data = result_data(result)
            for text in data.get("rec_texts", []):
                if isinstance(text, str) and text.strip():
                    texts.append(text.strip())
            for score in data.get("rec_scores", []):
                if isinstance(score, (int, float, np.number)):
                    scores.append(float(score))
    except HTTPException:
        raise
    except Exception as exc:
        logger.error("OCR inference failed: %s", type(exc).__name__)
        raise HTTPException(status_code=500, detail="OCR processing failed.") from exc

    text = "\n".join(texts)
    if not text:
        raise HTTPException(status_code=422, detail="No readable text found.")
    confidence = sum(scores) / len(scores) if scores else 0.0
    max_characters = max(1, int(os.getenv("MAX_OCR_CHARACTERS", "40000")))
    truncated = len(text) > max_characters
    return OCRResponse(text=text[:max_characters], confidence=max(0.0, min(1.0, confidence)), truncated=truncated)


@asynccontextmanager
async def lifespan(_: FastAPI):
    await run_in_threadpool(get_ocr_engine)
    yield


app = FastAPI(title="Skevo OCR Service", version="1.0.0", lifespan=lifespan)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/ocr", response_model=OCRResponse)
async def ocr(
    file: UploadFile = File(...),
    x_ocr_api_key: str | None = Header(default=None, alias="x-ocr-api-key"),
) -> OCRResponse:
    configured_key = os.getenv("OCR_SERVICE_API_KEY", "")
    if not configured_key:
        raise HTTPException(status_code=503, detail="OCR service authentication is not configured.")
    if not x_ocr_api_key or not hmac.compare_digest(x_ocr_api_key.encode(), configured_key.encode()):
        raise HTTPException(status_code=401, detail="Invalid OCR service credentials.")

    image_bytes = await file.read(MAX_IMAGE_BYTES + 1)
    if not image_bytes:
        raise HTTPException(status_code=400, detail="Image file is empty.")
    if len(image_bytes) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="Image is too large.")
    return recognize(image_bytes)
