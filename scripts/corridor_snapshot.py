"""Apply only the corridor snapshot to a freshly loaded network for geometry QA."""


def corridor_routes(data, network):
    for route in network['routes']:
        bands = data['busBands'].get(route['code'])
        if bands is None:
            continue
        for variant, band in zip(route['variants'], bands, strict=True):
            coords = band.get('coords', variant['coords'])
            if band['key'] != str(variant['key']) or len(coords) != band['count']:
                raise ValueError(f"Stale corridor variant {band['key']}")
            variant['coords'] = coords
    return network
