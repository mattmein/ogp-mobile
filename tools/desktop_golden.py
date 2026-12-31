"""Write the test references from the REAL desktop code.

The mobile app re-implements pieces of Open Garden Planner in TypeScript: the calendar
windows, the object geometry, the roofs, doors and windows, the entries, and what is done
or overdue. This script runs the desktop's own Python for the same plans and stores what it
produces, so the tests compare against the original and not against a second opinion.

    QT_QPA_PLATFORM=offscreen PYTHONPATH=<desktop>/src \
        python tools/desktop_golden.py <desktop checkout>

It writes ``tests/fixtures/plans`` (copies of the bundled example plans plus those made
here), ``tests/fixtures/golden``, ``src/data/names.json`` and ``src/data/colors.json``.
"""

from __future__ import annotations

import copy
import datetime
import json
import math
import os
import shutil
import sys
import uuid
import xml.etree.ElementTree as ET
from dataclasses import replace
from pathlib import Path

os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
DESKTOP = Path(sys.argv[1]).resolve()

# The desktop's own helper: settings and data folders move to a temporary place.
sys.path.insert(0, str(DESKTOP / "scripts"))
from script_isolation import isolate  # noqa: E402

isolate()

ROOT = Path(__file__).resolve().parent.parent
PLANS = ROOT / "tests" / "fixtures" / "plans"
GOLDEN = ROOT / "tests" / "fixtures" / "golden"
RES = DESKTOP / "src" / "open_garden_planner" / "resources"

import numpy as np  # noqa: E402
from PyQt6.QtCore import QTranslator  # noqa: E402
from PyQt6.QtWidgets import QApplication, QGraphicsScene  # noqa: E402

APP = QApplication([])

from open_garden_planner.core.commands import (  # noqa: E402
    AddHarvestRecordCommand,
    AddJournalNoteCommand,
    AddManualTaskCommand,
    AddPestLogCommand,
    DeleteHarvestRecordCommand,
    DeleteJournalNoteCommand,
    DeleteManualTaskCommand,
    DeletePestLogCommand,
    EditHarvestRecordCommand,
    EditJournalNoteCommand,
    EditManualTaskCommand,
    EditPestLogCommand,
    SetTaskStatusCommand,
)
from open_garden_planner.core.i18n import set_current_language  # noqa: E402
from open_garden_planner.core.object_types import OBJECT_STYLES, ObjectType  # noqa: E402
from open_garden_planner.core.plan_timeline import plant_present  # noqa: E402
from open_garden_planner.core.project import ProjectManager  # noqa: E402
from open_garden_planner.models.harvest_log import HarvestRecord  # noqa: E402
from open_garden_planner.models.journal_note import JournalNote  # noqa: E402
from open_garden_planner.models.pest_log import PestLogRecord  # noqa: E402
from open_garden_planner.models.plant_data import species_key  # noqa: E402
from open_garden_planner.models.task import ManualTask  # noqa: E402
from open_garden_planner.services.task_generator import (  # noqa: E402
    build_plan_state,
    generate_actionable_for_surface,
    generate_for_date_window,
)
from open_garden_planner.services.task_status import effective_status  # noqa: E402
from open_garden_planner.ui.canvas.canvas_scene import CanvasScene  # noqa: E402
from open_garden_planner.ui.canvas.items.journal_pin_item import JournalPinItem  # noqa: E402
from open_garden_planner.ui.views.tasks_view import TasksView  # noqa: E402

YEARS = (2026, 2027, 2028)
SOURCES = ("calendar", "propagation", "succession")


def uid(n: int) -> str:
    return f"00000000-0000-4000-8000-{n:012d}"


def dump(path: Path, value: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8"
    )


def edge_case_plan() -> dict:
    """Everything the bundled examples do not contain but a real plan can."""
    species = {s["common_name"]: s for s in json.loads(
        (RES / "data" / "plant_species.json").read_text(encoding="utf-8"))["plants"]}

    def plant(n: int, name: str, x: float, y: float, bed: int | None = None,
              instance: dict | None = None, **extra: object) -> dict:
        record = {k: v for k, v in species[name].items() if k not in ("regions", "aliases")}
        record.update(extra)
        out = {
            "type": "circle", "item_id": uid(n), "center_x": x, "center_y": y, "radius": 20.0,
            "object_type": "PERENNIAL",
            "metadata": {"plant_species": record, "plant_instance": instance or {}},
            "fill_color": "#ff9acd32", "stroke_color": "#ff000000", "stroke_width": 1.0,
            "plant_species": name, "stack_order": n * 1024,
        }
        if bed is not None:
            out["parent_bed_id"] = uid(bed)
        return out

    style = {"fill_color": "#ff8b5a2b", "stroke_color": "#ff000000", "stroke_width": 2.0}
    return {
        "version": "1.4",
        "metadata": {"modified": "2026-10-26T00:00:00+00:00"},
        "canvas": {"width": 2000.0, "height": 1500.0},
        "layers": [
            {"id": uid(901), "name": "Sichtbar", "visible": True, "locked": False,
             "opacity": 1.0, "z_order": 1, "permaculture_layer": None},
            {"id": uid(902), "name": "Versteckt", "visible": False, "locked": False,
             "opacity": 1.0, "z_order": 0, "permaculture_layer": None},
        ],
        "objects": [
            {"type": "polygon", "item_id": uid(1), "points": [
                {"x": 100.0, "y": 100.0}, {"x": 400.0, "y": 120.0}, {"x": 360.0, "y": 300.0}],
             "object_type": "GARDEN_BED", "name": "Gedrehtes Dreieck", "rotation_angle": 25.0,
             "layer_id": uid(901), **style},
            {"type": "ellipse", "item_id": uid(2), "center_x": 700.0, "center_y": 300.0,
             "semi_x": 120.0, "semi_y": 60.0, "object_type": "POND_POOL", "name": "Teich",
             "rotation_angle": -40.0, "layer_id": uid(901), **style},
            {"type": "polyline", "item_id": uid(3), "points": [
                {"x": 900.0, "y": 100.0}, {"x": 1100.0, "y": 100.0}, {"x": 1100.0, "y": 260.0}],
             "object_type": "PATH", "name": "Weg", "rotation_angle": 15.0,
             "stroke_color": "#ff000000", "stroke_width": 60.0},
            {"type": "arc", "item_id": uid(4), "center_x": 1300.0, "center_y": 300.0,
             "radius": 100.0, "start_deg": 20.0, "span_deg": 200.0,
             "stroke_color": "#ff000000", "stroke_width": 4.0},
            {"type": "bezier", "item_id": uid(5),
             "anchors": [{"x": 1500.0, "y": 200.0}, {"x": 1700.0, "y": 300.0}],
             "handles_in": [{"x": 1500.0, "y": 200.0}, {"x": 1650.0, "y": 380.0}],
             "handles_out": [{"x": 1550.0, "y": 120.0}, {"x": 1700.0, "y": 300.0}],
             "stroke_color": "#ff000000", "stroke_width": 4.0},
            {"type": "rectangle", "item_id": uid(6), "x": 200.0, "y": 600.0, "width": 300.0,
             "height": 120.0, "object_type": "RAISED_BED", "name": "Verstecktes Beet",
             "rotation_angle": 30.0, "layer_id": uid(902), **style},
            {"type": "group", "item_id": uid(7), "name": "Beetgruppe", "x": 40.0, "y": -25.0,
             "rotation": 35.0, "transform_origin": {"x": 1000.0, "y": 800.0},
             "layer_id": uid(901), "children": [
                 {"type": "rectangle", "item_id": uid(8), "x": 900.0, "y": 700.0, "width": 240.0,
                  "height": 120.0, "object_type": "RAISED_BED", "name": "Gruppenbeet",
                  "rotation_angle": 10.0, "child_item_ids": [uid(20), uid(21)], **style},
                 plant(20, "Tomato", 960.0, 740.0, 8),
                 plant(21, "Garlic", 1060.0, 760.0, 8),
                 {"type": "group", "item_id": uid(9), "x": 12.0, "y": 8.0, "children": [
                     {"type": "circle", "item_id": uid(10), "center_x": 1200.0,
                      "center_y": 820.0, "radius": 45.0, "object_type": "CONTAINER_ROUND",
                      "name": "Topf in Gruppe", **style}]},
             ]},
            {"type": "text", "item_id": uid(11), "x": 100.0, "y": 1400.0,
             "content": "Ümläut & Zeile 1\nZeile 2 🍅", "font_family": "Arial",
             "font_size": 1.0, "bold": False, "italic": False, "text_color": "#ff333333"},
            # Entire species removed: its windows end the day before.
            plant(22, "Lettuce", 200.0, 200.0, 1,
                  {"planting_date": "2027-03-20", "removal_date": "2027-05-10"}),
            # One of two instances removed: the species keeps its windows.
            plant(23, "Carrot", 240.0, 200.0, 1, {"removal_date": "2027-05-10"}),
            plant(24, "Carrot", 280.0, 200.0, 1),
            # A record measured from the FIRST frost (#1249); an own source id as the key.
            plant(25, "Spinach", 320.0, 200.0, 1, {}, anchor="first_frost"),
            plant(26, "Basil", 330.0, 230.0, 1, {}, source_id="Eigene:42"),
            # Two instances of one species with different windows: the topmost one wins.
            plant(27, "Dill", 1500.0, 900.0),
            plant(28, "Dill", 1540.0, 900.0, None, {}, harvest_start=30, harvest_end=33),
        ],
        "location": {"name": "Schalttag", "latitude": 52.0, "longitude": 13.0,
                     "frost_dates": {"last_spring_frost": "02-29", "first_fall_frost": "11-05"}},
        "propagation_overrides": {
            "solanum lycopersicum": {
                "prick_out": {"start": "2027-01-28", "end": "2027-01-30"},
                "harden_off": {"start": "2027-03-20", "end": "2027-03-01"},
            }
        },
        "succession_plans": {uid(1): {"bed_id": uid(1), "year": 2027, "entries": [
            {"id": uid(31), "species_key": "spinacia oleracea", "common_name": "Spinat",
             "start_date": "2027-03-10", "end_date": "2027-05-10"},
            {"id": uid(32), "species_key": "lactuca sativa", "common_name": "Salat",
             "start_date": "2027-08-25", "end_date": ""}]}},
        "harvest_logs": {uid(24): {"target_id": uid(24), "records": [
            {"id": uid(41), "date": "2026-07-01", "quantity": 1.25, "unit": "kg",
             "journal_note_id": uid(51)},
            {"id": uid(42), "date": "2026-08-01", "quantity": 3, "unit": "bunch"}],
            "species_key": "daucus carota", "species_name": "Karotte"}},
        "garden_journal_notes": {uid(51): {
            "id": uid(51), "date": "2026-07-01", "text": "1,25 kg Karotte geerntet",
            "scene_x": 0.0, "scene_y": 0.0, "tags": ["harvest"]}},
    }


def roof_plan() -> dict:
    """Every kind of roof, straight and turned, and objects with colours of their own."""
    objects: list[dict] = []

    def add(kind: str, points: list[tuple[float, float]] | None = None, fill: str | None = None,
            turn: float = 0.0, size: tuple[float, float] = (400.0, 300.0), **metadata: object) -> dict:
        n = len(objects) + 1
        x, y = 200.0 + 900.0 * ((n - 1) % 6), 200.0 + 800.0 * ((n - 1) // 6)
        style = OBJECT_STYLES[ObjectType[kind]]
        out: dict = {
            "item_id": uid(n), "object_type": kind, "name": f"{kind} {n}", "metadata": metadata,
            "rotation_angle": turn, "stack_order": n * 1024,
            "fill_color": fill or style.fill_color.name(style.fill_color.NameFormat.HexArgb),
            "stroke_color": style.stroke_color.name(style.stroke_color.NameFormat.HexArgb),
            "stroke_width": 2.0,
        }
        if points is None:
            out |= {"type": "rectangle", "x": x, "y": y, "width": size[0], "height": size[1]}
        else:
            out |= {"type": "polygon", "points": [{"x": x + a, "y": y + b} for a, b in points]}
        objects.append(out)
        return out

    for turn in (0.0, 30.0, 180.0):
        add("TOOL_SHED", None, None, turn, roof_style="shed")
        add("GARAGE_SHED", None, None, turn, (300.0, 500.0), roof_style="shed", roof_pitch_deg=12.0)
        add("HOUSE", None, None, turn, (600.0, 500.0), roof_style="shed", roof_pitch_deg=8.0,
            roof_overhang_cm=60.0, object_height_cm=450.0)
    # As steep and as low as the panel allows: the eaves stay above the ground.
    add("TOOL_SHED", None, None, 0.0, (300.0, 200.0), roof_style="shed", roof_pitch_deg=60.0,
        roof_overhang_cm=150.0, object_height_cm=200.0)
    add("TOOL_SHED", None, None, 0.0, (200.0, 300.0))
    add("TOOL_SHED", None, None, 20.0, (400.0, 200.0), roof_overhang_cm=0.0)
    add("GARAGE_SHED", None, None, 20.0, (300.0, 600.0))
    add("GARAGE_SHED", None, "#ff3d6b8c", 0.0, roof_style="flat")
    add("GARAGE_SHED", None, None, 45.0, (600.0, 300.0), roof_style="hip", roof_pitch_deg=30.0)
    add("HOUSE", None, None, 0.0, (600.0, 500.0))
    add("HOUSE", None, None, 0.0, (600.0, 500.0), roof_style="gable", roof_pitch_deg=25.0)
    corner = [(0.0, 0.0), (600.0, 0.0), (600.0, 300.0), (300.0, 300.0), (300.0, 550.0), (0.0, 550.0)]
    add("HOUSE", corner, None, 0.0, roof_style="shed", roof_pitch_deg=15.0)
    add("HOUSE", corner, None, 0.0, roof_style="hip")
    wedge = [(0.0, 0.0), (600.0, 80.0), (560.0, 420.0), (60.0, 380.0)]
    add("HOUSE", wedge, "#ff44546a", 0.0, roof_style="hip", roof_pitch_deg=35.0)
    ridged = add("HOUSE", wedge, None, 0.0)
    ridged["metadata"]["ridge_item_id"] = uid(900)
    first = ridged["points"][0]
    objects.append({
        "type": "polyline", "item_id": uid(900), "object_type": "ROOF_RIDGE",
        "points": [{"x": first["x"] + 20.0, "y": first["y"] + 190.0},
                   {"x": first["x"] + 580.0, "y": first["y"] + 260.0}],
        "metadata": {"owner_polygon_id": ridged["item_id"]}, "stroke_color": "#ff644826",
        "stroke_width": 2.0, "stack_order": 900 * 1024})
    return {
        "version": "1.4", "metadata": {"modified": "2026-12-28T00:00:00+00:00"},
        "canvas": {"width": 5600.0, "height": 3600.0}, "layers": [], "objects": objects}


def roof_golden(scene: CanvasScene) -> dict:
    """What the desktop's 3D view builds: item_id → walls and roof in scene centimetres.

    ``walls``: the foot of each corner and how high the wall reaches there. ``roof``: the
    points of the roof's upper side, without the ridge tile, which the app leaves out.
    """
    from open_garden_planner.core.scene3d.builders import buildings
    from open_garden_planner.core.scene3d.builders.common import footprint_of
    from open_garden_planner.ui.view3d.snapshot import snapshot_records

    out: dict[str, dict] = {}
    for item_id, record in snapshot_records(scene, datetime.date(2027, 7, 15)).items():
        if record.kind not in ("HOUSE", "GARAGE_SHED", "TOOL_SHED") or not record.height_cm:
            continue
        base = buildings.HOUSE_ROOF if record.kind == "HOUSE" else buildings.SHED_ROOF
        built = buildings._roof(record, record.height_cm, base)
        assert built is not None and built.wall_top is not None, item_id
        turn = math.radians(record.transform.rotation_deg)

        def at(x: float, y: float, z: float, turn: float = turn, pose: object = record.transform) -> list:
            return [round(pose.east_cm + x * math.cos(turn) - y * math.sin(turn), 3),  # type: ignore[attr-defined]
                    round(pose.north_cm + x * math.sin(turn) + y * math.cos(turn), 3),  # type: ignore[attr-defined]
                    round(z, 3)]

        ring = footprint_of(record)
        heights = built.wall_top(np.asarray(ring, dtype=np.float64))
        top: dict[tuple[float, float], float] = {}
        for mesh in (built.roof, built.fill_cap):
            for x, y, z in mesh.positions.tolist() if mesh is not None else ():
                key = (round(x, 2), round(y, 2))
                top[key] = max(z, top.get(key, 0.0))

        def is_tile(x: float, y: float, runs: tuple = built.ridge_runs) -> bool:
            return any(
                abs((x - a[0]) * (b[1] - a[1]) - (y - a[1]) * (b[0] - a[0])) / math.dist(a, b) < 12.0
                for a, b in runs)

        out[str(item_id)] = {
            "height": record.height_cm,
            "walls": [at(x, y, float(z)) for (x, y), z in zip(ring, heights, strict=True)],
            "roof": [at(x, y, z) for (x, y), z in sorted(top.items()) if not is_tile(x, y)]}
    return dict(sorted(out.items()))


def facade_plan() -> dict:
    """Buildings with paths around them, for the walls their doors and windows go on."""
    objects: list[dict] = []

    def add(kind: str, size: tuple[float, float], turn: float = 0.0, height: float = 450.0,
            corners: list[tuple[float, float]] | None = None, **metadata: object) -> tuple[float, float]:
        n = len(objects) + 1
        x, y = 400.0 + 1600.0 * ((n - 1) % 4), 400.0 + 1600.0 * ((n - 1) // 4)
        out: dict = {
            "item_id": uid(n), "object_type": kind, "name": f"{kind} {n}", "rotation_angle": turn,
            "stack_order": n * 1024, "fill_color": "#ffb25a3e", "stroke_color": "#ff000000",
            "stroke_width": 2.0, "metadata": {"object_height_cm": height, **metadata}}
        if corners is None:
            out |= {"type": "rectangle", "x": x, "y": y, "width": size[0], "height": size[1]}
        else:
            out |= {"type": "polygon", "points": [{"x": x + a, "y": y + b} for a, b in corners]}
        objects.append(out)
        return x, y

    corner = [(0.0, 0.0), (900.0, 0.0), (900.0, 400.0), (400.0, 400.0), (400.0, 800.0), (0.0, 800.0)]
    add("HOUSE", (1000.0, 700.0), 0.0, 700.0, roof_style="gable")  # two storeys
    add("HOUSE", (1000.0, 700.0), 25.0, 600.0, roof_style="gable")
    add("HOUSE", (1000.0, 700.0), 200.0, 320.0)  # flat, so modern
    add("HOUSE", (0.0, 0.0), 0.0, 650.0, corner, roof_style="gable")
    add("HOUSE", (600.0, 600.0), 0.0, 550.0, roof_style="hip")
    add("HOUSE", (0.0, 0.0), 40.0, 620.0, corner)
    add("GARAGE_SHED", (350.0, 600.0), 0.0, 270.0)
    add("GARAGE_SHED", (600.0, 350.0), 15.0, 300.0, roof_style="flat")
    add("GARAGE_SHED", (300.0, 280.0), 0.0, 260.0)
    add("TOOL_SHED", (300.0, 200.0), 0.0, 260.0)
    add("TOOL_SHED", (200.0, 300.0), 90.0, 250.0, roof_style="shed")
    add("TOOL_SHED", (120.0, 100.0), 0.0, 200.0)  # too narrow for a door
    drive = {"fill_color": "#ff708090", "stroke_color": "#ff000000", "stroke_width": 2.0}
    path = {"stroke_color": "#ffc9c2ad", "stroke_width": 80.0, "path_fence_style": "GRAVEL_PATH"}
    lines = [[(1500.0, 200.0), (1500.0, 1700.0)], [(3400.0, 300.0), (3700.0, 1500.0), (5000.0, 1500.0)],
             [(900.0, 2800.0), (200.0, 2900.0)], [(200.0, 3500.0), (2000.0, 3300.0)]]
    for i, line in enumerate(lines):
        objects.append({
            "type": "polyline", "item_id": uid(100 + i), "object_type": "PATH", "stack_order": i,
            "points": [{"x": x, "y": y} for x, y in line], **path})
    objects.append({
        "type": "rectangle", "item_id": uid(110), "object_type": "DRIVEWAY", "x": 5700.0, "y": 2100.0,
        "width": 400.0, "height": 300.0, "stack_order": 9, **drive})
    return {
        "version": "1.4", "metadata": {"modified": "2026-12-31T00:00:00+00:00"},
        "canvas": {"width": 6800.0, "height": 5000.0}, "layers": [], "objects": objects}


def facade_golden(scene: CanvasScene) -> dict:
    """The openings of the desktop's 3D buildings: item_id → [kind, x, y, foot, width, height],
    x and y in the middle of the opening on the wall, in scene centimetres."""
    from open_garden_planner.core.scene3d.builders import buildings, facade
    from open_garden_planner.core.scene3d.builders.common import footprint_of
    from open_garden_planner.ui.view3d.snapshot import snapshot_records

    found: list[tuple] = []
    real = facade._door, facade._window

    def door(boxes: object, wall: object, centre: float, width: float, height: float, spec: object) -> None:
        found.append(("door", wall.point(centre, 0.0), 0.0, width, height))  # type: ignore[attr-defined]

    def window(boxes: object, wall: object, centre: float, sill: float, spec: object) -> None:
        found.append(("window", wall.point(centre, 0.0), sill, spec.window_w, spec.window_h))  # type: ignore[attr-defined]

    out: dict[str, list] = {}
    facade._door, facade._window = door, window
    try:
        for item_id, record in snapshot_records(scene, datetime.date(2027, 7, 15)).items():
            if record.kind not in ("HOUSE", "GARAGE_SHED", "TOOL_SHED") or not record.height_cm:
                continue
            base = buildings.HOUSE_ROOF if record.kind == "HOUSE" else buildings.SHED_ROOF
            built = buildings._roof(record, record.height_cm, base)
            assert built is not None and built.wall_top is not None, item_id
            found.clear()
            facade.facade_parts(
                record.kind, footprint_of(record), built.wall_top, buildings.door_wall_of(record),
                roof="flat" if buildings._is_flat_roof(record) else None)
            turn, pose = math.radians(record.transform.rotation_deg), record.transform
            out[str(item_id)] = sorted(
                [kind, round(pose.east_cm + x * math.cos(turn) - y * math.sin(turn), 1),
                 round(pose.north_cm + x * math.sin(turn) + y * math.cos(turn), 1), foot, width, round(height, 1)]
                for kind, (x, y), foot, width, height in found)
    finally:
        facade._door, facade._window = real
    return dict(sorted(out.items()))


def colors() -> dict:
    """The colours an object has until somebody gives it another one."""
    from open_garden_planner.core.object_types import PATH_FENCE_STYLES

    fills = {t.name: [style.fill_color.name()] for t, style in OBJECT_STYLES.items()}
    # Plans from before the roof tiles (scene3d/builders/buildings.py) still hold the former one.
    fills["HOUSE"].append("#d2b48c")
    return {
        "fill": fills,
        "line": {t.name: style.stroke_color.name() for t, style in OBJECT_STYLES.items()},
        "style": {t.name: style.stroke_color.name() for t, style in PATH_FENCE_STYLES.items()},
    }


def season_plan(frost: bool) -> dict:
    """Plants with bloom and harvest periods of their own (desktop ADR-093)."""
    species = {s["common_name"]: s for s in json.loads(
        (RES / "data" / "plant_species.json").read_text(encoding="utf-8"))["plants"]}
    objects: list[dict] = []

    def times(*pairs: str) -> list[dict]:
        return [{"start": pair[:5], "end": pair[6:]} for pair in pairs]

    def add(name: str, kind: str = "TREE", bed: int | None = None, record: dict | None = None,
            **instance: object) -> None:
        n = len(objects) + 1
        data = {k: v for k, v in species[name].items() if k not in ("regions", "aliases")}
        radius = {"TREE": 150.0, "SHRUB": 60.0}.get(kind, 15.0)
        style = OBJECT_STYLES[ObjectType[kind]]
        out = {
            "type": "circle", "item_id": uid(n), "center_x": 200.0 + 330.0 * ((n - 2) % 6),
            "center_y": 700.0 + 330.0 * ((n - 2) // 6), "radius": radius, "object_type": kind,
            "metadata": {"plant_species": data | (record or {}), "plant_instance": instance},
            "fill_color": style.fill_color.name(style.fill_color.NameFormat.HexArgb),
            "stroke_color": style.stroke_color.name(style.stroke_color.NameFormat.HexArgb),
            "stroke_width": 1.0,
            "plant_species": name, "stack_order": n * 1024}
        if bed is not None:
            out |= {"parent_bed_id": uid(bed), "center_x": 100.0 + 25.0 * n, "center_y": 160.0}
        objects.append(out)

    bed_style = OBJECT_STYLES[ObjectType.RAISED_BED]
    objects.append({
        "type": "rectangle", "item_id": uid(1), "x": 400.0, "y": 100.0, "width": 300.0,
        "height": 120.0, "object_type": "RAISED_BED", "name": "Beerenbeet",
        "fill_color": bed_style.fill_color.name(bed_style.fill_color.NameFormat.HexArgb),
        "stroke_color": bed_style.stroke_color.name(bed_style.stroke_color.NameFormat.HexArgb),
        "stroke_width": 2.0})
    # Two crops, one variety.
    add("Fig Tree", variety_cultivar="Brown Turkey", bloom_periods=times("04-10/05-05"),
        harvest_periods=times("08-20/10-15", "06-15/07-10"))
    # Two varieties: one speaks for itself, the other leaves it to its species.
    apple = {"bloom_periods": times("04-20/05-08"), "harvest_periods": times("09-15/10-10")}
    add("Apple Tree", record=apple, variety_cultivar="Boskoop", harvest_periods=times("10-01/10-25"))
    add("Apple Tree", record=apple, variety_cultivar="Elstar")
    add("Apple Tree", record=apple, variety_cultivar="Topaz", bloom_periods=None)
    # Too young to bear, though its species does.
    add("Cherry Tree", record={"harvest_periods": times("06-20/07-15")}, harvest_periods=[],
        bloom_periods=times("04-05/04-25"))
    # Over New Year.
    add("Lemon Tree", bloom_periods=times("11-15/01-20", "05-01/06-10"),
        harvest_periods=times("12-01/02-28"))
    # To and from a day that few years have.
    add("Walnut Tree", bloom_periods=times("02-10/02-29"), harvest_periods=times("02-29/03-20"))
    # Felled in the middle of its harvest; and one that never lives to see it.
    add("Plum Tree", harvest_periods=times("08-10/09-20"), removal_date="2027-08-25")
    add("Pear Tree", harvest_periods=times("09-05/09-30"), removal_date="2027-05-01")
    # What cannot be read counts as not stated: a day twice, a day that is none, a stray key.
    add("Peach Tree", record={"harvest_periods": times("07-20/08-20")},
        harvest_periods=times("07-01/07-31", "07-31/08-10"), bloom_periods=times("02-30/03-20"))
    add("Raspberry", "SHRUB", harvest_periods=[{"start": "06-20", "end": "08-10", "note": "?"}])
    add("Currant", "SHRUB", record={"harvest_periods": times("06-25/07-25")})
    add("Gooseberry", "SHRUB")
    # In a bed: the species counts its harvest from the frost, one plant has its own.
    add("Strawberry", "PERENNIAL", 1, harvest_periods=times("06-01/06-30", "08-15/09-15"),
        bloom_periods=times("04-25/05-31"))
    add("Strawberry", "PERENNIAL", 1)
    add("Strawberry", "PERENNIAL", 1, removal_date="2027-06-10", harvest_periods=times("06-01/06-30"))
    # Only the plant with a period of its own stays: the other harvest ends with the other plant.
    add("Rhubarb", "PERENNIAL", 1, removal_date="2027-05-20")
    add("Rhubarb", "PERENNIAL", 1, harvest_periods=times("04-15/06-24"))
    add("Tomato", "PERENNIAL", 1)
    plan = {
        "version": "1.4", "metadata": {"modified": "2026-12-28T00:00:00+00:00"},
        "canvas": {"width": 2200.0, "height": 1700.0}, "layers": [], "objects": objects}
    if frost:
        plan["location"] = {
            "name": "Obstgarten", "latitude": 52.0, "longitude": 13.0,
            "frost_dates": {"last_spring_frost": "04-28", "first_fall_frost": "10-20"}}
    return plan


def season_golden(scene: CanvasScene, manager: ProjectManager) -> list:
    """The bloom and harvest bars of the calendar's chart, by row (planting_calendar_view)."""
    from open_garden_planner.core.season_windows import windows_between
    from open_garden_planner.services.task_generator import clip_to_removal, season_rows

    state = build_plan_state(scene, manager, today=datetime.date(2027, 6, 1), actionable_only=False)
    first, last = datetime.date(2026, 1, 1), datetime.date(2028, 12, 31)
    out = []
    for row in season_rows(state.plant_rows):
        bars = []
        for kind, periods in (("bloom", row.bloom_periods), ("harvest", row.harvest_periods)):
            for _, start, end in windows_between(periods or (), first, last):
                days = clip_to_removal(start, end, row.removal_date)
                if days and days[1] >= first:
                    bars.append([kind, days[0].isoformat(), days[1].isoformat()])
        out.append([row.species_key, list(row.varieties), sorted(bars)])
    return sorted(out)


def collect_plans() -> dict[str, Path]:
    shutil.rmtree(PLANS, ignore_errors=True)
    PLANS.mkdir(parents=True)
    examples = RES / "examples"
    out: dict[str, Path] = {}
    for source in sorted(examples.glob("*.ogp")):
        out[source.stem] = Path(shutil.copyfile(source, PLANS / source.name))
    for stem in ("allotment", "family-garden", "raised-bed"):
        out[f"{stem}.de"] = Path(
            shutil.copyfile(examples / "de" / f"{stem}.ogp", PLANS / f"{stem}.de.ogp"))
    edge = PLANS / "edge-cases.ogp"
    edge.write_bytes(json.dumps(edge_case_plan(), indent=2).encode("utf-8"))
    out["edge-cases"] = edge
    roofs = PLANS / "roofs.ogp"
    roofs.write_bytes(json.dumps(roof_plan(), indent=2).encode("utf-8"))
    out["roofs"] = roofs
    out["facades"] = PLANS / "facades.ogp"
    out["facades"].write_bytes(json.dumps(facade_plan(), indent=2).encode("utf-8"))
    for stem, frost in (("seasons", True), ("seasons-no-frost", False)):
        out[stem] = PLANS / f"{stem}.ogp"
        out[stem].write_bytes(json.dumps(season_plan(frost), indent=2).encode("utf-8"))
    return out


def load(path: Path) -> tuple[CanvasScene, ProjectManager]:
    scene, manager = CanvasScene(), ProjectManager()
    manager.load(scene, path)
    assert manager.last_load_skipped_items_count == 0, path
    return scene, manager


def calendar_golden(scene: CanvasScene, manager: ProjectManager) -> dict:
    out: dict[str, list] = {}
    for year in YEARS:
        state = build_plan_state(
            scene, manager, today=datetime.date(year, 6, 1), actionable_only=False,
            include_propagation=True)
        rows = [
            [t.source, t.task_type, t.species_key, t.start_date.isoformat(),
             t.end_date.isoformat(), t.bed_id, t.task_id]
            for t in generate_for_date_window(
                replace(state, manual_tasks=()), datetime.date(year, 1, 1),
                datetime.date(year, 12, 31))
            if t.source in SOURCES
        ]
        out[str(year)] = sorted(rows, key=lambda r: json.dumps(r))
    return out


def geometry_golden(scene: QGraphicsScene) -> dict:
    """item_id → its outline in SCENE centimetres (Y up), as Qt paints it."""
    from open_garden_planner.ui.canvas.items import (
        CircleItem,
        EllipseItem,
        PolygonItem,
        PolylineItem,
        RectangleItem,
    )

    def xy(item: object, points: list) -> list:
        mapped = [item.mapToScene(p) for p in points]  # type: ignore[attr-defined]
        return [[round(p.x(), 4), round(p.y(), 4)] for p in mapped]

    out: dict[str, dict] = {}
    for item in scene.items():
        if isinstance(item, EllipseItem):
            r = item.rect()
            c = r.center()
            out[str(item.item_id)] = {"kind": "ellipse", "points": xy(item, [
                c, type(c)(r.right(), c.y()), type(c)(c.x(), r.bottom())])}
        elif isinstance(item, CircleItem):
            out[str(item.item_id)] = {
                "kind": "circle", "points": xy(item, [item.center]), "radius": item.radius}
        elif isinstance(item, RectangleItem):
            r = item.rect()
            out[str(item.item_id)] = {"kind": "polygon", "points": xy(item, [
                r.topLeft(), r.topRight(), r.bottomRight(), r.bottomLeft()])}
        elif isinstance(item, PolylineItem):
            out[str(item.item_id)] = {"kind": "polyline", "points": xy(item, list(item.points))}
        elif isinstance(item, PolygonItem):
            poly = item.polygon()
            out[str(item.item_id)] = {
                "kind": "polygon", "points": xy(item, [poly.at(i) for i in range(poly.count())])}
    return dict(sorted(out.items()))


#: Example plan → days the desktop's hours-of-sun map is compared on. Its crowns are as dense in
#: winter as in summer, the app's are not: the tests take the leaves for granted. "edge-cases" is left
#: out, as a plan loaded here does not hide its hidden layer.
SUN_DAYS = {
    "allotment": ("06-15",), "cottage-garden": ("09-15",),
    "family-garden": ("07-15", "12-15"), "japanese-garden": ("03-15",),
    "mediterranean-courtyard": ("08-15",), "modern-garden": ("05-15",), "raised-bed": ("06-15",),
    "roof-terrace": ("06-15", "12-15"), "roofs": ("06-15", "12-15"), "terraced-house-garden": ("04-15",),
}
SUN_STEP = 7  # cells of ten centimetres between two that are compared


def sun_golden(scene: CanvasScene, manager: ProjectManager, days: tuple[str, ...]) -> dict:
    """day → tenths of an hour of sun in every 7th cell, and for every plant at its own soil."""
    from open_garden_planner.core.shade_aggregation import HeatmapGrid, compute_sun_exposure
    from open_garden_planner.core.sim_clock import SimClock
    from open_garden_planner.ui.canvas.sun_exposure_snapshot import collect_exposure_snapshot
    from open_garden_planner.ui.canvas.sun_heatmap import (
        count_rasterize_polygons_qimage,
        rasterize_polygons_qimage,
    )

    place = manager.location or {"latitude": 50.0, "longitude": 10.0}
    clock = SimClock()
    out = {}
    for month_day in days:
        day = datetime.date.fromisoformat(f"2027-{month_day}")
        clock.set_date(day)
        scene.bind_plan_clock(clock)  # hides what is not in the ground that day
        snap = collect_exposure_snapshot(scene, place, day, manager.north_angle_deg)
        grid = HeatmapGrid.for_rect(*snap.bounds)
        found = compute_sun_exposure(
            snap.casters, snap.receivers, place["latitude"], place["longitude"], day, grid,
            rasterize_polygons_qimage, count_rasterize=count_rasterize_polygons_qimage,
            north_angle_deg=manager.north_angle_deg)
        trees = {c.item_id for c in snap.casters if c.is_tree}
        out[day.isoformat()] = {
            "grid": [grid.cols, grid.rows],
            "hours": np.rint(found.minutes[3::SUN_STEP, 3::SUN_STEP] / 6).astype(int).tolist(),
            "plants": {i: round(m / 6) for i, m in found.receiver_minutes if i not in trees},
        }
    return {"place": [place["latitude"], place["longitude"]], "days": out}


def presence_golden(scene: CanvasScene) -> dict:
    """First of month → plants the desktop's plan date hides."""
    plants = [i for i in scene.items() if (getattr(i, "metadata", None) or {}).get("plant_species")]
    return {
        f"2027-{month:02d}-01": sorted(
            str(i.item_id) for i in plants
            if not plant_present(i.metadata, datetime.date(2027, month, 1)))
        for month in range(1, 13)
    }


def species_of(scene: CanvasScene, target_id: str) -> tuple[str, str]:
    """``ui/operations/records.harvest_species_for_target`` without a main window."""
    for item in scene.items():
        if str(getattr(item, "item_id", "")) == target_id:
            species = (item.metadata or {}).get("plant_species", {}) or {}
            name = species.get("common_name") or species.get("scientific_name") or item.name
            return (species_key(species) if species else ""), name
    raise KeyError(target_id)


def harvest_golden(path: Path, lang: str, target_id: str) -> dict:
    """Add, edit and delete one entry with the desktop's commands."""
    scene, manager = load(path)
    key, name = species_of(scene, target_id)
    record = HarvestRecord(
        id=uid(700), date="2026-12-20", quantity=2.5, unit="kg", quality="süß & reif",
        notes="Zeile 1\nZeile 2")
    add = AddHarvestRecordCommand(manager, target_id, record, species_key=key, species_name=name)
    note_id = record.journal_note_id
    add.execute()

    def snapshot() -> dict:
        return copy.deepcopy({
            "harvest_logs": manager.harvest_logs,
            "garden_journal_notes": manager.garden_journal_notes})

    out = {"lang": lang, "target": target_id, "species_key": key, "species_name": name,
           "record": record.to_dict(), "note_id": note_id, "after_add": snapshot()}
    edited = HarvestRecord(
        id=uid(700), date="2026-12-21", quantity=1234.0, unit="bunch",
        journal_note_id=note_id)
    EditHarvestRecordCommand(manager, target_id, edited).execute()
    out["after_edit"] = snapshot()
    DeleteHarvestRecordCommand(manager, target_id, uid(700)).execute()
    out["after_delete"] = snapshot()
    return out


def field_golden(path: Path, target_id: str) -> dict:
    """Add, edit and delete a pest record and a journal note with the desktop's commands."""
    scene, manager = load(path)

    def snapshot() -> dict:
        data = manager._build_project_data(scene).to_dict()
        return copy.deepcopy({
            "pest_disease_logs": data.get("pest_disease_logs"),
            "garden_journal_notes": data.get("garden_journal_notes"),
            "pins": [o for o in data["objects"] if o["type"] == "journal_pin"]})

    out = {"target": target_id}
    first = PestLogRecord(
        id=uid(720), date="2026-07-01", entry_type="disease", name="Mehltau", severity="medium",
        treatment="Milch 1:9", notes="Zeile 1\nZeile 2", photo_path="pest_photos/ab_1.jpg")
    AddPestLogCommand(manager, target_id, first).execute()
    out["trouble_add"] = snapshot()
    second = PestLogRecord(id=uid(720), date="2026-07-09", name="", severity="high", resolved=True)
    EditPestLogCommand(manager, target_id, second).execute()
    out["trouble_edit"] = snapshot()
    DeletePestLogCommand(manager, target_id, uid(720)).execute()
    out["trouble_delete"] = snapshot()

    note = JournalNote(
        id=uid(730), date="2026-07-02", text="Erste Hummeln\nam Salbei", scene_x=120.5, scene_y=80.0,
        photo_path="journal_photos/cd_1.jpg")
    pin = JournalPinItem(120.5, 80.0, note_id=note.id)
    pin._item_id = uuid.UUID(uid(731))
    pin.layer_id = scene.layers[0].id
    AddJournalNoteCommand(manager, scene, pin, note).execute()
    out["note_add"] = snapshot()
    EditJournalNoteCommand(manager, JournalNote(
        id=uid(730), date="2026-07-03", text="Hummeln", scene_x=120.5, scene_y=80.0)).execute()
    out["note_edit"] = snapshot()
    DeleteJournalNoteCommand(manager, scene, pin).execute()
    out["note_delete"] = snapshot()
    return out


def task_golden(path: Path, bed_id: str | None) -> dict:
    """The gardener's own tasks and what is done, written with the desktop's commands."""
    scene, manager = load(path)
    out: dict = {"bed": bed_id}

    def step(name: str, command: object) -> None:
        command.execute()
        data = manager._build_project_data(scene).to_dict()
        out[name] = copy.deepcopy(
            {key: data.get(key) for key in ("manual_tasks", "task_states", "task_completions")})

    own, sow = uid(740), "daucus carota:direct_sow:2027"
    step("add", AddManualTaskCommand(manager, ManualTask(
        id=own, date="2027-07-12", title="Netz über die Möhren", notes="Zeile 1\nZeile 2",
        bed_id=bed_id)))
    step("edit", EditManualTaskCommand(manager, ManualTask(id=own, title="Netz")))
    step("done", SetTaskStatusCommand(manager, own, "done", done_date="2027-07-13"))
    step("done_too", SetTaskStatusCommand(manager, sow, "done", done_date="2027-07-14"))
    step("reopen", SetTaskStatusCommand(manager, own, "open"))
    step("snooze", SetTaskStatusCommand(manager, sow, "open", snooze_until="2027-08-01"))
    step("done_again", SetTaskStatusCommand(manager, sow, "done", done_date="2027-07-15"))
    step("reopen_too", SetTaskStatusCommand(manager, sow, "open"))
    step("delete", DeleteManualTaskCommand(manager, own))
    return out


def old_ticks_golden(path: Path) -> dict:
    """An old plan knows only a list of what is done; the desktop reads it as states."""
    plan = json.loads(path.read_text(encoding="utf-8"))
    plan["task_completions"] = ["a:harvest:2025", "b:harvest:2026"]
    plan["task_states"] = {"b:harvest:2026": {"status": "open", "snooze_until": "2026-09-01"}}
    copied = Path(os.environ.get("TMPDIR", "/tmp")) / f"{uuid.uuid4()}.ogp"
    copied.write_text(json.dumps(plan), encoding="utf-8")
    try:
        _, manager = load(copied)
    finally:
        copied.unlink()
    return {key: plan[key] for key in ("task_completions", "task_states")} | {
        "read": manager.task_states}


def status_golden() -> list:
    today = datetime.date(2027, 7, 10)
    states = [
        None, {}, {"status": "open"}, {"status": "done"}, {"status": "dismissed"},
        {"status": "done", "done_date": "2027-07-03"}, {"status": "done", "done_date": "2027-07-02"},
        {"status": "done", "done_date": "bald"},
        {"status": "open", "snooze_until": "2027-07-10"},
        {"status": "open", "snooze_until": "2027-07-11"},
        {"status": "done", "done_date": "2027-07-10", "snooze_until": "2027-07-11"},
    ]
    return [[state, today.isoformat(), effective_status(state, today)] for state in states]


def overdue_golden(scene: CanvasScene, manager: ProjectManager) -> dict:
    """What the Tasks tab calls overdue, on every ninth day of a year."""
    out = {}
    for n in range(0, 365, 9):
        day = datetime.date(2027, 1, 1) + datetime.timedelta(days=n)
        tasks = generate_actionable_for_surface(
            build_plan_state(scene, manager, today=day, include_propagation=True))
        ids = [t.task_id for t in tasks
               if t.source in SOURCES and TasksView._bucket(t, day) == "overdue"]
        if ids:
            out[day.isoformat()] = sorted(ids)
    return out


def names() -> dict:
    """German plant and object-type names, taken from the desktop's own catalogue."""
    german: dict[tuple[str, str], str] = {}
    tree = ET.parse(RES / "translations" / "open_garden_planner_de.ts").getroot()
    for context in tree.iter("context"):
        for message in context.iter("message"):
            german[(context.findtext("name") or "", (message.findtext("source") or "").lower())] = (
                message.findtext("translation") or "")
    plants = json.loads((RES / "data" / "plant_species.json").read_text(encoding="utf-8"))["plants"]
    return {
        "plants": {
            p["scientific_name"].lower(): [
                p["common_name"], german[("GalleryData", p["common_name"].lower())]]
            for p in plants},
        "types": {
            t.name: [OBJECT_STYLES[t].display_name,
                     german.get(("ObjectType", OBJECT_STYLES[t].display_name.lower()))
                     or OBJECT_STYLES[t].display_name]
            for t in ObjectType if t in OBJECT_STYLES},
    }


def main() -> None:
    for old in GOLDEN.glob("*.json"):
        if old.name != "looks.json":  # that one is written by plant_looks.py
            old.unlink()
    plans = collect_plans()
    calendar, geometry, roofs, facades, overdue = {}, {}, {}, {}, {}
    for stem, path in plans.items():
        scene, manager = load(path)
        calendar[stem] = calendar_golden(scene, manager)
        geometry[stem] = geometry_golden(scene)
        roofs[stem] = roof_golden(scene)
        facades[stem] = facade_golden(scene)
        overdue[stem] = overdue_golden(scene, manager)
        if stem == "edge-cases":
            dump(GOLDEN / "presence.json", {stem: presence_golden(scene)})
        if stem == "seasons":
            dump(GOLDEN / "seasons.json", season_golden(scene, manager))
    dump(GOLDEN / "calendar.json", calendar)
    dump(GOLDEN / "geometry.json", geometry)
    dump(GOLDEN / "roofs.json", {stem: found for stem, found in roofs.items() if found})
    dump(GOLDEN / "facades.json", {stem: found for stem, found in facades.items() if found})
    dump(GOLDEN / "sun.json", {stem: sun_golden(*load(plans[stem]), days) for stem, days in SUN_DAYS.items()})

    first_logged = next(iter(json.loads(
        plans["raised-bed.de"].read_text(encoding="utf-8"))["harvest_logs"]))
    cases = [("edge-cases", "en", uid(27)), ("family-garden", "en", None)]
    german_cases = [("raised-bed.de", "de", first_logged), ("edge-cases", "de", uid(8))]
    harvest = []

    def tree_of(path: Path) -> str:
        plan = json.loads(path.read_text(encoding="utf-8"))
        return next(o["item_id"] for o in plan["objects"] if o.get("object_type") == "TREE")

    set_current_language("en")
    for stem, lang, target in cases:
        harvest.append({"plan": stem, **harvest_golden(plans[stem], lang, target or tree_of(plans[stem]))})
    translator = QTranslator()
    assert translator.load(str(RES / "translations" / "open_garden_planner_de.qm"))
    APP.installTranslator(translator)
    set_current_language("de")
    for stem, lang, target in german_cases:
        harvest.append({"plan": stem, **harvest_golden(plans[stem], lang, target)})
    dump(GOLDEN / "harvest.json", harvest)
    dump(GOLDEN / "records.json", [
        {"plan": stem, **field_golden(plans[stem], target)}
        for stem, target in (("raised-bed.de", first_logged), ("edge-cases", uid(8)))])
    dump(GOLDEN / "tasks.json", {
        "plans": [{"plan": stem, **task_golden(plans[stem], bed)}
                  for stem, bed in (("balcony", None), ("edge-cases", uid(8)))],
        "old": old_ticks_golden(plans["edge-cases"]), "status": status_golden(), "overdue": overdue})
    dump(ROOT / "src" / "data" / "names.json", names())
    dump(ROOT / "src" / "data" / "colors.json", colors())


if __name__ == "__main__":
    main()
