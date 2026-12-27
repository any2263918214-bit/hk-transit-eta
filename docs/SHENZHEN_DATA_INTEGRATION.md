# Shenzhen Bus Integration — Implementation Plan

## Scope

Add Shenzhen city support to the existing HK Transit ETA PWA without changing the existing Hong Kong operators or the three-tab navigation. Shenzhen scope includes conventional buses, express/limited-stop services, short-turn/section services, micro-buses and community bus services where an authoritative source identifies them as active public bus services.

## Repository constraints discovered

- The current app is a static Vite + React + TypeScript PWA hosted on GitHub Pages.
- Static route/stop indexes are built by GitHub Actions and published as compact JSON shards under `public/data/`.
- Runtime ETA adapters are isolated under `src/adapters/` and normalize responses to `EtaFetchResult`.
- The domain model currently encodes Hong Kong operator identifiers and Hong Kong-specific naming; Shenzhen must be added as a city/data namespace, not represented as one of the Hong Kong operators.
- The current UI has exactly three tabs (Nearby, Favorites, Search). City selection should be a city filter/switch within the existing shell, not a fourth tab.
- Do not write Shenzhen entries into the existing HK operator shards or alter existing HK ETA adapters.

## Verified candidate sources (not yet production-integrated)

1. Shenzhen Municipal Government Open Data Platform dataset “Bus stop natural information”, dataset ID `29200_63700004`, published by Shenzhen Bus Group. The detail page reports 9,564 records and update date 2025-12-24. This is one operator's stop dataset, not evidence of complete citywide coverage.
   - https://opendata.sz.gov.cn/data/dataSet/toDataDetails/29200_63700004
2. Shenzhen Transport Bureau public-transport dataset catalogue lists “Bus stop information table” with 20,660 records and update date 2026-11-30. The dataset's full schema and download/API contract still need to be captured and validated.
   - https://opendata.sz.gov.cn/data/dataSet/domain/7
3. Shenzhen Government notice “Bus route and stop list” publishes a September 2026 route-list attachment. The XLSX must be downloaded and parsed; confirm that it includes all active route variants and stop order before treating it as the canonical route source.
   - https://www.sz.gov.cn/xxgk/sydwxxgk/jt/gj/ywxx/gjlx/content/mpost_13027041.html
4. Shenzhen Transport Bureau reports citywide visual bus arrival query coverage for conventional buses, express buses and section services through the “车来了” service, but this notice does not publish a public developer API or grant redistribution rights.
   - https://jtys.sz.gov.cn/ydmh/jtzx/zyhy_1510/content/post_10528408.html
5. A third-party API directory documents a Shenzhen stop-name ETA endpoint at `https://api.code410.com/api/traffic/bus`. This is an unverified third-party candidate only. It must not be enabled in production until endpoint behavior, CORS, rate limits, data freshness, coverage, terms and redistribution rights have been tested.
   - https://www.code410.com/api/231

## Data model proposal

Use a city namespace separate from the existing Hong Kong `operator` namespace:

- `city: 'HK' | 'SZ'`
- Shenzhen route and stop IDs prefixed `SZ:` to prevent collisions.
- Stop records must include a source identifier, source update timestamp, WGS84 coordinates, and explicit coordinate provenance.
- Route records must include route number, service category, direction, ordered stop references, origin/destination and source provenance.
- Preserve distinct route variants (direction, branch, express/section/micro-bus service). Do not collapse variants merely because their display route number is equal.
- Unknown coordinates, direction, service category or operating status remain unknown; never infer them from nearby records.

## ETA provider contract

A Shenzhen ETA provider must normalize to the existing `EtaFetchResult` contract:
- `ok` only when a valid response contains at least one ETA prediction.
- `empty` for a valid response with no predictions.
- `error`, `timeout` or `cors_blocked` for failures.
- `fetchedAt` is the actual retrieval time.
- `dataClass: 'A_REALTIME'` only for live provider data.
- Never convert scheduled departure times into live ETA unless the source explicitly identifies them as scheduled; set `isScheduled: true` in that case.
- If no permitted and reliable real-time provider is available for a route, show “实时到站数据暂不可用”; do not synthesize an ETA from the timetable.

## Delivery gates

### Gate A — source validation
- Download the full official route-list attachment and official stop dataset/API response.
- Confirm license/terms, update cadence, schema, coordinate reference system and pagination.
- Cross-check route and stop coverage by operator/service category and district.
- Obtain a written coverage report; do not label the index “all Shenzhen buses” until gaps are quantified.

### Gate B — static index
- Add Shenzhen-only build script and tests.
- Build `routes-sz.json`, `stops-sz.json`, and a city-aware search index/manifest.
- Validate unique IDs, ordered stop references, coordinates, route variants and counts.
- Keep the Hong Kong manifest and shards byte-for-byte unchanged in this stage.

### Gate C — real-time ETA
- Select only an API with verified terms, stable access and adequate route coverage.
- Add an isolated Shenzhen adapter and parser tests.
- Measure ETA freshness and coverage before enabling it in the UI.

### Gate D — UI and deployment
- Add HK/SZ city switch within existing pages.
- Keep the three-tab information architecture and preserve HK defaults/behavior.
- Run typecheck, lint, unit tests and production build before merging to main.
- Deploy only after all gates pass.

## Current status

Branch created: `feat/shenzhen-bus-foundation`.

This commit records the source-validation contract and implementation boundaries only. No Shenzhen live data is being fabricated, no third-party API is enabled, and the production `main` branch / GitHub Pages deployment is unchanged.
