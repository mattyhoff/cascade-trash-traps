/* Storm Drain Trash Trap Monitoring — static dashboard.
   Reads data.json (totals per trap site per month, written by
   export_static_data.R) and draws the totals, map and charts. */

(function () {
  "use strict";

  const LBS_PER_KG = 2.20462;
  const MAP_IDLE_MS = 60 * 1000;   // map returns to its starting view after this long idle
  const CITIES = {
    rochester: { center: [43.1711, -77.60917], zoom: 11 },
    buffalo:   { center: [42.931598, -78.842035], zoom: 11 },
    syracuse:  { center: [43.0481, -76.1474], zoom: 12 }
  };
  const COLORS = {
    ink: "#0D2137", soft: "#3B6680", blue: "#0095D5", deep: "#0060A8",
    teal: "#00CEB8", grid: "#E0EFF8", zero: "#C5E0F5",
    selected: "#F76902", noData: "#8A99A6"
  };
  const PLOT_FONT = { family: "Montserrat, system-ui, sans-serif", color: COLORS.ink, size: 12 };
  const PLOT_CONFIG = { displayModeBar: false, responsive: true };

  const state = {
    unit: "lbs", site: "ALL", from: null, to: null, chart: "cat", mass: "wet"
  };

  let data = null;
  let months = [];          // every month from the first collection to today, "YYYY-MM"
  let map = null;
  let markerLayer = null;
  const markers = new Map();

  const $ = (id) => document.getElementById(id);

  /* ---------- Formatting ---------- */

  const fmt1 = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const fmt0 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
  const monthName = new Intl.DateTimeFormat("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
  const longDate = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

  const toUnit = (kg) => (state.unit === "lbs" ? kg * LBS_PER_KG : kg);
  const massText = (kg) => fmt1.format(toUnit(kg)) + " " + state.unit;
  const massHTML = (kg) => fmt1.format(toUnit(kg)) + '<span class="unit">' + state.unit + "</span>";
  const monthLabel = (ym) => monthName.format(new Date(ym + "-01T00:00:00Z"));
  const plural = (n, word) => fmt0.format(n) + " " + word + (n === 1 ? "" : "s");

  function escapeHTML(s) {
    return String(s).replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function ym(date) {
    return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0");
  }
  function addMonths(ymStr, n) {
    const [y, m] = ymStr.split("-").map(Number);
    return ym(new Date(y, m - 1 + n, 1));
  }

  function siteLabel(site) {
    return site.name && site.name !== site.id ? site.id + " · " + site.name : site.id;
  }
  function siteByName(name) {
    return data.sites.find((s) => s.name === name);
  }

  /* ---------- Aggregation ---------- */

  const inRange = (r) => r.month >= state.from && r.month <= state.to;
  const periodRows = () => data.rows.filter(inRange);
  const selectedRows = () =>
    periodRows().filter((r) => state.site === "ALL" || r.site === state.site);

  function sumBy(rows, key) {
    let t = 0;
    for (const r of rows) t += r[key] || 0;
    return t;
  }

  /* ---------- Headline (all time) ---------- */

  function renderHeadline() {
    const rows = data.rows;
    const sitesWithData = new Set(rows.map((r) => r.site)).size;
    const first = monthName.format(new Date(data.firstDate + "T00:00:00Z"));
    $("headline-text").innerHTML =
      "Since " + first + ", trash traps at " + sitesWithData + " storm drains have caught " +
      "<strong>" + escapeHTML(massText(sumBy(rows, "wet"))) + "</strong> of wet debris, and " +
      "<strong>" + fmt0.format(sumBy(rows, "items")) + "</strong> items have been sorted and counted.";
  }

  /* ---------- Totals for the selection ---------- */

  function renderTotals() {
    const rows = selectedRows();
    const events = sumBy(rows, "events");
    const measured = (k) => fmt0.format(sumBy(rows, k)) + " of " + plural(events, "event") + " measured";

    $("stat-wet").innerHTML = massHTML(sumBy(rows, "wet"));
    $("note-wet").textContent = plural(events, "collection event");
    $("stat-organic").innerHTML = massHTML(sumBy(rows, "organic"));
    $("note-organic").textContent = measured("organicN");
    $("stat-anthro").innerHTML = massHTML(sumBy(rows, "anthro"));
    $("note-anthro").textContent = measured("anthroN");
    $("stat-plastic").innerHTML = massHTML(sumBy(rows, "plastic"));
    $("note-plastic").textContent = measured("plasticN");

    const range = state.from === state.to
      ? monthLabel(state.from)
      : monthLabel(state.from) + " – " + monthLabel(state.to);
    const site = state.site === "ALL" ? "All sites" : siteLabel(siteByName(state.site) || { id: state.site });
    $("selection-summary").textContent = range + " · " + site;
  }

  /* ---------- Map ---------- */

  /* After a period with no map activity, return to the starting view
     (Rochester), close any open popup and switch scroll-zoom back off.
     The site and date filters are left as they are. */
  function initSnapBack() {
    const home = CITIES.rochester;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let timer = null;
    let snapping = false;

    const atHome = () =>
      map.getZoom() === home.zoom &&
      map.getCenter().distanceTo(L.latLng(home.center)) < 50;   // metres

    function snapBack() {
      map.closePopup();
      map.scrollWheelZoom.disable();
      if (atHome()) return;
      snapping = true;
      if (reduceMotion) map.setView(home.center, home.zoom);
      else map.flyTo(home.center, home.zoom, { duration: 1.2 });
      map.once("moveend", () => { snapping = false; });
    }

    function restart() {
      if (snapping) return;
      clearTimeout(timer);
      timer = setTimeout(snapBack, MAP_IDLE_MS);
    }

    // Any interaction with the map, or anything that moves it, restarts the clock.
    map.on("movestart zoomstart popupopen", restart);
    const el = map.getContainer();
    for (const ev of ["pointerdown", "pointermove", "wheel", "keydown", "focusin"])
      el.addEventListener(ev, restart, { passive: true });
    restart();
  }

  function initMap() {
    map = L.map("map", { scrollWheelZoom: false, zoomControl: true })
      .setView(CITIES.rochester.center, CITIES.rochester.zoom);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);
    map.on("click", () => map.scrollWheelZoom.enable());
    initSnapBack();
    markerLayer = L.layerGroup().addTo(map);
    // "Show all sites" button inside the open popup (its content is replaced on every render)
    $("map").addEventListener("click", (e) => {
      if (e.target.closest("button[data-clear]")) { map.closePopup(); selectSite("ALL"); }
    });

    for (const site of data.sites) {
      if (!Number.isFinite(site.lat) || !Number.isFinite(site.lon)) continue;
      const m = L.circleMarker([site.lat, site.lon], { radius: 6, weight: 2, opacity: 1 })
        .bindTooltip("", { direction: "top", offset: [0, -6] })
        .bindPopup("");
      m.on("click", () => selectSite(site.name, false));
      m.addTo(markerLayer);
      markers.set(site.name, { marker: m, site });
    }
  }

  function renderMap() {
    // Map popups follow the date range only, so every site can be compared.
    const totals = new Map();
    for (const r of periodRows()) {
      const t = totals.get(r.site) || { wet: 0, events: 0 };
      t.wet += r.wet || 0;
      t.events += r.events;
      totals.set(r.site, t);
    }
    for (const [name, { marker, site }] of markers) {
      const t = totals.get(name) || { wet: 0, events: 0 };
      const isSel = state.site === name;
      const color = isSel ? COLORS.selected : (t.wet > 0 ? COLORS.blue : COLORS.noData);
      marker.setStyle({
        color: isSel ? "#FFFFFF" : color,
        fillColor: color,
        fillOpacity: isSel ? 1 : 0.7,
        weight: isSel ? 3 : 2,
        radius: isSel ? 9 : 6
      });
      if (isSel) marker.bringToFront();

      const label = escapeHTML(siteLabel(site));
      const detail = t.events === 0
        ? "No collections in this period"
        : plural(t.events, "collection") + " · " + escapeHTML(massText(t.wet)) + " wet mass";
      marker.setTooltipContent(label + " · " + detail);
      marker.setPopupContent(
        '<div class="trap-pop"><strong>' + label + "</strong><p>" + detail + "</p>" +
        (isSel ? '<button type="button" data-clear>Show all sites</button>' : "") + "</div>"
      );
    }
  }

  /* ---------- Items chart ---------- */

  function lerpColor(a, b, t) {
    const pa = a.match(/\w\w/g).map((h) => parseInt(h, 16));
    const pb = b.match(/\w\w/g).map((h) => parseInt(h, 16));
    return "#" + pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, "0")).join("");
  }

  function renderItems() {
    const isMat = state.chart === "mat";
    const names = isMat ? data.materials : data.categories;
    const key = isMat ? "mat" : "cat";
    const totals = names.map(() => 0);
    for (const r of selectedRows()) r[key].forEach((v, i) => { totals[i] += v || 0; });

    const pairs = names.map((n, i) => ({ n, v: totals[i] }))
      .filter((p) => p.v > 0)
      .sort((a, b) => a.v - b.v);

    const where = state.site === "ALL" ? "All sites" : siteLabel(siteByName(state.site) || { id: state.site });
    $("items-title").textContent = (isMat ? "Materials found — " : "Items found — ") + where;

    const el = $("items-chart");
    const empty = pairs.length === 0;
    $("items-empty").hidden = !empty;
    el.hidden = empty;
    if (empty) { Plotly.purge(el); return; }

    const n = pairs.length;
    Plotly.react(el, [{
      type: "bar",
      orientation: "h",
      x: pairs.map((p) => p.v),
      y: pairs.map((p) => p.n),
      marker: {
        color: pairs.map((_, i) => lerpColor(COLORS.teal, COLORS.blue, n === 1 ? 1 : i / (n - 1))),
        line: { color: "#FFFFFF", width: 0.8 }
      },
      hovertemplate: "<b>%{y}</b><br>%{x:,} items<extra></extra>"
    }], {
      paper_bgcolor: "#FFFFFF", plot_bgcolor: "#FFFFFF",
      font: { ...PLOT_FONT, size: 11 },
      xaxis: { title: { text: "Items counted", font: { size: 11, color: COLORS.soft } },
               gridcolor: COLORS.grid, zerolinecolor: COLORS.zero, tickformat: ",d", fixedrange: true },
      yaxis: { automargin: true, ticksuffix: "  ", fixedrange: true },
      margin: { l: 10, r: 15, t: 6, b: 44 },
      bargap: 0.25,
      hoverlabel: { bgcolor: COLORS.deep, bordercolor: COLORS.deep, font: { color: "#FFFFFF", family: PLOT_FONT.family } }
    }, PLOT_CONFIG);
  }

  /* ---------- Time chart ---------- */

  function renderTime() {
    const key = state.mass === "wet" ? "wet" : "anthro";
    const byMonth = new Map();
    for (const r of selectedRows()) byMonth.set(r.month, (byMonth.get(r.month) || 0) + (r[key] || 0));
    const ms = [...byMonth.keys()].sort();

    const el = $("time-chart");
    const empty = ms.length === 0;
    $("time-empty").hidden = !empty;
    el.hidden = empty;
    if (empty) { Plotly.purge(el); return; }

    const yLabel = (state.mass === "wet" ? "Wet mass" : "Human-made dry mass") + " (" + state.unit + ")";
    Plotly.react(el, [{
      type: "scatter",
      mode: "lines+markers",
      x: ms.map((m) => m + "-01"),
      y: ms.map((m) => toUnit(byMonth.get(m))),
      line: { color: COLORS.blue, width: 2 },
      marker: { color: COLORS.blue, size: 6, line: { color: "#FFFFFF", width: 1.5 } },
      fill: "tozeroy",
      fillcolor: "rgba(0,149,213,0.10)",
      hovertemplate: "<b>%{x|%b %Y}</b><br>%{y:,.1f} " + state.unit + "<extra></extra>"
    }], {
      paper_bgcolor: "#FFFFFF", plot_bgcolor: "#FFFFFF",
      font: PLOT_FONT,
      xaxis: { gridcolor: COLORS.grid, zerolinecolor: COLORS.zero, fixedrange: true },
      yaxis: { title: { text: yLabel, font: { size: 11, color: COLORS.soft } },
               gridcolor: COLORS.grid, zerolinecolor: COLORS.zero, rangemode: "tozero",
               tickformat: ",", fixedrange: true, automargin: true, ticksuffix: " " },
      margin: { l: 10, r: 10, t: 10, b: 36 },
      hoverlabel: { bgcolor: COLORS.deep, bordercolor: COLORS.deep, font: { color: "#FFFFFF", family: PLOT_FONT.family } }
    }, PLOT_CONFIG);
  }

  /* ---------- Controls ---------- */

  function fillSelects() {
    const site = $("site");
    site.innerHTML = '<option value="ALL">All sites</option>' +
      [...data.sites].sort((a, b) => a.id.localeCompare(b.id))
        .map((s) => '<option value="' + escapeHTML(s.name) + '">' + escapeHTML(siteLabel(s)) + "</option>")
        .join("");

    const opts = months.map((m) => '<option value="' + m + '">' + monthLabel(m) + "</option>").join("");
    $("from").innerHTML = opts;
    $("to").innerHTML = opts;
  }

  function syncControls() {
    $("site").value = state.site;
    $("from").value = state.from;
    $("to").value = state.to;
    document.querySelectorAll("[data-unit]").forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.unit === state.unit)));
    document.querySelectorAll("[data-chart]").forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.chart === state.chart)));
    document.querySelectorAll("[data-mass]").forEach((b) =>
      b.setAttribute("aria-pressed", String(b.dataset.mass === state.mass)));
    const quick = quickRanges();
    document.querySelectorAll("[data-range]").forEach((b) => {
      const r = quick[b.dataset.range];
      b.setAttribute("aria-pressed", String(r.from === state.from && r.to === state.to));
    });
  }

  function quickRanges() {
    const now = ym(new Date());
    const clamp = (m) => (m < months[0] ? months[0] : m);
    return {
      ytd:   { from: clamp(now.slice(0, 4) + "-01"), to: now },
      last3: { from: clamp(addMonths(now, -3)), to: now },
      all:   { from: months[0], to: months[months.length - 1] }
    };
  }

  function render() {
    syncControls();
    renderTotals();
    renderMap();
    renderItems();
    renderTime();
  }

  function selectSite(name, pan) {
    state.site = name;
    render();
    if (pan && name !== "ALL") {
      const entry = markers.get(name);
      if (entry) map.panTo(entry.marker.getLatLng());
    }
  }

  function bindControls() {
    $("site").addEventListener("change", (e) => selectSite(e.target.value, true));
    $("from").addEventListener("change", (e) => {
      state.from = e.target.value;
      if (state.from > state.to) state.to = state.from;
      render();
    });
    $("to").addEventListener("change", (e) => {
      state.to = e.target.value;
      if (state.to < state.from) state.from = state.to;
      render();
    });
    document.querySelectorAll("[data-range]").forEach((b) => b.addEventListener("click", () => {
      Object.assign(state, quickRanges()[b.dataset.range]);
      render();
    }));
    document.querySelectorAll("[data-unit]").forEach((b) => b.addEventListener("click", () => {
      state.unit = b.dataset.unit;
      renderHeadline();
      render();
    }));
    document.querySelectorAll("[data-chart]").forEach((b) => b.addEventListener("click", () => {
      state.chart = b.dataset.chart;
      syncControls();
      renderItems();
    }));
    document.querySelectorAll("[data-mass]").forEach((b) => b.addEventListener("click", () => {
      state.mass = b.dataset.mass;
      syncControls();
      renderTime();
    }));
    document.querySelectorAll("[data-city]").forEach((b) => b.addEventListener("click", () => {
      const c = CITIES[b.dataset.city];
      map.setView(c.center, c.zoom);
    }));
  }

  /* ---------- Start ---------- */

  async function start() {
    document.body.classList.add("loading");
    try {
      const res = await fetch("data.json", { cache: "no-cache" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      data = await res.json();
    } catch (err) {
      console.error("Could not load data.json", err);
      document.body.classList.remove("loading");
      $("headline-text").textContent = "Collection data is unavailable right now.";
      $("load-error").hidden = false;
      return;
    }

    const firstMonth = data.firstDate.slice(0, 7);
    const lastMonth = [ym(new Date()), data.lastDate.slice(0, 7)].sort()[1];
    for (let m = firstMonth; m <= lastMonth; m = addMonths(m, 1)) months.push(m);
    state.from = firstMonth;
    state.to = lastMonth;

    $("foot-text").textContent =
      "Figures are totals per trap site and month. Data is updated weekly; the latest collection included is from " +
      longDate.format(new Date(data.lastDate + "T00:00:00Z")) + ".";

    fillSelects();
    initMap();
    bindControls();
    renderHeadline();
    render();
    document.body.classList.remove("loading");
  }

  start();
})();
