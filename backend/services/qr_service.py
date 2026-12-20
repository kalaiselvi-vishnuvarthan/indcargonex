import hashlib
import hmac
import io
import secrets
from typing import Any

from PIL import Image, ImageDraw
import qrcode

from config import SECRET_KEY


def _compute_hmac_sig(payload: str) -> str:
    return (
        hmac.new(
            SECRET_KEY.encode("utf-8"),
            payload.encode("utf-8"),
            hashlib.sha256,
        )
        .hexdigest()[:16]
        .upper()
    )


def generate_signed_qr_token(
    shipment_id: str,
    package_id: str,
    stop_number: int,
    sender_uid: str = "0000000000",
    receiver_uid: str | None = None,
    nonce: str | None = None,
) -> str:
    """
    Generate an HMAC-SHA256 signed QR token binding:
      shipment_id | package_id | stop_number | sender_uid | receiver_uid | nonce
    Format: ICN|<shipment_id>|<package_id>|<stop_number>|<sender_uid>|<receiver_uid>|<nonce>|<sig>
    """
    token_nonce = (nonce or secrets.token_hex(4)).upper()
    s_uid = (sender_uid or "0000000000").strip() or "0000000000"
    r_uid = (receiver_uid or "").strip() or "NONE"
    payload = f"{shipment_id}|{package_id}|{stop_number}|{s_uid}|{r_uid}|{token_nonce}"
    sig = _compute_hmac_sig(payload)
    return f"ICN|{payload}|{sig}"


def verify_signed_qr_token(qr_token: str) -> tuple[bool, dict[str, Any] | None]:
    """
    Verify HMAC-SHA256 signature on a signed QR token.
    Supports both 8-part (with sender_uid & receiver_uid) and legacy 6-part tokens.
    """
    cleaned = qr_token.strip()
    parts = cleaned.split("|")
    if parts[0] != "ICN":
        return False, None

    if len(parts) == 8:
        _, shipment_id, package_id, stop_raw, sender_uid, receiver_uid, nonce, provided_sig = parts
        try:
            stop_number = int(stop_raw)
        except ValueError:
            return False, None
        payload = f"{shipment_id}|{package_id}|{stop_number}|{sender_uid}|{receiver_uid}|{nonce}"
    elif len(parts) == 6:
        _, shipment_id, package_id, stop_raw, nonce, provided_sig = parts
        sender_uid = None
        receiver_uid = None
        try:
            stop_number = int(stop_raw)
        except ValueError:
            return False, None
        payload = f"{shipment_id}|{package_id}|{stop_number}|{nonce}"
    else:
        return False, None

    expected_sig = _compute_hmac_sig(payload)
    if not hmac.compare_digest(provided_sig.upper(), expected_sig):
        return False, None

    return True, {
        "shipment_id": shipment_id,
        "package_id": package_id,
        "stop_number": stop_number,
        "sender_uid": None if sender_uid in (None, "", "NONE") else sender_uid,
        "receiver_uid": None if receiver_uid in (None, "", "NONE") else receiver_uid,
        "nonce": nonce,
        "signature": provided_sig.upper(),
    }


def generate_qr_label_png(pkg: dict[str, Any], receiver_name: str, sender_name: str) -> bytes:
    """Render a crisp 640x310 industrial PNG QR shipping label including Sender & Receiver UIDs."""
    qr_token = str(pkg.get("qr_token") or "")
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=5,
        border=2,
    )
    qr.add_data(qr_token)
    qr.make(fit=True)
    qr_img = qr.make_image(fill_color="#0F172A", back_color="#FFFFFF").convert("RGB")
    qr_img = qr_img.resize((216, 216), Image.Resampling.NEAREST)

    width, height = 640, 310
    canvas = Image.new("RGB", (width, height), "#FFFFFF")
    draw = ImageDraw.Draw(canvas)

    draw.rectangle([(0, 0), (width - 1, height - 1)], outline="#CBD5E1", width=2)
    draw.rectangle([(0, 0), (width - 1, 46)], fill="#0F172A")

    stop_num = int(pkg.get("stop_number") or 1)
    stop_colors = {1: "#2563EB", 2: "#0D9488", 3: "#EA580C"}
    stop_hex = stop_colors.get(stop_num, "#2563EB")

    draw.text((16, 15), f"INDCARGONEX · {pkg['shipment_id']} · {pkg['id']}", fill="#FFFFFF")
    draw.rectangle([(width - 115, 8), (width - 14, 38)], fill=stop_hex)
    draw.text((width - 96, 16), f"STOP #{stop_num}", fill="#FFFFFF")

    canvas.paste(qr_img, (18, 62))

    x_text = 252
    desc = str(pkg.get("description") or "")[:40]
    sender_uid = str(pkg.get("assigned_sender_uid") or "").strip() or "-"
    raw_r_uid = str(pkg.get("assigned_receiver_uid") or "").strip()
    has_receiver_uid = bool(raw_r_uid and raw_r_uid.upper() != "NONE")
    receiver_uid = raw_r_uid if has_receiver_uid else "NONE"
    dest_display = (
        receiver_name[:28]
        if has_receiver_uid and receiver_name.strip() and receiver_name.strip() != "Local Test"
        else ("Unassigned / Cargo" if not has_receiver_uid else "Unregistered UID")
    )

    draw.text((x_text, 62), desc, fill="#0F172A")
    draw.text((x_text, 84), f"Sender: {sender_name[:26]}  [UID: {sender_uid}]", fill="#475569")
    draw.text((x_text, 104), f"Dest: {dest_display}  [UID: {receiver_uid}]", fill="#0F172A")

    dims = (
        f"{pkg['length_cm']}x{pkg['width_cm']}x{pkg['height_cm']} cm  |  "
        f"{pkg['weight_kg']} kg"
    )
    draw.text((x_text, 132), dims, fill="#0F172A")
    load_step = pkg.get("load_step")
    draw.text((x_text, 152), f"Load Step: #{load_step if load_step else '-'}", fill="#475569")

    flags: list[str] = []
    if pkg.get("fragile"):
        flags.append("FRAGILE")
    if pkg.get("keep_upright"):
        flags.append("KEEP UPRIGHT")
    if not pkg.get("stackable", True):
        flags.append("DO NOT STACK")
    if flags:
        draw.text((x_text, 176), " · ".join(flags), fill="#B91C1C")

    draw.line([(x_text, 204), (width - 18, 204)], fill="#E2E8F0", width=1)
    draw.text((x_text, 214), "HMAC-SHA256 SIGNED TOKEN (UID-BOUND):", fill="#64748B")
    draw.text((x_text, 234), qr_token[:48], fill="#0F172A")
    if len(qr_token) > 48:
        draw.text((x_text, 252), qr_token[48:96], fill="#0F172A")

    buf = io.BytesIO()
    canvas.save(buf, format="PNG")
    return buf.getvalue()
