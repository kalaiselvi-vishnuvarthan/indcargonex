import io
import re

import pandas as pd
from fastapi import HTTPException

from schemas import CargoParseResponse, ExtractedPackage
from services.gemini_parser import build_missing_summary

COLUMN_ALIASES: dict[str, set[str]] = {
    "description": {
        "description",
        "desc",
        "item",
        "itemname",
        "itemdescription",
        "cargo",
        "product",
        "package",
        "name",
    },
    "quantity": {"qty", "quantity", "count", "units", "pcs", "boxes", "pkgs"},
    "length_cm": {"l", "len", "length", "lengthcm", "lcm"},
    "width_cm": {"w", "wid", "width", "widthcm", "wcm"},
    "height_cm": {"h", "ht", "height", "heightcm", "hcm"},
    "weight_kg": {"wt", "weight", "weightkg", "mass", "kg", "grossweight"},
    "destination": {"dest", "destination", "city", "receiver", "location", "stopcity"},
    "stop_number": {"stop", "stopnumber", "stopno", "stopid"},
    "fragile": {"fragile", "isfragile"},
    "keep_upright": {"keepupright", "upright", "thiswayup"},
    "stackable": {"stackable", "stack", "canstack"},
}


def _clean_col_key(raw: object) -> str:
    return re.sub(r"[^a-z0-9]", "", str(raw).lower())


def _resolve_columns(columns: list[object]) -> dict[str, object]:
    mapping: dict[str, object] = {}
    for col in columns:
        cleaned = _clean_col_key(col)
        for canonical, aliases in COLUMN_ALIASES.items():
            if cleaned in aliases and canonical not in mapping:
                mapping[canonical] = col
                break
    return mapping


def _to_float(val: object) -> float:
    if val is None or (isinstance(val, float) and pd.isna(val)):
        return 0.0
    text = str(val).strip()
    if not text or text.lower() in {"nan", "none", "null", "-", "na", "n/a"}:
        return 0.0
    match = re.search(r"-?\d+(?:\.\d+)?", text.replace(",", ""))
    if not match:
        return 0.0
    try:
        return max(0.0, float(match.group(0)))
    except ValueError:
        return 0.0


def _to_int(val: object, default: int = 0) -> int:
    num = _to_float(val)
    return int(round(num)) if num > 0 else default


def _to_bool(val: object, default: bool) -> bool:
    if val is None or (isinstance(val, float) and pd.isna(val)):
        return default
    if isinstance(val, bool):
        return val
    text = str(val).strip().lower()
    if text in {"true", "1", "yes", "y", "fragile", "upright", "stackable"}:
        return True
    if text in {"false", "0", "no", "n", "non-stackable", "no-stack"}:
        return False
    return default


def _map_destination(
    dest_val: object,
    stop_val: object,
    city_stop_map: dict[str, int],
) -> tuple[str, int]:
    dest_str = (
        ""
        if dest_val is None or (isinstance(dest_val, float) and pd.isna(dest_val))
        else str(dest_val).strip()
    )
    if dest_str.lower() in {"nan", "none", "null", "-", "na", "n/a"}:
        dest_str = ""

    stop_num = _to_int(stop_val, default=0)
    if stop_num >= 1:
        if dest_str:
            city_stop_map.setdefault(dest_str.lower(), stop_num)
        return dest_str or f"Stop {stop_num}", stop_num

    if dest_str:
        key = dest_str.lower()
        if key not in city_stop_map:
            city_stop_map[key] = max([0, *city_stop_map.values()]) + 1
        return dest_str, city_stop_map[key]

    return "", 0


def parse_spreadsheet_file(file_bytes: bytes, filename: str) -> CargoParseResponse:
    lower_name = filename.lower()
    try:
        if lower_name.endswith(".csv"):
            df = pd.read_csv(io.BytesIO(file_bytes))
            parser_used = "CSV Parser"
        elif lower_name.endswith(".xlsx") or lower_name.endswith(".xls"):
            engine = "openpyxl" if lower_name.endswith(".xlsx") else None
            df = pd.read_excel(io.BytesIO(file_bytes), engine=engine)
            parser_used = "Excel Parser"
        else:
            raise HTTPException(
                status_code=400,
                detail="Unsupported spreadsheet format. Use .csv, .xlsx, or .xls.",
            )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=400,
            detail=f"Failed to read spreadsheet '{filename}': {exc}",
        ) from exc

    if df.empty:
        return CargoParseResponse(
            packages=[],
            parser_used=parser_used,
            warnings=[f"File '{filename}' contained no data rows."],
            missing_info=[],
            follow_up_questions=[
                f"File '{filename}' had no rows. Add cargo lines below or upload a non-empty spreadsheet."
            ],
        )

    col_map = _resolve_columns(list(df.columns))
    warnings: list[str] = []
    packages: list[ExtractedPackage] = []
    city_stop_map: dict[str, int] = {}

    for idx, row in df.iterrows():
        row_num = int(idx) + 1 if isinstance(idx, (int, float)) else len(packages) + 1
        raw_desc = row[col_map["description"]] if "description" in col_map else None
        desc = (
            ""
            if raw_desc is None or (isinstance(raw_desc, float) and pd.isna(raw_desc))
            else str(raw_desc).strip()
        )
        if desc.lower() in {"nan", "none", "null"}:
            desc = ""

        raw_qty = row[col_map["quantity"]] if "quantity" in col_map else None
        qty = _to_int(raw_qty, default=0)

        length_cm = _to_float(row[col_map["length_cm"]] if "length_cm" in col_map else None)
        width_cm = _to_float(row[col_map["width_cm"]] if "width_cm" in col_map else None)
        height_cm = _to_float(row[col_map["height_cm"]] if "height_cm" in col_map else None)
        weight_kg = _to_float(row[col_map["weight_kg"]] if "weight_kg" in col_map else None)

        if not desc and length_cm == 0 and width_cm == 0 and height_cm == 0 and weight_kg == 0:
            continue

        dest_str, stop_num = _map_destination(
            row[col_map["destination"]] if "destination" in col_map else None,
            row[col_map["stop_number"]] if "stop_number" in col_map else None,
            city_stop_map,
        )

        fragile = _to_bool(row[col_map["fragile"]] if "fragile" in col_map else None, False)
        keep_upright = _to_bool(
            row[col_map["keep_upright"]] if "keep_upright" in col_map else None,
            fragile,
        )
        stackable = _to_bool(
            row[col_map["stackable"]] if "stackable" in col_map else None,
            not fragile,
        )

        missing_fields: list[str] = []
        if not desc:
            missing_fields.append("description")
            desc = f"Row {row_num} Cargo Item"
        if qty <= 0:
            missing_fields.append("quantity")
        if length_cm <= 0:
            missing_fields.append("length_cm")
        if width_cm <= 0:
            missing_fields.append("width_cm")
        if height_cm <= 0:
            missing_fields.append("height_cm")
        if weight_kg <= 0:
            missing_fields.append("weight_kg")
        if stop_num <= 0:
            missing_fields.append("stop_number")

        packages.append(
            ExtractedPackage(
                description=desc,
                quantity=qty,
                length_cm=round(length_cm, 2),
                width_cm=round(width_cm, 2),
                height_cm=round(height_cm, 2),
                weight_kg=round(weight_kg, 2),
                destination=dest_str,
                stop_number=stop_num,
                fragile=fragile,
                keep_upright=keep_upright,
                stackable=stackable,
                missing_fields=missing_fields,
            )
        )

    missing_info, follow_up_questions, detected_stops = build_missing_summary(packages)
    return CargoParseResponse(
        packages=packages,
        parser_used=parser_used,
        warnings=list(dict.fromkeys(warnings)),
        missing_info=missing_info,
        follow_up_questions=follow_up_questions,
        detected_total_stops=detected_stops,
    )
