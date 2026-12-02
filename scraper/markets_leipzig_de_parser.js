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

  const isLeipzigDeUrl = (u) => (u || "").includes("www.leipzig.de/");

  const findMatches = (entry) => {
    // strongest signal: w3 already points to a leipzig.de event page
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

  let updated = 0;
  const unmatchedWmf = [];
  for (const entry of wmf) {
    const matches = findMatches(entry);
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
    for (const m of findMatches(entry)) matchedUrls.add(m.url);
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

const main = async () => {
  const markets = await scrape();
  getUniqueLocations(markets);
  updateWmf(markets);
  findMissingDescriptions();
};

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
