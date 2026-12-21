from datetime import datetime
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field


class HealthResponse(BaseModel):
    status: str
    database: str = "turso"
    gemini_configured: bool


class AuthRegisterRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    password: str = Field(min_length=6, max_length=128)
    organization: str = Field(default="", max_length=160)
    email: str | None = Field(default=None, max_length=160)
    role: Literal["member", "sender", "warehouse", "transporter", "receiver"] = "member"


class AuthLoginRequest(BaseModel):
    identifier: str | None = Field(default=None, min_length=1)
    email: str | None = Field(default=None, min_length=1)
    password: str = Field(min_length=1)


class BindEmailRequest(BaseModel):
    email: str = Field(min_length=3, max_length=160)


class BindGoogleRequest(BaseModel):
    id_token: str = Field(min_length=1)


class AuthUserOut(BaseModel):
    id: str
    uid: str
    name: str
    email: str | None = None
    organization: str
    role: str
    auth_provider: str = "email"
    email_verified: bool = False
    created_at: str | None = None


class AuthTokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: AuthUserOut
    otp_sent: bool = False
    is_new_user: bool = False


class GoogleAuthRequest(BaseModel):
    id_token: str = Field(min_length=1)
    role: Literal["member", "sender", "warehouse", "transporter", "receiver"] = "member"
    organization: str | None = None


class UserLookupOut(BaseModel):
    uid: str
    name: str
    organization: str
    role: str


class StopConfigItem(BaseModel):
    stop_number: int = Field(ge=1)
    city: str = ""
    receiver_uid: str | None = None


class ShipmentStopsUpdateRequest(BaseModel):
    total_stops: int = Field(ge=1, le=50)
    stops_config: list[StopConfigItem] = Field(default_factory=list)


class ExtractedPackage(BaseModel):
    description: str
    quantity: int = Field(default=0, ge=0)
    length_cm: float = Field(default=0.0, ge=0.0)
    width_cm: float = Field(default=0.0, ge=0.0)
    height_cm: float = Field(default=0.0, ge=0.0)
    weight_kg: float = Field(default=0.0, ge=0.0)
    destination: str = ""
    stop_number: int = Field(default=0, ge=0)
    fragile: bool = False
    keep_upright: bool = False
    stackable: bool = True
    missing_fields: list[str] = Field(default_factory=list)


class CargoParseResponse(BaseModel):
    packages: list[ExtractedPackage]
    parser_used: str
    warnings: list[str] = Field(default_factory=list)
    missing_info: list[str] = Field(default_factory=list)
    follow_up_questions: list[str] = Field(default_factory=list)
    detected_total_stops: int | None = None


class ParseTextRequest(BaseModel):
    raw_text: str = Field(min_length=1)


class BulkPackageRowInput(BaseModel):
    description: str = Field(min_length=1)
    quantity: int = Field(default=1, ge=1, le=200)
    length_cm: float = Field(gt=0)
    width_cm: float = Field(gt=0)
    height_cm: float = Field(gt=0)
    weight_kg: float = Field(gt=0)
    stop_number: int = Field(default=1, ge=1)
    sender_id: str = "SND-A"
    assigned_sender_uid: str | None = None
    assigned_receiver_uid: str | None = None
    fragile: bool = False
    keep_upright: bool = False
    stackable: bool = True


class BulkPackagesRequest(BaseModel):
    rows: list[BulkPackageRowInput] = Field(min_length=1)


class PackageUpdateRequest(BaseModel):
    description: str | None = None
    length_cm: float | None = Field(default=None, gt=0)
    width_cm: float | None = Field(default=None, gt=0)
    height_cm: float | None = Field(default=None, gt=0)
    weight_kg: float | None = Field(default=None, gt=0)
    stop_number: int | None = Field(default=None, ge=1)
    assigned_sender_uid: str | None = None
    assigned_receiver_uid: str | None = None
    fragile: bool | None = None
    keep_upright: bool | None = None
    stackable: bool | None = None
    status: Literal[
        "expected",
        "collected",
        "loaded",
        "in_transit",
        "delivered",
        "missing",
        "unexpected",
        "damaged",
    ] | None = None


class VehicleOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    length_cm: float
    width_cm: float
    height_cm: float
    max_payload_kg: float


class PackageOut(BaseModel):
    id: str
    shipment_id: str
    qr_token: str | None = None
    sender_id: str
    sender_name: str
    receiver_id: str
    receiver_name: str
    assigned_sender_uid: str | None = None
    assigned_receiver_uid: str | None = None
    stop_number: int
    description: str
    length_cm: float
    width_cm: float
    height_cm: float
    weight_kg: float
    fragile: bool
    keep_upright: bool
    stackable: bool
    status: str
    container_index: int = 1
    load_step: int | None
    pos_x: float
    pos_y: float
    pos_z: float
    rot_l: float
    rot_w: float
    rot_h: float
    last_scanned_at: str | None = None


class ScanEventOut(BaseModel):
    id: str
    package_id: str
    qr_token: str
    shipment_id: str
    user_id: str
    actor_name: str
    actor_role: str
    location: str
    checkpoint: str
    status: str
    review_status: str = "open"
    note: str
    timestamp: str


class StopCountOut(BaseModel):
    stop_number: int
    receiver_id: str
    receiver_name: str
    total: int
    verified: int
    delivered: int
    missing: int


class CustomVehicleSpec(BaseModel):
    name: str = Field(default="Custom Container", min_length=1, max_length=120)
    length_cm: float = Field(gt=0, le=5000)
    width_cm: float = Field(gt=0, le=2000)
    height_cm: float = Field(gt=0, le=2000)
    max_payload_kg: float = Field(gt=0, le=200000)


class ShipmentSummaryOut(BaseModel):
    id: str
    title: str
    vehicle_id: str
    vehicle_name: str
    status: str
    alignment_locked: bool
    assigned_sender_uid: str | None = None
    assigned_receiver_uid: str | None = None
    total_stops: int = 1
    container_count: int = 1
    custom_vehicle: CustomVehicleSpec | None = None
    stops_config: list[StopConfigItem] = Field(default_factory=list)
    created_at: datetime
    package_count: int
    stop_counts: dict[str, int]


class ShipmentDetailOut(BaseModel):
    id: str
    title: str
    vehicle_id: str
    status: str
    alignment_locked: bool
    assigned_sender_uid: str | None = None
    assigned_receiver_uid: str | None = None
    total_stops: int = 1
    container_count: int = 1
    custom_vehicle: CustomVehicleSpec | None = None
    stops_config: list[StopConfigItem] = Field(default_factory=list)
    created_at: datetime
    vehicle: VehicleOut
    packages: list[PackageOut]
    scan_events: list[ScanEventOut]
    stop_counts: list[StopCountOut]


class ShipmentCreateRequest(BaseModel):
    title: str = Field(min_length=1)
    vehicle_id: str = "eicher-14ft"
    custom_vehicle: CustomVehicleSpec | None = None
    assigned_sender_uid: str | None = None
    assigned_receiver_uid: str | None = None
    total_stops: int = Field(default=1, ge=1, le=50)
    stops_config: list[StopConfigItem] = Field(default_factory=list)


class FinalizeAlignmentBoxInput(BaseModel):
    package_id: str
    container_index: int = Field(default=1, ge=1)
    load_step: int = Field(ge=1)
    pos_x: float
    pos_y: float
    pos_z: float
    rot_l: float = Field(gt=0)
    rot_w: float = Field(gt=0)
    rot_h: float = Field(gt=0)


class FinalizeAlignmentRequest(BaseModel):
    vehicle_id: str
    container_count: int = Field(default=1, ge=1, le=20)
    custom_vehicle: CustomVehicleSpec | None = None
    name: str | None = None
    length_cm: float | None = Field(default=None, gt=0)
    width_cm: float | None = Field(default=None, gt=0)
    height_cm: float | None = Field(default=None, gt=0)
    max_payload_kg: float | None = Field(default=None, gt=0)
    placed_boxes: list[FinalizeAlignmentBoxInput] = Field(default_factory=list)
    assigned_sender_uid: str | None = None
    assigned_receiver_uid: str | None = None


class OptimizePackageOverride(BaseModel):
    id: str
    description: str
    stop_number: int = Field(default=1, ge=1)
    length_cm: float = Field(gt=0)
    width_cm: float = Field(gt=0)
    height_cm: float = Field(gt=0)
    weight_kg: float = Field(gt=0)
    fragile: bool = False
    keep_upright: bool = False
    stackable: bool = True
    sender_id: str = "SND-A"
    sender_name: str = ""
    receiver_id: str = ""
    receiver_name: str = ""


class OptimizeRequest(BaseModel):
    vehicle_id: str
    packages: list[OptimizePackageOverride] | None = None
    min_containers: int = Field(default=1, ge=1, le=20)
    custom_vehicle: CustomVehicleSpec | None = None
    name: str | None = None
    length_cm: float | None = Field(default=None, gt=0)
    width_cm: float | None = Field(default=None, gt=0)
    height_cm: float | None = Field(default=None, gt=0)
    max_payload_kg: float | None = Field(default=None, gt=0)


class OptimizePlacedBoxOut(BaseModel):
    id: str
    description: str
    stop_number: int
    sender_id: str
    sender_name: str
    receiver_id: str
    receiver_name: str
    length_cm: float
    width_cm: float
    height_cm: float
    weight_kg: float
    fragile: bool
    keep_upright: bool
    stackable: bool
    container_index: int = 1
    pos_x: float
    pos_y: float
    pos_z: float
    rot_w: float
    rot_h: float
    rot_l: float
    load_step: int


class OptimizeUnplacedBoxOut(BaseModel):
    id: str
    description: str
    reason: str


class OptimizeMetricsOut(BaseModel):
    volume_utilization_pct: float
    total_weight_kg: float
    remaining_payload_kg: float
    max_payload_kg: float
    placed_count: int
    unplaced_count: int
    cg_x: float
    cg_y: float
    cg_z: float
    front_axle_pct: float
    rear_axle_pct: float
    warnings: list[str]


class ContainerPlanOut(BaseModel):
    container_index: int
    vehicle_id: str
    vehicle_name: str
    placed: list[OptimizePlacedBoxOut]
    unplaced: list[OptimizeUnplacedBoxOut]
    metrics: OptimizeMetricsOut


class OptimizeResponse(BaseModel):
    vehicle_id: str
    container_count: int = 1
    placed: list[OptimizePlacedBoxOut]
    unplaced: list[OptimizeUnplacedBoxOut]
    metrics: OptimizeMetricsOut
    containers: list[ContainerPlanOut] = Field(default_factory=list)


class FinalizeAlignmentResponse(BaseModel):
    status: str
    qr_generated_count: int
    shipment_id: str
    finalized_at: datetime
    alignment_locked: bool
    finalized_count: int
    packages: list[PackageOut]


class VerifyScanRequest(BaseModel):
    qr_token_or_id: str = Field(min_length=1)
    checkpoint: str = "loaded"
    user_role: str = "warehouse"
    simulation_kind: Literal[
        "valid", "duplicate", "wrong_stop", "unexpected", "invalid_signature", "manual"
    ] = "manual"


class VerifyScanV2Request(BaseModel):
    shipment_id: str
    qr_token_or_id: str = Field(min_length=1)
    checkpoint: str = "loaded"
    simulation_kind: Literal[
        "valid", "duplicate", "wrong_stop", "unexpected", "invalid_signature", "manual"
    ] = "manual"


class VerifyScanResponse(BaseModel):
    ok: bool
    tone: Literal["emerald", "amber", "red"]
    headline: str
    detail: str
    package_id: str | None = None
    package: PackageOut | None = None
    scan_event: ScanEventOut


class DiscrepancyItemOut(BaseModel):
    id: str
    event_id: str
    type: Literal[
        "missing_package",
        "wrong_stop_scan",
        "duplicate_scan",
        "unexpected_qr",
        "invalid_signature",
        "unauthorized_sender",
        "unauthorized_receiver",
    ]
    severity: Literal["critical", "warning"]
    status: Literal["open", "under_review", "resolved"]
    package_id: str
    qr_token: str
    title: str
    description: str
    sender_name: str
    receiver_name: str
    expected_stop: int | None = None
    actual_checkpoint: str
    reported_at: str
    reported_by: str


class CustodyStopSummaryOut(BaseModel):
    stop_number: int
    receiver_id: str
    receiver_name: str
    total: int
    delivered: int
    missing: int
    short_delivered: int


class CustodyResponse(BaseModel):
    shipment_id: str
    timelines: dict[str, list[ScanEventOut]]
    discrepancies: list[DiscrepancyItemOut]
    stop_summary: list[CustodyStopSummaryOut]


class DiscrepancyReviewUpdateRequest(BaseModel):
    review_status: Literal["open", "under_review", "resolved"]


class BulkPackagesResponse(BaseModel):
    created_count: int
    alignment_locked: bool
    packages: list[PackageOut]


class RecommendVehicleRequest(BaseModel):
    packages: list[OptimizePackageOverride] | None = None


class VehicleRecommendationOut(BaseModel):
    vehicle_id: str
    vehicle_name: str
    length_cm: float
    width_cm: float
    height_cm: float
    max_payload_kg: float
    fits_all: bool
    recommended: bool
    placed_count: int
    unplaced_count: int
    volume_utilization_pct: float
    payload_utilization_pct: float
    total_weight_kg: float
    warnings: list[str]
