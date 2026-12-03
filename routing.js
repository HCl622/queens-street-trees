const osrm = "https://routing.openstreetmap.de/routed-foot/route/v1/driving/";
const digits = new Intl.NumberFormat("zh-CN");
const haversineTerm = (point, origin) => {
  const radians = Math.PI / 180;
  const latitude = (point[1] - origin[1]) * radians;
  const longitude = (point[0] - origin[0]) * radians;
  return Math.sin(latitude / 2) ** 2 +
    Math.cos(point[1] * radians) * Math.cos(origin[1] * radians) * Math.sin(longitude / 2) ** 2;
};

export function chooseDestination(origin, candidates, ranking) {
  let destination;
  for (const [code, { count, points }] of Object.entries(candidates ?? {})) {
    if (destination && ranking === "most" && count < destination.count) continue;
    for (const point of points) {
      const distance = haversineTerm(point, origin);
      const replaces = !destination || (ranking === "most" && count > destination.count) ||
        (distance < destination.distance && (ranking !== "most" || count === destination.count));
      if (replaces) destination = { code, count, point, distance };
    }
  }
  return destination;
}

function feature(type, coordinates, role) {
  return { type: "Feature", geometry: { type, coordinates }, properties: { role } };
}

async function walkingRoute(origin, target, signal) {
  const points = [origin, target].map(point => point.map(value => value.toFixed(6)).join(","));
  const url = osrm + points.join(";") + "?overview=full&geometries=geojson&steps=false&radiuses=100;100";
  const response = await fetch(url, { signal });
  const result = await response.json();
  if (result.code === "NoRoute" || result.code === "NoSegment") return null;
  if (!response.ok || result.routes?.[0]?.geometry?.type !== "LineString") {
    throw new Error("Invalid routing response");
  }
  return result.routes[0];
}

export function setupRouting(map, areas, species, loadTrees) {
  const form = document.getElementById("route-form");
  const pick = document.getElementById("route-pick");
  const clear = document.getElementById("route-clear");
  const speciesField = document.getElementById("route-species");
  const criterion = document.getElementById("route-criterion");
  const submit = document.getElementById("route-submit");
  const status = document.getElementById("route-result");
  const idleMessage = "先在地图上选一个出发点。";
  let choosing = false;
  let origin;
  let destination;
  let line;
  let request;
  let trees;
  let lastStarted = -Infinity;

  speciesField.append(...species.map(({ latin, name }) =>
    new Option(name === latin ? name : name + " · " + latin, latin)));
  pick.disabled = false;
  speciesField.disabled = false;
  criterion.disabled = false;

  function collection() {
    const features = [];
    if (line) features.push(feature("LineString", line, "line"));
    if (origin) features.push(feature("Point", origin, "start"));
    if (destination) features.push(feature("Point", destination.point, "finish"));
    return { type: "FeatureCollection", features };
  }

  function updateMap() {
    map.getSource("tree-route")?.setData(collection());
  }

  function updateButtons() {
    pick.disabled = Boolean(request);
    submit.disabled = !origin || !speciesField.value || Boolean(request) || choosing;
    clear.disabled = !origin && !choosing;
    pick.setAttribute("aria-pressed", String(choosing));
    pick.textContent = choosing ? "取消选点" : origin ? "重新选出发点" : "在地图上选出发点";
    map.getCanvas().style.cursor = choosing ? "crosshair" : "";
  }

  function resetRoute(message) {
    request?.abort();
    request = undefined;
    destination = undefined;
    line = undefined;
    status.textContent = message;
    updateMap();
    updateButtons();
  }

  function describeDestination(target) {
    return areas.get(target.code).name + " · 普查记录 " + digits.format(target.count) + " 株";
  }

  pick.addEventListener("click", () => {
    choosing = !choosing;
    status.textContent = choosing ? "请点击地图上的出发位置。" : origin ? "出发点已设置。" : idleMessage;
    updateButtons();
    if (choosing && matchMedia("(max-width: 830px)").matches) {
      map.getContainer().scrollIntoView({ block: "nearest" });
    }
  });
  clear.addEventListener("click", () => {
    choosing = false;
    origin = undefined;
    resetRoute(idleMessage);
  });
  for (const field of [speciesField, criterion]) {
    field.addEventListener("change", () => resetRoute(origin ? "可以规划步行路线。" : idleMessage));
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const start = origin;
    const latin = speciesField.value;
    const ranking = criterion.value;
    const controller = new AbortController();
    request = controller;
    destination = undefined;
    line = undefined;
    updateButtons();
    updateMap();
    status.textContent = "正在查找目标街区和步行路线…";
    let timeout;
    try {
      trees ??= loadTrees().catch(error => { trees = undefined; throw error; });
      const data = await trees;
      if (request !== controller) return;
      destination = chooseDestination(start, data[latin], ranking);
      if (!destination) {
        status.textContent = "该树种暂无可用的普查位置。";
        return;
      }
      updateMap();
      const target = describeDestination(destination);
      const wait = lastStarted + 1100 - performance.now();
      if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
      if (request !== controller) return;
      lastStarted = performance.now();
      timeout = setTimeout(() => controller.abort(), 15000);
      const route = await walkingRoute(start, destination.point, controller.signal);
      if (request !== controller) return;
      if (!route) {
        status.textContent = target + "。未找到步行路线，可尝试将出发点移到附近道路。";
        return;
      }
      line = route.geometry.coordinates;
      updateMap();
      const pathLength = route.distance < 1000 ? Math.round(route.distance) + " 米"
        : (route.distance / 1000).toFixed(2) + " 公里";
      status.textContent = target + "。步行 " + pathLength + "，约 " +
        Math.max(1, Math.round(route.duration / 60)) + " 分钟。";
      const extent = [[...start], [...start]];
      for (const point of [...line, destination.point]) {
        extent[0][0] = Math.min(extent[0][0], point[0]);
        extent[0][1] = Math.min(extent[0][1], point[1]);
        extent[1][0] = Math.max(extent[1][0], point[0]);
        extent[1][1] = Math.max(extent[1][1], point[1]);
      }
      map.fitBounds(extent, {
        padding: { top: 100, right: 38, bottom: 45, left: 38 }, maxZoom: 15, duration: 400,
      });
    } catch {
      if (request === controller) {
        status.textContent = destination
          ? describeDestination(destination) + "。步行服务暂时不可用，可稍后重试。"
          : "树种位置暂时无法加载，可稍后重试。";
      }
    } finally {
      clearTimeout(timeout);
      if (request === controller) {
        request = undefined;
        updateButtons();
      }
    }
  });

  return {
    choosing: () => choosing,
    useMapClick(lngLat) {
      if (!choosing) return false;
      choosing = false;
      origin = [lngLat.lng, lngLat.lat];
      resetRoute(speciesField.value ? "出发点已设置，可以规划路线。" : "出发点已设置，请选择树种。");
      if (matchMedia("(max-width: 830px)").matches) form.scrollIntoView({ block: "nearest" });
      return true;
    },
    addLayers() {
      map.addSource("tree-route", { type: "geojson", data: collection() });
      map.addLayer({
        id: "tree-route-casing", type: "line", source: "tree-route",
        filter: ["==", ["get", "role"], "line"],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#fff", "line-width": 8 },
      });
      map.addLayer({
        id: "tree-route-line", type: "line", source: "tree-route",
        filter: ["==", ["get", "role"], "line"],
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#3f4ec7", "line-width": 4.5 },
      });
      map.addLayer({
        id: "tree-route-points", type: "circle", source: "tree-route",
        filter: ["!=", ["get", "role"], "line"],
        paint: {
          "circle-radius": 7,
          "circle-color": ["match", ["get", "role"], "start", "#3f4ec7", "#a53f1e"],
          "circle-stroke-width": 2.5, "circle-stroke-color": "#fff",
        },
      });
    },
  };
}