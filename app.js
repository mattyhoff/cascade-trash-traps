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
    ink: "#0D2137", soft: "#3B6680", blue: "#0B7AFF", deep: "#0060A8",
    cyan: "#0FBAEC", grid: "#E0EFF8", zero: "#C5E0F5",
    selected: "#F76902", noData: "#8A99A6"
  };
  const PLOT_FONT = { family: "'Source Sans 3', system-ui, sans-serif", color: COLORS.ink, size: 12 };
  const PLOT_CONFIG = { displayModeBar: false, responsive: true };
  const HAS_PLOTLY = typeof window.Plotly !== "undefined";
  const HAS_LEAFLET = typeof window.L !== "undefined";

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

  /* ---------- Plain-language names ----------
     Names and examples come from the "Dropdown Info" sheet of the sorting
     datasheet, which lists the items sorted into each category. */

  const CATEGORY_INFO = {
    "Infrastructure":       ["Road & building debris", "gravel, asphalt, brick, concrete, bits of vehicles and construction material"],
    "Plastic misc":         ["Plastic bits", "broken pieces of plastic film, foam and hard plastic"],
    "Tobacco":              ["Cigarette butts & tobacco", "cigarette and cigar butts, plastic tips, wrappers, packs, matches, lighters, e-cigarettes"],
    "Paper":                ["Paper", "napkins, receipts, flyers, lottery tickets, scraps of paper and cardboard"],
    "Snack":                ["Snack & candy wrappers", "candy, gum and snack packaging, foil scraps"],
    "Beverage":             ["Drink containers", "cans, bottles, caps, straws, juice boxes, six-pack rings, broken glass"],
    "Processed inorganics": ["Glass, foil & metal bits", "bits of glass, foil and metal, and other man-made material"],
    "Other packaging":      ["Boxes & packaging", "cardboard, packing foam, clamshells, strapping bands"],
    "Residential":          ["Household items", "toys, household articles, electronic waste"],
    "Processed organics":   ["Food scraps, gum & wood chips", "food waste, popsicle sticks, chewing gum, mulch"],
    "Take out":             ["Takeout items", "condiment packets, plastic utensils, plates, napkins"],
    "Bags":                 ["Bags", "shopping bags, pet waste bags, sandwich bags"],
    "Cups":                 ["Cups & lids", "plastic, paper and foam cups, lids"],
    "Drug paraphernalia":   ["Needles & drug items", "syringes, needles, small vials and bags, cannabis packaging"],
    "PPE/Hygiene":          ["Masks, gloves & hygiene", "masks, gloves, razors, cotton swabs, diapers, hygiene products"],
    "Food wrappers":        ["Food wrappers", "food wrappers of all kinds"],
    "Other containers":     ["Cans & jars", "food cans, jars, lids, aerosol cans"],
    "Trays":                ["Food trays", "foam, paper and plastic trays"],
    "Fishing":              ["Fishing gear", "fishing line, nets, lures"],
    "Fabric":               ["Clothing & fabric", "clothing, cloth shoes, other cloth"],
    "Rubber Items":         ["Rubber", "tire and rubber pieces, rubber shoes, balloons"]
  };
  const MATERIAL_INFO = {
    "Plastic":             ["Plastic", "plastic only"],
    "Plastic/Fiber":       ["Plastic + paper", "plastic joined with paper or wood fiber, like cigarette butts"],
    "Plastic/Metal":       ["Plastic + metal", "plastic joined with metal, like foil-lined packets"],
    "Plastic/Fiber/Metal": ["Plastic + paper + metal", "plastic, paper and metal combined"],
    "Metal":               ["Metal", "metal only"],
    "Metal/Fiber":         ["Metal + paper", "metal joined with paper or wood fiber"],
    "Metal/Fiber/Glass":   ["Metal + paper + glass", "metal, paper and glass combined"],
    "Glass":               ["Glass", "glass only"],
    "Organic":             ["Natural material", "natural material such as food or wood"],
    "Cloth":               ["Cloth", "fabric"],
    "Rubber":              ["Rubber", "rubber only"]
  };
  const friendly = (info, name) => (info[name] ? info[name][0] : name);
  const examples = (info, name) => (info[name] ? info[name][1] : "");
  const pct = (part, whole) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
  function listText(items) {
    if (items.length <= 1) return items.join("");
    return items.slice(0, -1).join(", ") + " and " + items[items.length - 1];
  }

  /* Draw a chart, or fall back to its table when the charting library is missing or fails. */
  function drawChart(el, traces, layout) {
    if (HAS_PLOTLY) {
      try { Plotly.react(el, traces, layout, PLOT_CONFIG); return; }
      catch (err) { console.error("Chart failed to draw", err); }
    }
    chartFallback(el);
  }
  function clearChart(el) {
    if (HAS_PLOTLY) { try { Plotly.purge(el); } catch (err) { /* nothing drawn */ } }
  }
  function chartFallback(el) {
    el.hidden = true;
    const panel = el.closest(".panel");
    const details = panel.querySelector(".chart-table");
    if (details) details.open = true;
    if (!panel.querySelector(".chart-fallback")) {
      const p = document.createElement("p");
      p.className = "fallback chart-fallback";
      p.textContent = "The chart couldn’t load, so the figures are shown as a table instead.";
      el.after(p);
    }
  }

  /* ---------- Opening (all-time totals) ---------- */

  function renderSplash() {
    const rows = data.rows;
    const traps = new Set(rows.map((r) => r.site)).size;
    const first = monthName.format(new Date(data.firstDate + "T00:00:00Z"));
    const pieces = sumBy(rows, "items");
    $("splash-proof").innerHTML =
      "Since " + first + ", " + traps + " traps have caught <strong>" +
      escapeHTML(massText(sumBy(rows, "wet"))) + "</strong> of trash, leaves and grit (weighed wet), and <strong>" +
      fmt0.format(pieces) + "</strong> pieces of trash have been sorted and counted.";
    $("drain-tag").textContent = fmt0.format(pieces) + " pieces";
    $("drain-tag-sub").textContent = "caught so far";
  }

  /* ---------- Totals for the selection ---------- */

  function renderTotals() {
    const rows = selectedRows();
    const events = sumBy(rows, "events");
    const measured = (k) => {
      const n = sumBy(rows, k);
      return n === events ? "Weighed in every collection" : "Weighed in " + fmt0.format(n) + " of " + plural(events, "collection");
    };

    $("stat-wet").innerHTML = massHTML(sumBy(rows, "wet"));
    $("note-wet").textContent = "From " + plural(events, "collection");
    $("stat-organic").innerHTML = massHTML(sumBy(rows, "organic"));
    $("note-organic").textContent = measured("organicN");
    $("stat-anthro").innerHTML = massHTML(sumBy(rows, "anthro"));
    $("note-anthro").textContent = measured("anthroN");
    $("stat-plastic").innerHTML = massHTML(sumBy(rows, "plastic"));
    $("note-plastic").textContent = measured("plasticN");

    const range = state.from === state.to
      ? monthLabel(state.from)
      : monthLabel(state.from) + " – " + monthLabel(state.to);
    const site = state.site === "ALL" ? "All traps" : siteLabel(siteByName(state.site) || { id: state.site });
    $("selection-summary").textContent = range + " · " + site;
  }

  /* ---------- Map ---------- */

  /* After a period with no activity anywhere on the page, go back to the start:
     the map returns to Rochester with its popup closed and scroll-zoom off, and
     the filters return to all traps and all dates. Units and chart views stay. */
  function initSnapBack() {
    const home = CITIES.rochester;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let timer = null;
    let snapping = false;

    const atHome = () =>
      map.getZoom() === home.zoom &&
      map.getCenter().distanceTo(L.latLng(home.center)) < 50;   // metres

    function resetFilters() {
      const all = quickRanges().all;
      if (state.site === "ALL" && state.from === all.from && state.to === all.to) return;
      state.site = "ALL";
      Object.assign(state, all);
      render();
    }

    function snapBack() {
      map.closePopup();
      map.scrollWheelZoom.disable();
      resetFilters();
      if (atHome()) return;
      snapping = true;
      if (reduceMotion) map.setView(home.center, home.zoom);
      else map.flyTo(home.center, home.zoom, { duration: 1.2 });
      map.once("moveend", () => { snapping = false; restart(); });   // catches a choice made mid-flight
    }

    function restart() {
      if (snapping) return;
      clearTimeout(timer);
      timer = setTimeout(snapBack, MAP_IDLE_MS);
    }

    // Anything the visitor does on the page, or anything that moves the map, restarts the clock,
    // so choices are not cleared while someone is reading the charts below.
    map.on("movestart zoomstart popupopen", restart);
    for (const ev of ["pointerdown", "pointermove", "wheel", "touchmove", "scroll", "keydown", "focusin", "change"])
      document.addEventListener(ev, restart, { passive: true, capture: true });
    restart();
  }

  function initMap() {
    if (!HAS_LEAFLET) {
      $("map").hidden = true;
      $("map-fallback").hidden = false;
      document.querySelector(".map-foot").hidden = true;
      return;
    }
    map = L.map("map", { scrollWheelZoom: false, zoomControl: true })
      .setView(CITIES.rochester.center, CITIES.rochester.zoom);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
    }).addTo(map);
    map.on("click", () => map.scrollWheelZoom.enable());
    // The map panel grows with the chart beside it (e.g. when its table opens): redraw tiles to fill it.
    if ("ResizeObserver" in window) {
      let frame = 0;
      new ResizeObserver(() => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => map.invalidateSize({ pan: false }));
      }).observe(map.getContainer());
    }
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
        .bindPopup("", { autoPanPaddingTopLeft: [64, 12], autoPanPaddingBottomRight: [12, 12] });   // clear of the zoom buttons
      m.on("click", () => selectSite(site.name, false));
      m.addTo(markerLayer);
      markers.set(site.name, { marker: m, site });
    }
    initMarkerKeys();
  }

  /* Keyboard access to the dots: the map's dots are one Tab stop. Arrow keys move
     between traps (in the same order as the Trap list), Enter or Space selects one,
     Escape closes its popup. */
  let keyOrder = [];
  let keyIndex = 0;
  function initMarkerKeys() {
    keyOrder = [...markers.values()].sort((a, b) => a.site.id.localeCompare(b.site.id));
    keyOrder.forEach((entry, i) => {
      const el = entry.marker.getElement();
      if (!el) return;
      el.setAttribute("tabindex", i === 0 ? "0" : "-1");
      el.setAttribute("role", "button");
      el.setAttribute("aria-describedby", "map-keys");
      el.addEventListener("focus", () => {
        keyIndex = i;
        const ll = entry.marker.getLatLng();
        if (!map.getBounds().pad(-0.1).contains(ll)) map.panTo(ll);
        entry.marker.openTooltip();
      });
      el.addEventListener("blur", () => entry.marker.closeTooltip());
      el.addEventListener("keydown", (e) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (step || e.key === "Home" || e.key === "End") {
          e.preventDefault();
          e.stopPropagation();
          const next = e.key === "Home" ? 0 : e.key === "End" ? keyOrder.length - 1
            : (i + step + keyOrder.length) % keyOrder.length;
          focusMarker(next);
        } else if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          selectSite(entry.site.name, false);
          entry.marker.openPopup();
          el.focus({ preventScroll: true });   // bringing the selected dot to the front moves it in the DOM
        } else if (e.key === "Escape") {
          map.closePopup();
        }
      });
    });
  }
  function focusMarker(i) {
    keyOrder.forEach((entry, j) => {
      const el = entry.marker.getElement();
      if (el) el.setAttribute("tabindex", j === i ? "0" : "-1");
    });
    const el = keyOrder[i] && keyOrder[i].marker.getElement();
    if (el) el.focus();
  }

  function renderMap() {
    if (!map) return;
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
        : escapeHTML(massText(t.wet)) + " caught in " + plural(t.events, "collection");
      marker.setTooltipContent(label + " · " + detail);
      const el = marker.getElement();
      if (el) {
        el.setAttribute("aria-label", siteLabel(site) + ". " +
          (t.events === 0 ? "No collections in this period" : massText(t.wet) + " caught in " + plural(t.events, "collection")) +
          (isSel ? ". Selected" : ""));
        el.setAttribute("aria-pressed", String(isSel));
      }
      marker.setPopupContent(
        '<div class="trap-pop"><strong>' + label + "</strong><p>" + detail + "</p>" +
        (isSel ? '<button type="button" data-clear>Show all traps</button>' : "") + "</div>"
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

    const info = isMat ? MATERIAL_INFO : CATEGORY_INFO;
    const where = state.site === "ALL" ? "" : " at " + siteLabel(siteByName(state.site) || { id: state.site });
    $("items-title").textContent = (isMat ? "What the trash is made of" : "What the traps caught") + where;
    $("items-note").textContent = isMat
      ? "Pieces of trash counted, by material."
      : "Pieces of trash counted, by type.";

    const el = $("items-chart");
    const empty = pairs.length === 0;
    $("items-empty").hidden = !empty;
    $("items-text").hidden = empty;
    el.hidden = empty || !HAS_PLOTLY;
    if (empty) { clearChart(el); return; }

    // Words and a table carry the same figures as the chart.
    const total = pairs.reduce((t, p) => t + p.v, 0);
    const top = pairs.slice().reverse();
    const lead = top.slice(0, 3).map((p) =>
      friendly(info, p.n) + " (" + fmt0.format(p.v) + ", " + pct(p.v, total) + "%)");
    $("items-summary").textContent = fmt0.format(total) + " pieces counted" + where + ". Most common: " + listText(lead) + ".";
    el.setAttribute("aria-label", "Bar chart of pieces counted " + (isMat ? "by material" : "by type") + where);
    $("items-details").querySelector("summary").textContent = isMat ? "Show as a table" : "Show as a table, with examples";
    $("items-table").innerHTML =
      "<caption class=\"sr-only\">" + escapeHTML($("items-title").textContent) + "</caption>" +
      "<thead><tr><th scope=\"col\">" + (isMat ? "Material" : "Type") + "</th>" +
      (isMat ? "" : "<th scope=\"col\" class=\"ex-col\">Examples</th>") +
      "<th scope=\"col\" class=\"num\">Pieces</th><th scope=\"col\" class=\"num\">Share</th></tr></thead><tbody>" +
      top.map((p) => "<tr><th scope=\"row\">" + escapeHTML(friendly(info, p.n)) +
        (isMat ? "" : "<span class=\"ex-inline\">" + escapeHTML(examples(info, p.n)) + "</span>") + "</th>" +
        (isMat ? "" : "<td class=\"ex\">" + escapeHTML(examples(info, p.n)) + "</td>") +
        "<td class=\"num\">" + fmt0.format(p.v) + "</td><td class=\"num\">" + pct(p.v, total) + "%</td></tr>").join("") +
      "</tbody>";
    if (!HAS_PLOTLY) { chartFallback(el); return; }

    const n = pairs.length;
    const narrow = el.clientWidth < 520;
    drawChart(el, [{
      type: "bar",
      orientation: "h",
      x: pairs.map((p) => p.v),
      y: pairs.map((p) => friendly(info, p.n)),
      customdata: pairs.map((p) => examples(info, p.n)),
      marker: {
        color: pairs.map((_, i) => lerpColor(COLORS.cyan, COLORS.blue, n === 1 ? 1 : i / (n - 1))),
        line: { color: "#FFFFFF", width: 0.8 }
      },
      hovertemplate: "<b>%{y}</b>: %{x:,} pieces<br>%{customdata}<extra></extra>"
    }], {
      paper_bgcolor: "#FFFFFF", plot_bgcolor: "#FFFFFF",
      font: { ...PLOT_FONT, size: 12 },
      xaxis: { title: { text: "Pieces counted", font: { size: 12, color: COLORS.soft } },
               gridcolor: COLORS.grid, zerolinecolor: COLORS.zero, fixedrange: true,
               tickformat: narrow ? "~s" : ",d", nticks: narrow ? 4 : 6, tickangle: 0 },
      yaxis: { automargin: true, ticksuffix: "  ", fixedrange: true },
      margin: { l: 10, r: 15, t: 6, b: narrow ? 52 : 44 },
      bargap: 0.25,
      hoverlabel: { bgcolor: COLORS.deep, bordercolor: COLORS.deep, font: { color: "#FFFFFF", family: PLOT_FONT.family } }
    });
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
    $("time-text").hidden = empty;
    el.hidden = empty || !HAS_PLOTLY;
    if (empty) { clearChart(el); return; }

    const what = state.mass === "wet" ? "everything caught" : "trash only";
    const total = ms.reduce((t, m) => t + byMonth.get(m), 0);
    const peak = ms.reduce((a, m) => (byMonth.get(m) > byMonth.get(a) ? m : a), ms[0]);
    $("time-summary").textContent =
      plural(ms.length, "month") + " with collections, " + massText(total) + " in all (" + what + "). " +
      (ms.length > 1
        ? "Highest month: " + monthLabel(peak) + ", " + massText(byMonth.get(peak)) + ". Monthly average: " + massText(total / ms.length) + "."
        : "");
    el.setAttribute("aria-label", "Line chart of " + what + " each month, in " + (state.unit === "lbs" ? "pounds" : "kilograms"));
    $("time-table").innerHTML =
      "<caption class=\"sr-only\">" + escapeHTML($("time-title").textContent) + "</caption>" +
      "<thead><tr><th scope=\"col\">Month</th><th scope=\"col\" class=\"num\">" +
      (state.mass === "wet" ? "Everything caught" : "Trash only") + " (" + state.unit + ")</th></tr></thead><tbody>" +
      ms.slice().reverse().map((m) => "<tr><th scope=\"row\">" + monthLabel(m) + "</th><td class=\"num\">" +
        fmt1.format(toUnit(byMonth.get(m))) + "</td></tr>").join("") +
      "</tbody>";
    if (!HAS_PLOTLY) { chartFallback(el); return; }

    const yLabel = (state.mass === "wet" ? "Everything caught" : "Trash only") + " (" + (state.unit === "lbs" ? "pounds" : "kg") + ")";
    drawChart(el, [{
      type: "scatter",
      mode: "lines+markers",
      x: ms.map((m) => m + "-01"),
      y: ms.map((m) => toUnit(byMonth.get(m))),
      line: { color: COLORS.blue, width: 2 },
      marker: { color: COLORS.blue, size: 6, line: { color: "#FFFFFF", width: 1.5 } },
      fill: "tozeroy",
      fillcolor: "rgba(11,122,255,0.10)",
      hovertemplate: "<b>%{x|%b %Y}</b><br>%{y:,.1f} " + state.unit + "<extra></extra>"
    }], {
      paper_bgcolor: "#FFFFFF", plot_bgcolor: "#FFFFFF",
      font: PLOT_FONT,
      xaxis: { gridcolor: COLORS.grid, zerolinecolor: COLORS.zero, fixedrange: true },
      yaxis: { title: { text: yLabel, font: { size: 12, color: COLORS.soft } },
               gridcolor: COLORS.grid, zerolinecolor: COLORS.zero, rangemode: "tozero",
               tickformat: ",", fixedrange: true, automargin: true, ticksuffix: " " },
      margin: { l: 10, r: 10, t: 10, b: 36 },
      hoverlabel: { bgcolor: COLORS.deep, bordercolor: COLORS.deep, font: { color: "#FFFFFF", family: PLOT_FONT.family } }
    });
  }

  /* ---------- Controls ---------- */

  function fillSelects() {
    const site = $("site");
    site.innerHTML = '<option value="ALL">All traps</option>' +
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
    if (pan && map && name !== "ALL") {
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
      renderSplash();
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
      if (map) map.setView(c.center, c.zoom);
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
      $("splash-proof").textContent = "The latest totals could not be loaded right now.";
      $("load-error").hidden = false;
      return;
    }

    const firstMonth = data.firstDate.slice(0, 7);
    const lastMonth = [ym(new Date()), data.lastDate.slice(0, 7)].sort()[1];
    for (let m = firstMonth; m <= lastMonth; m = addMonths(m, 1)) months.push(m);
    state.from = firstMonth;
    state.to = lastMonth;

    $("foot-text").textContent =
      "Figures come from the CASCADE Program’s trash trap sorting records, added up for each trap and month. " +
      "The page updates weekly; the most recent collection included is from " +
      longDate.format(new Date(data.lastDate + "T00:00:00Z")) + ".";

    fillSelects();
    initMap();
    bindControls();
    renderSplash();
    render();
    document.body.classList.remove("loading");
  }

  /* Videos: chapter buttons seek their own film; starting one film pauses the other. */
  function initFilms() {
    const videos = [...document.querySelectorAll(".film video")];
    videos.forEach((v) => v.addEventListener("play", () => {
      videos.forEach((other) => { if (other !== v) other.pause(); });
    }));
    // Mark the step that is playing, once a film has been started.
    videos.forEach((video) => {
      const steps = [...video.closest(".film").querySelectorAll(".chapters [data-seek]")];
      const mark = () => {
        let current = null;
        steps.forEach((b) => { if (video.currentTime >= Number(b.dataset.seek) - 0.5) current = b; });
        steps.forEach((b) => {
          if (b === current) b.setAttribute("aria-current", "step");
          else b.removeAttribute("aria-current");
        });
      };
      video.addEventListener("timeupdate", mark);
      video.addEventListener("seeked", mark);
    });
    document.querySelectorAll(".film .chapters [data-seek]").forEach((btn) => {
      const video = btn.closest(".film").querySelector("video");
      btn.addEventListener("click", () => {
        const t = Number(btn.dataset.seek);
        const go = () => {
          video.currentTime = t;
          const played = video.play();
          if (played && played.catch) played.catch(() => {});
        };
        if (video.readyState >= 1) go();
        else {
          video.preload = "metadata";
          video.addEventListener("loadedmetadata", go, { once: true });
          video.load();
        }
        const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        video.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
        video.focus({ preventScroll: true });
      });
    });
  }

  initFilms();
  start();
})();
