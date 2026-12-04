const cheerio = require("cheerio");
const fs = require("fs");

const BASE = "https://www.leipzig.de";
const LISTING_URL =
  BASE + "/kultur-und-freizeit/veranstaltungen/weihnachten/weihnachtsmaerkte/";
const UA = { "User-Agent": "Mozilla/5.0 (compatible; WeihnachtsmarktkarteScraper/2.0)" };

const getHtml = async (url) => {
  const res = await fetch(url, { headers: UA });
  return res.text();
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- date helpers ----------
const parseDate = (str) => {
  if (!str) return null;
  const segments = str.split(".");
  const year = segments[2];
  const fullYear = year && year.length === 2 ? `20${year}` : year;
  const d = new Date(Number(fullYear), Number(segments[1]) - 1, Number(segments[0]));
  return isNaN(d.getTime()) ? null : d;
};

const formatDate = (dt) => {
  if (!dt || isNaN(dt.getTime())) return null;
  const dayStr = ("0" + dt.getDate()).slice(-2);
  const monthStr = ("0" + (dt.getMonth() + 1)).slice(-2);
  const yearStr = ("" + dt.getFullYear()).slice(-2);
  return `${dayStr}.${monthStr}.${yearStr}`;
};

// "13:30 Uhr" / "9:05" -> "13:30" / "09:05"
const normTime = (t) => {
  if (!t) return null;
  const m = String(t).match(/(\d{1,2}):(\d{2})/);
  return m ? ("0" + m[1]).slice(-2) + ":" + m[2] : null;
};

const WEEKDAY_NAMES = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];

const allDatesBetween = (fromStr, toStr) => {
  const dates = [];
  const from = parseDate(fromStr);
  const to = parseDate(toStr);
  if (!from || !to) return dates;
  const cursor = new Date(from.getTime());
  while (cursor <= to) {
    dates.push(formatDate(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return dates;
};

const isLeipzigDeUrl = (u) => (u || "").includes("www.leipzig.de/");

// find scraped events belonging to a markets_wmf entry: by leipzig.de event
// url (w3) and by normalized street
const findMatches = (entry, scraped) => {
  const w3 = (entry.w3 || "").trim();
  const byUrl = isLeipzigDeUrl(w3) ? scraped.filter((s) => s.url === w3) : [];
  const street = resolveStreet(entry.strasse, entry.name);
  const byStreet = scraped.filter(
    (s) =>
      normStreet(resolveStreet(s.details.location.street, s.details.location.name)) ===
      normStreet(street),
  );
  const merged = [...byUrl];
  for (const s of byStreet) {
    if (!merged.find((x) => x.url === s.url)) merged.push(s);
  }
  return merged;
};

// ---------- street helpers ----------
const streetMappings = {
  "Eisenacher Straße 72": "Eisenacher Str. 72",
  "Menckestr. 23": "Menckestraße 23",
  "Menckestraße 23": "Menckestraße 23",
  "Aurelienstr. 54": "Aurelienstraße 54",
  "Nikolai-Rumjanzew-Straße 100 (Zufahrt Schönauer Straße)":
    "Nikolai-Rumjanzew-Straße 100",
  "Kochstr. 132": "Kochstraße 132",
  "Vollhardtstr. 16": "Vollhardtstraße 16",
  "Park Miltitz": "Geschwister-Scholl-Str. 8a",
  "Kleinzschocher": "Windorfer Straße 49",
  "Zuckelhausener Teich": "Zuckelhausener Ring 17",
  "Rathausplatz Markkleeberg": "Rathausplatz",
  "Marktplatz Markranstädt": "Marktplatz 1",
  "Marktplatz Taucha": "Marktplatz Taucha",
  "Leipziger Innenstadt": "Markt",
  "Marktplatz Innenstadt": "Markt",
  "Lauersche Str. ": "Kees'scher Park 1",
  "Zwenkauer See": "An der Mole 1",
  "Kap Zwenkau": "An der Mole 1",
  "Marktplatz Liebertwolkwitz": "Markt 11",
  "Thaerstr. 39": "Thaerstraße 39",
};

const resolveStreet = (street, name) => {
  return (
    streetMappings[street] || streetMappings[name] || street || name || ""
  );
};

const normStreet = (s) =>
  (s || "")
    .toLowerCase()
    .replace(/straße/g, "str")
    .replace(/ß/g, "ss")
    .replace(/\./g, "")
    .replace(/\s+/g, " ")
    .trim();

// ---------- listing page ----------
const parseListing = (content) => {
  const $ = cheerio.load(content);
  const cards = $(".event-card")
    .map(function () {
      const a = $(this).find("h3 a[href], a[href*='eventsingle']").first();
      const href = a.attr("href");
      if (!href) return null;
      const summary = $(this).find("h3").first().text().trim();
      const iconTexts = $(this)
        .find(".icon-text")
        .map(function () {
          return $(this).text().replace(/\s+/g, " ").trim();
        })
        .toArray();
      const dateText = iconTexts.find((t) => /\d{2}\.\d{2}\.\d{4}/.test(t)) || "";
      const dates = dateText.match(/\d{2}\.\d{2}\.\d{4}/g) || [];
      const rawTimes = dateText.match(/\d{1,2}:\d{2}/g) || [];
      const times = rawTimes.map(normTime);
      const locationText = iconTexts.find((t) => !/\d{2}\.\d{2}\.\d{4}/.test(t)) || "";
      const location = locationText.replace(/^location_on\s*/, "").trim();
      return {
        url: BASE + href.trim(),
        summary,
        from: dates[0] ? formatDate(parseDate(dates[0])) : null,
        to: dates[1] ? formatDate(parseDate(dates[1])) : dates[0] ? formatDate(parseDate(dates[0])) : null,
        timeFrom: times[0] || null,
        timeTo: times[1] || null,
        location,
      };
    })
    .toArray()
    .filter((c) => !!c);
  // dedupe by url
  const seen = new Set();
  return cards.filter((c) => (seen.has(c.url) ? false : seen.add(c.url)));
};

// ---------- detail page ----------
const handleDetails = (content, url) => {
  const $ = cheerio.load(content);
  const info = $(".event-info-card-infos").first();

  let dateFrom = null, dateTo = null, timeFrom = null, timeTo = null;
  info.find("div.time").each(function () {
    const label = $(this).find("dt").first().text().trim().toLowerCase();
    const times = $(this)
      .find("dd time")
      .map(function () {
        return normTime($(this).text().trim());
      })
      .toArray()
      .filter(Boolean);
    const rawTimes = $(this)
      .find("dd time")
      .map(function () {
        return $(this).text().trim();
      })
      .toArray();
    if (!rawTimes.length) return;
    if (label.startsWith("datum")) {
      const dates = rawTimes.filter((t) => /\d{2}\.\d{2}\.\d{4}/.test(t));
      dateFrom = dates[0] || rawTimes[0];
      dateTo = dates.length > 1 ? dates[dates.length - 1] : dateFrom;
    } else if (label.startsWith("uhrzeit")) {
      timeFrom = times[0] || null;
      timeTo = times.length > 1 ? times[times.length - 1] : null;
    }
  });
  // fallback: any time elements directly under the info card
  if (!dateFrom) {
    const all = info.find("dd time").map(function () { return $(this).text().trim(); }).toArray();
    if (all.length) {
      const dates = all.filter((t) => /\d{2}\.\d{2}\.\d{4}/.test(t));
      const clock = all.map(normTime).filter(Boolean);
      dateFrom = dates[0] || null;
      dateTo = dates.length > 1 ? dates[dates.length - 1] : dateFrom;
      if (clock.length) { timeFrom = clock[0]; timeTo = clock.length > 1 ? clock[clock.length - 1] : null; }
    }
  }

  let locName = "", street = "", zipcode = "", city = "";
  const ortDiv = info
    .find("div")
    .filter(function () {
      return $(this).find("dt").first().text().trim().toLowerCase() === "ort";
    })
    .first();
  const locDd = ortDiv.find("dd").first();
  locName =
    locDd.find("> span").first().text().trim() ||
    locDd.find("> a > span").first().text().trim() ||
    locDd.children().first().text().trim();
  const addressText = locDd.find(".address").first().text().replace(/\s+/g, " ").trim();
  let m = addressText.match(/^(.*?)\s+(\d{5})\s+(.+)$/);
  if (m && m[1].trim().length > 0) {
    street = m[1].trim();
    zipcode = m[2];
    city = m[3].trim();
  } else {
    m = addressText.match(/^(\d{5})\s+(.+)$/);
    if (m) {
      street = "";
      zipcode = m[1];
      city = m[2].trim();
    } else {
      street = addressText;
    }
  }

  const description = $(".event-detail-grid-text")
    .first()
    .find("p")
    .map(function () { return $(this).text(); })
    .toArray()
    .join("")
    .trim();

  const ical = $(".calendar-link > a").first().attr("href");

  const otherDates = $(".link_intern")
    .map(function () {
      const text = $(this).text().replace(/\s+/g, " ").trim();
      const href = $(this).attr("href");
      const dates = text.match(/\d{2}\.\d{2}\.\d{4}/g) || [];
      return {
        date: dates[0] ? formatDate(parseDate(dates[0])) : text,
        dateTo: dates[1] ? formatDate(parseDate(dates[1])) : null,
        link: href ? BASE + href : null,
      };
    })
    .toArray();

  return {
    name: $(".event-title").first().text().trim(),
    date: dateFrom ? formatDate(parseDate(dateFrom)) : null,
    dateTo: dateTo ? formatDate(parseDate(dateTo)) : null,
    timeFrom,
    timeTo,
    location: { name: locName, street, zipcode, city },
    description,
    ical: ical ? BASE + ical : null,
    otherDates,
  };
};

// ---------- scrape everything ----------
const scrape = async () => {
  console.log("Fetching listing:", LISTING_URL);
  const listing = parseListing(await getHtml(LISTING_URL));
  console.log("Event cards found:", listing.length);

  const markets = [];
  const queue = [...listing];
  const worker = async () => {
    while (queue.length) {
      const card = queue.shift();
      try {
        const html = await getHtml(card.url);
        await sleep(200);
        const details = handleDetails(html, card.url);
        markets.push({
          url: card.url,
          summary: card.summary,
          from: card.from,
          to: card.to,
          timeFrom: card.timeFrom,
          timeTo: card.timeTo,
          location: card.location,
          details,
        });
      } catch (e) {
        console.log("FAILED", card.url, e.message);
        markets.push({ ...card, details: null });
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  // keep listing order: markets arrive via shared queue, so restore it
  const order = new Map(listing.map((c, i) => [c.url, i]));
  markets.sort((a, b) => (order.get(a.url) ?? 0) - (order.get(b.url) ?? 0));

  fs.writeFileSync(
    "./markets_leipzig_de.json",
    JSON.stringify({ markets }, null, 2),
    "utf-8",
  );
  console.log("Wrote markets_leipzig_de.json with", markets.length, "markets");
  return markets;
};

// ---------- unique locations with known coordinates ----------
// Merges the freshly scraped locations into the existing known-locations
// resource so that coordinates of past events are preserved and new
// locations are appended.
const getUniqueLocations = (markets) => {
  let knownLocations = [];
  try {
    knownLocations = JSON.parse(
      fs.readFileSync("./markets_leipzig_de_know_locations.json", "utf-8"),
    );
  } catch (e) {
    console.log("No existing know-locations file:", e.message);
  }
  const wmf = JSON.parse(fs.readFileSync("./markets_wmf.json", "utf-8"));

  const resolveCoords = (url, street) => {
    // 1) by event url in the known-locations resource
    const byUrl = knownLocations.find((k) => k.properties.url === url);
    if (byUrl && byUrl.geometry?.coordinates) return byUrl.geometry.coordinates;
    // 2) by street in markets_wmf.json
    const found = wmf.filter((w) => normStreet(w.strasse) === normStreet(street) && w.lat && w.lng);
    if (found.length > 0) return [found[0].lng, found[0].lat];
    // 3) by street in the known-locations resource
    const byStreet = knownLocations.find(
      (k) => normStreet(k.properties.street) === normStreet(street) && k.geometry?.coordinates,
    );
    if (byStreet) return byStreet.geometry.coordinates;
    // 4) keep whatever the resource had for this url (may be null)
    if (byUrl) return byUrl.geometry?.coordinates || null;
    return null;
  };

  const scraped = markets.filter((m) => m.details);
  const groupBy = (data, keyFun) =>
    data.reduce((acc, curr) => {
      const key = keyFun(curr);
      const list = acc[key] || [];
      if (!list.find((v) => v.url === curr.url)) list.push(curr);
      acc[key] = list;
      return acc;
    }, {});

  const keyFun = (l) =>
    (l.details?.location?.city || "") +
    "__" +
    (l.details?.location?.zipcode || "") +
    "__" +
    normStreet(resolveStreet(l.details?.location?.street, l.details?.location?.name));

  const locs = groupBy(scraped, keyFun);
  const features = [];
  for (const key of Object.keys(locs).sort()) {
    const l = locs[key][0];
    const street = resolveStreet(l.details?.location?.street, l.details?.location?.name);
    features.push({
      type: "feature",
      properties: {
        name: l.details?.location?.name || l.location || "",
        url: l.url,
        street,
        zipcode: l.details?.location?.zipcode || "",
        city: l.details?.location?.city || "",
      },
      geometry: {
        type: "Point",
        coordinates: resolveCoords(l.url, street),
      },
    });
  }

  // merge: keep old entries whose url is not in the fresh scrape (past events)
  const freshUrls = new Set(features.map((f) => f.properties.url));
  const kept = knownLocations.filter((k) => !freshUrls.has(k.properties.url));
  const merged = [...features, ...kept].sort((a, b) =>
    (a.properties.city + "__" + a.properties.zipcode + "__" + normStreet(a.properties.street))
      .localeCompare(b.properties.city + "__" + b.properties.zipcode + "__" + normStreet(b.properties.street)),
  );

  fs.writeFileSync(
    "./markets_leipzig_de_know_locations.json",
    JSON.stringify(merged, null, 2),
    "utf-8",
  );
  console.log(
    "Wrote markets_leipzig_de_know_locations.json with",
    merged.length,
    "locations (",
    features.length,
    "fresh,",
    kept.length,
    "kept from before)",
  );
  return merged;
};

// ---------- update markets_wmf.json ----------
// Conservative update: the leipzig.de listing only shows *upcoming* events,
// so dates/hours in the CSV are hand-curated and must not be rebuilt from a
// partial scrape. We refresh descriptions and leipzig.de event links (w3),
// and fill in von/bis only when missing.
const updateWmf = (markets) => {
  const wmf = JSON.parse(fs.readFileSync("./markets_wmf.json", "utf-8"));
  const scraped = markets.filter((m) => m.details && m.details.location);

  let updated = 0;
  const unmatchedWmf = [];
  for (const entry of wmf) {
    const matches = findMatches(entry, scraped);
    if (!matches.length) {
      unmatchedWmf.push(entry.id + " " + entry.name);
      continue;
    }
    updated++;

    // description: prefer the event matching the current w3 url, else the first
    // listed match; only overwrite when that event actually has a description
    const w3 = (entry.w3 || "").trim();
    const best = matches.find((m) => m.url === w3) || matches[0];
    if (best.details.description && best.details.description.trim().length > 0) {
      entry.rss_beschreibung = best.details.description.trim();
    }

    // w3: refresh only leipzig.de event links (never clobber curated official sites)
    if (!w3 || isLeipzigDeUrl(w3)) {
      entry.w3 = matches.find((m) => m.url === w3)?.url || best.url;
    }

    // von/bis: fill only when missing (dates are curated for the season)
    const froms = matches.map((m) => m.details.date).filter(Boolean).sort();
    const tos = matches.map((m) => m.details.dateTo || m.details.date).filter(Boolean).sort();
    if (!entry.von && froms.length) entry.von = froms[0];
    if (!entry.bis && tos.length) entry.bis = tos[tos.length - 1];
  }

  fs.writeFileSync("./markets_wmf.json", JSON.stringify(wmf, null, 2), "utf-8");
  console.log("Updated", updated, "of", wmf.length, "markets_wmf entries");

  // scraped events that did not match any existing wmf row (new market candidates)
  const matchedUrls = new Set();
  for (const entry of wmf) {
    for (const m of findMatches(entry, scraped)) matchedUrls.add(m.url);
  }
  const newCandidates = scraped.filter((s) => !matchedUrls.has(s.url));
  console.log("\nScraped events without an existing wmf row (" + newCandidates.length + "):");
  for (const s of newCandidates) {
    console.log(
      " -",
      s.details.name,
      "|",
      resolveStreet(s.details.location.street, s.details.location.name),
      s.details.location.zipcode,
      s.details.location.city,
      "|",
      s.details.date,
      s.details.dateTo ? "- " + s.details.dateTo : "",
      "|",
      s.url,
    );
  }
  console.log("\nwmf rows without a leipzig.de match (" + unmatchedWmf.length + ") - mostly past events no longer listed");
};

const findMissingDescriptions = () => {
  const existing = JSON.parse(fs.readFileSync("./markets_wmf.json", "utf-8"));
  const found = existing.filter(
    (exist) => !exist.rss_beschreibung || exist.rss_beschreibung.trim().length === 0,
  );
  if (found.length > 0) {
    console.log("\nMissing descriptions:");
    for (const elem of found) console.log(" -", elem.id, elem.name);
  }
};

// ---------- geocoding (Nominatim, 1 req/s) ----------
const NOMINATIM_UA =
  "weihnachtsmarktkarte-leipzig-scraper/2.0 (https://github.com/CodeforLeipzig/weihnachtsmarktkarte-leipzig)";

const geocode = async (query) => {
  const url =
    "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=de&q=" +
    encodeURIComponent(query);
  try {
    const res = await fetch(url, { headers: { "User-Agent": NOMINATIM_UA } });
    const arr = await res.json();
    await sleep(1100);
    if (Array.isArray(arr) && arr.length) {
      return { lat: parseFloat(arr[0].lat), lng: parseFloat(arr[0].lon), display: arr[0].display_name };
    }
  } catch (e) {
    console.log("  geocode failed:", query, "-", e.message);
    await sleep(1100);
  }
  return null;
};

const geocodeMarket = async (street, zip, city, locname) => {
  const st = (street || "").toLowerCase();
  const ln = (locname || "").toLowerCase();
  const queries = [];
  if (st === "park" || ln === "park") queries.push(`Stadtpark ${city}, Deutschland`);
  if (st && st !== "park") queries.push([street, zip, city, "Deutschland"].filter(Boolean).join(", "));
  if (locname && normStreet(locname) !== normStreet(street)) {
    queries.push([locname, zip, city, "Deutschland"].filter(Boolean).join(", "));
    queries.push([locname, city, "Deutschland"].filter(Boolean).join(", "));
  }
  if (/sportplatz/i.test(ln)) {
    queries.push(`${locname}, Deutschland`);
    queries.push(`${(locname || "").replace(/^Sportplatz\s+/i, "")}, ${zip} ${city}, Deutschland`);
  }
  queries.push(`${zip} ${city}, Deutschland`);
  for (const q of queries) {
    const r = await geocode(q);
    if (r) {
      console.log("  geocode:", q, "->", r.lat, r.lng, "|", r.display.substring(0, 80));
      return r;
    }
  }
  return null;
};

// ---------- bezirk (Ortsteil) resolution ----------
const resolveBezirk = (zip, street, city) => {
  const k = `${zip}__${normStreet(street)}`;
  const byLocation = {
    "04425__park": "Graßdorf",
    "04463__rosengang 3": "Störmthal",
    "04317__reichpietschstr": "Reudnitz-Thonberg",
    "04420__sportplatz grosslehna": "Großlehna",
    "04420__buchenweg": "Albersdorf",
    "04420__schkeitbarer str": "Räpitz",
    "04229__klingerweg 2": "Plagwitz",
    "04347__abtnaundorfer str 50a": "Schönefeld-Abtnaundorf",
    "04129__magnusstraße 13": "Eutritzsch",
    "04329__südblick 5a": "Paunsdorf",
  };
  if (byLocation[k]) return byLocation[k];
  const byPlz = {
    "04229": "Plagwitz",
    "04317": "Reudnitz-Thonberg",
    "04347": "Schönefeld-Abtnaundorf",
    "04129": "Eutritzsch",
    "04329": "Paunsdorf",
    "04420": "Markranstädt",
    "04425": "Taucha",
    "04463": "Großpösna",
  };
  return byPlz[zip] || city;
};

// ---------- add scraped events without a wmf row as new markets ----------
const addNewMarkets = async (markets) => {
  const wmf = JSON.parse(fs.readFileSync("./markets_wmf.json", "utf-8"));
  const scraped = markets.filter((m) => m.details && m.details.location);

  const matchedUrls = new Set();
  for (const entry of wmf) {
    for (const m of findMatches(entry, scraped)) matchedUrls.add(m.url);
  }
  const unmatched = scraped.filter((s) => !matchedUrls.has(s.url));
  if (!unmatched.length) {
    console.log("\nNo new markets to add.");
    return;
  }

  // group by resolved street + city (multiple dates of one market -> one row)
  const groups = {};
  for (const s of unmatched) {
    const street = resolveStreet(s.details.location.street, s.details.location.name);
    const key = normStreet(street) + "__" + (s.details.location.city || "");
    (groups[key] = groups[key] || []).push(s);
  }
  const keys = Object.keys(groups).sort();
  console.log("\nAdding", keys.length, "new markets from", unmatched.length, "scraped events");

  const templateKeys = Object.keys(wmf[0]);
  let nextId = Math.max(...wmf.map((m) => Number(m.id) || 0)) + 1;
  const addedUrls = [];

  for (const key of keys) {
    const events = groups[key];
    const first = events[0];
    const loc = first.details.location;
    const street = resolveStreet(loc.street, loc.name);
    const locname = loc.name || first.location || "";
    const zip = loc.zipcode || "";
    const city = loc.city || "";

    let name =
      first.details.name && first.details.name !== "Weihnachtsmarkt"
        ? first.details.name
        : `Weihnachtsmarkt ${locname || street}`.trim();
    if (first.details.name === "Weihnachtsmarkt" && locname && !locname.includes(" ") && city && city !== "Leipzig") {
      name = `${name} ${city}`;
    }

    const dates = events.map((e) => e.details.date).filter(Boolean).sort();
    const datesTo = events.map((e) => e.details.dateTo || e.details.date).filter(Boolean).sort();
    const von = dates[0];
    const bis = datesTo[datesTo.length - 1];

    // per-date hours
    const days = {};
    for (const ev of events) {
      if (!ev.details.date || !ev.details.timeFrom) continue;
      const end = ev.details.dateTo || ev.details.date;
      const hours = `${ev.details.timeFrom}-${ev.details.timeTo || "23:59"}`;
      for (const d of allDatesBetween(ev.details.date, end)) days[d] = hours;
    }
    const dayKeys = Object.keys(days).sort();
    let oeffnungszeiten = null;
    const weekdayHours = {};
    if (dayKeys.length) {
      const starts = dayKeys.map((d) => days[d].split("-")[0]).sort();
      const ends = dayKeys.map((d) => days[d].split("-")[1]).sort();
      oeffnungszeiten = `${starts[0]}-${ends[ends.length - 1]}`;
      for (const d of dayKeys) {
        const wd = WEEKDAY_NAMES[parseDate(d).getDay()];
        (weekdayHours[wd] = weekdayHours[wd] || []).push(days[d]);
      }
    }
    const closed = [];
    const hours = [];
    if (von && bis) {
      for (const d of allDatesBetween(von, bis)) {
        if (!days[d]) closed.push(d);
        else if (oeffnungszeiten && days[d] !== oeffnungszeiten) hours.push(`${d}=${days[d]}`);
      }
    }

    const geo = await geocodeMarket(street, zip, city, locname);
    const w3url = first.url;
    const description =
      (events.find((e) => e.details.description && e.details.description.trim()) || {})
        .details?.description?.trim() || first.summary || "";

    const row = {};
    for (const k of templateKeys) row[k] = null;
    Object.assign(row, {
      id: nextId++,
      bezirk: resolveBezirk(zip, street, city),
      name,
      shortname: locname || name,
      strasse: street,
      plz_ort: `${zip} ${city}`.trim(),
      von,
      bis,
      veranstalter: locname || null,
      oeffnungszeiten,
      email: null,
      w3: w3url,
      bemerkungen: `<a class='text-sm underline' target='blank' href='${w3url}'>Offizielle Seite</a>`,
      lat: geo ? geo.lat : null,
      lng: geo ? geo.lng : null,
      rss_titel: name,
      barrierefrei: "unbekannt",
      "immer-kostenlos": 1,
      rss_beschreibung: description,
      "closed-exc": closed.length ? closed.join(",") : 0,
      "closed-exc-readable": null,
      "hours-exc": hours.length ? hours.join(",") : 0,
      "hours-exc-readable": "",
      ignore: 0,
      merged: null,
      international: 0,
      action: 0,
      image: null,
      urheberschaft: null,
      train: null,
      train_distance: null,
      short_distance: 0,
    });
    for (const wd of WEEKDAY_NAMES) {
      row[wd] = weekdayHours[wd] ? [...new Set(weekdayHours[wd])].join(",") : 0;
    }
    // if only one distinct hour value per weekday, keep it simple
    for (const wd of WEEKDAY_NAMES) {
      if (typeof row[wd] === "string" && row[wd].includes(",")) {
        const parts = row[wd].split(",");
        const starts = parts.map((p) => p.split("-")[0]).sort();
        const ends = parts.map((p) => p.split("-")[1]).sort();
        row[wd] = `${starts[0]}-${ends[ends.length - 1]}`;
      }
    }

    wmf.push(row);
    for (const ev of events) addedUrls.push({ url: ev.url, lat: row.lat, lng: row.lng });
    console.log(
      "  + id",
      row.id,
      "|",
      row.name,
      "|",
      row.strasse,
      "|",
      row.plz_ort,
      "|",
      row.von,
      "-",
      row.bis,
      "|",
      row.oeffnungszeiten,
      "|",
      row.lat,
      row.lng,
    );
  }

  fs.writeFileSync("./markets_wmf.json", JSON.stringify(wmf, null, 2), "utf-8");
  console.log("Wrote markets_wmf.json with", wmf.length, "entries");

  // store geocoded coordinates for the new event urls in the known-locations resource
  try {
    const klPath = "./markets_leipzig_de_know_locations.json";
    const known = JSON.parse(fs.readFileSync(klPath, "utf-8"));
    let updated = 0;
    for (const { url, lat, lng } of addedUrls) {
      const entry = known.find((k) => k.properties.url === url);
      if (entry && lat && lng && !entry.geometry?.coordinates) {
        entry.geometry = { type: "Point", coordinates: [lng, lat] };
        updated++;
      }
    }
    if (updated) {
      fs.writeFileSync(klPath, JSON.stringify(known, null, 2), "utf-8");
      console.log("Updated coordinates for", updated, "known-location entries");
    }
  } catch (e) {
    console.log("Could not update know-locations:", e.message);
  }
};

const main = async () => {
  const markets = await scrape();
  getUniqueLocations(markets);
  updateWmf(markets);
  await addNewMarkets(markets);
  findMissingDescriptions();
};

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
