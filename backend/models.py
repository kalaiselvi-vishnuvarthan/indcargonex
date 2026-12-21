from datetime import datetime, timezone
from sqlalchemy import Boolean, DateTime, Float, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from database import Base


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    uid: Mapped[str] = mapped_column(String(10), nullable=False, unique=True, index=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    email: Mapped[str | None] = mapped_column(String(160), nullable=True, unique=True)
    organization: Mapped[str] = mapped_column(String(160), nullable=False)
    role: Mapped[str] = mapped_column(String(24), nullable=False)  # sender | warehouse | transporter | receiver
    auth_provider: Mapped[str] = mapped_column(String(16), nullable=False, default="email")  # email | gmail
    email_verified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    password_hash: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )


class Vehicle(Base):
    __tablename__ = "vehicles"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    length_cm: Mapped[float] = mapped_column(Float, nullable=False)
    width_cm: Mapped[float] = mapped_column(Float, nullable=False)
    height_cm: Mapped[float] = mapped_column(Float, nullable=False)
    max_payload_kg: Mapped[float] = mapped_column(Float, nullable=False)


class Shipment(Base):
    __tablename__ = "shipments"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    vehicle_id: Mapped[str] = mapped_column(ForeignKey("vehicles.id"), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="in_transit")
    alignment_locked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_by_uid: Mapped[str | None] = mapped_column(String(10), nullable=True)
    assigned_sender_uid: Mapped[str | None] = mapped_column(String(10), nullable=True)
    assigned_receiver_uid: Mapped[str | None] = mapped_column(String(10), nullable=True)
    total_stops: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    container_count: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    custom_vehicle_name: Mapped[str | None] = mapped_column(String(120), nullable=True)
    custom_length_cm: Mapped[float | None] = mapped_column(Float, nullable=True)
    custom_width_cm: Mapped[float | None] = mapped_column(Float, nullable=True)
    custom_height_cm: Mapped[float | None] = mapped_column(Float, nullable=True)
    custom_max_payload_kg: Mapped[float | None] = mapped_column(Float, nullable=True)
    stops_json: Mapped[str | None] = mapped_column(Text, nullable=True)
    finalized_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True, default=None
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )

    vehicle: Mapped[Vehicle] = relationship("Vehicle")
    packages: Mapped[list["Package"]] = relationship(
        "Package", back_populates="shipment", cascade="all, delete-orphan"
    )
    scan_events: Mapped[list["ScanEvent"]] = relationship(
        "ScanEvent", back_populates="shipment", cascade="all, delete-orphan"
    )


class Package(Base):
    __tablename__ = "packages"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    shipment_id: Mapped[str] = mapped_column(ForeignKey("shipments.id"), nullable=False, index=True)
    qr_token: Mapped[str | None] = mapped_column(String(64), nullable=True, unique=True)
    sender_id: Mapped[str] = mapped_column(ForeignKey("users.id"), nullable=False)
    receiver_id: Mapped[str] = mapped_column(ForeignKey("users.id"), nullable=False)
    assigned_sender_uid: Mapped[str | None] = mapped_column(String(10), nullable=True)
    assigned_receiver_uid: Mapped[str | None] = mapped_column(String(10), nullable=True)
    stop_number: Mapped[int] = mapped_column(Integer, nullable=False)  # 1..N
    description: Mapped[str] = mapped_column(String(255), nullable=False)
    length_cm: Mapped[float] = mapped_column(Float, nullable=False)
    width_cm: Mapped[float] = mapped_column(Float, nullable=False)
    height_cm: Mapped[float] = mapped_column(Float, nullable=False)
    weight_kg: Mapped[float] = mapped_column(Float, nullable=False)
    fragile: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    keep_upright: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    stackable: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="expected")
    container_index: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    load_step: Mapped[int | None] = mapped_column(Integer, nullable=True)
    pos_x: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    pos_y: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    pos_z: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    rot_l: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    rot_w: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    rot_h: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)

    shipment: Mapped[Shipment] = relationship("Shipment", back_populates="packages")
    sender: Mapped[User] = relationship("User", foreign_keys=[sender_id])
    receiver: Mapped[User] = relationship("User", foreign_keys=[receiver_id])


class ScanEvent(Base):
    __tablename__ = "scan_events"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    package_id: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    shipment_id: Mapped[str] = mapped_column(ForeignKey("shipments.id"), nullable=False, index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), nullable=False)
    checkpoint: Mapped[str] = mapped_column(String(32), nullable=False)
    status: Mapped[str] = mapped_column(String(32), nullable=False)
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    timestamp: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )

    shipment: Mapped[Shipment] = relationship("Shipment", back_populates="scan_events")
    user: Mapped[User] = relationship("User")
