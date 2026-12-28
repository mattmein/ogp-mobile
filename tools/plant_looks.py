"""Write what the 3D view needs to know about plants from the REAL desktop code.

    python tools/plant_looks.py <desktop checkout>

The desktop must know the bloom and harvest periods of a plant (its ADR-093).
It writes ``src/data/looks.json`` (which plant has which form and colours, and the
default heights) and ``tests/fixtures/golden/looks.json`` (the desktop's own answers for
the example plans and for many names, which the tests compare against). It needs numpy and
mapbox-earcut, but no Qt.
"""

from __future__ import annotations

import datetime
import json
import sys
from pathlib import Path

DESKTOP = Path(sys.argv[1]).resolve()
sys.path.insert(0, str(DESKTOP / "src"))
ROOT = Path(__file__).resolve().parent.parent
PLANS = ROOT / "tests" / "fixtures" / "plans"

from open_garden_planner.core.object_height import (  # noqa: E402
    DEFAULT_HEIGHTS_CM,
    resolve_height,
    standing_base_cm,
)
from open_garden_planner.core.phenology import _evaluate_cached  # noqa: E402
from open_garden_planner.core.plant_art import recipes, resolve, traits3d  # noqa: E402
from open_garden_planner.core.plant_height_estimate import estimated_height_cm  # noqa: E402
from open_garden_planner.models.season_periods import effective_periods  # noqa: E402

#: Ours: where one desktop archetype covers plants that a few triangles must tell apart.
FORMS = {
    "corn": "maize", "leek": "leek", "tomato": "staked", "bamboo": "bamboo", "cattail": "cattail",
    "zucchini": "gourd", "pumpkin": "gourd", "squash": "gourd",
    "raspberry": "cane", "blackberry": "cane",
    "succulent": "agave", "water_lily": "pads", "tulip": "cup", "crocus": "cup",
}
KINDS = ("TREE", "SHRUB", "PERENNIAL")
#: The days the tests ask the season for: the view shows the 15th of its month.
DAYS = tuple(datetime.date(2027, month, 15) for month in (1, 3, 4, 5, 7, 9, 10, 11))


def dump(path: Path, value: object, indent: int | None = None) -> None:
    path.write_text(
        json.dumps(value, ensure_ascii=False, separators=(",", ":") if indent is None else None,
                   indent=indent) + "\n", encoding="utf-8")


def look(stem: str, recipe: dict, traits: traits3d.Traits3D) -> dict:
    """One plant's form, colours and months; keys that say nothing are left out."""
    out: dict = {
        "form": FORMS.get(stem, traits.archetype),
        "shape": traits.crown.shape,
        "trunk": traits.crown.trunk_share,
        "leaf": traits.palette,
        "bark": traits.branching.bark_color,
        "narrow": traits.leaf.narrow,
        "frilly": bool(recipe.get("frilly")),
        "bloom": list(traits.bloom_months),
        "hardy": traits.frost_hardy_bloom,
        "onWood": traits.flowers_on_wood,
        "early": traits.bloom_leaf_density if traits.bloom_leaf_density < 1 else None,
        "fruiting": list(traits.fruit_months),
        "weeks": list(traits.harvest_weeks) if traits.harvest_weeks else None,
        "leaves": list(traits.leaf_months),
        "rib": recipe.get("rib_color"),
        "profile": traits.rosette.profile if traits.rosette else None,
    }
    if traits.deciduous:
        out["autumn"] = traits.autumn_palette
    if "flowers" in recipe or traits.blossom_spec:
        flowers = recipe.get("flowers", {})
        color, light, eye = recipes.FLOWERS[flowers.get("spec") or traits.blossom_spec]
        out["flower"] = {"kind": "star", "color": color, "light": light, "eye": eye,
                         "petals": min(flowers.get("petals", 5), 12), "n": flowers.get("n", 9),
                         "double": bool(flowers.get("double"))}
    for kind in ("clusters", "puffs", "umbels"):  # a hydrangea, a lavender, a dill
        if kind in recipe:
            part = recipe[kind]
            out["flower"] = {"kind": kind[:-1], "color": part.get("dark") or part["col"],
                             "light": part["light"], "n": part["n"]}
    if "fruit" in recipe:
        fruit = recipe["fruit"]
        out["fruit"] = {"kind": fruit["kind"], "color": recipes.FRUITS[fruit["kind"]][1],
                        "n": fruit["n"], "small": bool(fruit.get("scatter"))}
    if "pods" in recipe:
        out["pods"] = {"color": recipe["pods"]["light"], "n": recipe["pods"]["n"]}
    if "bulb" in recipe:
        out["bulb"] = recipe["bulb"]["triad"][1]
    if "head" in recipe:
        out["head"] = recipe["head"][1]
    return {key: value for key, value in out.items() if value not in (None, False, [])}


def walk(objects: list[dict]):
    for raw in objects:
        yield raw
        yield from walk(raw.get("children") or [])


looks = {
    "names": list(resolve.SPECIES_SPRITES.items()),
    "exact": resolve.EXACT_SPECIES_ALIASES,
    "aliases": resolve.EXACT_CATEGORY_ALIASES,
    "categories": resolve.CATEGORY_SPRITES,
    "defaults": resolve.DEFAULT_CATEGORY,
    "palettes": {name: [p["b1"], p["t0"], p["t1"]] for name, p in recipes.PALETTES.items()},
    "species": {stem: look(stem, recipes.SPECIES[stem], traits)
                for stem, traits in traits3d.SPECIES_TRAITS.items()},
    "groups": {stem: look(stem, recipes.CATEGORIES[stem], traits)
               for stem, traits in traits3d.CATEGORY_TRAITS.items()},
    "heights": DEFAULT_HEIGHTS_CM,
    "estimates": {name: estimated_height_cm(None, name) for name in resolve.CATEGORY_SPRITES},
    "estimatesByType": {kind: estimated_height_cm(kind.lower(), None) for kind in KINDS},
}
dump(ROOT / "src" / "data" / "looks.json", looks)


def sprite(kind: str, species: str, category: str | None) -> str:
    found = resolve.resolve_recipe(kind, species, category)
    return f"{found[0].group}/{found[0].name}" if found else ""


def seasons(name: str, metadata: dict, location: dict) -> list[list[float]]:
    """Leaves, autumn colour, bloom and ripeness (each 0..1) on DAYS, as the 3D view has them."""
    group, stem = name.split("/")
    record = metadata.get("plant_species") or {}
    bloom, harvest = (effective_periods(metadata, kind).periods for kind in ("bloom", "harvest"))
    frost = location.get("frost_dates") or {}
    weeks = (record.get("harvest_start"), record.get("harvest_end"))
    states = [_evaluate_cached(
        resolve.SpriteRef(group, stem), day, location.get("latitude", 52.0), None, 0.0,
        (frost.get("last_spring_frost"), frost.get("first_fall_frost")),
        weeks if None not in weeks else None, "", record.get("anchor") or "last_frost",
        bloom, harvest) for day in DAYS]
    return [[round(v, 2) for v in (s.leaf_density, s.autumn_color, s.bloom, s.ripeness)]
            for s in states]


database = json.loads((DESKTOP / "src/open_garden_planner/resources/data/plant_species.json")
                      .read_text(encoding="utf-8"))["plants"]
names = sorted({name for s in database for name in (s["common_name"], s["scientific_name"])}
               | {"Lemon Balm", "peach_tree", "  ", "Broad-Bean", "Lavender Rose", "Solanum",
                  "Winter Squash", "Water Aloe", "aloe", "Pencil Cactus", "Unkraut", "Prunus"})
golden: dict = {
    "sprites": [[kind, name, category, sprite(kind, name, category)]
                for name in names
                for kind, category in (("TREE", None), ("SHRUB", "COMPACT_SHRUB"),
                                       ("PERENNIAL", "HERB"))],
    "days": [day.isoformat() for day in DAYS],
    "seasons": {},
    "plans": {},
}
for path in sorted(PLANS.glob("*.ogp")):
    data = json.loads(path.read_text(encoding="utf-8"))
    flat = [raw for raw in walk(data["objects"]) if raw.get("item_id")]
    by_id = {raw["item_id"]: raw for raw in flat}
    parent = {raw["item_id"]: raw["parent_bed_id"] for raw in flat if raw.get("parent_bed_id")}
    rows = {}
    for raw in flat:
        kind, metadata = raw.get("object_type"), raw.get("metadata") or {}
        heights = [resolve_height(kind, metadata, datetime.date(year, month, 15))[0]
                   for year, month in ((2027, 5), (2030, 9))]
        bed = by_id.get(parent.get(raw["item_id"], ""))
        base = standing_base_cm(bed["object_type"], bed.get("metadata")) if bed else 0.0
        found = (sprite(kind, str(raw.get("plant_species") or ""), raw.get("plant_category"))
                 if kind in KINDS else "")
        rows[raw["item_id"]] = [found, *heights, base]
        if found:  # one of each kind is enough
            species = metadata.get("plant_species") or {}
            key = f"{path.stem} {found} {species.get('common_name')}"
            if path.stem.startswith("seasons"):  # each with periods of its own
                key += f" {raw['item_id']}"
            if key not in golden["seasons"]:
                golden["seasons"][key] = [
                    raw["item_id"], seasons(found, metadata, data.get("location") or {})]
    golden["plans"][path.stem] = rows
dump(ROOT / "tests" / "fixtures" / "golden" / "looks.json", golden)
print(len(looks["species"]), "species,", len(golden["sprites"]), "names,", len(golden["plans"]), "plans")
