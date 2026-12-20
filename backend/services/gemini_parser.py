import json
import logging
import os
import re
import traceback

import pymupdf
from fastapi import HTTPException
from google import genai
from google.genai import types

from config import GEMINI_API_KEY, GEMINI_MODEL
from schemas import CargoParseResponse, ExtractedPackage

logger = logging.getLogger("indcargonex.gemini")

SYSTEM_EXTRACTION_PROMPT = """You are IndCargoNex's industrial cargo manifest extraction engine.
Extract every distinct cargo line item from the provided dispatch message or PDF document into structured JSON matching CargoParseResponse.

STRICT NO-GUESSING RULES:
1. NEVER invent, estimate, or fabricate missing dimensions, weights, quantities, or stops.
2. Convert ALL stated dimensions into centimeters (cm):
   - mm -> divide by 10
   - m -> multiply by 100
   - inches (in / ") -> multiply by 2.54
   - feet (ft / ') -> multiply by 30.48
3. Convert ALL stated weights into kilograms (kg):
   - grams (g) -> divide by 1000
   - lbs / pounds -> multiply by 0.453592
   - metric tons / tonnes -> multiply by 1000
4. If ANY required numeric field (quantity, length_cm, width_cm, height_cm, weight_kg) is NOT stated or <= 0:
   - Set its numeric value to 0 (or 0.0).
   - Add its exact field name ("quantity", "length_cm", "width_cm", "height_cm", "weight_kg") to missing_fields.
5. Multi-Stop & Destination Mapping (ANY number of stops 1..N, NOT limited to 3):
   - If a stop number is explicitly mentioned (e.g. "Stop 1", "Stop 2", "Stop 4", "Drop 5"), set stop_number to that integer (>= 1).
   - If destination city names are stated without stop numbers, assign stop_number sequentially (1, 2, 3, 4...) in order of distinct destination appearance, and keep the exact destination city string.
   - If NEITHER destination city NOR stop number is stated for an item, set stop_number = 0, destination = "", and add "stop_number" to missing_fields. DO NOT guess Stop 1.
6. Infer boolean handling flags strictly from text:
   - fragile: true for glass, mirrors, electronics, laboratory equipment, ceramics, precision gauges, or explicit "fragile"
   - keep_upright: true for glass panels, liquids, servo drives, machinery, or explicit "upright" / "this side up"
   - stackable: false if explicitly "non-stackable", "no stack", "do not stack", or fragile upright glass/cabinets
7. Populate missing_info and follow_up_questions listing any missing fields, missing destinations/stops, or ambiguous shipment stop count.
"""

FIELD_LABELS: dict[str, str] = {
    "description": "Description",
    "quantity": "Quantity",
    "length_cm": "Length (cm)",
    "width_cm": "Width (cm)",
    "height_cm": "Height (cm)",
    "weight_kg": "Weight (kg)",
    "stop_number": "Stop # / Destination",
}


def build_missing_summary(
    packages: list[ExtractedPackage],
) -> tuple[list[str], list[str], int | None]:
    missing_info: list[str] = []
    follow_up_questions: list[str] = []
    max_stop = 0

    for idx, pkg in enumerate(packages, start=1):
        if pkg.stop_number > 0:
            max_stop = max(max_stop, pkg.stop_number)
        if pkg.missing_fields:
            readable = [FIELD_LABELS.get(f, f) for f in pkg.missing_fields]
            missing_info.append(
                f"Row {idx} ({pkg.description}): missing {', '.join(readable)}"
            )
            follow_up_questions.append(
                f"Please enter {', '.join(readable)} for \"{pkg.description}\"."
            )

    if packages and any(p.stop_number <= 0 for p in packages):
        follow_up_questions.append(
            "How many total stops are in this shipment, and which Stop # does each unassigned item belong to?"
        )

    return (
        list(dict.fromkeys(missing_info)),
        list(dict.fromkeys(follow_up_questions)),
        max_stop if max_stop > 0 else None,
    )


def _normalize_destination_and_missing(
    resp: CargoParseResponse, parser_label: str
) -> CargoParseResponse:
    warnings = list(resp.warnings)
    normalized: list[ExtractedPackage] = []
    city_stop_map: dict[str, int] = {}

    for pkg in resp.packages:
        dest_clean = (pkg.destination or "").strip()
        stop_num = int(pkg.stop_number or 0)

        if stop_num > 0 and dest_clean:
            city_stop_map.setdefault(dest_clean.lower(), stop_num)
        elif stop_num <= 0 and dest_clean:
            key = dest_clean.lower()
            if key not in city_stop_map:
                next_stop = max([0, *city_stop_map.values()]) + 1
                city_stop_map[key] = next_stop
            stop_num = city_stop_map[key]
        elif stop_num <= 0:
            stop_num = 0

        missing = set(pkg.missing_fields)
        desc = (pkg.description or "").strip()
        if not desc:
            missing.add("description")
            desc = "Unnamed Cargo Item"
        if pkg.quantity < 1:
            missing.add("quantity")
        if pkg.length_cm <= 0:
            missing.add("length_cm")
        if pkg.width_cm <= 0:
            missing.add("width_cm")
        if pkg.height_cm <= 0:
            missing.add("height_cm")
        if pkg.weight_kg <= 0:
            missing.add("weight_kg")
        if stop_num <= 0:
            missing.add("stop_number")

        ordered_missing = [
            f
            for f in (
                "description",
                "quantity",
                "length_cm",
                "width_cm",
                "height_cm",
                "weight_kg",
                "stop_number",
            )
            if f in missing
        ]

        normalized.append(
            ExtractedPackage(
                description=desc,
                quantity=max(0, int(pkg.quantity or 0)),
                length_cm=round(max(0.0, float(pkg.length_cm or 0.0)), 2),
                width_cm=round(max(0.0, float(pkg.width_cm or 0.0)), 2),
                height_cm=round(max(0.0, float(pkg.height_cm or 0.0)), 2),
                weight_kg=round(max(0.0, float(pkg.weight_kg or 0.0)), 2),
                destination=dest_clean or (f"Stop {stop_num}" if stop_num > 0 else ""),
                stop_number=stop_num,
                fragile=bool(pkg.fragile),
                keep_upright=bool(pkg.keep_upright),
                stackable=bool(pkg.stackable),
                missing_fields=ordered_missing,
            )
        )

    missing_info, follow_up_questions, detected_stops = build_missing_summary(normalized)
    combined_missing = list(dict.fromkeys([*missing_info, *(resp.missing_info or [])]))
    combined_questions = list(
        dict.fromkeys([*follow_up_questions, *(resp.follow_up_questions or [])])
    )
    if not normalized:
        combined_questions.append(
            "No cargo items were detected in the input. Please enter item description, quantity, L/W/H (cm), weight (kg), and stop #."
        )

    return CargoParseResponse(
        packages=normalized,
        parser_used=parser_label,
        warnings=list(dict.fromkeys(warnings)),
        missing_info=combined_missing,
        follow_up_questions=combined_questions,
        detected_total_stops=resp.detected_total_stops or detected_stops,
    )


def _get_client() -> genai.Client:
    api_key = os.getenv("GEMINI_API_KEY", "").strip() or GEMINI_API_KEY
    if not api_key:
        raise HTTPException(
            status_code=503,
            detail="GEMINI_API_KEY is missing in environment configuration. Set a valid key to use AI extraction.",
        )
    return genai.Client(api_key=api_key, http_options={"timeout": 30_000})


def _invoke_gemini_structured(
    contents: str | list[object],
    parser_label: str,
) -> CargoParseResponse:
    client = _get_client()
    candidate_models = list(
        dict.fromkeys([GEMINI_MODEL, "gemini-3.5-flash-lite", "gemini-3.5-flash"])
    )
    response = None
    last_exc: Exception | None = None
    used_model = GEMINI_MODEL

    for model_name in candidate_models:
        try:
            response = client.models.generate_content(
                model=model_name,
                contents=contents,
                config=types.GenerateContentConfig(
                    system_instruction=SYSTEM_EXTRACTION_PROMPT,
                    response_mime_type="application/json",
                    response_schema=CargoParseResponse,
                    temperature=0.1,
                ),
            )
            used_model = model_name
            break
        except Exception as exc:
            last_exc = exc
            print(f"[Gemini Error] model={model_name} exc={exc!r}", flush=True)
            logger.warning("Gemini API call failed for model=%s: %s", model_name, exc)
            err_str = str(exc)
            if model_name != candidate_models[-1] and (
                "503" in err_str
                or "UNAVAILABLE" in err_str
                or "404" in err_str
                or "not found" in err_str.lower()
            ):
                continue
            traceback.print_exc()
            raise HTTPException(status_code=503, detail=str(exc)) from exc

    if response is None:
        raise HTTPException(status_code=503, detail=str(last_exc or "Gemini request failed."))

    final_label = (
        parser_label.replace(GEMINI_MODEL, used_model)
        if GEMINI_MODEL in parser_label
        else parser_label
    )

    raw_output = (getattr(response, "text", None) or "").strip()
    if not raw_output:
        detail_msg = "Gemini returned an empty response text."
        feedback = getattr(response, "prompt_feedback", None)
        if feedback:
            detail_msg = f"Gemini returned empty response (prompt_feedback={feedback})."
        print(f"[Gemini Empty Output] {detail_msg}", flush=True)
        raise HTTPException(status_code=503, detail=detail_msg)

    try:
        parsed = CargoParseResponse.model_validate_json(raw_output)
    except Exception:
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw_output, flags=re.DOTALL)
        try:
            parsed = CargoParseResponse.model_validate(json.loads(cleaned))
        except Exception as parse_err:
            print(
                f"[Gemini JSON Parse Error] raw={raw_output[:400]!r} err={parse_err!r}",
                flush=True,
            )
            raise HTTPException(
                status_code=503,
                detail=f"Gemini response could not be validated: {parse_err}",
            ) from parse_err

    return _normalize_destination_and_missing(parsed, final_label)


def parse_natural_language_text(raw_text: str) -> CargoParseResponse:
    prompt_len = len(raw_text.strip())
    print(
        f"[Gemini parse-text] key_loaded={bool(GEMINI_API_KEY)} prefix={GEMINI_API_KEY[:6] if GEMINI_API_KEY else 'NONE'} model={GEMINI_MODEL} prompt_len={prompt_len}",
        flush=True,
    )
    prompt = f"Extract cargo packages from this dispatch text without guessing missing numbers or stops:\n\n{raw_text.strip()}"
    return _invoke_gemini_structured(prompt, f"Gemini AI ({GEMINI_MODEL})")


def parse_pdf_document(file_bytes: bytes, filename: str) -> CargoParseResponse:
    print(
        f"[Gemini parse-pdf] key_loaded={bool(GEMINI_API_KEY)} prefix={GEMINI_API_KEY[:6] if GEMINI_API_KEY else 'NONE'} model={GEMINI_MODEL} filename={filename!r} bytes={len(file_bytes)}",
        flush=True,
    )
    extracted_text = ""
    try:
        with pymupdf.open(stream=file_bytes, filetype="pdf") as doc:
            pages = [page.get_text("text") for page in doc]
            extracted_text = "\n".join(pages).strip()
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Could not read PDF file '{filename}': {exc}",
        ) from exc

    if len(re.sub(r"\s+", "", extracted_text)) >= 30:
        prompt = (
            f"Extract all cargo line items from PDF document '{filename}' without guessing missing fields.\n\n"
            f"Extracted PDF Text:\n{extracted_text}"
        )
        return _invoke_gemini_structured(prompt, f"Gemini AI · PDF Text ({GEMINI_MODEL})")

    contents: list[object] = [
        types.Part.from_bytes(data=file_bytes, mime_type="application/pdf"),
        f"Extract all cargo packages and manifest line items from '{filename}' without guessing missing numbers or stops.",
    ]
    return _invoke_gemini_structured(contents, f"Gemini AI · Multimodal PDF ({GEMINI_MODEL})")
