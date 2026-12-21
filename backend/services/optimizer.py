from dataclasses import dataclass
from typing import Any


@dataclass(frozen=True)
class OptimizerBoxInput:
    id: str
    description: str
    stop_number: int
    length_cm: float
    width_cm: float
    height_cm: float
    weight_kg: float
    fragile: bool
    keep_upright: bool
    stackable: bool
    sender_id: str = ""
    sender_name: str = ""
    receiver_id: str = ""
    receiver_name: str = ""


@dataclass(frozen=True)
class VehicleBounds:
    id: str
    name: str
    length_cm: float
    width_cm: float
    height_cm: float
    max_payload_kg: float


@dataclass
class PlacedBoxRecord:
    box: OptimizerBoxInput
    pos_x: float
    pos_y: float
    pos_z: float
    rot_w: float
    rot_h: float
    rot_l: float
    load_step: int


EPS = 1e-4
SUPPORT_TOL_CM = 0.5
MIN_SUPPORT_RATIO = 0.60


def _allowed_rotations(box: OptimizerBoxInput) -> list[tuple[float, float, float]]:
    """Return unique (w_x, h_y, l_z) dimension tuples honoring keep_upright."""
    l_dim = float(box.length_cm)
    w_dim = float(box.width_cm)
    h_dim = float(box.height_cm)

    if box.keep_upright:
        candidates = [
            (w_dim, h_dim, l_dim),
            (l_dim, h_dim, w_dim),
        ]
    else:
        candidates = [
            (w_dim, h_dim, l_dim),
            (l_dim, h_dim, w_dim),
            (w_dim, l_dim, h_dim),
            (l_dim, w_dim, h_dim),
            (h_dim, w_dim, l_dim),
            (h_dim, l_dim, w_dim),
        ]

    seen: set[tuple[float, float, float]] = set()
    unique: list[tuple[float, float, float]] = []
    for rot in candidates:
        key = (round(rot[0], 3), round(rot[1], 3), round(rot[2], 3))
        if key not in seen:
            seen.add(key)
            unique.append(rot)
    return unique


def _aabb_overlaps(
    ax: float,
    ay: float,
    az: float,
    aw: float,
    ah: float,
    al: float,
    b: PlacedBoxRecord,
) -> bool:
    return (
        ax < b.pos_x + b.rot_w - EPS
        and ax + aw > b.pos_x + EPS
        and ay < b.pos_y + b.rot_h - EPS
        and ay + ah > b.pos_y + EPS
        and az < b.pos_z + b.rot_l - EPS
        and az + al > b.pos_z + EPS
    )


def _point_inside_box(px: float, py: float, pz: float, b: PlacedBoxRecord) -> bool:
    return (
        b.pos_x - EPS <= px < b.pos_x + b.rot_w - EPS
        and b.pos_y - EPS <= py < b.pos_y + b.rot_h - EPS
        and b.pos_z - EPS <= pz < b.pos_z + b.rot_l - EPS
    )


def _check_support_and_fragility(
    x: float,
    y: float,
    z: float,
    w: float,
    l: float,
    placed: list[PlacedBoxRecord],
) -> bool:
    if y <= EPS:
        return True

    base_area = w * l
    if base_area <= 0:
        return False

    supported_area = 0.0
    for sup in placed:
        sup_top = sup.pos_y + sup.rot_h
        if abs(sup_top - y) > SUPPORT_TOL_CM:
            continue

        ox = min(x + w, sup.pos_x + sup.rot_w) - max(x, sup.pos_x)
        oz = min(z + l, sup.pos_z + sup.rot_l) - max(z, sup.pos_z)
        if ox > EPS and oz > EPS:
            if sup.box.fragile or not sup.box.stackable:
                return False
            supported_area += ox * oz

    return supported_area >= (MIN_SUPPORT_RATIO * base_area) - EPS


def optimize_load_plan(
    boxes: list[OptimizerBoxInput],
    vehicle: VehicleBounds,
) -> dict[str, Any]:
    """
    Deterministic 3D Best-Fit Decreasing + Extreme Point (EP) bin-packing engine.
    Coordinate convention (cm, Three.js Y-up):
      X = width (0..vehicle.width_cm)
      Y = height (0..vehicle.height_cm, floor=0)
      Z = length (0..vehicle.length_cm, cab=0, rear door=length_cm)
    """
    ordered = sorted(
        boxes,
        key=lambda b: (
            -b.stop_number,  # Stop N deepest near Z=0, down to Stop 1 nearest rear door
            0 if (not b.fragile and b.stackable) else 1,  # Heavy base items first
            -float(b.weight_kg),
            -(float(b.length_cm) * float(b.width_cm) * float(b.height_cm)),
            b.id,
        ),
    )

    eps: list[tuple[float, float, float]] = [(0.0, 0.0, 0.0)]
    placed: list[PlacedBoxRecord] = []
    unplaced: list[dict[str, str]] = []
    current_weight = 0.0

    for box in ordered:
        rotations = _allowed_rotations(box)
        fits_container_dims = any(
            rw <= vehicle.width_cm + EPS
            and rh <= vehicle.height_cm + EPS
            and rl <= vehicle.length_cm + EPS
            for rw, rh, rl in rotations
        )
        if not fits_container_dims:
            unplaced.append(
                {
                    "id": box.id,
                    "description": box.description,
                    "reason": "Exceeds vehicle internal dimensions",
                }
            )
            continue

        if current_weight + float(box.weight_kg) > float(vehicle.max_payload_kg) + EPS:
            unplaced.append(
                {
                    "id": box.id,
                    "description": box.description,
                    "reason": "Exceeds vehicle max payload",
                }
            )
            continue

        best_candidate: tuple[float, int, tuple[float, float, float], tuple[float, float, float]] | None = None

        for ep_idx, (ex, ey, ez) in enumerate(eps):
            for rw, rh, rl in rotations:
                # 1. Strict boundary check
                if (
                    ex < -EPS
                    or ey < -EPS
                    or ez < -EPS
                    or ex + rw > vehicle.width_cm + EPS
                    or ey + rh > vehicle.height_cm + EPS
                    or ez + rl > vehicle.length_cm + EPS
                ):
                    continue

                # 2. AABB collision check
                if any(_aabb_overlaps(ex, ey, ez, rw, rh, rl, other) for other in placed):
                    continue

                # 3. Support & fragility check for elevated placements
                if not _check_support_and_fragility(ex, ey, ez, rw, rl, placed):
                    continue

                # 4. Score valid candidate (low CG + cab-to-rear tight packing)
                score = (ez * 10.0) + (ey * 25.0) + (ex * 1.0)
                if best_candidate is None or score < best_candidate[0]:
                    best_candidate = (score, ep_idx, (ex, ey, ez), (rw, rh, rl))

        if best_candidate is None:
            unplaced.append(
                {
                    "id": box.id,
                    "description": box.description,
                    "reason": "No valid space respecting upright/fragile/stacking rules",
                }
            )
            continue

        _, chosen_ep_idx, (px, py, pz), (rw, rh, rl) = best_candidate
        record = PlacedBoxRecord(
            box=box,
            pos_x=round(px, 2),
            pos_y=round(py, 2),
            pos_z=round(pz, 2),
            rot_w=round(rw, 2),
            rot_h=round(rh, 2),
            rot_l=round(rl, 2),
            load_step=len(placed) + 1,
        )
        placed.append(record)
        current_weight += float(box.weight_kg)

        # Update Extreme Points: remove consumed EP and generate new candidate EPs
        eps.pop(chosen_ep_idx)
        new_eps: list[tuple[float, float, float]] = [
            (px + rw, py, pz),
            (px, py, pz + rl),
        ]
        if box.stackable and not box.fragile:
            new_eps.append((px, py + rh, pz))

        # Project new EPs onto adjacent/supporting box edges so staggered heights/lengths
        # (e.g. y=85/88 vs y=100, z=65/70/75) expose usable shelf corners without dead gaps
        for other in placed[:-1]:
            if box.stackable and not box.fragile:
                top_y = py + rh
                if other.pos_y <= top_y < other.pos_y + other.rot_h + EPS:
                    if other.pos_x + other.rot_w > px + EPS and other.pos_x + other.rot_w < px + rw - EPS:
                        new_eps.append((other.pos_x + other.rot_w, top_y, pz))
                    if other.pos_z + other.rot_l > pz + EPS and other.pos_z + other.rot_l < pz + rl - EPS:
                        new_eps.append((px, top_y, other.pos_z + other.rot_l))
            if other.box.stackable and not other.box.fragile:
                sup_y = other.pos_y + other.rot_h
                # If the newly placed box sits above sup_y (either resting on it or overhanging nearby),
                # expose the cleared corner on other's top surface just past the new box's X/Z edge.
                if sup_y <= py + rh + EPS and py + rh > sup_y + EPS:
                    ox_overlap = min(px + rw, other.pos_x + other.rot_w) - max(px, other.pos_x)
                    oz_overlap = min(pz + rl, other.pos_z + other.rot_l) - max(pz, other.pos_z)
                    if ox_overlap > EPS and other.pos_z <= pz + rl < other.pos_z + other.rot_l - EPS:
                        new_eps.append((max(px, other.pos_x), sup_y, pz + rl))
                    if oz_overlap > EPS and other.pos_x <= px + rw < other.pos_x + other.rot_w - EPS:
                        new_eps.append((px + rw, sup_y, max(pz, other.pos_z)))

        for nx, ny, nz in new_eps:
            if (
                0.0 <= nx < vehicle.width_cm - EPS
                and 0.0 <= ny < vehicle.height_cm - EPS
                and 0.0 <= nz < vehicle.length_cm - EPS
            ):
                eps.append((round(nx, 2), round(ny, 2), round(nz, 2)))

        # Deduplicate and prune EPs that fall inside any placed box
        deduped: list[tuple[float, float, float]] = []
        seen_ep: set[tuple[float, float, float]] = set()
        for pt in eps:
            key = (round(pt[0], 2), round(pt[1], 2), round(pt[2], 2))
            if key in seen_ep:
                continue
            if any(_point_inside_box(key[0], key[1], key[2], b) for b in placed):
                continue
            seen_ep.add(key)
            deduped.append(key)
        eps = deduped

    # Compute decision-support metrics
    vehicle_vol = float(vehicle.length_cm) * float(vehicle.width_cm) * float(vehicle.height_cm)
    placed_vol = sum(r.rot_w * r.rot_h * r.rot_l for r in placed)
    volume_utilization_pct = round((placed_vol / vehicle_vol) * 100.0, 1) if vehicle_vol > 0 else 0.0
    total_weight_kg = round(current_weight, 2)
    remaining_payload_kg = round(max(0.0, float(vehicle.max_payload_kg) - total_weight_kg), 2)

    if total_weight_kg > 0:
        cg_x = round(
            sum(r.box.weight_kg * (r.pos_x + r.rot_w / 2.0) for r in placed) / total_weight_kg,
            1,
        )
        cg_y = round(
            sum(r.box.weight_kg * (r.pos_y + r.rot_h / 2.0) for r in placed) / total_weight_kg,
            1,
        )
        cg_z = round(
            sum(r.box.weight_kg * (r.pos_z + r.rot_l / 2.0) for r in placed) / total_weight_kg,
            1,
        )
    else:
        cg_x = round(vehicle.width_cm / 2.0, 1)
        cg_y = round(vehicle.height_cm / 3.0, 1)
        cg_z = round(vehicle.length_cm / 2.0, 1)

    rear_axle_pct = (
        round((cg_z / float(vehicle.length_cm)) * 100.0, 1)
        if vehicle.length_cm > 0
        else 50.0
    )
    rear_axle_pct = min(100.0, max(0.0, rear_axle_pct))
    front_axle_pct = round(100.0 - rear_axle_pct, 1)

    warnings: list[str] = []
    if vehicle.max_payload_kg > 0 and total_weight_kg > vehicle.max_payload_kg * 0.95:
        warnings.append(
            f"Payload utilization exceeds 95% ({total_weight_kg:.0f} / {vehicle.max_payload_kg:.0f} kg)."
        )
    if front_axle_pct > 70.0 or rear_axle_pct > 70.0:
        warnings.append(
            f"Axle load imbalance ({front_axle_pct:.1f}% front / {rear_axle_pct:.1f}% rear exceeds 70/30 threshold)."
        )
    if unplaced:
        warnings.append(f"{len(unplaced)} package(s) could not be placed in {vehicle.name}.")
    if cg_y > vehicle.height_cm * 0.55 and placed:
        warnings.append(
            f"Elevated center of gravity (CG-Y {cg_y} cm > 55% of container height)."
        )

    return {
        "vehicle_id": vehicle.id,
        "placed": [
            {
                "id": r.box.id,
                "description": r.box.description,
                "stop_number": r.box.stop_number,
                "sender_id": r.box.sender_id,
                "sender_name": r.box.sender_name,
                "receiver_id": r.box.receiver_id,
                "receiver_name": r.box.receiver_name,
                "length_cm": r.box.length_cm,
                "width_cm": r.box.width_cm,
                "height_cm": r.box.height_cm,
                "weight_kg": r.box.weight_kg,
                "fragile": r.box.fragile,
                "keep_upright": r.box.keep_upright,
                "stackable": r.box.stackable,
                "container_index": 1,
                "pos_x": r.pos_x,
                "pos_y": r.pos_y,
                "pos_z": r.pos_z,
                "rot_w": r.rot_w,
                "rot_h": r.rot_h,
                "rot_l": r.rot_l,
                "load_step": r.load_step,
            }
            for r in placed
        ],
        "unplaced": unplaced,
        "metrics": {
            "volume_utilization_pct": volume_utilization_pct,
            "total_weight_kg": total_weight_kg,
            "remaining_payload_kg": remaining_payload_kg,
            "max_payload_kg": float(vehicle.max_payload_kg),
            "placed_count": len(placed),
            "unplaced_count": len(unplaced),
            "cg_x": cg_x,
            "cg_y": cg_y,
            "cg_z": cg_z,
            "front_axle_pct": front_axle_pct,
            "rear_axle_pct": rear_axle_pct,
            "warnings": warnings,
        },
    }


def optimize_multi_container_plan(
    boxes: list[OptimizerBoxInput],
    vehicle: VehicleBounds,
    min_containers: int = 1,
    max_containers: int = 20,
) -> dict[str, Any]:
    """
    Deterministic multi-container LIFO packing:
    Packs boxes into Container 1 first; any overflow boxes that individually fit the vehicle
    automatically pack into Container 2, Container 3, ... up to max_containers.
    """
    target_min = max(1, min(max_containers, int(min_containers or 1)))
    remaining = list(boxes)
    containers: list[dict[str, Any]] = []
    all_placed: list[dict[str, Any]] = []
    permanent_unplaced: list[dict[str, Any]] = []
    box_by_id = {b.id: b for b in boxes}

    while remaining and len(containers) < max_containers:
        c_idx = len(containers) + 1
        single_res = optimize_load_plan(remaining, vehicle)
        placed_items = [
            {**item, "container_index": c_idx}
            for item in single_res["placed"]
        ]
        if not placed_items:
            # None of the remaining boxes can fit even into an empty container.
            permanent_unplaced.extend(single_res["unplaced"])
            remaining = []
            break

        containers.append(
            {
                "container_index": c_idx,
                "vehicle_id": vehicle.id,
                "vehicle_name": vehicle.name,
                "placed": placed_items,
                "unplaced": [],
                "metrics": single_res["metrics"],
            }
        )
        all_placed.extend(placed_items)

        unplaced_ids = [u["id"] for u in single_res["unplaced"]]
        remaining = [box_by_id[uid] for uid in unplaced_ids if uid in box_by_id]

    if remaining:
        # Exceeded max_containers safety cap
        for b in remaining:
            permanent_unplaced.append(
                {
                    "id": b.id,
                    "description": b.description,
                    "reason": f"Exceeded {max_containers}-container fleet limit",
                }
            )

    while len(containers) < target_min:
        c_idx = len(containers) + 1
        empty_res = optimize_load_plan([], vehicle)
        containers.append(
            {
                "container_index": c_idx,
                "vehicle_id": vehicle.id,
                "vehicle_name": vehicle.name,
                "placed": [],
                "unplaced": [],
                "metrics": empty_res["metrics"],
            }
        )

    c_count = len(containers)
    vehicle_vol = float(vehicle.length_cm) * float(vehicle.width_cm) * float(vehicle.height_cm)
    total_placed_vol = sum(p["rot_w"] * p["rot_h"] * p["rot_l"] for p in all_placed)
    total_weight = round(sum(p["weight_kg"] for p in all_placed), 2)
    total_capacity_vol = vehicle_vol * c_count
    total_capacity_weight = float(vehicle.max_payload_kg) * c_count

    avg_vol_pct = (
        round((total_placed_vol / total_capacity_vol) * 100.0, 1)
        if total_capacity_vol > 0
        else 0.0
    )
    primary_metrics = containers[0]["metrics"]
    combined_warnings = list(primary_metrics["warnings"])
    if c_count > 1:
        combined_warnings = [
            f"Cargo allocated across {c_count} × {vehicle.name} containers.",
            *[w for w in combined_warnings if "could not be placed" not in w],
        ]
    if permanent_unplaced:
        combined_warnings.append(
            f"{len(permanent_unplaced)} package(s) exceed single-{vehicle.name} limits across all containers."
        )

    return {
        "vehicle_id": vehicle.id,
        "container_count": c_count,
        "placed": all_placed,
        "unplaced": permanent_unplaced,
        "metrics": {
            "volume_utilization_pct": avg_vol_pct,
            "total_weight_kg": total_weight,
            "remaining_payload_kg": round(max(0.0, total_capacity_weight - total_weight), 2),
            "max_payload_kg": total_capacity_weight,
            "placed_count": len(all_placed),
            "unplaced_count": len(permanent_unplaced),
            "cg_x": primary_metrics["cg_x"],
            "cg_y": primary_metrics["cg_y"],
            "cg_z": primary_metrics["cg_z"],
            "front_axle_pct": primary_metrics["front_axle_pct"],
            "rear_axle_pct": primary_metrics["rear_axle_pct"],
            "warnings": list(dict.fromkeys(combined_warnings)),
        },
        "containers": containers,
    }
