"""Summarize the NYC Parks street tree census by 2010 Queens NTA."""
import argparse
import csv
import json
from collections import Counter, defaultdict
from pathlib import Path

MIN_TREES = 30
SPECIAL_AREAS = {"QN98", "QN99"}  # Airport; aggregated parks/cemeteries, etc.

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("census", type=Path)
    parser.add_argument("boundary", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()

    boundary = json.loads(args.boundary.read_text(encoding="utf-8-sig"))
    features = sorted(boundary["features"], key=lambda item: item["properties"]["NTACode"])
    codes = {item["properties"]["NTACode"] for item in features}
    assert len(codes) == len(features) and all(code.startswith("QN") for code in codes)
    assert all(item["geometry"]["type"] in {"Polygon", "MultiPolygon"} for item in features)
    species_by_area = defaultdict(Counter)
    names_by_species = defaultdict(Counter)
    route_points = defaultdict(lambda: defaultdict(list))
    living_by_area = Counter()
    exclusions = Counter()
    identifiers = set()
    first_date, last_date = "9999", ""
    with args.census.open(encoding="utf-8-sig", newline="") as source:
        for row in csv.DictReader(source):
            tree_id = row["tree_id"]
            assert tree_id not in identifiers, f"Duplicate tree ID {tree_id}"
            identifiers.add(tree_id)
            day = row["created_at"][:10]
            if day:
                first_date, last_date = min(first_date, day), max(last_date, day)
            code, latin = row["nta"], row["spc_latin"].strip()
            if row["status"] != "Alive":
                exclusions["not_alive"] += 1
            elif code not in codes:
                exclusions["unmatched_nta"] += 1
            elif code in SPECIAL_AREAS:
                exclusions["special_area"] += 1
            else:
                living_by_area[code] += 1
                if latin:
                    species_by_area[code][latin] += 1
                    try:
                        longitude = float(row["longitude"])
                        latitude = float(row["latitude"])
                    except (TypeError, ValueError):
                        pass
                    else:
                        if -74 < longitude < -73.6 and 40.45 < latitude < 40.9:
                            route_points[latin][code].append([round(longitude, 6), round(latitude, 6)])
                    common = row["spc_common"].strip()
                    if common:
                        names_by_species[latin][common] += 1
                else:
                    exclusions["missing_species"] += 1

    common_names = {
        latin: sorted(names, key=lambda name: (-names[name], name))[0]
        for latin, names in names_by_species.items()
    }
    route_species = sorted(
        ({"latin": latin, "name": common_names.get(latin, latin)} for latin in route_points),
        key=lambda species: (species["name"].casefold(), species["latin"]),
    )
    route_trees = {
        latin: {code: {"count": species_by_area[code][latin], "points": points}
                for code, points in sorted(by_area.items())}
        for latin, by_area in sorted(route_points.items())
    }
    census_total = 0
    areas = []
    for feature in features:
        code = feature["properties"]["NTACode"]
        counts = species_by_area[code]
        total = sum(counts.values())
        census_total += total
        ordered = sorted(counts.items(), key=lambda pair: (-pair[1], pair[0]))
        top = [{"latin": latin, "name": common_names.get(latin, latin), "count": count}
               for latin, count in ordered[:5]]
        status = "special" if code in SPECIAL_AREAS else "low" if total < MIN_TREES else "ok"
        feature["properties"] = {
            "code": code,
            "name": feature["properties"]["NTAName"],
            "status": status,
            "share": top[0]["count"] / total * 100 if status == "ok" else -1,
        }
        areas.append({
            **feature["properties"], "trees": total, "alive": living_by_area[code],
            "species": len(counts), "top": top,
        })
    assert census_total + sum(exclusions.values()) == len(identifiers)
    assert any(area["status"] == "ok" for area in areas)
    summary = {
        "rawRecords": len(identifiers), "includedTrees": census_total,
        "minTrees": MIN_TREES, "firstDate": first_date, "lastDate": last_date,
        "exclusions": exclusions, "areas": areas, "routeSpecies": route_species,
    }
    args.output.mkdir(parents=True, exist_ok=True)
    for filename, payload in [
        ("queens.geojson", boundary), ("summary.json", summary), ("route-trees.json", route_trees),
    ]:
        (args.output / filename).write_text(
            json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
        )
    print(json.dumps({key: value for key, value in summary.items() if key not in {"areas", "routeSpecies"}}))
    print(f"Boundaries: {len(areas)}. Eligible neighborhoods: "
          f"{sum(area['status'] == 'ok' for area in areas)}.")

if __name__ == "__main__":
    main()
