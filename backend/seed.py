from database import batch_execute


def ensure_reference_vehicles() -> None:
    """Idempotently ensure only the 3 reference fleet vehicle presets exist in Turso."""
    vehicles = [
        ("tata-ace", "Tata Ace Gold", 210.0, 150.0, 150.0, 750.0),
        ("eicher-14ft", "14ft Eicher Truck", 420.0, 200.0, 200.0, 3500.0),
        ("container-20ft", "20ft Freight Container", 590.0, 235.0, 239.0, 18000.0),
    ]
    vehicle_stmts = [
        (
            "INSERT OR IGNORE INTO vehicles (id, name, length_cm, width_cm, height_cm, max_payload_kg) VALUES (?, ?, ?, ?, ?, ?)",
            list(v),
        )
        for v in vehicles
    ]
    batch_execute(vehicle_stmts)
