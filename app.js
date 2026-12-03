import { MAPTILER_KEY } from "./config.js";

const byId = id => document.getElementById(id);
const count = new Intl.NumberFormat("zh-CN");
const bins = [
  { minimum: 0, color: "#e1f0d8", label: "< 15%" },
  { minimum: 15, color: "#acd5a5", label: "15%–<20%" },
  { minimum: 20, color: "#70ae80", label: "20%–<25%" },
  { minimum: 25, color: "#378457", label: "25%–<30%" },
  { minimum: 30, color: "#14543a", label: "≥ 30%" },
];
const missing = "#cdd5d2";
const bounds = [[-73.970, 40.535], [-73.690, 40.815]];
const fields = [byId("area-a"), byId("area-b")];
const active = ["", ""];
const defaultStyle = {
  version: 8, sources: {},
  layers: [{ id: "background", type: "background", paint: { "background-color": "#e8efed" } }],
};
let areas = new Map();
let map;

function element(tag, value, className) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function detail(code, index) {
  const section = element("section", undefined, "detail");
  section.append(element("span", index === 0 ? "A" : "B", index === 0 ? "badge a" : "badge b"));
  const area = areas.get(code);
  if (!area) {
    section.append(element("h3", "请选择社区"));
    return section;
  }
  section.append(element("h3", area.name));
  if (area.status === "special") {
    section.append(element("p", "特殊统计区，排除在社区比较之外。"));
    return section;
  }
  section.append(element("p", count.format(area.trees) + " 株有效记录 · " + area.species + " 个树种"));
  if (area.status === "low") {
    section.append(element("p", "有效记录不足 30 株。"));
    return section;
  }
  const leaders = area.top.filter(tree => tree.count === area.top[0].count);
  section.append(element("p", area.share.toFixed(1) + "%", "share"),
    element("p", leaders.map(tree => tree.name).join(" / ")));
  const list = element("ol", undefined, "species-list");
  list.setAttribute("aria-label", "排名前五的树种");
  for (const tree of area.top) {
    const row = element("li", tree.name);
    const share = tree.count / area.trees * 100;
    const bar = element("progress");
    bar.max = 100;
    bar.value = share;
    bar.setAttribute("aria-label", tree.name + "占比");
    row.append(element("span", share.toFixed(1) + "% · " + count.format(tree.count) + " 株"), bar);
    list.append(row);
  }
  section.append(list);
  return section;
}

function updateSelection(index, code) {
  active[index] = code;
  if (code && code === active[1 - index]) active[1 - index] = "";
  fields.forEach((field, slot) => { field.value = active[slot]; });
  byId("details").replaceChildren(...active.map(detail));
  const [a, b] = active.map(value => areas.get(value));
  let comparison = "";
  if (a?.status === "ok" && b?.status === "ok") {
    const difference = Math.abs(a.share - b.share).toFixed(1);
    const sameLeader = a.top[0].latin === b.top[0].latin;
    const tied = [a, b].some(area => area.top[1]?.count === area.top[0].count);
    comparison = "最常见树种占比相差 " + difference + " 个百分点。";
    if (!tied) comparison += sameLeader ? " 两地最常见树种相同。" : " 两地最常见树种不同。";
  }
  byId("comparison").textContent = comparison;
  if (map?.getLayer("area-a")) {
    active.forEach((value, slot) => {
      map.setFilter(slot === 0 ? "area-a" : "area-b", ["==", ["get", "code"], value]);
    });
  }
}

async function readJson(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error("HTTP " + response.status + " " + path);
  return response.json();
}

async function initialize() {
  const [data, geometry] = await Promise.all([
    readJson("./data/summary.json"), readJson("./data/queens.geojson"),
  ]);
  areas = new Map(data.areas.map(area => [area.code, area]));
  const available = data.areas.filter(area => area.status !== "special")
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
  fields.forEach((field, index) => {
    field.append(...available.map(area => new Option(area.name, area.code)));
    field.disabled = false;
    field.addEventListener("change", () => updateSelection(index, field.value));
  });
  byId("method-summary").textContent = "皇后区共下载 " + count.format(data.rawRecords) +
    " 条普查记录，其中 " + count.format(data.includedTrees) + " 株纳入统计。记录日期为 " +
    data.firstDate + " 至 " + data.lastDate + "。空间单位为 2010 年 NTA。";
  updateSelection(0, "");
  const { Map: MapTilerMap, MapStyle, config, NavigationControl, ScaleControl } = await import(
    "https://cdn.maptiler.com/maptiler-sdk-js/v5.0.0/maptiler-sdk.min.mjs"
  );
  const hasKey = Boolean(MAPTILER_KEY);
  config.apiKey = MAPTILER_KEY;
  config.session = hasKey;
  map = new MapTilerMap({
    container: "map", bounds, fitBoundsOptions: { padding: 30 },
    style: hasKey ? MapStyle.DATAVIZ.LIGHT : defaultStyle,
    navigationControl: false, geolocateControl: false, scaleControl: false,
    maptilerLogo: hasKey, maxZoom: 16, minZoom: 8,
  });
  map.addControl(new NavigationControl({ showCompass: false }), "bottom-right");
  map.addControl(new ScaleControl({ unit: "metric" }), "bottom-left");
  const mapStatus = byId("map-state");
  let fallback = !hasKey;
  function announceStatus() {
    mapStatus.textContent = fallback ? "底图未连接 · 专题图层可用" : "";
  }
  map.on("error", event => {
    if (!fallback && !map.getSource("districts")) {
      fallback = true;
      map.setStyle(defaultStyle);
    }
    if (map.getSource("districts")) {
      mapStatus.textContent = "部分地图资源暂未加载";
    }
  });
  map.on("style.load", () => {
    if (map.getSource("districts")) return;
    map.addSource("districts", { type: "geojson", data: geometry });
    const ramp = ["step", ["get", "share"], bins[0].color,
      ...bins.slice(1).flatMap(bin => [bin.minimum, bin.color])];
    map.addLayer({
      id: "district-fill", type: "fill", source: "districts",
      paint: { "fill-color": ["case", ["<", ["get", "share"], 0], missing, ramp], "fill-opacity": .76 },
    });
    map.addLayer({
      id: "district-edge", type: "line", source: "districts",
      paint: { "line-color": "#355746", "line-width": .8, "line-opacity": .7 },
    });
    ["#325b96", "#94451f"].forEach((color, index) => {
      map.addLayer({
        id: index === 0 ? "area-a" : "area-b", type: "line", source: "districts",
        filter: ["==", ["get", "code"], active[index]],
        paint: { "line-color": color, "line-width": 3.5 },
      });
    });
    announceStatus();
  });
  map.on("click", "district-fill", event => {
    const { code, status } = event.features[0].properties;
    if (status === "special") {
      mapStatus.textContent = "此区域为机场或公园等特殊统计区。";
      return;
    }
    announceStatus();
    if (!active.includes(code)) updateSelection(active[0] ? 1 : 0, code);
  });
  map.on("mouseenter", "district-fill", () => { map.getCanvas().style.cursor = "pointer"; });
  map.on("mouseleave", "district-fill", () => { map.getCanvas().style.cursor = ""; });
  byId("reset-map").disabled = false;
  byId("reset-map").addEventListener("click", () => {
    map.fitBounds(bounds, { padding: 30, duration: 350 });
  });
}

for (const { color, label } of [...bins, { color: missing, label: "记录不足或特殊区" }]) {
  const row = element("div", undefined, "legend-row");
  const swatch = element("span", undefined, "swatch");
  swatch.style.backgroundColor = color;
  row.append(swatch, element("span", label));
  byId("legend-items").append(row);
}
initialize().catch(() => {
  byId("map-state").textContent = "地图资源加载失败，请刷新页面重试。";
});
