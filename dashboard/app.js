const URL_PARAMS = new URLSearchParams(window.location.search);
const TYPE_PARAM = URL_PARAMS.get("type");
const REGION_PARAM = URL_PARAMS.get("region");
const MANUFACTURER_PARAM = URL_PARAMS.get("manufacturer") || URL_PARAMS.get("operator");

// Operator colour palette for swap-station overlay
const OPERATOR_META = {
  "ARC Ride":  { label: "ARC Ride",  color: "#a78bfa", css: "arc-ride" },
  "Spiro":     { label: "Spiro",     color: "#38bdf8", css: "spiro" },
  "Zeno Moto": { label: "Zeno Moto", color: "#4ade80", css: "zeno" },
};
const OPERATOR_META_DEFAULT = { label: "Unknown", color: "#94a3b8", css: "muted" };

// Dashboard configuration for the coverage and limits panel
const COVERAGE_CONFIG = {
  staleness_warning_days: 60,
  spiro_map_listed: {
    count: "[N]",
    date: "[date]",
  },
  primary_chart_label: "mapped locations",
  capacity_note: "Spiro locations and ARC Ride sites are not capacity-comparable.",
};

function getCoverageConfig(bundle) {
  const cfg = bundle?.config || {};
  return {
    staleness_warning_days: cfg.staleness_warning_days ?? COVERAGE_CONFIG.staleness_warning_days,
    spiro_map_listed: {
      count: cfg.spiro_map_listed?.count ?? COVERAGE_CONFIG.spiro_map_listed.count,
      date: cfg.spiro_map_listed?.date ?? COVERAGE_CONFIG.spiro_map_listed.date,
    },
    primary_chart_label: cfg.primary_chart_label ?? COVERAGE_CONFIG.primary_chart_label,
    capacity_note: cfg.capacity_note ?? COVERAGE_CONFIG.capacity_note,
  };
}
const MANUFACTURER_ALL = "all";
const PUBLIC_ROOT = "../data/public";
const BASEMAP_STYLE = "https://tiles.openfreemap.org/styles/dark";
const SELECTED = "#5eead4";
const BOUNDARIES_FILE = "kenya_counties_display.geojson";
const STATIONS_FILE = "stations_with_county.json";
const CANDIDATES_FILE = "tvs_candidates.json";

const TYPE_META = {
  fast_charger: { label: "Fast charger", short: "Fast", color: "#4ade80", css: "fast" },
  swap_station: { label: "Swap station", short: "Swap", color: "#fb923c", css: "swap" },
  standard_charger: { label: "Standard charger", short: "Standard", color: "#60a5fa", css: "standard" },
};

const app = {
  manifest: null,
  selectedRegionId: "kenya",
  stationType: "all",
  manufacturer: MANUFACTURER_ALL,
  showCandidates: false,
  regionData: new Map(),
  panels: [],
};

const retrievedLabels = new Map();

function titleCaseWords(value) {
  return String(value).replace(/_/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function tierTitle(tier, { plural = false } = {}) {
  const irregular = {
    county: ["County", "Counties"],
    town: ["Town", "Towns"],
    district: ["District", "Districts"],
  };
  if (irregular[tier]) return irregular[tier][plural ? 1 : 0];
  const base = titleCaseWords(tier);
  return plural ? `${base}s` : base;
}

function typeMeta(stationType) {
  return TYPE_META[stationType] || {
    label: titleCaseWords(stationType),
    short: titleCaseWords(stationType),
    color: "#94a3b8",
    css: "muted",
  };
}

function operatorMeta(name) {
  return OPERATOR_META[name] || OPERATOR_META_DEFAULT;
}

function isSwapOverlay(bundleOrConfig) {
  const cfg = bundleOrConfig?.config || bundleOrConfig;
  return cfg?.tiers?.[0] === "operator" || cfg?.dataset_source === "arcride_spiro";
}

function selectedConfig() {
  return app.manifest.regions.find((region) => region.region_id === app.selectedRegionId)
    || app.manifest.regions[0];
}

function selectedConfigs() {
  const config = selectedConfig();
  return config ? [config] : [];
}

function unionStationTypes(configs) {
  const types = new Set();
  for (const config of configs) {
    for (const stationType of config.station_types) types.add(stationType);
  }
  return [...types].sort();
}

function datasetLabel(config) {
  return config.dataset_source_label || config.display_name || null;
}

function defaultRegionId(regions) {
  if (REGION_PARAM && regions.some((region) => region.region_id === REGION_PARAM)) {
    return REGION_PARAM;
  }
  if (regions.some((region) => region.region_id === "kenya")) return "kenya";
  if (regions.some((region) => region.region_id === "kenya_swap")) return "kenya_swap";
  return regions[0]?.region_id;
}

function countOf(row, stationType) {
  if (stationType === "all") return row.total_count || 0;
  return row[`${stationType}_count`] || 0;
}

function emptyCountRow(stationTypes) {
  const row = { total_count: 0 };
  for (const stationType of stationTypes) row[`${stationType}_count`] = 0;
  return row;
}

function fillColor(count) {
  if (count <= 0) return "#1e293b";
  if (count === 1) return "#134e4a";
  if (count <= 4) return "#0f766e";
  if (count <= 10) return "#14b8a6";
  return "#5eead4";
}

function sortedRows(rows, stationType) {
  return rows
    .filter((row) => countOf(row, stationType) > 0)
    .sort((a, b) => countOf(b, stationType) - countOf(a, stationType));
}

function chartHeight(rowCount) {
  return Math.max(160, rowCount * 42);
}

function barColors(ids, baseColor, selectedIds, isOperator = false) {
  const selected = selectedIds instanceof Set
    ? selectedIds
    : new Set(Array.isArray(selectedIds) ? selectedIds : selectedIds ? [selectedIds] : []);
  if (isOperator) {
    return ids.map((id) => {
      const color = operatorMeta(id).color;
      if (!selected.size) return color;
      return selected.has(id) ? color : `${color}66`;
    });
  }
  if (!selected.size) return ids.map(() => baseColor);
  return ids.map((id) => (selected.has(id) ? baseColor : `${baseColor}66`));
}

function chartOptions(onBarClick) {
  return {
    indexAxis: "y",
    responsive: true,
    maintainAspectRatio: false,
    layout: { padding: { top: 4, right: 8, bottom: 4, left: 0 } },
    onClick(event, elements, chart) {
      if (!elements.length || !onBarClick) return;
      onBarClick(elements[0].index);
    },
    onHover(event, elements) {
      if (event.native?.target) {
        event.native.target.style.cursor = onBarClick && elements.length ? "pointer" : "default";
      }
    },
    plugins: { legend: { display: false } },
    scales: {
      x: {
        stacked: true,
        beginAtZero: true,
        grid: { color: "#1e293b" },
        ticks: { color: "#94a3b8", precision: 0, font: { size: 12 } },
      },
      y: {
        stacked: true,
        grid: { display: false },
        ticks: {
          autoSkip: false,
          color: "#f8fafc",
          font: { family: "IBM Plex Sans", size: 13, weight: "500" },
          padding: 6,
        },
      },
    },
  };
}

function stackValue(count) {
  return count > 0 ? count : null;
}

function buildDatasets(ids, rows, selectedIds, stationType, stationTypes, isOperator = false) {
  if (stationType === "all") {
    return stationTypes.map((typeName) => {
      const meta = typeMeta(typeName);
      return {
        label: meta.label,
        data: rows.map((row) => stackValue(row[`${typeName}_count`] || 0)),
        backgroundColor: barColors(ids, meta.color, selectedIds, isOperator),
        borderRadius: 4,
        minBarLength: 6,
        categoryPercentage: 0.72,
        barPercentage: 0.9,
      };
    });
  }
  const meta = typeMeta(stationType);
  return [{
    label: meta.label,
    data: rows.map((row) => countOf(row, stationType)),
    backgroundColor: barColors(ids, meta.color, selectedIds, isOperator),
    borderRadius: 4,
    minBarLength: 6,
    categoryPercentage: 0.72,
    barPercentage: 0.9,
  }];
}

function drawBarChart({ canvas, box, chartRef, rows, labelKey, idFn, labelFn, selectedIds, selectedLabel, onBarClick, stationType, stationTypes }) {
  const ids = idFn ? rows.map(idFn) : rows.map((row) => row[labelKey]);
  const labels = labelFn ? rows.map(labelFn) : rows.map((row) => unitDisplayName(row, labelKey));
  const selection = selectedIds ?? selectedLabel;
  box.style.height = `${chartHeight(rows.length)}px`;
  if (chartRef.chart) chartRef.chart.destroy();
  chartRef.chart = new Chart(canvas, {
    type: "bar",
    data: {
      labels,
      datasets: buildDatasets(ids, rows, selection, stationType, stationTypes, labelKey === "operator"),
    },
    options: chartOptions((index) => setTimeout(() => onBarClick(ids[index], rows[index]), 0)),
  });
  requestAnimationFrame(() => chartRef.chart?.resize());
}

function ringSignedArea(ring) {
  let area = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    area += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return area / 2;
}

function ringCentroid(ring) {
  let cx = 0;
  let cy = 0;
  let twiceArea = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const cross = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    twiceArea += cross;
    cx += (ring[j][0] + ring[i][0]) * cross;
    cy += (ring[j][1] + ring[i][1]) * cross;
  }
  if (Math.abs(twiceArea) < 1e-12) {
    const mid = ring[Math.floor(ring.length / 2)];
    return [mid[0], mid[1]];
  }
  return [cx / (3 * twiceArea), cy / (3 * twiceArea)];
}

function unitLabelPoint(geometry) {
  const polygons = geometry.type === "MultiPolygon"
    ? geometry.coordinates
    : [geometry.coordinates];
  let bestRing = polygons[0][0];
  let bestArea = 0;
  for (const polygon of polygons) {
    const ring = polygon[0];
    const area = Math.abs(ringSignedArea(ring));
    if (area > bestArea) {
      bestArea = area;
      bestRing = ring;
    }
  }
  const [lng, lat] = ringCentroid(bestRing);
  return L.latLng(lat, lng);
}

function unitDisplayName(rowOrProps, tier, nativeName = null) {
  const native = nativeName ?? rowOrProps?.[tier];
  if (!rowOrProps) return native || "";
  return rowOrProps[`${tier}_en`] || native || "";
}

function bilingualHeading(english, chinese) {
  if (!chinese || chinese === english) return `<strong>${english}</strong>`;
  return `<strong>${english}</strong><span class="unit-native">${chinese}</span>`;
}

function unitLabelIcon(name) {
  return L.divIcon({
    className: "county-label",
    html: `<span>${name}</span>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

function jitteredPositions(stations) {
  const groups = new Map();
  for (const station of stations) {
    const key = `${station.final_latitude},${station.final_longitude}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(station);
  }
  const positions = new Map();
  for (const group of groups.values()) {
    if (group.length === 1) {
      positions.set(group[0], [group[0].final_latitude, group[0].final_longitude]);
      continue;
    }
    // Keep the ring small (~5m). Taipei districts are tight; the old
    // 0.00018*n formula pushed edge stacks ~160m outside the polygon.
    const radius = Math.min(0.00002 * Math.sqrt(group.length), 0.000045);
    for (let index = 0; index < group.length; index += 1) {
      const angle = (2 * Math.PI * index) / group.length;
      positions.set(group[index], [
        group[index].final_latitude + radius * Math.cos(angle),
        group[index].final_longitude + radius * Math.sin(angle),
      ]);
    }
  }
  return positions;
}

function lookupUnitProp(bundle, tier, nativeName) {
  if (!nativeName) return null;
  return bundle.primarySummary.find((row) => row[tier] === nativeName)
    || bundle.geojson.features.find((feature) => feature.properties[tier] === nativeName)?.properties
    || null;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[ch]));
}

function stationPopup(station, bundle) {
  const tiers = bundle.config.tiers;
  const primaryTier = tiers[0];
  const native = station[primaryTier];
  const props = lookupUnitProp(bundle, primaryTier, native);
  const english = unitDisplayName(props || station, primaryTier, native);
  const meta = typeMeta(station.station_type);
  const hasCoords = station.final_latitude !== null && station.final_latitude !== undefined
    && station.final_longitude !== null && station.final_longitude !== undefined;
  const mapsUrl = station.maps_navigation_url || (hasCoords
    ? `https://www.google.com/maps/search/?api=1&query=${station.final_latitude},${station.final_longitude}`
    : "");
  const mapsLink = mapsUrl
    ? `<a href="${mapsUrl}" target="_blank" rel="noopener noreferrer">Open in Google Maps</a>`
    : "";
  const placeLine = english ? `${meta.label} · ${english}` : meta.label;
  const nativeLine = native && native !== english ? `<span class="unit-native">${native}</span>` : "";
  const hoursLine = station.hours ? `<span>${escapeHtml(station.hours)}</span>` : "";
  const opName = station.operator || "";
  const oMeta = opName ? operatorMeta(opName) : null;
  const operatorLine = opName
    ? `<span class="popup-operator" style="color:${oMeta ? oMeta.color : '#38bdf8'}">${escapeHtml(opName)}</span>`
    : "";
  const addr = station.address || station.address_raw || "";
  const addressLine = addr ? `<span>${escapeHtml(addr)}</span>` : "";
  const asOf = (station.retrieved_on || station.retrieved_at)
    ? `<span class="popup-asof">As of ${escapeHtml(station.retrieved_on || station.retrieved_at)}</span>`
    : "";
  const verifiedBadge = station.last_verified
    ? `<span class="popup-verified">✓ Verified (${escapeHtml(station.last_verified)})</span>`
    : "";
  const cabinetLine = (station.operator === "ARC Ride" && station.cabinet_count)
    ? `<span class="popup-cabinets">${escapeHtml(String(station.cabinet_count))} registered cabinets (may include retired units)</span>`
    : "";
  return (
    `<strong>${escapeHtml(station.name)}</strong>` +
    operatorLine +
    `<span>${placeLine}</span>` +
    nativeLine +
    addressLine +
    asOf +
    verifiedBadge +
    cabinetLine +
    hoursLine +
    mapsLink
  );
}

function swapStationPopup(station) {
  const oMeta = operatorMeta(station.operator);
  const verifiedBadge = station.last_verified
    ? `<span class="popup-verified">✓ Verified (${escapeHtml(station.last_verified)})</span>`
    : "";
  const cabinetLine = (station.operator === "ARC Ride" && station.cabinet_count)
    ? `<span class="popup-cabinets">${escapeHtml(String(station.cabinet_count))} registered cabinets (may include retired units)</span>`
    : "";
  const asOf = station.retrieved_on
    ? `<span class="popup-asof">As of ${escapeHtml(station.retrieved_on)}</span>`
    : "";
  return (
    `<strong>${escapeHtml(station.name)}</strong>` +
    `<span class="popup-operator" style="color:${oMeta.color}">${escapeHtml(station.operator)}</span>` +
    (station.address ? `<span>${escapeHtml(station.address)}</span>` : "") +
    asOf +
    verifiedBadge +
    cabinetLine
  );
}

function candidatePopup(station, bundle) {
  const primaryTier = bundle.config.tiers[0];
  const native = station[primaryTier];
  const props = lookupUnitProp(bundle, primaryTier, native);
  const english = unitDisplayName(props || station, primaryTier, native);
  const locality = station.locality || station.name;
  const place = english && english !== locality ? `${english}` : "";
  const nativeLine = native && native !== english && native !== locality
    ? `<span class="unit-native">${escapeHtml(native)}</span>`
    : "";
  const hasCoords = station.final_latitude !== null && station.final_latitude !== undefined
    && station.final_longitude !== null && station.final_longitude !== undefined;
  const mapsUrl = station.maps_navigation_url || (hasCoords
    ? `https://www.google.com/maps/search/?api=1&query=${station.final_latitude},${station.final_longitude}`
    : "");
  const mapsLink = mapsUrl
    ? `<a href="${mapsUrl}" target="_blank" rel="noopener noreferrer">Open in Google Maps</a>`
    : "";
  const placeLine = place ? `<span>${escapeHtml(place)}</span>` : "";
  return `<strong>${escapeHtml(locality)}</strong><span>TVS candidate</span>${placeLine}${nativeLine}${mapsLink}`;
}

function unitTooltipText(english, chinese, row, stationType, stationTypes) {
  const heading = bilingualHeading(english, chinese);
  if (stationType !== "all") {
    const meta = typeMeta(stationType);
    return `${heading}<br>${countOf(row, stationType)} ${meta.label.toLowerCase()}s`;
  }
  const parts = stationTypes
    .map((typeName) => `${row[`${typeName}_count`] || 0} ${typeMeta(typeName).short.toLowerCase()}`)
    .join(" · ");
  return `${heading}<br>${row.total_count || 0} stations · ${parts}`;
}

function unitStyle(row, selected, hasSelection, stationType) {
  if (hasSelection && !selected) {
    return {
      fillColor: "#070b14",
      fillOpacity: 0.72,
      color: "#64748b",
      weight: 1,
      opacity: 0.85,
    };
  }
  return {
    fillColor: fillColor(row ? countOf(row, stationType) : 0),
    fillOpacity: selected ? 1 : 0.92,
    color: selected ? SELECTED : "#64748b",
    weight: selected ? 2.5 : 1,
  };
}

function statsHtml(stationTypes, tierPlural) {
  const typeStats = stationTypes.map((typeName) => {
    const meta = typeMeta(typeName);
    return (
      `<article class="stat stat-${meta.css}">` +
      `<p class="stat-label">${meta.short}</p>` +
      `<p class="stat-value" data-stat="${typeName}">—</p>` +
      `</article>`
    );
  }).join("");
  return (
    `<article class="stat">` +
    `<p class="stat-label">Stations</p>` +
    `<p class="stat-value" data-stat="total">—</p>` +
    `</article>` +
    typeStats +
    `<article class="stat">` +
    `<p class="stat-label">${tierPlural}</p>` +
    `<p class="stat-value" data-stat="units">—</p>` +
    `</article>`
  );
}

function fillStats(root, stations, primaryTier, stationTypes) {
  if (!root) return;
  root.querySelector('[data-stat="total"]').textContent = String(stations.length);
  for (const typeName of stationTypes) {
    const el = root.querySelector(`[data-stat="${typeName}"]`);
    if (el) el.textContent = String(stations.filter((s) => s.station_type === typeName).length);
  }
  const units = new Set(
    stations.map((station) => `${station.region_id}:${station[primaryTier]}`).filter((key) => !key.endsWith(":undefined") && !key.endsWith(":null") && !key.endsWith(":"))
  );
  root.querySelector('[data-stat="units"]').textContent = String(units.size);
}

function legendHtml(stationTypes) {
  const typeItems = stationTypes.map((typeName) => {
    const meta = typeMeta(typeName);
    return `<li><span class="swatch swatch-${meta.css}"></span> ${meta.label}</li>`;
  }).join("");
  return `<li><span class="swatch swatch-zero"></span> No stations</li>${typeItems}`;
}

async function loadRegionBundle(config) {
  const base = `${PUBLIC_ROOT}/${config.data_path}`;
  const primaryTier = config.tiers[0];
  const secondaryTier = config.tiers[1];
  const fetchJson = (url) => fetch(url, { cache: "no-store" }).then((response) => {
    if (!response.ok) throw new Error(`${url} HTTP ${response.status}`);
    return response.json();
  });
  const requests = [
    fetchJson(`${base}/${primaryTier}_summary.json`),
    fetchJson(`${base}/${STATIONS_FILE}`),
    fetchJson(`${base}/${BOUNDARIES_FILE}`),
  ];
  if (secondaryTier) {
    requests.push(fetchJson(`${base}/${secondaryTier}_summary.json`));
  }
  const candidateRequest = config.region_id === "taipei"
    ? fetch(`${base}/${CANDIDATES_FILE}`, { cache: "no-store" }).then((response) => {
      if (response.status === 404) return [];
      if (!response.ok) throw new Error(`${CANDIDATES_FILE} HTTP ${response.status}`);
      return response.json();
    })
    : Promise.resolve([]);
  const loaded = await Promise.all(requests);
  const primarySummary = loaded[0];
  const stations = loaded[1];
  const geojson = loaded[2];
  const secondarySummary = secondaryTier ? loaded[3] : [];
  const candidates = await candidateRequest;
  return {
    config,
    primarySummary: primarySummary.map((row) => ({ ...row, region_id: config.region_id })),
    secondarySummary: secondarySummary.map((row) => ({ ...row, region_id: config.region_id })),
    stations: stations.map((station) => ({ ...station, region_id: config.region_id })),
    candidates: candidates.map((station) => ({ ...station, region_id: config.region_id })),
    geojson: {
      type: "FeatureCollection",
      features: geojson.features.map((feature) => ({
        ...feature,
        properties: { ...feature.properties, region_id: config.region_id },
      })),
    },
  };
}

function destroyPanels() {
  for (const panel of app.panels) {
    for (const chart of Object.values(panel.charts)) {
      chart.chart?.destroy();
    }
    panel.map?.remove();
    panel.resizeObserver?.disconnect();
  }
  app.panels = [];
  document.getElementById("workspace").innerHTML = "";
}



function matchesManufacturer(station) {
  if (!app.manufacturer || app.manufacturer === MANUFACTURER_ALL) return true;
  return station.operator === app.manufacturer;
}

function operatorsForSelection() {
  const config = selectedConfig();
  const bundle = config && app.regionData.get(config.region_id);
  if (!bundle) return [];
  const names = new Set();
  for (const station of bundle.stations) {
    if (app.stationType !== "all" && station.station_type !== app.stationType) continue;
    const operator = typeof station.operator === "string" ? station.operator.trim() : "";
    if (operator) names.add(operator);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

function applyManufacturerChoice(value) {
  const operators = operatorsForSelection();
  if (operators.length < 2 || !value || value === MANUFACTURER_ALL || !operators.includes(value)) {
    app.manufacturer = MANUFACTURER_ALL;
    return;
  }
  app.manufacturer = value;
}

function summaryFromStations(bundle, stations, tiers) {
  const stationTypes = bundle.config.station_types;
  const byKey = new Map();
  const sourceRows = tiers.length === 1 ? bundle.primarySummary : bundle.secondarySummary;
  for (const row of sourceRows) {
    const fresh = emptyCountRow(stationTypes);
    for (const tier of tiers) fresh[tier] = row[tier];
    const enKey = `${tiers[0]}_en`;
    if (row[enKey]) fresh[enKey] = row[enKey];
    fresh.region_id = row.region_id;
    byKey.set(tiers.map((tier) => row[tier]).join(":"), fresh);
  }
  for (const station of stations) {
    if (!matchesManufacturer(station)) continue;
    const row = byKey.get(tiers.map((tier) => station[tier]).join(":"));
    if (!row) continue;
    row.total_count += 1;
    const column = `${station.station_type}_count`;
    if (Object.prototype.hasOwnProperty.call(row, column)) row[column] += 1;
  }
  return [...byKey.values()];
}

function filteredPrimarySummary(bundle) {
  if (!app.manufacturer || app.manufacturer === MANUFACTURER_ALL) return bundle.primarySummary;
  return summaryFromStations(bundle, bundle.stations, [bundle.config.tiers[0]]);
}

function filteredSecondarySummary(bundle) {
  if (!app.manufacturer || app.manufacturer === MANUFACTURER_ALL) return bundle.secondarySummary;
  const secondaryTier = bundle.config.tiers[1];
  if (!secondaryTier) return [];
  return summaryFromStations(bundle, bundle.stations, [bundle.config.tiers[0], secondaryTier]);
}

function filteredStations(panel) {
  const stationType = app.stationType;
  let stations = panel.bundles.flatMap((bundle) => bundle.stations);
  stations = stations.filter((station) => stationType === "all" || station.station_type === stationType);
  stations = stations.filter((station) => matchesManufacturer(station));
  if (panel.selectedSecondaries.length) {
    return stations.filter((station) =>
      panel.selectedSecondaries.some(({ regionId, primary, secondary, secondaryTier }) => {
        const bundle = panel.bundles.find((b) => b.config.region_id === regionId);
        const primaryTier = bundle.config.tiers[0];
        return station.region_id === regionId &&
          station[primaryTier] === primary &&
          station[secondaryTier] === secondary;
      })
    );
  }
  if (panel.selectedPrimaries.length) {
    return stations.filter((station) =>
      panel.selectedPrimaries.some(
        ({ regionId, primary, primaryTier }) =>
          station.region_id === regionId && station[primaryTier] === primary
      )
    );
  }
  return stations;
}

function unionBounds(bundles) {
  let bounds = null;
  for (const bundle of bundles) {
    const [[south, west], [north, east]] = bundle.config.bounds;
    const next = L.latLngBounds([south, west], [north, east]);
    bounds = bounds ? bounds.extend(next) : next;
  }
  return bounds;
}

function featureBounds(panel, regionId, primaryTier, primaryName) {
  for (const bundle of panel.bundles) {
    if (bundle.config.region_id !== regionId) continue;
    const feature = bundle.geojson.features.find(
      (item) => item.properties[primaryTier] === primaryName
    );
    if (feature) return L.geoJSON(feature).getBounds();
  }
  return null;
}

function selectedPrimaryBounds(panel) {
  if (!panel.selectedPrimaries.length) return null;
  let bounds = null;
  for (const { regionId, primary, primaryTier } of panel.selectedPrimaries) {
    const b = featureBounds(panel, regionId, primaryTier, primary);
    if (b) bounds = bounds ? bounds.extend(b) : b;
  }
  return bounds;
}

function fitToStationPoints(map, stations) {
  if (stations.length === 1) {
    map.setView([stations[0].final_latitude, stations[0].final_longitude], 13);
    return;
  }
  const bounds = L.latLngBounds(
    stations.map((station) => [station.final_latitude, station.final_longitude])
  );
  map.fitBounds(bounds.pad(0.35));
}

function candidatePoint(station) {
  return [station.final_latitude, station.final_longitude];
}

function candidatePinName(station) {
  return station.locality || station.name || "Candidate";
}

function spacingRows(panel) {
  // Read road distances stored in tvs_candidates.json by load_tvs_candidates.py.
  // Only candidates with both nearest_tvs_id and nearest_tvs_road_m are shown;
  // sites without saved road distances are silently omitted -- no straight-line fallback.
  const pool = new Map(
    panel.bundles.flatMap((bundle) => bundle.candidates || []).map((s) => [s.station_id, s])
  );
  const rows = [];
  for (const candidate of filteredCandidates(panel)) {
    const nearestId = candidate.nearest_tvs_id;
    const roadM = candidate.nearest_tvs_road_m;
    if (!nearestId || roadM == null) continue;
    const nearest = pool.get(nearestId);
    if (!nearest) continue;
    rows.push({ candidate, nearest, roadM });
  }
  rows.sort((a, b) => a.roadM - b.roadM || candidatePinName(a.candidate).localeCompare(candidatePinName(b.candidate)));
  return rows;
}

function focusedSpacing(panel) {
  if (!panel.focusedCandidateId || !app.showCandidates) return null;
  return spacingRows(panel).find((row) => row.candidate.station_id === panel.focusedCandidateId) || null;
}

function formatM(m) {
  if (m >= 1000) return (m / 1000).toFixed(1) + ' km';
  return Math.round(m) + ' m';
}

function decodePolyline6(encoded) {
  if (!encoded) return [];
  const coords = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  const length = encoded.length;
  while (index < length) {
    let result = 0;
    let shift = 0;
    let b;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlat = (result & 1) ? ~(result >> 1) : (result >> 1);
    lat += dlat;
    result = 0;
    shift = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dlng = (result & 1) ? ~(result >> 1) : (result >> 1);
    lng += dlng;
    coords.push([lat / 1e6, lng / 1e6]);
  }
  return coords;
}


function fitMapToSelection(panel) {
  if (!panel.map) return;
  const focused = focusedSpacing(panel);
  if (focused) {
    const polyline6 = focused.candidate.nearest_tvs_polyline6;
    const routeCoords = polyline6 ? decodePolyline6(polyline6) : [];
    const points = routeCoords.length ? routeCoords : [
      candidatePoint(focused.candidate),
      candidatePoint(focused.nearest),
    ];
    const bounds = L.latLngBounds(points);
    panel.map.fitBounds(bounds, { animate: false, padding: [56, 56], maxZoom: 14 });
    return;
  }
  if (panel.selectedSecondaries.length) {
    const stations = filteredStations(panel);
    if (stations.length) {
      fitToStationPoints(panel.map, stations);
      return;
    }
  }
  if (panel.selectedPrimaries.length) {
    const bounds = selectedPrimaryBounds(panel);
    if (bounds) {
      panel.map.fitBounds(bounds, { animate: false, padding: [10, 10] });
      return;
    }
  }
  const bounds = unionBounds(panel.bundles);
  if (bounds) panel.map.fitBounds(bounds, { animate: false, padding: [28, 28] });
}

function syncMapViewport(panel, refit = true) {
  if (!panel.map) return;
  panel.map.invalidateSize({ animate: false });
  if (refit) fitMapToSelection(panel);
}

function drawBoundaries(panel) {
  const stationType = app.stationType;
  const byKey = new Map();
  for (const bundle of panel.bundles) {
    const primaryTier = bundle.config.tiers[0];
    for (const row of filteredPrimarySummary(bundle)) {
      byKey.set(`${bundle.config.region_id}:${row[primaryTier]}`, { row, primaryTier, bundle });
    }
  }
  if (!panel.boundaryRenderer) panel.boundaryRenderer = L.canvas({ padding: 0.5 });
  if (panel.boundaryLayer) panel.boundaryLayer.remove();
  if (panel.labelLayer) panel.labelLayer.remove();
  panel.labelLayer = L.layerGroup();

  const merged = {
    type: "FeatureCollection",
    features: panel.bundles.flatMap((bundle) => bundle.geojson.features),
  };

  panel.boundaryLayer = L.geoJSON(merged, {
    renderer: panel.boundaryRenderer,
    style(feature) {
      const regionId = feature.properties.region_id;
      const bundle = panel.bundles.find((item) => item.config.region_id === regionId);
      const primaryTier = bundle.config.tiers[0];
      const name = feature.properties[primaryTier];
      const entry = byKey.get(`${regionId}:${name}`);
      const selected = panel.selectedPrimaries.some(
        (sel) => sel.regionId === regionId && sel.primary === name
      );
      if (isSwapOverlay(bundle)) {
        return {
          fillColor: "#090d16",
          fillOpacity: 0.6,
          color: "#1e293b",
          weight: 1,
        };
      }
      return unitStyle(entry?.row, selected, panel.selectedPrimaries.length > 0, stationType);
    },
    onEachFeature(feature, layer) {
      const regionId = feature.properties.region_id;
      const bundle = panel.bundles.find((item) => item.config.region_id === regionId);
      if (isSwapOverlay(bundle)) return;
      const primaryTier = bundle.config.tiers[0];
      const stationTypes = bundle.config.station_types;
      const name = feature.properties[primaryTier];
      const entry = byKey.get(`${regionId}:${name}`);
      const row = entry?.row || emptyCountRow(stationTypes);
      const english = unitDisplayName(entry?.row || feature.properties, primaryTier, name);
      layer.bindTooltip(
        unitTooltipText(english, name, row, stationType, stationTypes),
        { sticky: true, className: "unit-tooltip" },
      );
      layer.on("click", () => selectPrimary(panel, regionId, primaryTier, name));
      layer.on("mouseover", () => {
        layer.setStyle({ weight: 2.5, color: "#f8fafc", opacity: 1 });
      });
      layer.on("mouseout", () => {
        if (panel.selectedPrimaries.some((sel) => sel.regionId === regionId && sel.primary === name)) {
          layer.setStyle({ weight: 2.5, color: SELECTED, opacity: 1 });
          return;
        }
        panel.boundaryLayer.resetStyle(layer);
      });
      L.marker(unitLabelPoint(feature.geometry), {
        icon: unitLabelIcon(english),
        interactive: false,
        keyboard: false,
      }).addTo(panel.labelLayer);
    },
  }).addTo(panel.map);
  panel.boundaryLayer.bringToFront();
  panel.labelLayer.addTo(panel.map);
}

function drawStations(panel) {
  if (panel.stationLayer) panel.stationLayer.remove();
  panel.stationLayer = L.featureGroup();
  const visible = filteredStations(panel);
  const positions = jitteredPositions(visible);
  for (const station of visible) {
    const bundle = panel.bundles.find((item) => item.config.region_id === station.region_id);
    const useOperatorColor = isSwapOverlay(bundle);
    const fillColor = useOperatorColor
      ? operatorMeta(station.operator).color
      : typeMeta(station.station_type).color;
    const latLng = positions.get(station);
    const popupContent = isSwapOverlay(bundle)
      ? swapStationPopup(station)
      : stationPopup(station, bundle);
    L.circleMarker(latLng, {
      radius: 7,
      color: "#070b14",
      weight: 1,
      fillColor,
      fillOpacity: 1,
    })
      .bindPopup(popupContent)
      .addTo(panel.stationLayer);
  }
  panel.stationLayer.addTo(panel.map);
  panel.stationLayer.bringToFront();
}

function filteredCandidates(panel) {
  if (!app.showCandidates) return [];
  let rows = panel.bundles.flatMap((bundle) => bundle.candidates || []);
  if (panel.selectedPrimaries.length) {
    rows = rows.filter((row) =>
      panel.selectedPrimaries.some(
        ({ regionId, primary, primaryTier }) =>
          row.region_id === regionId && row[primaryTier] === primary
      )
    );
  }
  return rows;
}

function candidatesToDraw(panel) {
  const visible = filteredCandidates(panel);
  const focused = focusedSpacing(panel);
  if (!focused) return visible;
  if (visible.some((station) => station.station_id === focused.nearest.station_id)) return visible;
  return [...visible, focused.nearest];
}

function spacingPair(panel) {
  const focused = focusedSpacing(panel);
  if (!focused) return null;
  return new Set([focused.candidate.station_id, focused.nearest.station_id]);
}

function drawCandidates(panel) {
  if (panel.candidateLayer) panel.candidateLayer.remove();
  panel.candidateLayer = L.featureGroup();
  const positions = jitteredPositions(candidatesToDraw(panel));
  const pair = spacingPair(panel);
  for (const station of positions.keys()) {
    const bundle = panel.bundles.find((item) => item.config.region_id === station.region_id);
    const inPair = pair?.has(station.station_id);
    L.circleMarker(positions.get(station), {
      radius: inPair ? 11 : 8,
      color: inPair ? "#f8fafc" : "#fee2e2",
      weight: inPair ? 3 : 2,
      fillColor: "#ef4444",
      fillOpacity: pair && !inPair ? 0.35 : 1,
    })
      .bindPopup(candidatePopup(station, bundle))
      .addTo(panel.candidateLayer);
  }
  panel.candidateLayer.addTo(panel.map);
  panel.candidateLayer.bringToFront();
}

function drawSpacingLink(panel) {
  if (panel.spacingLinkLayer) panel.spacingLinkLayer.remove();
  panel.spacingLinkLayer = null;
  const focused = focusedSpacing(panel);
  if (!focused || !panel.map) return;
  const polyline6 = focused.candidate.nearest_tvs_polyline6;
  if (!polyline6) return;
  const routeCoords = decodePolyline6(polyline6);
  if (!routeCoords.length) return;
  const line = L.polyline(routeCoords, {
    color: "#f8fafc",
    weight: 3.5,
    opacity: 1,
    interactive: false,
  });
  panel.spacingLinkLayer = L.layerGroup([
    L.polyline(routeCoords, {
      color: "#070b14",
      weight: 7.5,
      opacity: 0.85,
      interactive: false,
    }),
    line,
  ]).addTo(panel.map);
  if (panel.candidateLayer) panel.candidateLayer.bringToFront();
}

function swapLegendHtml(bundles) {
  const operators = new Set();
  for (const bundle of bundles) {
    for (const row of bundle.primarySummary || []) {
      if (row.operator) operators.add(row.operator);
    }
  }
  const opList = operators.size ? [...operators].sort() : ["ARC Ride", "Spiro"];
  return opList.map((name) => {
    const meta = operatorMeta(name);
    return `<li><span class="swatch" style="background:${meta.color}"></span> ${meta.label}</li>`;
  }).join("");
}

function refreshLegend(panel) {
  const legend = panel.root.querySelector(".legend");
  if (!legend) return;
  if (panel.bundles.some(isSwapOverlay)) {
    legend.innerHTML = swapLegendHtml(panel.bundles);
    return;
  }
  const stationTypes = unionStationTypes(panel.bundles.map((bundle) => bundle.config));
  const showCandidates = app.showCandidates
    && panel.bundles.some((bundle) => bundle.candidates?.length);
  const candidateItem = showCandidates
    ? `<li><span class="swatch swatch-candidate"></span> TVS candidate</li>`
    : "";
  legend.innerHTML = legendHtml(stationTypes) + candidateItem;
}

function secondaryRowsFor(panel, bundle) {
  const regionId = bundle.config.region_id;
  const primaryTier = bundle.config.tiers[0];
  const secondaryTier = bundle.config.tiers[1];
  if (!secondaryTier) return [];
  const selectedSet = new Set(
    panel.selectedPrimaries.filter((s) => s.regionId === regionId).map((s) => s.primary)
  );
  if (!selectedSet.size) return [];
  return sortedRows(
    filteredSecondarySummary(bundle).filter(
      (row) => selectedSet.has(row[primaryTier])
    ),
    app.stationType
  );
}

function updateChartHeaders(panel, bundle, secondaryRows) {
  const regionId = bundle.config.region_id;
  const primaryTier = bundle.config.tiers[0];
  const secondaryTier = bundle.config.tiers[1];
  const clearPrimary = panel.root.querySelector(`[data-clear-primary="${regionId}"]`);
  const primaryHint = panel.root.querySelector(`[data-primary-hint="${regionId}"]`);
  const selectedHereArr = panel.selectedPrimaries.filter((s) => s.regionId === regionId);
  const selectedHere = selectedHereArr.length === 1 ? selectedHereArr[0].primary : null;
  const hasSelectionHere = selectedHereArr.length > 0;

  if (clearPrimary) clearPrimary.hidden = !hasSelectionHere;
  if (primaryHint) {
    if (selectedHereArr.length > 1) {
      primaryHint.textContent = `${selectedHereArr.length} ${tierTitle(primaryTier, { plural: true })} selected — click to deselect`;
    } else if (selectedHere) {
      const selectedRow = bundle.primarySummary.find((row) => row[primaryTier] === selectedHere);
      const selectedLabel = unitDisplayName(selectedRow, primaryTier, selectedHere);
      primaryHint.textContent = `${selectedLabel} selected`;
    } else {
      primaryHint.textContent = `Click a ${primaryTier} to drill down`;
    }
  }

  if (!secondaryTier) return;
  const secondaryBlock = panel.root.querySelector(`[data-secondary-block="${regionId}"]`);
  const clearSecondary = panel.root.querySelector(`[data-clear-secondary="${regionId}"]`);
  const secondaryTitle = panel.root.querySelector(`[data-secondary-title="${regionId}"]`);
  const secondaryHint = panel.root.querySelector(`[data-secondary-hint="${regionId}"]`);
  if (secondaryBlock) secondaryBlock.hidden = !hasSelectionHere;
  const selectedSecHere = panel.selectedSecondaries.filter((s) => s.regionId === regionId);
  if (clearSecondary) clearSecondary.hidden = selectedSecHere.length === 0;
  if (!hasSelectionHere) return;
  const selectedTown = selectedSecHere.length === 1 ? selectedSecHere[0].secondary : null;
  const selectedPrimaryLabel = selectedHere
    ? unitDisplayName(
      bundle.primarySummary.find((row) => row[primaryTier] === selectedHere),
      primaryTier,
      selectedHere,
    )
    : `${selectedHereArr.length} ${tierTitle(primaryTier, { plural: true })}`;
  if (secondaryTitle) {
    secondaryTitle.textContent = selectedSecHere.length > 1
      ? `${tierTitle(secondaryTier, { plural: true })} · ${selectedSecHere.length} selected`
      : selectedTown
        ? `${tierTitle(secondaryTier, { plural: true })} · ${selectedTown}`
        : `${tierTitle(secondaryTier, { plural: true })} · ${selectedPrimaryLabel}`;
  }
  if (!secondaryRows.length) {
    if (secondaryHint) secondaryHint.textContent = "No stations for this filter";
    return;
  }
  if (secondaryHint) {
    secondaryHint.textContent = selectedSecHere.length
      ? `${selectedSecHere.length === 1 ? tierTitle(secondaryTier) : `${selectedSecHere.length} ${tierTitle(secondaryTier, { plural: true })}`} selected — use Clear to zoom back out`
      : `Click a ${secondaryTier} to see its stations`;
  }
}

function drawRegionCharts(panel, bundle) {
  const regionId = bundle.config.region_id;
  const primaryTier = bundle.config.tiers[0];
  const secondaryTier = bundle.config.tiers[1];
  const stationTypes = bundle.config.station_types;
  const selectedPrimariesHere = panel.selectedPrimaries.filter((s) => s.regionId === regionId);
  const selectedPrimaryIds = new Set(selectedPrimariesHere.map((s) => s.primary));
  const primaryRows = sortedRows(filteredPrimarySummary(bundle), app.stationType);
  const secondaryRows = secondaryRowsFor(panel, bundle);
  updateChartHeaders(panel, bundle, secondaryRows);

  const primaryCanvas = panel.root.querySelector(`[data-primary-canvas="${regionId}"]`);
  const primaryBox = panel.root.querySelector(`[data-primary-box="${regionId}"]`);
  const primaryRef = panel.charts[`primary:${regionId}`];
  const primaryHint = panel.root.querySelector(`[data-primary-hint="${regionId}"]`);
  if (!primaryRows.length) {
    primaryRef.chart?.destroy();
    primaryRef.chart = null;
    if (primaryBox) primaryBox.style.height = "48px";
    if (primaryHint) primaryHint.textContent = "No stations for this filter";
    const secondaryRef = panel.charts[`secondary:${regionId}`];
    secondaryRef?.chart?.destroy();
    if (secondaryRef) secondaryRef.chart = null;
    return;
  }
  drawBarChart({
    canvas: primaryCanvas,
    box: primaryBox,
    chartRef: primaryRef,
    rows: primaryRows,
    labelKey: primaryTier,
    selectedIds: selectedPrimaryIds,
    onBarClick: (name) => selectPrimary(panel, regionId, primaryTier, name),
    stationType: app.stationType,
    stationTypes,
  });

  if (!secondaryTier) return;
  const secondaryRef = panel.charts[`secondary:${regionId}`];
  const secondaryCanvas = panel.root.querySelector(`[data-secondary-canvas="${regionId}"]`);
  const secondaryBox = panel.root.querySelector(`[data-secondary-box="${regionId}"]`);
  if (!selectedPrimariesHere.length) {
    secondaryRef.chart?.destroy();
    secondaryRef.chart = null;
    return;
  }
  if (!secondaryRows.length) {
    secondaryRef.chart?.destroy();
    secondaryRef.chart = null;
    secondaryBox.style.height = "48px";
    return;
  }
  const selectedSecsHere = panel.selectedSecondaries.filter((s) => s.regionId === regionId);
  const selectedSecondaryIds = new Set(selectedSecsHere.map((s) => `${s.primary}\0${s.secondary}`));
  const multiPrimary = selectedPrimariesHere.length > 1;
  drawBarChart({
    canvas: secondaryCanvas,
    box: secondaryBox,
    chartRef: secondaryRef,
    rows: secondaryRows,
    labelKey: secondaryTier,
    idFn: (row) => `${row[primaryTier]}\0${row[secondaryTier]}`,
    labelFn: multiPrimary
      ? (row) => `${unitDisplayName(row, secondaryTier)} (${unitDisplayName(row, primaryTier)})`
      : (row) => unitDisplayName(row, secondaryTier),
    selectedIds: selectedSecondaryIds,
    onBarClick: (_id, row) => selectSecondary(panel, regionId, primaryTier, row[primaryTier], secondaryTier, row[secondaryTier]),
    stationType: app.stationType,
    stationTypes,
  });
}

function renderCandidateSpacing(panel) {
  const block = panel.root.querySelector("[data-candidate-spacing]");
  if (!block) return;
  const rows = spacingRows(panel);
  const show = rows.length > 0;
  block.hidden = !show;
  if (!show) {
    panel.focusedCandidateId = null;
    
    return;
  }
  if (panel.focusedCandidateId && !rows.some((row) => row.candidate.station_id === panel.focusedCandidateId)) {
    panel.focusedCandidateId = null;
  }
  const hint = block.querySelector("[data-spacing-hint]");
  if (hint) {
    const avgM = rows.reduce((s, r) => s + r.roadM, 0) / rows.length;
    hint.textContent = `Average spacing ${formatM(avgM)}`;
  }
  const list = block.querySelector("[data-spacing-list]");
  list.innerHTML = rows.map((row) => {
    const on = row.candidate.station_id === panel.focusedCandidateId;
    return (
      `<li>` +
      `<button type="button" class="spacing-row${on ? " is-on" : ""}" data-spacing-id="${escapeHtml(row.candidate.station_id)}" aria-pressed="${on}">` +
      `<span class="spacing-name">${escapeHtml(candidatePinName(row.candidate))}</span>` +
      `<span class="spacing-km">${formatM(row.roadM)}</span>` +
      `<span class="spacing-near">from ${escapeHtml(candidatePinName(row.nearest))}</span>` +
      `</button></li>`
    );
  }).join("");
  list.querySelectorAll("[data-spacing-id]").forEach((button) => {
    button.addEventListener("click", () => {
      const id = button.dataset.spacingId;
      panel.focusedCandidateId = panel.focusedCandidateId === id ? null : id;
      refreshPanel(panel);
    });
  });
  
}

function refreshPanel(panel) {
  const stationTypes = unionStationTypes(panel.bundles.map((bundle) => bundle.config));
  const primaryTier = panel.bundles[0].config.tiers[0];
  const visible = filteredStations(panel);
  if (panel.localStats) fillStats(panel.localStats, visible, primaryTier, stationTypes);
  for (const bundle of panel.bundles) drawRegionCharts(panel, bundle);
  drawBoundaries(panel);
  drawStations(panel);
  drawCandidates(panel);
  drawSpacingLink(panel);
  refreshLegend(panel);
  renderCandidateSpacing(panel);
  fitMapToSelection(panel);
}

function selectPrimary(panel, regionId, primaryTier, name) {
  panel.focusedCandidateId = null;
  const idx = panel.selectedPrimaries.findIndex(
    (s) => s.regionId === regionId && s.primary === name
  );
  if (idx >= 0) {
    // Deselect: remove from array and clear any secondaries for this primary
    panel.selectedPrimaries.splice(idx, 1);
    panel.selectedSecondaries = panel.selectedSecondaries.filter(
      (s) => !(s.regionId === regionId && s.primary === name)
    );
  } else {
    panel.selectedPrimaries.push({ regionId, primary: name, primaryTier });
    // Clear secondaries when adding a new primary selection
    panel.selectedSecondaries = panel.selectedSecondaries.filter(
      (s) => s.regionId !== regionId
    );
  }
  refreshPanel(panel);
  updateGlobalStats();
  renderKpiTable();
}

function selectSecondary(panel, regionId, primaryTier, primary, secondaryTier, name) {
  panel.focusedCandidateId = null;
  const idx = panel.selectedSecondaries.findIndex(
    (s) => s.regionId === regionId && s.primary === primary && s.secondary === name
  );
  if (idx >= 0) {
    panel.selectedSecondaries.splice(idx, 1);
  } else {
    panel.selectedSecondaries.push({ regionId, primary, secondary: name, secondaryTier });
    // Ensure the parent primary is selected
    if (!panel.selectedPrimaries.some((s) => s.regionId === regionId && s.primary === primary)) {
      panel.selectedPrimaries.push({ regionId, primary, primaryTier });
    }
  }
  refreshPanel(panel);
  updateGlobalStats();
  renderKpiTable();
}

function bindPanelControls(panel) {
  for (const bundle of panel.bundles) {
    const regionId = bundle.config.region_id;
    panel.root.querySelector(`[data-clear-primary="${regionId}"]`)?.addEventListener("click", () => {
      panel.selectedPrimaries = panel.selectedPrimaries.filter((s) => s.regionId !== regionId);
      panel.selectedSecondaries = panel.selectedSecondaries.filter((s) => s.regionId !== regionId);
      refreshPanel(panel);
      updateGlobalStats();
      renderKpiTable();
    });
    panel.root.querySelector(`[data-clear-secondary="${regionId}"]`)?.addEventListener("click", () => {
      panel.selectedSecondaries = panel.selectedSecondaries.filter((s) => s.regionId !== regionId);
      refreshPanel(panel);
      updateGlobalStats();
      renderKpiTable();
    });
  }
}

function regionChartsHtml(bundle, { showRegionTitle }) {
  const regionId = bundle.config.region_id;
  const primaryTier = bundle.config.tiers[0];
  const secondaryTier = bundle.config.tiers[1];
  const isSwap = isSwapOverlay(bundle);
  const covCfg = getCoverageConfig(bundle);
  const chartLabel = isSwap
    ? covCfg.primary_chart_label
    : tierTitle(primaryTier, { plural: true });
  const title = showRegionTitle
    ? `<h2 class="region-charts-title">${bundle.config.display_name}</h2>`
    : "";
  const secondary = secondaryTier
    ? (
      `<section class="chart-block" data-secondary-block="${regionId}" aria-label="Stations by ${secondaryTier}" hidden>` +
      `<div class="chart-block-head">` +
      `<h2 data-secondary-title="${regionId}">${tierTitle(secondaryTier, { plural: true })}</h2>` +
      `<p class="chart-hint" data-secondary-hint="${regionId}"></p>` +
      `<button type="button" class="chart-clear" data-clear-secondary="${regionId}" hidden>Clear</button>` +
      `</div>` +
      `<div class="chart-scroll"><div data-secondary-box="${regionId}"><canvas data-secondary-canvas="${regionId}"></canvas></div></div>` +
      `</section>`
    )
    : "";

  let swapNotesHtml = "";
  if (isSwap) {
    const rows = bundle.primarySummary || [];
    const arcRow = rows.find((r) => r.operator === "ARC Ride");
    let arcCabinets = 0;
    if (arcRow && arcRow.cabinet_count !== undefined && arcRow.cabinet_count !== null) {
      arcCabinets = arcRow.cabinet_count;
    } else {
      const arcStations = (bundle.stations || []).filter((s) => s.operator === "ARC Ride");
      arcCabinets = arcStations.reduce((acc, s) => acc + (parseInt(s.cabinet_count, 10) || 0), 0);
    }
    swapNotesHtml =
      `<div class="chart-capacity-note">` +
      `<p class="chart-note">${escapeHtml(covCfg.capacity_note)}</p>` +
      `<p class="chart-cabinets">ARC Ride registered cabinets: <strong>${escapeHtml(String(arcCabinets))}</strong></p>` +
      `</div>`;
  }

  return (
    `<div class="region-charts" data-region-charts="${regionId}">` +
    title +
    `<section class="chart-block" aria-label="${escapeHtml(chartLabel)}">` +
    `<div class="chart-block-head">` +
    `<h2>${escapeHtml(chartLabel)}</h2>` +
    `<p class="chart-hint" data-primary-hint="${regionId}">Click a ${primaryTier} to drill down</p>` +
    `<button type="button" class="chart-clear" data-clear-primary="${regionId}" hidden>Clear selection</button>` +
    `</div>` +
    `<div class="chart-scroll"><div data-primary-box="${regionId}"><canvas data-primary-canvas="${regionId}"></canvas></div></div>` +
    swapNotesHtml +
    `</section>` +
    secondary +
    `</div>`
  );
}

function coveragePanelHtml(bundle) {
  if (!isSwapOverlay(bundle)) return "";
  const rows = bundle.primarySummary || [];
  const today = new Date();
  const covCfg = getCoverageConfig(bundle);
  const staleDays = covCfg.staleness_warning_days;
  const staleThresholdMs = staleDays * 24 * 60 * 60 * 1000;

  const operatorRows = rows.map((row) => {
    const op = row.operator || "Unknown";
    const meta = operatorMeta(op);
    const count = row.total_count || 0;
    const asOf = row.retrieved_on || "";

    let staleWarning = "";
    if (asOf) {
      const retrievedDate = new Date(asOf);
      if (!isNaN(retrievedDate.getTime())) {
        const diffMs = today.getTime() - retrievedDate.getTime();
        if (diffMs > staleThresholdMs) {
          staleWarning = `<span class="coverage-stale">⚠ Data older than ${staleDays} days</span>`;
        }
      }
    }

    return (
      `<div class="coverage-row">` +
      `<span class="coverage-op" style="color:${meta.color}">${escapeHtml(op)}</span>` +
      `<span class="coverage-count">${count} sites mapped</span>` +
      (asOf ? `<span class="coverage-asof">(as of ${escapeHtml(asOf)})</span>` : "") +
      staleWarning +
      `</div>`
    );
  }).join("");

  const spiroRow = rows.find((r) => r.operator === "Spiro");
  const m = spiroRow ? (spiroRow.total_count || 0) : 0;
  const k = spiroRow ? (spiroRow.excluded_invalid_coordinates ?? 0) : 0;
  const n = covCfg.spiro_map_listed?.count ?? "[N]";
  const dateRead = covCfg.spiro_map_listed?.date ?? "[date]";

  const spiroStatement = `Spiro's own map lists ${escapeHtml(String(n))} swap stations (${escapeHtml(String(dateRead))}), ${escapeHtml(String(m))} are shown, and ${escapeHtml(String(k))} were excluded for invalid coordinates.`;
  const spiroCoverageText =
    `<div class="coverage-reported">` +
    `<span class="coverage-reported-main">${spiroStatement}</span>` +
    `</div>`;

  return (
    `<section class="chart-block coverage-panel" aria-label="Coverage and limits">` +
    `<div class="chart-block-head">` +
    `<h2>Coverage &amp; Limits</h2>` +
    `</div>` +
    `<div class="coverage-content">` +
    `<div class="coverage-operators">${operatorRows}</div>` +
    spiroCoverageText +
    `<p class="coverage-disclaimer">This data has no status or live availability.</p>` +
    `</div>` +
    `</section>`
  );
}

function buildPanelElement(panelSpecs, { showLocalStats, showRegionTitles }) {
  const configs = panelSpecs.regions;
  const stationTypes = unionStationTypes(configs);
  const primaryTier = configs[0].tiers[0];
  const titleNames = configs.map((config) => config.display_name).join(" · ");
  const localStats = showLocalStats
    ? `<section class="panel-stats stats" aria-label="${titleNames} totals">${statsHtml(stationTypes, tierTitle(primaryTier, { plural: true }))}</section>`
    : "";
  const bundles = configs.map((config) => app.regionData.get(config.region_id));
  const isSwap = configs.some(isSwapOverlay);
  const initialLegend = isSwap ? swapLegendHtml(bundles) : legendHtml(stationTypes);
  const charts = configs.map((config) => {
    const bundle = app.regionData.get(config.region_id);
    const coverageHtml = isSwapOverlay(bundle) ? coveragePanelHtml(bundle) : "";
    return coverageHtml + regionChartsHtml(bundle, { showRegionTitle: showRegionTitles });
  }).join("");
  const section = document.createElement("section");
  section.className = "region-panel";
  section.dataset.cluster = panelSpecs.cluster;
  section.innerHTML =
    `${showLocalStats ? `<header class="panel-head"><h2 class="panel-title">${titleNames}</h2>${localStats}</header>` : ""}` +
    `<main class="stage">` +
    `<div class="map" aria-label="${titleNames} station map"></div>` +
    `<aside class="side-panel">` +
    `<div class="charts-stack">` +
    `<section class="spacing-block" data-candidate-spacing hidden>` +
    `<div class="chart-block-head">` +
    `<h2>Candidate spacing</h2>` +
    `<p class="chart-hint" data-spacing-hint></p>` +
    `</div>` +
    `<div class="spacing-scroll"><ul class="spacing-list" data-spacing-list></ul></div>` +
    `</section>` +
    `${charts}</div>` +
    `<ul class="legend">${initialLegend}</ul>` +
    `</aside>` +
    `</main>`;
  return section;
}

function mountPanel(panelSpecs, options) {
  const workspace = document.getElementById("workspace");
  const root = buildPanelElement(panelSpecs, options);
  workspace.appendChild(root);
  const bundles = panelSpecs.regions.map((config) => app.regionData.get(config.region_id));
  const charts = {};
  for (const bundle of bundles) {
    charts[`primary:${bundle.config.region_id}`] = { chart: null };
    if (bundle.config.tiers[1]) charts[`secondary:${bundle.config.region_id}`] = { chart: null };
  }
  const panel = {
    root,
    bundles,
    charts,
    map: null,
    boundaryLayer: null,
    labelLayer: null,
    stationLayer: null,
    candidateLayer: null,
    spacingLinkLayer: null,
    boundaryRenderer: null,
    selectedPrimaries: [],
    selectedSecondaries: [],
    focusedCandidateId: null,
    localStats: root.querySelector(".panel-stats"),
    resizeObserver: null,
  };

  const mapEl = root.querySelector(".map");
  panel.map = L.map(mapEl, { zoomControl: true, attributionControl: true });
  const bounds = unionBounds(bundles);
  panel.map.fitBounds(bounds, { animate: false, padding: [28, 28] });
  const basemap = L.maplibreGL({ style: BASEMAP_STYLE }).addTo(panel.map);
  panel.map.attributionControl.setPrefix(false);
  panel.map.attributionControl.addAttribution(
    '<a href="https://openfreemap.org/" target="_blank" rel="noopener noreferrer">OpenFreeMap</a> © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> · Road distances: <a href="https://project-osrm.org/" target="_blank" rel="noopener noreferrer">OSRM</a>'
  );

  bindPanelControls(panel);
  app.panels.push(panel);

  const paint = () => {
    refreshPanel(panel);
    syncMapViewport(panel, true);
    requestAnimationFrame(() => syncMapViewport(panel, true));
    setTimeout(() => syncMapViewport(panel, true), 150);
  };

  panel.resizeObserver = new ResizeObserver(() => {
    syncMapViewport(panel, !panel.selectedPrimaries.length && !panel.selectedSecondaries.length);
  });
  panel.resizeObserver.observe(mapEl);

  paint();
  const glMap = basemap.getMaplibreMap?.();
  if (glMap?.loaded?.()) paint();
  else if (glMap?.once) glMap.once("load", paint);
  else {
    paint();
    setTimeout(paint, 200);
  }
}

function formatRetrievedAt(value) {
  const date = new Date(value);
  if (!value || Number.isNaN(date.getTime())) return "";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const day = String(date.getUTCDate()).padStart(2, "0");
  const hours = String(date.getUTCHours()).padStart(2, "0");
  const minutes = String(date.getUTCMinutes()).padStart(2, "0");
  return `Updated ${months[date.getUTCMonth()]} ${day}, ${date.getUTCFullYear()} · ${hours}:${minutes} UTC`;
}

async function retrievedLabel(regionId) {
  if (retrievedLabels.has(regionId)) return retrievedLabels.get(regionId);
  let label = "";
  try {
    const response = await fetch(`${PUBLIC_ROOT}/${regionId}/manifest.json`, { cache: "no-store" });
    if (response.ok) {
      const manifest = await response.json();
      label = formatRetrievedAt(manifest.retrieved_at);
    }
  } catch {
    label = "";
  }
  retrievedLabels.set(regionId, label);
  return label;
}

async function updateBrand(configs) {
  const config = configs[0];
  const updated = document.getElementById("brand-updated");
  if (!config) {
    updated.hidden = true;
    updated.textContent = "";
    return;
  }
  let source = datasetLabel(config);
  if (app.manufacturer && app.manufacturer !== MANUFACTURER_ALL) {
    source = app.manufacturer;
  }
  document.getElementById("brand-eyebrow").textContent = source
    ? `${source} · ${config.display_name}`
    : config.display_name;
  document.title = `${config.display_name} EV Map`;
  const label = await retrievedLabel(config.region_id);
  updated.hidden = !label;
  updated.textContent = label;
}

function updateGlobalStats() {
  const root = document.getElementById("global-stats");
  const configs = selectedConfigs();
  if (configs.length === 0) {
    root.hidden = true;
    root.innerHTML = "";
    return;
  }
  root.hidden = false;
  const stationTypes = unionStationTypes(configs);
  const primaryTier = configs[0].tiers[0];
  root.innerHTML = statsHtml(stationTypes, tierTitle(primaryTier, { plural: true }));
  const stations = app.panels.flatMap((panel) => filteredStations(panel));
  fillStats(root, stations, primaryTier, stationTypes);
}

function renderCandidateToggle() {
  const root = document.getElementById("candidate-toggle");
  const available = selectedConfigs().some((config) => app.regionData.get(config.region_id)?.candidates?.length);
  root.hidden = !available;
  if (!available) {
    app.showCandidates = false;
    root.innerHTML = "";
    return;
  }
  const on = app.showCandidates ? " is-on" : "";
  root.innerHTML =
    `<button class="toggle${on}" data-candidates="tvs" aria-pressed="${app.showCandidates}">TVS candidates</button>`;
  root.querySelector("button").addEventListener("click", () => {
    app.showCandidates = !app.showCandidates;
    renderCandidateToggle();
    for (const panel of app.panels) refreshPanel(panel);
    updateGlobalStats();
    renderKpiTable();
  });
}

function renderTypeToggles(stationTypes) {
  const root = document.getElementById("type-toggles");
  if (!stationTypes.includes(app.stationType) && app.stationType !== "all") {
    app.stationType = "all";
  }
  const buttons = [
    `<button class="toggle${app.stationType === "all" ? " is-on" : ""}" data-type="all">All</button>`,
    ...stationTypes.map((typeName) => {
      const meta = typeMeta(typeName);
      const on = app.stationType === typeName ? " is-on" : "";
      return `<button class="toggle${on}" data-type="${typeName}">${meta.label}</button>`;
    }),
  ];
  root.innerHTML = buttons.join("");
  root.querySelectorAll("[data-type]").forEach((button) => {
    button.addEventListener("click", () => {
      app.stationType = button.dataset.type;
      applyManufacturerChoice(app.manufacturer);
      renderTypeToggles(unionStationTypes(selectedConfigs()));
      renderManufacturerSelect();
      for (const panel of app.panels) {
        if (panel.selectedSecondaries.length && !filteredStations(panel).length) {
          panel.selectedSecondaries = [];
        }
        refreshPanel(panel);
      }
      updateGlobalStats();
      renderKpiTable();
    });
  });
}

function orderedRegions() {
  return [...app.manifest.regions].sort((a, b) => {
    if (a.region_id === "kenya") return -1;
    if (b.region_id === "kenya") return 1;
    if (a.region_id === "kenya_swap") return -1;
    if (b.region_id === "kenya_swap") return 1;
    return a.display_name.localeCompare(b.display_name);
  });
}

function renderManufacturerSelect() {
  const root = document.getElementById("manufacturer-picker");
  applyManufacturerChoice(app.manufacturer);
  const operators = operatorsForSelection();
  if (operators.length < 2) {
    root.hidden = true;
    root.innerHTML = "";
    return;
  }
  const isSwap = selectedConfigs().some(isSwapOverlay);
  const labelText = isSwap ? "Operator" : "Manufacturer";
  const allText = isSwap ? "All operators" : "All manufacturers";
  const options = [
    `<option value="${MANUFACTURER_ALL}"${app.manufacturer === MANUFACTURER_ALL ? " selected" : ""}>${allText}</option>`,
    ...operators.map((name) => (
      `<option value="${escapeHtml(name)}"${app.manufacturer === name ? " selected" : ""}>${escapeHtml(name)}</option>`
    )),
  ];
  root.hidden = false;
  root.innerHTML =
    `<label class="region-select-label" for="manufacturer-select">${labelText}</label>` +
    `<select id="manufacturer-select" class="region-select" aria-label="${labelText}">${options.join("")}</select>`;
  root.querySelector("#manufacturer-select").addEventListener("change", (event) => {
    applyManufacturerChoice(event.target.value);
    renderManufacturerSelect();
    updateBrand(selectedConfigs());
    for (const panel of app.panels) refreshPanel(panel);
    updateGlobalStats();
    renderKpiTable();
  });
}

function renderRegionPicker() {
  const root = document.getElementById("region-picker");
  const options = orderedRegions().map((region) => {
    const selected = region.region_id === app.selectedRegionId ? " selected" : "";
    return `<option value="${region.region_id}"${selected}>${region.display_name}</option>`;
  }).join("");
  root.innerHTML =
    `<label class="region-select-label" for="region-select">Region</label>` +
    `<select id="region-select" class="region-select" aria-label="Region">${options}</select>`;
  root.querySelector("#region-select").addEventListener("change", async (event) => {
    app.selectedRegionId = event.target.value;
    await renderDashboard();
  });
}

async function ensureRegionData(configs) {
  const missing = configs.filter((config) => !app.regionData.has(config.region_id));
  const loaded = await Promise.all(missing.map(loadRegionBundle));
  for (const bundle of loaded) app.regionData.set(bundle.config.region_id, bundle);
}

async function renderDashboard() {
  const configs = selectedConfigs();
  await ensureRegionData(configs);
  const stationTypes = unionStationTypes(configs);

  await updateBrand(configs);
  renderRegionPicker();
  renderTypeToggles(stationTypes);
  renderManufacturerSelect();
  renderCandidateToggle();

  destroyPanels();
  const workspace = document.getElementById("workspace");
  workspace.classList.add("is-merge");
  workspace.classList.remove("is-grid");

  mountPanel(
    { cluster: configs[0].cluster, regions: configs },
    { showLocalStats: false, showRegionTitles: false }
  );
  updateGlobalStats();
  renderKpiTable();
}


// ---------------------------------------------------------------------------
// KPI Table (item 2)
// ---------------------------------------------------------------------------

function kpiTableModel(bundle) {
  const regionId = bundle.config.region_id;
  const primaryTier = bundle.config.tiers[0];
  const secondaryTier = bundle.config.tiers[1];
  const panel = app.panels[0];

  if (!panel) return { unitHeader: "Region", operators: [], rows: [] };

  const selectedPrimariesHere = panel.selectedPrimaries.filter((s) => s.regionId === regionId);
  const selectedSecondariesHere = panel.selectedSecondaries.filter((s) => s.regionId === regionId);

  let unitHeader;
  let units;
  if (selectedSecondariesHere.length && secondaryTier) {
    unitHeader = tierTitle(secondaryTier);
    const multiPrimary = selectedPrimariesHere.length > 1;
    units = selectedSecondariesHere.map(({ primary, secondary, secondaryTier: st }) => {
      const props = bundle.secondarySummary.find(
        (r) => r[primaryTier] === primary && r[st] === secondary
      );
      let label = unitDisplayName(props, st, secondary);
      if (multiPrimary) {
        const primaryProps = bundle.primarySummary.find((r) => r[primaryTier] === primary);
        label = `${label} (${unitDisplayName(primaryProps, primaryTier, primary)})`;
      }
      return {
        label,
        filterFn: (s) => s[primaryTier] === primary && s[st] === secondary,
      };
    });
  } else if (selectedPrimariesHere.length) {
    unitHeader = tierTitle(primaryTier);
    units = selectedPrimariesHere.map(({ primary, primaryTier: pt }) => {
      const props = bundle.primarySummary.find((r) => r[pt] === primary);
      return {
        label: unitDisplayName(props, pt, primary),
        filterFn: (s) => s[pt] === primary,
      };
    });
  } else {
    unitHeader = "Region";
    units = [{ label: bundle.config.display_name, filterFn: () => true }];
  }

  // Same filters as the map: type filter + manufacturer picker.
  const visible = bundle.stations.filter(
    (s) => (app.stationType === "all" || s.station_type === app.stationType) && matchesManufacturer(s)
  );
  // One column per manufacturer present in the region (just one if the picker is set).
  const operators = [...new Set(visible.map((s) => s.operator).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b));

  const rows = units.map(({ label, filterFn }) => {
    const subset = visible.filter(filterFn);
    const counts = Object.fromEntries(
      operators.map((op) => [op, subset.filter((s) => s.operator === op).length])
    );
    return { label, counts, total: subset.length };
  });
  return { unitHeader, operators, rows };
}

function renderKpiTable() {
  const root = document.getElementById("kpi-table");
  if (!root) return;
  const hide = () => {
    root.hidden = true;
    root.innerHTML = "";
  };

  const configs = selectedConfigs();
  const bundle = configs.length ? app.regionData.get(configs[0].region_id) : null;
  if (!bundle) return hide();

  const { unitHeader, operators, rows } = kpiTableModel(bundle);
  if (!rows.length) return hide();

  // With a single manufacturer the Total column would just repeat it.
  const single = operators.length === 1;
  const opHeads = operators.map((op) => `<th class="kpi-th">${escapeHtml(op)}</th>`).join("");
  const totalHead = single ? "" : `<th class="kpi-th kpi-th-total">Total</th>`;
  const header =
    `<tr><th class="kpi-th kpi-th-unit">${escapeHtml(unitHeader)}</th>${opHeads}${totalHead}</tr>`;

  if (rows.every((r) => r.total === 0)) {
    root.hidden = false;
    root.innerHTML =
      `<table class="kpi-table"><thead>${header}</thead><tbody><tr><td class="kpi-empty" ` +
      `colspan="${operators.length + (single ? 1 : 2)}">No stations for this filter</td></tr></tbody></table>`;
    return;
  }

  const cells = (counts, total, extra = "") =>
    operators.map((op) => `<td class="kpi-td kpi-td-count${extra}">${counts[op]}</td>`).join("") +
    (single ? "" : `<td class="kpi-td kpi-td-total${extra}">${total}</td>`);

  const body = rows
    .map(({ label, counts, total }) =>
      `<tr><td class="kpi-td kpi-td-unit">${escapeHtml(label)}</td>${cells(counts, total)}</tr>`)
    .join("");

  let totalRow = "";
  if (rows.length > 1) {
    const sums = Object.fromEntries(
      operators.map((op) => [op, rows.reduce((n, r) => n + r.counts[op], 0)])
    );
    const grand = rows.reduce((n, r) => n + r.total, 0);
    totalRow =
      `<tr class="kpi-total-row"><td class="kpi-td kpi-td-unit kpi-td-sum">Total</td>` +
      `${cells(sums, grand, " kpi-td-sum")}</tr>`;
  }

  root.hidden = false;
  root.innerHTML =
    `<table class="kpi-table"><thead>${header}</thead><tbody>${body}${totalRow}</tbody></table>`;
}

async function main() {
  if (TYPE_PARAM && TYPE_META[TYPE_PARAM]) app.stationType = TYPE_PARAM;
  if (MANUFACTURER_PARAM) app.manufacturer = MANUFACTURER_PARAM;
  const manifest = await fetch(`${PUBLIC_ROOT}/regions.json`, { cache: "no-store" }).then((response) => {
    if (!response.ok) throw new Error(`regions.json HTTP ${response.status}`);
    return response.json();
  });
  app.manifest = manifest;
  app.selectedRegionId = defaultRegionId(manifest.regions);
  await renderDashboard();
}

main().catch((error) => {
  document.body.innerHTML =
    `<p style="padding:40px;font:20px/1.4 IBM Plex Sans,sans-serif;color:#f8fafc;background:#070b14">` +
    `Could not load dashboard.<br><br>` +
    `Open <code>/dashboard/</code> from a server rooted at the repo, or open the Streamlit app. ` +
    `This page reads <code>../data/public</code>.<br><br>` +
    `<code>${error}</code></p>`;
});
