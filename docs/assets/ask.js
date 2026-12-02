/* Plain-English questions for the atlas.

   Type "5 closest deals to Arapahoe NC" or "family deals in VA exiting by 2030
   with Section 8" and the page works out what you mean by itself. There is no
   AI service and nothing leaves the browser: the question is matched against
   the phrasings people actually use, and place names are looked up in the
   Census Bureau's list of every US town, county and ZIP code
   (assets/places.json), which is only downloaded the first time a question
   is asked.

   What it can't put into the filter bar (distance, a ranking, a top-N cut,
   management, QCT/DDA, rural eligibility and so on) it applies on top of the
   filter bar's own result, by wrapping Atlas.apply. Everything else it sets
   in the filter bar itself, so you can see it and adjust it by hand. */

const AskCore = (() => {
  const THIS_YEAR = new Date().getFullYear();

  const STATE_NAMES = {
    AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California",
    CO: "Colorado", CT: "Connecticut", DE: "Delaware", FL: "Florida", GA: "Georgia",
    GU: "Guam", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa",
    KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
    MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi",
    MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire",
    NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina",
    ND: "North Dakota", MP: "Northern Mariana Islands", OH: "Ohio", OK: "Oklahoma",
    OR: "Oregon", PA: "Pennsylvania", PR: "Puerto Rico", RI: "Rhode Island",
    SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas",
    UT: "Utah", VT: "Vermont", VI: "Virgin Islands", VA: "Virginia", WA: "Washington",
    WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming", WP: "Western Pacific",
  };

  /* Two-letter codes that are also everyday words. These count as a state
     only in a place phrase or written in capitals, so "show me deals in OK"
     works and "show me" does not mean Maine. */
  const AMBIGUOUS_CODES = new Set(["in", "or", "me", "ok", "hi", "oh", "de", "la", "co",
    "pa", "ma", "al", "id", "mo", "ne", "mt", "wa", "vi"]);

  const REGIONS = {
    "new england": ["CT", "ME", "MA", "NH", "RI", "VT"],
    "mid atlantic": ["DE", "MD", "NJ", "NY", "PA", "VA", "WV"],
    "northeast": ["CT", "ME", "MA", "NH", "RI", "VT", "NJ", "NY", "PA"],
    "southeast": ["AL", "FL", "GA", "KY", "MS", "NC", "SC", "TN", "VA", "WV", "AR", "LA"],
    "deep south": ["AL", "GA", "LA", "MS", "SC"],
    "gulf coast": ["AL", "FL", "LA", "MS", "TX"],
    "south": ["AL", "AR", "DE", "FL", "GA", "KY", "LA", "MD", "MS", "NC", "OK", "SC", "TN", "TX", "VA", "WV"],
    "appalachia": ["KY", "WV", "TN", "VA", "NC", "PA", "OH"],
    "midwest": ["IL", "IN", "IA", "KS", "MI", "MN", "MO", "NE", "ND", "OH", "SD", "WI"],
    "great plains": ["KS", "NE", "ND", "SD", "OK"],
    "southwest": ["AZ", "NM", "TX", "OK", "NV"],
    "mountain west": ["CO", "ID", "MT", "NV", "UT", "WY"],
    "pacific northwest": ["OR", "WA", "ID"],
    "west coast": ["CA", "OR", "WA"],
    "west": ["AZ", "CA", "CO", "ID", "MT", "NV", "NM", "OR", "UT", "WA", "WY", "AK", "HI"],
  };

  const NUMBER_WORDS = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
    ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40,
    fifty: 50, hundred: 100, dozen: 12, "a dozen": 12, "a couple": 2, couple: 2, "a few": 3, few: 3,
  };

  /* Words that carry no meaning in a question here. Whatever is left after
     these and every recognized phrase are taken out is reported back as not
     understood, so nothing is silently dropped. */
  const FILLER = new Set(("what what's whats which where who are is was the a an of to for me show find list give get "
    + "all any every deals deal properties property projects project complexes complex apartments apartment "
    + "sites site ones one rd usda 515 515s section 514s communities community buildings building "
    + "please i i'm im want need looking look can could you would like see tell about there those these "
    + "located that have has with and or in at on by from near around some my our us let lets let's "
    + "do does how many much number count total are there in it its them they their our "
    + "rural rental housing multifamily mf affordable rentals units unit also only just than "
    + "currently now today still have has").split(" "));

  const STOP = new Set(("with without w/ that which who where whose exiting exit exits exited maturing "
    + "matures mature expiring expire managed management owned run over under above below more less "
    + "fewer at between having has have and but sorted ordered order in within near from for "
    + "lihtc hap section family families elderly senior seniors prepay prepayable qct dda tax "
    + "sort largest biggest smallest soonest best top most highest lowest by eligible not no "
    + "units unit ra rental subsidy paying payoff pay").split(" "));

  /* Numbers that name a program rather than a count: "515 deals" is not 515 of them. */
  const PROGRAM_NUMBERS = new Set([202, 514, 515, 521, 538, 811]);

  const norm = (s) => String(s || "").toLowerCase()
    .replace(/[’']/g, "'").replace(/[^a-z0-9'%+.\-\/ ]+/g, " ").replace(/\s+/g, " ").trim();

  /* The key a place name is matched on: punctuation gone, and the usual
     abbreviations folded so "St Marys", "Saint Marys" and "St. Mary's" meet. */
  function placeKey(s) {
    return String(s || "").toLowerCase()
      .replace(/['’.]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .replace(/\bsaint\b/g, "st").replace(/\bmount\b/g, "mt").replace(/\bfort\b/g, "ft")
      .replace(/\bsainte\b/g, "ste")
      .trim();
  }

  function numberOf(word) {
    if (word === undefined || word === null) return null;
    const w = String(word).toLowerCase().replace(/,/g, "");
    if (/^\d+(\.\d+)?$/.test(w)) return parseFloat(w);
    return NUMBER_WORDS[w] !== undefined ? NUMBER_WORDS[w] : null;
  }
  const NUM = "(\\d[\\d,]*(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|hundred|a dozen|dozen)";

  function miles(a, b) {
    const R = 3958.8;
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(b.lat - a.lat);
    const dLon = toRad(b.lon - a.lon);
    const h = Math.sin(dLat / 2) ** 2
      + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  /* ------------------------------------------------------------ gazetteer */

  function buildGazetteer(raw, index) {
    const places = new Map();
    const add = (key, entry) => {
      if (!key) return;
      if (!places.has(key)) places.set(key, []);
      places.get(key).push(entry);
    };
    for (const [name, st, lat, lon, rank] of raw.places) {
      const entry = { name, st, lat, lon, rank, kind: "place" };
      add(placeKey(name), entry);
      // "Nashville-Davidson" and "Louisville/Jefferson County" are also just
      // Nashville and Louisville.
      if (/[\/\-]/.test(name)) add(placeKey(name.split(/[\/\-]/)[0]), entry);
    }
    const counties = new Map();
    const countyByFips = new Map();
    for (const [name, st, fips, lat, lon] of raw.counties) {
      const entry = { name, st, fips, lat, lon, kind: "county" };
      countyByFips.set(fips, entry);
      const bare = name.replace(/\s+(county|parish|borough|census area|city and borough|municipality|municipio|city)$/i, "");
      for (const key of new Set([placeKey(name), placeKey(bare)])) {
        if (!counties.has(key)) counties.set(key, []);
        counties.get(key).push(entry);
      }
    }
    /* Cities as USDA writes them on the properties, with the average of their
       coordinates. This catches the few rural places the Census list spells
       differently, and is what decides whether "in Greenville NC" can be a
       city filter rather than a distance search. */
    const cities = new Map();
    for (const r of index) {
      if (!r.city) continue;
      const key = placeKey(r.city) + "|" + r.state;
      let c = cities.get(key);
      if (!c) { c = { name: r.city, st: r.state, lat: 0, lon: 0, n: 0, kind: "city" }; cities.set(key, c); }
      if (r.lat !== null && r.lon !== null) { c.lat += r.lat; c.lon += r.lon; c.n += 1; }
    }
    for (const c of cities.values()) { if (c.n) { c.lat /= c.n; c.lon /= c.n; } }
    return { places, counties, countyByFips, zips: raw.zips, cities };
  }

  /* ---------------------------------------------------------- place lookup */

  function stateFromWords(words, strict) {
    // Longest first, so "west virginia" wins over "virginia".
    for (let n = Math.min(4, words.length); n >= 1; n -= 1) {
      const tail = words.slice(words.length - n).join(" ");
      for (const [code, name] of Object.entries(STATE_NAMES)) {
        if (name.toLowerCase() === tail) return { code, used: n };
      }
      if (n === 1) {
        const up = tail.toUpperCase();
        if (STATE_NAMES[up] && (!strict || !AMBIGUOUS_CODES.has(tail))) return { code: up, used: 1 };
      }
    }
    return null;
  }

  function nearbyCount(index, p) {
    let n = 0;
    for (const r of index) {
      if (r.lat === null || r.lon === null) continue;
      if (Math.abs(r.lat - p.lat) > 0.6 || Math.abs(r.lon - p.lon) > 0.8) continue;
      if (miles(p, r) <= 30) n += 1;
    }
    return n;
  }

  function label(entry) {
    const name = entry.kind === "city" ? titleCase(entry.name) : entry.name;
    return `${name}, ${entry.st}`;
  }

  function titleCase(text) {
    return String(text || "").toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase());
  }

  /** Resolve a run of words to one point. Returns null when nothing fits. */
  function resolvePlace(words, ctx, prefer) {
    const g = ctx.gaz;
    if (!words.length || !g) return null;
    if (words.length === 1 && /^\d{5}$/.test(words[0])) {
      const z = g.zips[words[0]];
      return z ? { lat: z[0], lon: z[1], label: `ZIP ${words[0]}`, kind: "zip" } : null;
    }
    let st = null;
    let rest = words;
    const s = stateFromWords(words, false);
    if (s && s.used < words.length) { st = s.code; rest = words.slice(0, words.length - s.used); }
    if (!rest.length) return null;
    const key = placeKey(rest.join(" "));
    if (!key || /^\d+$/.test(key)) return null;
    const pick = (list) => {
      let pool = st ? list.filter((e) => e.st === st) : list;
      if (!st && prefer && prefer.length) {
        const hinted = pool.filter((e) => prefer.includes(e.st));
        if (hinted.length) pool = hinted;
      }
      if (!pool.length) return null;
      if (pool.length === 1) return { best: pool[0], alts: [] };
      const scored = pool.map((e) => ({ e, score: (e.rank || 0) + nearbyCount(ctx.index, e) * 2 }));
      scored.sort((a, b) => b.score - a.score);
      return { best: scored[0].e, alts: scored.slice(1, 4).map((x) => x.e) };
    };
    const wantsCounty = /\b(county|parish|borough)$/.test(key);
    let hit = null;
    if (wantsCounty) hit = g.counties.has(key) ? pick(g.counties.get(key)) : null;
    if (!hit && g.places.has(key)) hit = pick(g.places.get(key));
    if (!hit) {
      const cityHits = [...g.cities.values()].filter((c) => placeKey(c.name) === key && c.n);
      if (cityHits.length) hit = pick(cityHits);
    }
    if (!hit && !wantsCounty && st && g.counties.has(key)) hit = pick(g.counties.get(key));
    if (!hit) return null;
    const out = { lat: hit.best.lat, lon: hit.best.lon, label: label(hit.best), kind: hit.best.kind,
                  st: hit.best.st, name: hit.best.name, fips: hit.best.fips, stated: Boolean(st),
                  alts: hit.alts.map((a) => ({ label: label(a), st: a.st })) };
    return out;
  }

  /** A property by name, for "near Southtown Manor". */
  function resolveProperty(words, ctx) {
    const key = placeKey(words.join(" "));
    if (key.length < 5) return null;
    const hit = ctx.index.find((r) => r.lat !== null && placeKey(r.name) === key)
      || ctx.index.find((r) => r.lat !== null && placeKey(r.name).startsWith(key));
    return hit ? { lat: hit.lat, lon: hit.lon, label: `${titleCase(hit.name)} (${titleCase(hit.city)}, ${hit.state})`,
                   kind: "property", id: hit.id, alts: [] } : null;
  }

  /** Longest run of words from the start of `words` that names a place. */
  function longestPlace(words, ctx, allowProperty) {
    const max = Math.min(words.length, 7);
    for (let n = max; n >= 1; n -= 1) {
      const slice = words.slice(0, n);
      if (n === 1 && FILLER.has(slice[0])) continue;
      const p = resolvePlace(slice, ctx) || (allowProperty ? resolveProperty(slice, ctx) : null);
      if (p) return { place: p, used: n };
    }
    return null;
  }

  /* ---------------------------------------------------------------- parse */

  function emptyResult(text) {
    return {
      text,
      filters: {
        states: [], counties: [], programs: [], rentals: [],
        lihtc: "", subsidy: "", prepay: "",
        q: "", city: "", minUnits: null, maxUnits: null, minExit: null, maxExit: null,
      },
      extra: {},
      read: [],
      notes: [],
      alts: [],
      ignored: [],
    };
  }

  /**
   * Turn a question into filter settings. `ctx` carries the property index and
   * the gazetteer (or null, in which case place names are not resolved).
   */
  function parse(text, ctx) {
    const res = emptyResult(text);
    const F = res.filters;
    const X = res.extra;
    const original = String(text || "");
    let s = " " + norm(original) + " ";

    const take = (re, fn) => {
      s = s.replace(re, (...m) => {
        const keep = fn(...m);
        return keep === false ? m[0] : typeof keep === "string" ? keep : " ";
      });
    };

    /* Quoted text is a name search, taken as typed. */
    original.replace(/["“]([^"”]+)["”]/g, (m, q) => {
      F.q = q.trim().toLowerCase();
      res.read.push(`name or manager contains "${q.trim()}"`);
      s = s.replace(norm(q), " ");
      return m;
    });

    if (ctx.companies) X.companyQuestion = true;

    /* A question about the management companies rather than the properties:
       "biggest managers in Kentucky", "firms with over 20 properties in VA". */
    if (/\b(?:managers|management (?:companies|firms|agents)|managing agents?|property managers|companies|firms|operators|who manages|which managers)\b/.test(s)) {
      X.companyQuestion = true;
      s = s.replace(/\b(?:management (?:companies|firms|agents)|managing agents?|property managers|managers|companies|firms|operators|who manages|which managers)\b/g, " ");
    }
    take(new RegExp(`\\b(?:with\\s+)?(?:over|more than|at least|minimum of)\\s+${NUM}\\s+(?:properties|deals|sites|projects)\\b|\\b(?:with\\s+)?${NUM}\\s*(?:\\+|or more)\\s+(?:properties|deals|sites|projects)\\b`, "g"), (m, a, b) => {
      const v = numberOf(a || b); if (!v) return false;
      X.minProps = /over|more than/.test(m) ? v + 1 : v; X.companyQuestion = true; return " ";
    });
    take(/\b(?:most|largest number of)\s+(?:properties|deals|sites|projects)\b/g, () => {
      X.sort = { key: "properties", dir: -1, words: "most properties first" }; X.companyQuestion = true; return " ";
    });

    /* How many to show. "top 5", "first 10", "5 closest", "show 20". */
    take(new RegExp(`\\b(?:top|first|show(?: me)?|list|give me|the)\\s+${NUM}\\b(?!\\s*(?:units?|miles?|mi|%|percent|years?|yrs?|ra\\b))`, "g"), (m, n) => {
      const v = numberOf(n); if (!v || v > 1000 || PROGRAM_NUMBERS.has(v)) return false; X.limit = v; return " ";
    });
    take(new RegExp(`(?<!(?:section|sec|sec\\.|s)\\s?)\\b${NUM}\\s+(?=(?:closest|nearest|largest|biggest|smallest|soonest|best|top|highest|lowest|most|least|deals|properties|projects|ones|sites|complexes|of the)\\b)`, "g"), (m, n) => {
      const v = numberOf(n); if (!v || v > 1000 || PROGRAM_NUMBERS.has(v)) return false; X.limit = X.limit || v; return " ";
    });

    /* LIHTC expiry, before the general exit phrases take its year. */
    take(new RegExp(`\\b(?:lihtc|tax credits?|credits?|compliance(?: period)?)\\s+(?:expir\\w*|end\\w*|burn\\w* off|run\\w* out|sunset\\w*)\\s+(by|before|in|after|within)\\s+(?:the next\\s+)?(\\d{4}|${NUM}\\s+years?)`, "g"), (m, op, val) => {
      const yr = /^\d{4}$/.test(val) ? parseInt(val, 10) : THIS_YEAR + numberOf(val.split(" ")[0]);
      if (op === "after") X.lihtcAfter = yr + 1;
      else if (op === "in") { X.lihtcAfter = yr; X.lihtcBy = yr; }
      else X.lihtcBy = op === "before" ? yr - 1 : yr;
      F.lihtc = "y";
      return " ";
    });

    /* Exit timing. Years are absolute in a question and relative in the
       filter bar, so they are converted here. */
    const EXIT = "(?:exit(?:ing|s|ed)?|matur(?:ing|es|e|ity)|pay(?:ing|s)? off|payoff|leav(?:ing|es|e) the program|loan(?:s)? (?:matur\\w*|end\\w*))";
    const setExitYears = (from, to) => {
      if (from !== null) F.minExit = from - THIS_YEAR;
      if (to !== null) F.maxExit = to - THIS_YEAR;
    };
    take(new RegExp(`\\b${EXIT}?\\s*between\\s+(\\d{4})\\s+(?:and|to|-)\\s+(\\d{4})\\b`, "g"), (m, a, b) => {
      setExitYears(Math.min(+a, +b), Math.max(+a, +b)); return " ";
    });
    take(new RegExp(`\\b${EXIT}?\\s*(?:in\\s+)?(\\d{4})\\s*(?:-|to|through|thru)\\s*(\\d{4})\\b`, "g"), (m, a, b) => {
      setExitYears(Math.min(+a, +b), Math.max(+a, +b)); return " ";
    });
    take(new RegExp(`\\b${EXIT}\\s+(?:within|in|over)\\s+(?:the\\s+)?(?:next\\s+)?${NUM}\\s+(?:years?|yrs?)\\b`, "g"), (m, n) => {
      F.minExit = 0; F.maxExit = numberOf(n); return " ";
    });
    take(new RegExp(`\\b(?:within|in)\\s+(?:the\\s+)?(?:next\\s+)?${NUM}\\s+(?:years?|yrs?)\\b`, "g"), (m, n) => {
      F.minExit = 0; F.maxExit = numberOf(n); return " ";
    });
    take(new RegExp(`\\b${EXIT}?\\s*(?:by|before|no later than|on or before|prior to|until)\\s+(?:the end of\\s+)?(\\d{4})\\b`, "g"), (m, y) => {
      const yr = parseInt(y, 10);
      setExitYears(null, /before|prior/.test(m) ? yr - 1 : yr);
      if (F.minExit === null) F.minExit = 0;
      return " ";
    });
    take(new RegExp(`\\b${EXIT}?\\s*(?:after|from|starting|beyond|later than)\\s+(\\d{4})\\b`, "g"), (m, y) => {
      if (!/exit|matur|pay|leav|loan/.test(m) && !/after|beyond|later/.test(m)) return false;
      const yr = parseInt(y, 10);
      setExitYears(/from|starting/.test(m) ? yr : yr + 1, null);
      return " ";
    });
    take(new RegExp(`\\b${EXIT}\\s+(?:in|during)?\\s*(\\d{4})\\b`, "g"), (m, y) => {
      setExitYears(+y, +y); return " ";
    });
    take(new RegExp(`\\b(?:already\\s+)?(?:past|passed)\\s+(?:their\\s+|the\\s+)?(?:exit|maturity|payoff)(?:\\s+(?:date|year))?\\b|\\b${EXIT}\\s+(?:date\\s+|year\\s+)?(?:has\\s+)?(?:already\\s+)?passed\\b|\\balready (?:exited|matured)\\b|\\bpast due\\b|\\boverdue\\b`, "g"), () => {
      F.maxExit = -1; F.minExit = null; return " ";
    });
    take(new RegExp(`\\b(?:${EXIT}\\s+soon|soon to ${EXIT}|near[\\s-]term|about to ${EXIT}|${EXIT}\\s+shortly)\\b`, "g"), () => {
      F.minExit = 0; F.maxExit = 5; return " ";
    });

    /* Units. */
    take(new RegExp(`\\bbetween\\s+${NUM}\\s+(?:and|to|-)\\s+${NUM}\\s+units?\\b|\\b${NUM}\\s*(?:-|to)\\s*${NUM}\\s+units?\\b`, "g"), (m, a, b, c, d) => {
      const lo = numberOf(a || c); const hi = numberOf(b || d);
      F.minUnits = Math.min(lo, hi); F.maxUnits = Math.max(lo, hi); return " ";
    });
    take(new RegExp(`\\b(?:over|more than|above|greater than|bigger than|larger than|at least|minimum(?: of)?|min|>=?)\\s+${NUM}\\s+(?:total\\s+)?units?\\b`, "g"), (m, n) => {
      const v = numberOf(n); F.minUnits = /at least|minimum|min|>=/.test(m) ? v : v + 1; return " ";
    });
    take(new RegExp(`\\b${NUM}\\s*(?:\\+|or more|plus)\\s+units?\\b|\\b${NUM}\\s+units?\\s+(?:or more|\\+|plus|and up|and above|minimum)\\b`, "g"), (m, a, b) => {
      F.minUnits = numberOf(a || b); return " ";
    });
    take(new RegExp(`\\b(?:under|fewer than|less than|below|smaller than|at most|maximum(?: of)?|max|<=?)\\s+${NUM}\\s+(?:total\\s+)?units?\\b`, "g"), (m, n) => {
      const v = numberOf(n); F.maxUnits = /at most|maximum|max|<=/.test(m) ? v : v - 1; return " ";
    });
    take(new RegExp(`\\b${NUM}\\s+(?:units?\\s+)?or (?:fewer|less)(?:\\s+units?)?\\b`, "g"), (m, n) => {
      F.maxUnits = numberOf(n); return " ";
    });
    take(new RegExp(`\\b${NUM}[\\s-]units?\\b`, "g"), (m, n) => {
      const v = numberOf(n); if (!v) return false; F.minUnits = v; F.maxUnits = v; return " ";
    });

    /* Size words, for properties. Cutoffs sit near USDA's portfolio quartiles:
       a quarter of properties have 20 units or fewer and a quarter 40 or more. */
    if (!X.companyQuestion) {
      take(/\b(?:large|big|bigger|larger)\b(?!\s+(?:number|share))/g, () => { if (F.minUnits === null) F.minUnits = 48; return " "; });
      take(/\b(?:mid[\s-]?size(?:d)?|medium[\s-]?(?:size(?:d)?)?)\b/g, () => { F.minUnits = 25; F.maxUnits = 47; return " "; });
      take(/\b(?:small|smaller|tiny)\b/g, () => { if (F.maxUnits === null) F.maxUnits = 24; return " "; });
    } else {
      take(/\b(?:large|big|bigger|larger)\b/g, () => { if (!X.sort) X.sort = { key: "units", dir: -1, words: "largest first" }; return " "; });
    }

    /* Rental assistance as a share or a count. */
    take(/\b(?:100\s*%|100 percent|fully|all|entirely)\s*(?:ra|rental assistance|assisted|subsidized)\b/g, () => {
      X.raShareMin = 1; return " ";
    });
    take(new RegExp(`\\b(?:over|more than|above|at least)?\\s*${NUM}\\s*(?:%|percent)\\s*(?:or more\\s+)?(?:of units\\s+)?(?:ra|rental assistance|assisted|subsidized)\\b`, "g"), (m, n) => {
      const v = numberOf(n); X.raShareMin = (v > 1 ? v / 100 : v); return " ";
    });
    take(new RegExp(`\\b(?:under|less than|below)\\s*${NUM}\\s*(?:%|percent)\\s*(?:ra|rental assistance|assisted)\\b`, "g"), (m, n) => {
      const v = numberOf(n); X.raShareMax = (v > 1 ? v / 100 : v); return " ";
    });
    take(new RegExp(`\\b(?:over|more than|at least)\\s+${NUM}\\s+(?:ra|rental assistance|assisted)\\s+units?\\b|\\b${NUM}\\s*\\+\\s*(?:ra|rental assistance)\\s+units?\\b`, "g"), (m, a, b) => {
      const v = numberOf(a || b); X.raUnitsMin = /over|more than/.test(m) ? v + 1 : v; return " ";
    });
    take(/\b(?:at least |more than )?half (?:ra|rental assistance|assisted)\b|\bmostly (?:ra|rental assistance|assisted)\b|\bmajority (?:ra|rental assistance)\b/g, () => {
      X.raShareMin = 0.5; return " ";
    });

    /* Prime Score floor. */
    take(new RegExp(`\\bprime(?:\\s+score)?\\s*(?:over|above|of at least|at least|>=?|greater than)?\\s*${NUM}\\b(?:\\s*\\+)?`, "g"), (m, n) => {
      const v = numberOf(n); if (v === null || v > 100) return false; X.primeMin = v; return " ";
    });

    /* "largest 10", "closest 5": the count after the ranking word. */
    take(new RegExp(`\\b(largest|biggest|smallest|best|closest|nearest|soonest|top)\\s+${NUM}\\b(?!\\s*(?:units?|miles?|mi|%|percent|years?|yrs?|ra\\b))`, "g"), (m, w, n) => {
      const v = numberOf(n); if (!v || v > 1000) return false; X.limit = X.limit || v; return ` ${w} `;
    });

    /* Radius. "within 30 miles of", "30 mi from", "30-mile radius". */
    let anchor = null;
    take(new RegExp(`\\b(?:within|inside|in)?\\s*(?:a\\s+)?${NUM}[\\s-]*(?:miles?|mi)\\b(?:\\s+radius)?(\\s+(?:of|from|around|to))?`, "g"), (m, n, of) => {
      const v = numberOf(n); if (!v) return false;
      X.radius = v;
      if (of && !anchor) { anchor = "within"; return " \u0001 "; }
      return " ";
    });

    /* Proximity anchor: closest / nearest / near / around / close to / next to. */
    if (!anchor) {
      take(/\b(?:the\s+)?(closest|nearest|close|near|around|next to(?!\s+(?:exit|matur))|surrounding|neighboring|by)\b(?:\s+(?:deals?|properties|property|projects?|ones?|sites?|complexes|515s?|rd|usda))*(?:\s+(?:to|of|from|by))?(?=\s)/, (m, w) => {
        if (w === "by" && !/\bnear\s*by\b|\bclose\s*by\b/.test(m)) return false;
        anchor = w;
        return " \u0001 ";
      });
    }
    if (/\bnear me\b/.test(s) || (anchor && /\u0001\s+me\b/.test(s))) {
      X.near = { me: true, label: "your location" };
      s = s.replace(/\u0001\s+me\b/, " ").replace(/\bnear me\b/, " ");
      anchor = anchor || "near";
    }
    if (/\u0001/.test(s) && !X.near) {
      const [before, afterText] = s.split("\u0001");
      const after = afterText.trim().split(" ").filter(Boolean);
      // Cut at the first word that starts a different clause.
      let end = after.length;
      for (let i = 1; i < after.length; i += 1) {
        if (STOP.has(after[i])) { end = i; break; }
      }
      const words = after.slice(0, end);
      const found = ctx.gaz ? longestPlace(words, ctx, true) : null;
      if (found) {
        X.near = found.place;
        res.alts = found.place.stated ? [] : (found.place.alts || []);
        s = `${before} ${after.slice(found.used).join(" ")} `;
      } else {
        if (words.length) {
          res.notes.push(ctx.gaz ? `Couldn't find a place called "${words.join(" ")}".` : "Place names are still loading.");
        }
        s = `${before} ${after.slice(words.length).join(" ")} `;
      }
    }
    if (X.near) {
      const closest = anchor === "closest" || anchor === "nearest";
      if (closest && !X.limit && !X.radius) {
        // "the closest deal to X" is one; "closest deals to X" is a short list.
        X.limit = /\b(closest|nearest)\s+(deal|property|project|one|site|complex)\b/.test(norm(original)) ? 1 : 10;
      }
      if (!closest && !X.radius && !X.limit) X.radius = 25;
      X.sortDist = true;
    }

    /* Rankings. */
    const rank = (key, dir, words) => { X.sort = { key, dir, words }; return " "; };
    take(/\b(?:largest|biggest|most units|highest unit count|by size)\b/g, () => rank("units", -1, "largest first"));
    take(/\b(?:smallest|fewest units|lowest unit count)\b/g, () => rank("units", 1, "smallest first"));
    take(/\b(?:soonest|earliest|next)(?:\s+to)?\s*(?:exit(?:ing|s)?|matur\w*)?\b|\b(?:exit(?:ing|s)?|matur\w*)\s+(?:soonest|first|earliest)\b/g, () => rank("exit_year", 1, "soonest exit first"));
    take(/\b(?:latest|furthest|farthest out)\s*(?:exit(?:ing|s)?|matur\w*)?\b|\b(?:exit(?:ing|s)?)\s+(?:last|latest)\b/g, () => rank("exit_year", -1, "latest exit first"));
    take(/\bmost (?:ra|rental assistance)(?: units)?\b/g, () => rank("ra_units", -1, "most RA units first"));
    take(/\b(?:highest|most)\s+(?:ra|rental assistance)\s+(?:share|percent(?:age)?|%)\b|\bmost assisted\b/g, () => rank("ra_share", -1, "highest RA share first"));
    take(/\b(?:lowest|least)\s+(?:ra|rental assistance)(?:\s+(?:share|percent(?:age)?|%))?\b|\bleast assisted\b/g, () => rank("ra_share", 1, "lowest RA share first"));
    take(/\b(?:highest|top|best)\s+prime(?:\s+scores?)?\b|\bprime\s+scores?\b|\bbest(?:\s+(?:targets?|deals?|opportunities|acquisitions?|prospects?))?\b|\bmost attractive\b|\btop (?:targets?|deals?|prospects?|opportunities)\b/g, () => rank("prime", -1, "highest Prime Score first"));
    take(/\b(?:highest|biggest|largest|max(?:imum)?)\s+(?:management|mgmt)\s+fees?\b/g, () => rank("mgmt_fee_max", -1, "highest allowed management fee first"));
    take(/\b(?:oldest|earliest)\s+(?:lihtc|tax credits?)\b|\b(?:lihtc|tax credits?)\s+(?:expiring|ending)\s+(?:soonest|first)\b/g, () => {
      F.lihtc = "y"; return rank("lihtc_expiry_year", 1, "LIHTC ending soonest first");
    });
    /* Negated subsidy phrases first, so "without Section 8" never reads as with. */
    take(/\b(?:no|without|not|non|w\/o|lacking|excluding|exclude|minus)[\s-]+(?:a\s+)?(?:project[\s-]based\s+)?(?:section 8|sec\.? 8|s8|hap|hap contracts?|pbra)\b/g, () => {
      X.s8 = false; return " ";
    });
    take(/\b(?:no|without|not|non|w\/o)[\s-]+(?:any\s+)?(?:ra|rental assistance|section 521)\b/g, () => {
      X.raNone = true; return " ";
    });
    take(/\b(?:no|without|not|non|w\/o)[\s-]+(?:any\s+)?(?:subsid(?:y|ies|ized)|assistance)\b|\bunassisted\b|\bunsubsidized\b|\bmarket[\s-]rate\b/g, () => {
      F.subsidy = "none"; return " ";
    });
    take(/\b(?:no|without|not|non|w\/o|excluding)[\s-]+(?:lihtc|tax credits?|credits?)\b|\bnon[\s-]?lihtc\b/g, () => {
      F.lihtc = "n"; return " ";
    });
    take(/\b(?:not|non|never)\s+(?:yet\s+)?(?:prepay(?:ment)?[\s-]eligible|eligible to prepay|able to prepay|prepayable)\b|\b(?:can'?t|cannot|can not)\s+(?:yet\s+)?prepay\b/g, () => {
      F.prepay = "n"; return " ";
    });
    take(/\b(?:not|non|outside(?: of)?|out of)[\s-]+(?:a\s+|in a\s+)?(?:qct|qualified census tracts?)\b/g, () => { X.qct = false; return " "; });
    take(/\b(?:not|non|outside(?: of)?|out of)[\s-]+(?:a\s+|in a\s+)?(?:dda|difficult development areas?)\b/g, () => { X.dda = false; return " "; });
    take(/\b(?:not|no longer|non)[\s-]+(?:rd|usda|rural)[\s-]+(?:eligible|eligibility)\b|\b(?:rd|usda|rurally)?\s*ineligible\b|\blost (?:its |their )?(?:rural|rd|usda) (?:status|eligibility)\b/g, (m) => {
      X.rd = false; return " ";
    });

    /* Positive subsidy and program phrases. */
    take(/\b(?:section 202|section 811|202|811|prac|pra demo|pra)\b/g, () => {
      F.subsidy = F.subsidy || "other"; return " ";
    });
    take(/\b(?:with |has |having |carrying |on )?(?:a\s+)?(?:project[\s-]based\s+)?(?:section 8|sec\.? 8|s8|hap(?: contracts?)?|pbra|pbs8|mark[\s-]up[\s-]to[\s-]market|mu2m|m2m)\b/g, () => {
      if (F.subsidy && F.subsidy !== "s8") X.s8 = true; else F.subsidy = "s8"; return " ";
    });
    take(/\b(?:with |has |having |carrying )(?:a |any |some )?(?:subsid(?:y|ies)|assistance)\b|\bsubsidized\b/g, () => {
      if (F.subsidy !== "none") X.anySub = true; return " ";
    });
    take(/\b(?:with |has |having |carrying )?(?:section 521\s+)?(?:rental assistance|\bra\b(?: units?)?|section 521|assisted)\b/g, (m) => {
      if (F.subsidy === "none") return " ";
      if (F.subsidy && F.subsidy !== "ra") X.raAny = true; else F.subsidy = "ra";
      return " ";
    });
    take(/\b(?:with |has |having )?(?:lihtc|tax[\s-]credits?|tax[\s-]credit deals?|credits)\b/g, () => {
      if (!F.lihtc) F.lihtc = "y"; return " ";
    });
    take(/\b(?:prepay(?:ment)?[\s-]eligible|eligible (?:to|for) prepay(?:ment)?|eligible to pay off|can prepay|able to prepay|prepayable|could prepay)(?:\s+now)?\b/g, () => {
      if (!F.prepay) F.prepay = "y"; return " ";
    });
    take(/\b(?:in\s+)?(?:a\s+)?(?:qct|qualified census tracts?)\b/g, () => { if (X.qct === undefined) X.qct = true; return " "; });
    take(/\b(?:in\s+)?(?:a\s+|an\s+)?(?:dda|difficult development areas?)\b/g, () => { if (X.dda === undefined) X.dda = true; return " "; });
    take(/\bbasis boost(?:ed)?\b|\b(?:qct|dda) or (?:qct|dda)\b|\bboost eligible\b/g, () => { X.basis = true; return " "; });
    take(/\b(?:rd|usda|rural)[\s-]+(?:eligible|eligibility)\b|\beligible (?:rural )?area\b/g, () => { if (X.rd === undefined) X.rd = true; return " "; });

    take(/\b(?:off[\s-]farm)\b(?:\s+labor)?(?:\s+housing)?/g, () => { F.programs = ["1"]; return " "; });
    take(/\b(?:on[\s-]farm)\b(?:\s+labor)?(?:\s+housing)?/g, () => { F.programs = ["2"]; return " "; });
    take(/\b(?:farm[\s-]?labor(?:\s+housing)?|flh|section 514|514s?|farmworker(?:\s+housing)?)\b/g, () => {
      if (!F.programs.length) F.programs = ["1", "2"]; return " ";
    });
    take(/\b(?:only\s+515s?|515s?\s+only|section 515 only|rural rental housing only)\b/g, () => { F.programs = ["0"]; return " "; });

    /* Tenant type. */
    const rent = (code) => { if (!F.rentals.includes(code)) F.rentals.push(code); return " "; };
    take(/\b(?:elderly|seniors?|senior[\s-]citizens?|aged|55\s*\+|62\s*\+|over 62|age restricted|age-restricted)\b/g, () => rent("EL"));
    take(/\bfamil(?:y|ies)\b/g, () => rent("FA"));
    take(/\bmixed(?:[\s-](?:use|population|occupancy))?\b/g, () => rent("MX"));
    take(/\bcongregate\b/g, () => rent("CG"));
    take(/\bgroup homes?\b/g, () => rent("GH"));

    /* Management. "managed by X", "management company X", "X managed". */
    take(/\b(?:managed|run|operated)\s+by\s+(.+?)(?=\s+(?:in|near|with|without|that|which|exiting|exit|over|under|and|sorted|within|closest|nearest|around)\b|\s*$)/, (m, who) => {
      X.mgmt = who.trim(); return " ";
    });
    take(/\b(?:management(?:\s+company|\s+agent|\s+firm)?|manager|mgmt|property manager)\s+(?:is\s+|of\s+|=\s*|named\s+|called\s+)?(.+?)(?=\s+(?:in|near|with|without|that|which|exiting|exit|over|under|and|sorted|within|closest|nearest|around)\b|\s*$)/, (m, who) => {
      if (FILLER.has(who.trim())) return false;
      X.mgmt = who.trim(); return " ";
    });
    take(/\b(?:owned|developed|sponsored)\s+by\s+(.+?)(?=\s+(?:in|near|with|without|that|which|exiting|exit|over|under|and|sorted|within|closest|nearest|around)\b|\s*$)/, (m, who) => {
      F.q = who.trim(); res.notes.push("USDA's file doesn't name owners, so this searches property names and managers instead.");
      return " ";
    });
    take(/\b(?:named|called)\s+(.+?)(?=\s+(?:in|near|with|without|that|which|exiting|over|under|and)\b|\s*$)/, (m, name) => {
      F.q = name.trim(); return " ";
    });

    if (/\btop\b/.test(s) && !X.sort && !X.near) { X.sort = { key: "prime", dir: -1, words: "highest Prime Score first" }; }
    s = s.replace(/\btop\b/g, " ");

    /* "how many" means a count, not a cut. */
    if (/\bhow many\b|\bcount\b|\bnumber of\b|\btotal\b/.test(norm(original))) X.count = true;

    /* Full state names, before regions so "West Virginia" is not the West. */
    for (const [code, name] of Object.entries(STATE_NAMES).sort((a, b) => b[1].length - a[1].length)) {
      const re = new RegExp(`\\b${name.toLowerCase()}\\b(?!\\s+(?:county|city|parish))`, "g");
      if (re.test(s)) {
        if (code === "WA" && /\bwashington\s+(?:dc|d\.c\.)/.test(s)) continue;
        if (!F.states.includes(code)) F.states.push(code);
        s = s.replace(re, " ");
      }
    }
    /* Regions. */
    for (const [name, codes] of Object.entries(REGIONS).sort((a, b) => b[0].length - a[0].length)) {
      const re = new RegExp(`\\b(?:the\\s+)?${name.replace(" ", "[\\s-]")}(?:ern)?\\b`, "g");
      if (re.test(s)) {
        codes.forEach((c) => { if (!F.states.includes(c)) F.states.push(c); });
        res.read.push(`${titleCase(name)} (${codes.join(", ")})`);
        s = s.replace(re, " ");
      }
    }

    /* Counties, with or without a state after them. */
    if (ctx.gaz) {
      s = s.replace(/(?:\bin\s+)?((?:[a-z.'\-]+\s+){1,3}?)(county|parish|borough)\b((?:\s*,?\s*(?:[a-z]{2}\b|(?:north |south |west |new |rhode )?[a-z]+))?)/g, (m, name, kind, tail) => {
        const words = norm(name).split(" ").filter((w) => w && !FILLER.has(w) && w !== "in");
        // Try with the trailing state word, then without it.
        const tailWords = norm(tail).split(" ").filter(Boolean);
        for (let k = words.length; k >= 1; k -= 1) {
          const base = words.slice(words.length - k);
          const tries = tailWords.length ? [[...base, kind, ...tailWords], [...base, kind]] : [[...base, kind]];
          for (const t of tries) {
            const p = resolvePlace(t, ctx, F.states);
            if (p && p.kind === "county") {
              const inIndex = ctx.index.some((r) => r.fips === p.fips);
              if (inIndex) {
                if (!F.counties.includes(p.fips)) F.counties.push(p.fips);
                res.countyLabels = (res.countyLabels || []).concat(p.label);
              } else if (!X.near) {
                X.near = { ...p, label: `${p.label} (centre)` };
                X.radius = X.radius || 30;
                X.sortDist = true;
                res.notes.push(`No properties sit in ${p.label}; showing those within ${X.radius} miles of it.`);
              }
              if (!res.alts.length && p.alts && !p.stated) res.alts = p.alts;
              const leftover = words.slice(0, words.length - k).join(" ");
              const usedTail = t.length > base.length + 1;
              return " " + leftover + " " + (usedTail ? "" : tail) + " ";
            }
          }
        }
        return m;
      });
    }

    /* Two-letter codes, after counties so a code after a county name goes with it. */
    const tokens = original.replace(/[^A-Za-z0-9,]+/g, " ").split(/\s+/);
    s = s.replace(/(^|\s)([a-z]{2})(?=\s|$)/g, (m, pre, w) => {
      const code = w.toUpperCase();
      if (!STATE_NAMES[code]) return m;
      const capital = tokens.includes(code);
      const before = s.slice(0, s.indexOf(m)).trim().split(" ").pop();
      const allowed = !AMBIGUOUS_CODES.has(w) || capital || before === "in";
      if (!allowed) return m;
      if (!F.states.includes(code)) F.states.push(code);
      return pre + " ";
    });

    /* "in <city>" for whatever is left. */
    if (ctx.gaz) {
      s = s.replace(/\bin\s+((?:[a-z0-9.'\-]+\s*){1,4})/g, (m, rest) => {
        const words = rest.trim().split(" ").filter(Boolean);
        let end = words.length;
        for (let i = 0; i < words.length; i += 1) { if (STOP.has(words[i]) || FILLER.has(words[i])) { end = i; break; } }
        const cand = words.slice(0, end);
        // A state already chosen narrows the city.
        for (let n = cand.length; n >= 1; n -= 1) {
          const ws = cand.slice(0, n);
          const st = F.states.length === 1 ? F.states[0] : null;
          const p = resolvePlace(st && !stateFromWords(ws, false) ? [...ws, st.toLowerCase()] : ws, ctx);
          if (!p || p.kind === "county") continue;
          const key = placeKey(p.name || "");
          const cityHere = ctx.index.some((r) => r.state === p.st && placeKey(r.city) === key);
          if (cityHere) {
            F.city = String(p.name).toLowerCase();
            if (!F.states.includes(p.st)) F.states.push(p.st);
          } else if (!X.near) {
            X.near = p; X.radius = X.radius || 15; X.sortDist = true;
            res.notes.push(`No properties list ${p.label} as their city; showing those within ${X.radius} miles.`);
          }
          if (!res.alts.length && p.alts && !p.stated) res.alts = p.alts;
          return " " + words.slice(n).join(" ") + " ";
        }
        return m;
      });
    }

    /* A year on its own ("deals in VA 2030") is read as the exit year. */
    if (F.minExit === null && F.maxExit === null) {
      take(/\b(?:in\s+|for\s+)?((?:19|20)\d\d)\b/, (m, y) => { F.minExit = +y - THIS_YEAR; F.maxExit = +y - THIS_YEAR; return " "; });
    }

    /* Whatever is left over. */
    const left = s.split(" ").map((w) => w.trim()).filter((w) => w && !FILLER.has(w) && !/^[\-–,.?!:;\/+%]+$/.test(w));
    const recognized = hasAnything(res);
    if (!recognized && left.length) {
      // Nothing understood: behave like the old search box, on names and managers.
      F.q = norm(original).replace(/^(?:show me|find|search for|search|look up|lookup)\s+/, "");
      res.fallback = true;
      res.read.push(ctx.companies ? `company name contains "${F.q}"` : `name, manager or county contains "${F.q}"`);
    } else {
      res.ignored = [...new Set(left)];
    }
    describe(res, ctx);
    return res;
  }

  function hasAnything(res) {
    const F = res.filters;
    const X = res.extra;
    return Boolean(F.states.length || F.counties.length || F.programs.length || F.rentals.length
      || F.lihtc || F.subsidy || F.prepay || F.q || F.city
      || F.minUnits !== null || F.maxUnits !== null || F.minExit !== null || F.maxExit !== null
      || Object.keys(X).some((k) => k !== "count" && k !== "companyQuestion"));
  }

  /* How a property ranking reads for firms: "largest" is most units, "soonest
     exiting" is most properties exiting within ten years, and so on. */
  function companySort(sort) {
    if (!sort) return { key: "units", dir: -1, words: "most units first" };
    switch (sort.key) {
      case "properties": return { key: "properties", dir: -1, words: "most properties first" };
      case "units": return sort.dir === 1
        ? { key: "units", dir: 1, words: "fewest units first" }
        : { key: "units", dir: -1, words: "most units first" };
      case "ra_units": return { key: "ra", dir: -1, words: "most RA units first" };
      case "ra_share": return { key: "raShare", dir: sort.dir, words: sort.dir === 1 ? "lowest RA share first" : "highest RA share first" };
      case "exit_year": return { key: "exiting", dir: -1, words: "most exiting within 10 years first" };
      case "lihtc_expiry_year": return { key: "lihtc", dir: -1, words: "most LIHTC properties first" };
      default: return { key: "units", dir: -1, words: "most units first" };
    }
  }

  function escapeRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

  /** The plain-English read-back, built from the result rather than the text. */
  function describe(res) {
    const F = res.filters;
    const X = res.extra;
    const out = [];
    let head = null;
    if (X.companyQuestion) {
      const order = companySort(X.sort);
      head = `${X.limit ? `top ${X.limit} ` : ""}management companies, ${order.words}`;
    }
    if (X.near) {
      const where = X.near.label;
      if (X.limit && !X.radius) out.push(`the ${X.limit === 1 ? "closest property" : X.limit + " closest"} to ${where}`);
      else if (X.limit) out.push(`the ${X.limit} closest within ${X.radius} miles of ${where}`);
      else out.push(`within ${X.radius} miles of ${where}, closest first`);
    } else if (X.companyQuestion) {
      // The firm-level cut and order are already said above.
    } else if (X.limit && X.sort) {
      out.push(`top ${X.limit}, ${X.sort.words}`);
    } else if (X.limit) {
      out.push(`first ${X.limit}`);
    } else if (X.sort) {
      out.push(X.sort.words);
    }
    if (X.near && X.sort && !X.companyQuestion) out.push(`then ${X.sort.words}`);
    if (F.states.length && !res.read.some((r) => /\(/.test(r))) out.push(F.states.join(", "));
    if (res.countyLabels) out.push(res.countyLabels.join("; "));
    if (F.city) out.push(`city: ${titleCase(F.city)}`);
    if (F.programs.length) {
      const p = F.programs.join(",");
      out.push(p === "1,2" ? "Section 514 farm labor" : p === "1" ? "514 off-farm" : p === "2" ? "514 on-farm" : "Section 515 only");
    }
    if (F.rentals.length) {
      const names = { FA: "family", EL: "elderly", MX: "mixed", CG: "congregate", GH: "group home" };
      out.push(F.rentals.map((r) => names[r]).join(" or "));
    }
    if (F.minUnits !== null || F.maxUnits !== null) {
      if (F.minUnits !== null && F.minUnits === F.maxUnits) out.push(`${F.minUnits} units`);
      else if (F.minUnits !== null && F.maxUnits !== null) out.push(`${F.minUnits} to ${F.maxUnits} units`);
      else if (F.minUnits !== null) out.push(`${F.minUnits}+ units`);
      else out.push(`${F.maxUnits} units or fewer`);
    }
    if (F.minExit !== null || F.maxExit !== null) {
      const y = (n) => THIS_YEAR + n;
      if (F.maxExit === -1 && F.minExit === null) out.push("exit date already passed");
      else if (F.minExit !== null && F.maxExit !== null && F.minExit === F.maxExit) out.push(`exiting in ${y(F.minExit)}`);
      else if (F.minExit !== null && F.maxExit !== null) out.push(`exiting ${y(F.minExit)} to ${y(F.maxExit)}`);
      else if (F.maxExit !== null) out.push(`exiting by ${y(F.maxExit)}`);
      else out.push(`exiting ${y(F.minExit)} or later`);
    }
    if (F.subsidy === "s8") out.push("Section 8 HAP contract");
    if (F.subsidy === "other") out.push("Section 202/811 PRAC or PRA");
    if (F.subsidy === "ra") out.push("with rental assistance");
    if (F.subsidy === "none") out.push("no rental assistance or contract");
    if (X.s8 === true) out.push("Section 8 HAP contract");
    if (X.s8 === false) out.push("no Section 8");
    if (X.raAny) out.push("with rental assistance");
    if (X.anySub) out.push("with any subsidy (RA or a contract)");
    if (X.raNone) out.push("no rental assistance");
    if (X.raShareMin !== undefined) out.push(X.raShareMin >= 1 ? "100% RA" : `at least ${Math.round(X.raShareMin * 100)}% RA`);
    if (X.raShareMax !== undefined) out.push(`under ${Math.round(X.raShareMax * 100)}% RA`);
    if (X.raUnitsMin !== undefined) out.push(`${X.raUnitsMin}+ RA units`);
    if (F.lihtc === "y") {
      out.push(X.lihtcBy && X.lihtcBy === X.lihtcAfter ? `LIHTC ending in ${X.lihtcBy}`
        : X.lihtcBy ? `LIHTC ending by ${X.lihtcBy}`
        : X.lihtcAfter ? `LIHTC ending ${X.lihtcAfter} or later` : "LIHTC");
    }
    if (F.lihtc === "n") out.push("no LIHTC");
    if (F.prepay === "y") out.push("prepay eligible now");
    if (F.prepay === "n") out.push("not yet prepay eligible");
    if (X.qct === true) out.push("in a QCT");
    if (X.qct === false) out.push("not in a QCT");
    if (X.dda === true) out.push("in a DDA");
    if (X.dda === false) out.push("not in a DDA");
    if (X.basis) out.push("QCT or DDA (basis boost)");
    if (X.rd === true) out.push("USDA rural eligible");
    if (X.rd === false) out.push("not USDA rural eligible");
    if (X.primeMin !== undefined) out.push(`Prime Score ${X.primeMin}+`);
    if (X.mgmt) out.push(`managed by "${X.mgmt}"`);
    if (X.minProps) out.push(`managers with ${X.minProps}+ properties`);
    if (F.q && !res.read.length) out.push(`name or manager contains "${F.q}"`);
    res.read = [...(head ? [head] : []), ...res.read, ...out];
  }

  /* ------------------------------------------------------------- applying */

  function primeOf(r) {
    const s = typeof Atlas !== "undefined" && Atlas.primeScore ? Atlas.primeScore(r) : null;
    return s ? s.score : null;
  }

  /** Narrow, order and cut the filter bar's result by what the bar can't hold. */
  function applyExtra(rows, X, origin) {
    if (!X || !Object.keys(X).length) return rows;
    let out = rows;
    const keep = (fn) => { out = out.filter(fn); };
    if (X.s8 === true) keep((r) => r.s8 && r.s8_is_hap === true);
    if (X.s8 === false) keep((r) => !r.s8);
    if (X.raAny) keep((r) => r.ra_units > 0);
    if (X.anySub) keep((r) => r.ra_units > 0 || r.s8);
    if (X.raNone) keep((r) => !(r.ra_units > 0));
    if (X.raShareMin !== undefined) keep((r) => (r.ra_share || 0) >= X.raShareMin - 1e-9);
    if (X.raShareMax !== undefined) keep((r) => (r.ra_share || 0) < X.raShareMax);
    if (X.raUnitsMin !== undefined) keep((r) => (r.ra_units || 0) >= X.raUnitsMin);
    if (X.qct !== undefined) keep((r) => Boolean(r.qct) === X.qct);
    if (X.dda !== undefined) keep((r) => Boolean(r.dda) === X.dda);
    if (X.basis) keep((r) => r.qct || r.dda);
    if (X.rd !== undefined) keep((r) => r.rd_eligible === X.rd);
    if (X.lihtcBy) keep((r) => r.lihtc_expiry_year && r.lihtc_expiry_year <= X.lihtcBy);
    if (X.lihtcAfter) keep((r) => r.lihtc_expiry_year && r.lihtc_expiry_year >= X.lihtcAfter);
    if (X.primeMin !== undefined) keep((r) => (primeOf(r) || 0) >= X.primeMin);
    if (X.mgmt) {
      const want = placeKey(X.mgmt);
      keep((r) => placeKey(r.management).includes(want));
    }
    if (X.near && origin) {
      out = out.filter((r) => r.lat !== null && r.lon !== null);
      for (const r of out) r._dist = Math.round(miles(origin, r) * 10) / 10;
      if (X.radius) out = out.filter((r) => r._dist <= X.radius);
    }
    if (X.sort && X.sort.key !== "properties") {
      const { key, dir } = X.sort;
      const val = (r) => (key === "prime" ? primeOf(r) : r[key]);
      out = [...out].sort((a, b) => {
        const x = val(a); const y = val(b);
        if (x === null || x === undefined) return 1;
        if (y === null || y === undefined) return -1;
        return (x - y) * dir || ((a._dist || 0) - (b._dist || 0));
      });
    } else if (X.near && origin) {
      out = [...out].sort((a, b) => a._dist - b._dist);
    }
    if (X.limit && !X.count) out = out.slice(0, X.limit);
    return out;
  }

  return { parse, applyExtra, companySort, buildGazetteer, resolvePlace, placeKey, miles, REGIONS, STATE_NAMES };
})();

if (typeof module !== "undefined") module.exports = AskCore;

/* ------------------------------------------------------------------ page */

const AtlasAsk = (() => {
  if (typeof document === "undefined" || typeof Atlas === "undefined") return null;
  const KEY = "atlas.ask";
  const FILTER_KEY = "atlas.filters";
  const PAGE = document.getElementById("c-q") ? "companies"
    : document.getElementById("map") ? "map" : "table";
  const EXAMPLES = PAGE === "companies" ? [
    "biggest managers in Kentucky",
    "managers with over 20 properties in Virginia",
    "who manages the most deals exiting by 2030 in NC",
    "top 10 firms in the Southeast with Section 8",
  ] : [
    "5 closest deals to Arapahoe NC",
    "family deals in VA exiting by 2030 with Section 8",
    "largest 10 in Georgia",
    "managed by Maco in Missouri",
    "large elderly deals within 30 miles of Greenville SC",
    "best targets in the Southeast with LIHTC ending by 2028",
  ];

  let state = null;   // { text, filters, extra, company, fallback, read, notes, alts, ignored, origin, token }
  let gazPromise = null;
  let lastCount = null;
  let lastNoun = "properties";

  function loadGaz() {
    if (!gazPromise) {
      gazPromise = fetch("assets/places.json")
        .then((r) => { if (!r.ok) throw new Error(`places.json ${r.status}`); return r.json(); })
        .then((raw) => AskCore.buildGazetteer(raw, Atlas.index));
    }
    return gazPromise;
  }

  function save() {
    try {
      if (state) sessionStorage.setItem(KEY, JSON.stringify(state));
      else sessionStorage.removeItem(KEY);
    } catch (e) { /* storage can be off; the question just won't follow you between pages */ }
  }

  function restore() {
    try {
      const raw = sessionStorage.getItem(KEY);
      state = raw ? JSON.parse(raw) : null;
    } catch (e) { state = null; }
    // Arriving from a management link clears the filter bar, so the question goes too.
    if (Atlas.managerParam && Atlas.managerParam()) state = null;
  }

  /* The question rides in the address as ?ask=, so the page can be bookmarked
     or sent to someone, and opens on the same answer after they sign in. */
  function setUrl(text) {
    try {
      const u = new URL(location.href);
      if (text) u.searchParams.set("ask", text);
      else u.searchParams.delete("ask");
      history.replaceState(history.state, "", u.pathname + u.search + u.hash);
    } catch (e) { /* an old browser just keeps the plain address */ }
  }

  /* The filter bar saves itself to the session, and the table and map read it
     back on load. A question asked on the Companies page, which has no filter
     bar, writes the same record so the other pages open on the same set. */
  function storeFilters(F, fallback) {
    try {
      sessionStorage.setItem(FILTER_KEY, JSON.stringify({
        states: F.states, counties: F.counties, programs: F.programs, rentals: F.rentals,
        lihtc: F.lihtc, subsidy: F.subsidy, prepay: F.prepay,
        q: fallback ? "" : F.q, city: F.city,
        minUnits: F.minUnits, maxUnits: F.maxUnits, minExit: F.minExit, maxExit: F.maxExit,
      }));
    } catch (e) { /* storage off */ }
  }

  /** Extras that narrow properties, without the company-level cut and order. */
  function propertyExtra(X) {
    const out = { ...X };
    delete out.companyQuestion; delete out.minProps;
    return out;
  }

  function overlay(rows) {
    if (!state || !state.extra) return rows;
    const out = AskCore.applyExtra(rows, propertyExtra(state.extra), state.origin);
    paint(out.length, "properties");
    return out;
  }

  function el(id) { return document.getElementById(id); }

  function paint(count, noun) {
    const box = el("ask-read");
    if (!box) return;
    if (typeof count === "number") { lastCount = count; lastNoun = noun || "properties"; }
    if (!state) {
      box.hidden = false;
      box.innerHTML = `<span class="ask-try">Try:</span> ` + EXAMPLES.map((e) =>
        `<a href="#" class="ask-ex">${Atlas.esc(e)}</a>`).join(" ");
      box.querySelectorAll(".ask-ex").forEach((a) => a.addEventListener("click", (ev) => {
        ev.preventDefault();
        el("f-ask").value = a.textContent;
        run(a.textContent);
      }));
      return;
    }
    const parts = [];
    const n = lastCount;
    const one = lastNoun === "companies" ? "company" : "property";
    const read = state.read.length ? state.read.join(" &middot; ") : "everything";
    parts.push(`<span class="ask-k">Read as</span> ${read}`
      + (n === null ? "" : ` <span class="ask-n">&rarr; ${n.toLocaleString()} ${n === 1 ? one : lastNoun}</span>`)
      + ` <a href="#" class="ask-copy" title="Copy a link that opens this question">Copy link</a>`);
    if (state.notes && state.notes.length) parts.push(`<span class="ask-note">${state.notes.map(Atlas.esc).join(" ")}</span>`);
    if (state.alts && state.alts.length) {
      parts.push(`<span class="ask-note">Wrong place? ` + state.alts.map((a) =>
        `<a href="#" class="ask-alt" data-st="${Atlas.esc(a.st)}">${Atlas.esc(a.label)}</a>`).join(", ") + `</span>`);
    }
    if (state.ignored && state.ignored.length) {
      parts.push(`<span class="ask-note">Didn't use: ${state.ignored.map((w) => `"${Atlas.esc(w)}"`).join(", ")}</span>`);
    }
    box.hidden = false;
    box.innerHTML = parts.join("<br>");
    box.querySelectorAll(".ask-alt").forEach((a) => a.addEventListener("click", (ev) => {
      ev.preventDefault();
      const fixed = `${state.text} ${a.dataset.st}`;
      el("f-ask").value = fixed;
      run(fixed);
    }));
    box.querySelector(".ask-copy")?.addEventListener("click", (ev) => {
      ev.preventDefault();
      const link = ev.currentTarget;
      const done = () => { link.textContent = "Link copied"; setTimeout(() => { link.textContent = "Copy link"; }, 2000); };
      const url = location.href.split("#")[0];
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(done, () => window.prompt("Copy this link:", url));
      } else {
        window.prompt("Copy this link:", url);
      }
    });
  }

  function setControls(F) {
    Atlas.setOnlySelected(false);
    if (Atlas.clearFilters) Atlas.clearFilters();
    const fields = Atlas.fields;
    if (fields) {
      fields.state.set(F.states);
      fields.county.set(F.counties);
      fields.program.set(F.programs);
      fields.rental.set(F.rentals);
      fields.lihtc.set(F.lihtc);
      fields.subsidy.set(F.subsidy);
      fields.prepay.set(F.prepay);
    }
    const put = (id, v) => { const e = el(id); if (e) e.value = v === null || v === undefined ? "" : v; };
    put("f-q", F.q);
    put("f-city", F.city);
    put("f-units-min", F.minUnits);
    put("f-units-max", F.maxUnits);
    put("f-exit-min", F.minExit);
    put("f-exit-max", F.maxExit);
  }

  function refreshPage() {
    // Each page's own input listener redraws: the filter bar on the table and
    // map, the company search box on Companies.
    const q = el(PAGE === "companies" ? "c-q" : "f-q");
    if (q) q.dispatchEvent(new Event("input"));
  }

  function ready() {
    if (!Atlas.index || !Atlas.index.length) return false;
    if (PAGE === "companies") return Boolean((el("count") || {}).textContent);
    return Boolean(Atlas.fields);
  }

  function whenReady(fn) {
    if (ready()) { fn(); return; }
    let tries = 0;
    const t = setInterval(() => {
      tries += 1;
      if (ready()) { clearInterval(t); fn(); } else if (tries > 300) clearInterval(t);
    }, 200);
  }

  async function run(text) {
    const t = String(text || "").trim();
    if (!t) { clear(); refreshPage(); return; }
    const box = el("ask-read");
    if (!ready()) {
      if (box) { box.hidden = false; box.textContent = "Still loading the data. The question will run when it's in."; }
      whenReady(() => run(t));
      return;
    }
    if (box) { box.hidden = false; box.textContent = "Reading the question..."; }
    let g = null;
    try { g = await loadGaz(); } catch (e) { g = null; }
    const res = AskCore.parse(t, { index: Atlas.index, gaz: g, companies: PAGE === "companies" });
    if (!g) res.notes.push("The place list didn't load, so town names can't be looked up right now.");
    const X = res.extra;
    let company = null;
    if (X.companyQuestion) {
      company = { sort: AskCore.companySort(X.sort), limit: X.limit || null, minProps: X.minProps || null };
      delete X.limit; delete X.sort; delete X.count;
    }
    let origin = null;
    if (X.near && X.near.me) {
      origin = await new Promise((resolve) => {
        if (!navigator.geolocation) { resolve(null); return; }
        navigator.geolocation.getCurrentPosition(
          (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, label: "your location" }),
          () => resolve(null), { timeout: 8000 });
      });
      if (!origin) { delete X.near; res.notes.push("Your browser didn't share a location."); }
    } else if (X.near) {
      origin = { lat: X.near.lat, lon: X.near.lon, label: X.near.label };
    }
    state = {
      text: t, filters: res.filters, extra: X, company, fallback: Boolean(res.fallback),
      read: res.read, notes: res.notes, alts: res.alts, ignored: res.ignored,
      origin, token: `${t}|${Date.now()}`,
    };
    save();
    if (company && PAGE !== "companies") {
      // A question about the firms belongs on the Companies page.
      storeFilters(res.filters, state.fallback);
      const u = new URL("companies.html", location.href);
      u.searchParams.set("ask", t);
      location.href = u.pathname + u.search;
      return;
    }
    setUrl(t);
    if (PAGE === "companies") {
      storeFilters(res.filters, state.fallback);
      const q = el("c-q");
      if (q) q.value = state.fallback ? res.filters.q : "";
      const min = el("c-min");
      if (min) min.value = "";
    } else {
      setControls(res.filters);
    }
    refreshPage();
  }

  function clear() {
    state = null;
    lastCount = null;
    save();
    setUrl("");
    paint();
  }

  function init() {
    const input = el("f-ask");
    if (!input) return;
    const fromUrl = new URLSearchParams(location.search).get("ask");
    restore();
    if (fromUrl && (!state || state.text !== fromUrl)) {
      state = null;
      input.value = fromUrl;
      paint();
      whenReady(() => run(fromUrl));
    } else {
      if (state) { input.value = state.text; setUrl(state.text); }
      paint();
    }
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); run(input.value); } });
    input.addEventListener("search", () => { if (!input.value) { clear(); refreshPage(); } });
    el("ask-go")?.addEventListener("click", () => run(input.value));
    // Clear all takes the question with it. Capture phase, so this runs before
    // the page redraws.
    for (const id of ["f-reset", "c-reset"]) {
      el(id)?.addEventListener("click", () => { input.value = ""; clear(); }, true);
    }
    // Warm the place list in the background once the page is idle.
    setTimeout(() => { if (Atlas.index && Atlas.index.length) loadGaz().catch(() => {}); }, 2500);
  }

  const baseApply = Atlas.apply;
  Atlas.apply = (filters) => overlay(baseApply(filters));

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  return {
    active: () => Boolean(state),
    get origin() { return state && state.origin; },
    get radius() { return state && state.extra && state.extra.near ? state.extra.radius || null : null; },
    sort() {
      if (!state || !state.extra) return null;
      const X = state.extra;
      if (X.sort) return { key: X.sort.key, dir: X.sort.dir, token: state.token };
      if (X.near) return { key: "_dist", dir: 1, token: state.token };
      return null;
    },
    /** For the Companies page: the properties the question covers, and how to cut the firms. */
    companyScope() {
      if (!state || PAGE !== "companies") return null;
      const F = { ...state.filters, q: state.fallback ? "" : state.filters.q, mgmt: null, onlySelected: false };
      const rows = AskCore.applyExtra(baseApply(F), propertyExtra(state.extra), state.origin);
      const c = state.company || {};
      return { rows, sort: c.sort || null, limit: c.limit || null, minProps: c.minProps || null, token: state.token };
    },
    report(n, noun) { paint(n, noun); },
    run, clear,
  };
})();
