/* Rekenmodel van de webapp: verwachte CVHJ-punten, rating, status en
 * de optimalisatie van de opstelling. Geen afhankelijkheden; werkt in de
 * browser en in Node (voor tests). */
(function (root) {
  "use strict";

  // --- Parameters (aannames; uitgelegd op het tabblad Uitleg) ---
  const PARAM = {
    // Speelkans voor spelers zonder recente rondes bij de club.
    speelkansOnbekend: 0.3,
    // Hoe snel een twijfelachtige of geblesseerde speler terugkeert:
    // per ronde verder weg schuift de beschikbaarheid zoveel richting 100%.
    herstelPerRonde: 0.25,
    // Gele kaarten waarbij we waarschuwen voor een schorsing (aanname).
    geelWaarschuwing: 4,
  };

  function poissonPmf(k, lam) {
    let p = Math.exp(-lam);
    for (let i = 1; i <= k; i++) p *= lam / i;
    return p;
  }

  // Verwacht aantal keer "5 reddingen" bij gemiddeld lam reddingen: E[floor(S/5)].
  function verwachtePer5(lam) {
    if (lam <= 0) return 0;
    let e = 0, cum = 0;
    for (let k = 0; k < 40; k++) {
      const p = poissonPmf(k, lam);
      cum += p;
      e += Math.floor(k / 5) * p;
      if (cum > 0.99999) break;
    }
    return e;
  }

  // Beschikbaarheid (0-1) voor de ronde die k rondes vooruit ligt (k = 0: eerstvolgende).
  function beschikbaar(sp, k) {
    let a;
    if (sp.kans !== null && sp.kans !== undefined) a = sp.kans / 100;
    else a = ["i", "s", "u", "n"].includes(sp.status) ? 0 : 1;
    if (sp.status === "u" || sp.status === "n") return a; // weg of verhuurd
    if (sp.status === "s") return k === 0 ? a : 1;        // schorsing: één wedstrijd
    return Math.min(1, a + (1 - a) * Math.min(1, k * PARAM.herstelPerRonde));
  }

  function speelkans(sp) {
    return sp.rondesGeteld > 0 ? sp.pSpeel : PARAM.speelkansOnbekend;
  }

  function minutenAlsSpeelt(sp) {
    if (sp.minSpeel > 0) return sp.minSpeel;
    return 30; // onbekend: invalbeurt
  }

  /* Model rond de data: wedstrijden per club, horizon en per-speler verwachting. */
  function Model(data) {
    this.data = data;
    this.P = data.spelregels.punten;
    this.clubAfk = {};
    data.clubs.forEach(c => (this.clubAfk[c.naam] = c.afk));
    // Gemiddeld verwacht aantal goals per club over het hele seizoen: voor de
    // correctie op de tegenstander (xG90 bevat al de eigen teamsterkte).
    const som = {}, n = {};
    data.wedstrijden.forEach(w => {
      if (!w.v) return;
      som[w.thuis] = (som[w.thuis] || 0) + w.v.lt; n[w.thuis] = (n[w.thuis] || 0) + 1;
      som[w.uit] = (som[w.uit] || 0) + w.v.lu; n[w.uit] = (n[w.uit] || 0) + 1;
    });
    this.clubGem = {};
    Object.keys(som).forEach(c => (this.clubGem[c] = som[c] / n[c]));
    const volgende = data.rondes.find(r => r.volgende) ||
      data.rondes.find(r => !r.afgelopen && !r.huidig) || data.rondes[data.rondes.length - 1];
    this.startRonde = volgende.ronde;
    this.cache = {};
  }

  Model.prototype.horizonOpties = function () {
    const r0 = this.startRonde;
    const per = this.data.rondes.find(r => r.ronde === r0).periode;
    const eind = this.data.spelregels.periodes[per][1];
    const max = Math.max(...this.data.rondes.map(r => r.ronde));
    const tot = x => Math.min(max, x);
    return [
      { id: "periode", naam: `Rest van periode ${per} (r${r0}-${eind})`, rondes: range(r0, eind) },
      { id: "1", naam: `Volgende ronde (r${r0})`, rondes: [r0] },
      { id: "3", naam: `Volgende 3 rondes (r${r0}-${tot(r0 + 2)})`, rondes: range(r0, tot(r0 + 2)) },
      { id: "5", naam: `Volgende 5 rondes (r${r0}-${tot(r0 + 4)})`, rondes: range(r0, tot(r0 + 4)) },
    ];
  };

  function range(a, b) {
    const r = [];
    for (let i = a; i <= b; i++) r.push(i);
    return r;
  }

  // Wedstrijden van een club in de gegeven rondes (nog niet begonnen).
  Model.prototype.programma = function (club, rondes) {
    return this.data.wedstrijden
      .filter(w => rondes.includes(w.ronde) && !w.begonnen && !w.afgelast && w.v && (w.thuis === club || w.uit === club))
      .sort((a, b) => a.aftrap.localeCompare(b.aftrap))
      .map(w => {
        const thuis = w.thuis === club;
        return {
          w, ronde: w.ronde, thuis,
          tegen: thuis ? w.uit : w.thuis,
          voor: thuis ? w.v.lt : w.v.lu,
          tegenGoals: thuis ? w.v.lu : w.v.lt,
          pWin: thuis ? w.v.pt : w.v.pu,
          pGelijk: w.v.pg,
          pCs: thuis ? w.v.cst : w.v.csu,
        };
      });
  };

  /* Verwachte CVHJ-punten van een speler in één wedstrijd, met opbouw. */
  Model.prototype.wedstrijdPunten = function (sp, m, k) {
    const P = this.P, pos = sp.pos;
    const besch = beschikbaar(sp, k);
    const pSpeel = besch * speelkans(sp);
    const min = minutenAlsSpeelt(sp);
    const f = min / 90;
    const gem = this.clubGem[sp.club] || m.voor;
    const aanvalFactor = gem > 0 ? m.voor / gem : 1;
    const xg = sp.xg90 * aanvalFactor * f;
    const xa = sp.xa90 * aanvalFactor * f * (this.data.assistFactor || 1); // geijkt op CVHJ-assists
    // CVHJ: clean sheet geldt voor de hele wedstrijd van de ploeg (geijkt op de officiële punten).
    const pCs = m.pCs;
    const onderdelen = {
      resultaat: P.winst[pos] * m.pWin + P.gelijk[pos] * m.pGelijk,
      goals: xg * P.goal[pos],
      assists: xa * P.assist[pos],
      cleanSheet: pCs * P.clean_sheet[pos],
      reddingen: pos === "K" ? verwachtePer5(sp.red90 * f) * P.per_5_reddingen[pos] : 0,
      kaarten: (sp.geel90 * P.geel[pos] + sp.rood90 * P.rood[pos]) * f,
    };
    let totaal = 0;
    Object.keys(onderdelen).forEach(key => {
      onderdelen[key] *= pSpeel;
      totaal += onderdelen[key];
    });
    return { m, k, besch, pSpeel, min, xg, xa, pCs, onderdelen, totaal };
  };

  /* Verwachting over de horizon: totaal, per wedstrijd en rating. */
  Model.prototype.verwachting = function (sp, horizon) {
    const sleutel = sp.id + "|" + horizon.id;
    if (this.cache[sleutel]) return this.cache[sleutel];
    let per;
    if (sp.vp) {
      // Verwachte punten per wedstrijd uit het uitslagenmodel (Python).
      per = sp.vp.filter(x => horizon.rondes.includes(x[0])).map(vanModel);
    } else {
      const prog = this.programma(sp.club, horizon.rondes);
      const r0 = horizon.rondes[0];
      per = prog.map(m => this.wedstrijdPunten(sp, m, m.ronde - r0));
    }
    const totaal = per.reduce((s, x) => s + x.totaal, 0);
    const n = horizon.rondes.length;
    const gemPerRonde = n ? totaal / n : 0;
    const uit = { per, totaal, gemPerRonde, rating: Math.round(gemPerRonde * 100) };
    this.cache[sleutel] = uit;
    return uit;
  };

  // Regel uit verwachte_punten_wedstrijden.csv (zie scripts/webdata.py) naar
  // dezelfde vorm als wedstrijdPunten.
  function vanModel(x) {
    const [ronde, wid, thuis, tegen, min, speelkans, xg, xa, kw, kg, kcs, ep, pr, pgl, pa, pcs, pred, pk] = x;
    return {
      m: { ronde, thuis: !!thuis, tegen, pWin: kw, pGelijk: kg, pCs: kcs, wid },
      pSpeel: speelkans, min, xg, xa, pCs: kcs, besch: null,
      onderdelen: { resultaat: pr, goals: pgl, assists: pa, cleanSheet: pcs, reddingen: pred, kaarten: pk },
      totaal: ep,
    };
  }

  /* Status: rood/geel/groen met redenen. */
  Model.prototype.status = function (sp, horizon) {
    const redenen = [];
    const add = (niveau, tekst) => redenen.push({ niveau, tekst });
    const kans = sp.kans;
    const nieuws = sp.nieuws ? `: ${sp.nieuws}` : "";
    if (sp.status === "i") add("rood", `Geblesseerd${nieuws}`);
    else if (sp.status === "s") add("rood", `Geschorst${nieuws}`);
    else if (sp.status === "u" || sp.status === "n") add("rood", `Niet beschikbaar (vertrokken, verhuurd of buiten de selectie)${nieuws}`);
    else if (sp.status === "d") add("geel", `Twijfelachtig${nieuws}`);
    if (sp.inCvhj === false && sp.status !== "u" && sp.status !== "n") add("rood", "Staat niet in de spelerslijst van Coach van het Jaar: niet te kiezen");
    if (kans !== null && kans !== undefined && kans < 100 && sp.status !== "u") {
      add(kans <= 25 ? "rood" : "geel", `Kans om te spelen volgende ronde: ${kans}%`);
    }
    const n = sp.rondesGeteld;
    const gespeeld = Math.round(sp.pSpeel * n);
    if (n === 0) add("geel", "Nog geen wedstrijden voor deze club in de laatste rondes (weinig data)");
    else if (gespeeld === 0) add("rood", `Speelde geen minuut in de laatste ${n} rondes`);
    else if (gespeeld <= Math.floor(n / 2)) add("geel", `Speelde maar ${gespeeld} van de laatste ${n} rondes`);
    if (gespeeld > 0 && sp.basis <= 1 && sp.minSpeel < 60) add("geel", `Meestal invaller (gemiddeld ${Math.round(sp.minSpeel)} min als hij speelt)`);
    if (sp.geel >= PARAM.geelWaarschuwing) add("geel", `Al ${sp.geel} gele kaarten: let op een schorsing`);
    else if (sp.min >= 450 && sp.geel90 >= 0.3) add("geel", `Pakt relatief veel kaarten (${sp.geel} geel, ${sp.rood} rood)`);
    if (sp.rood >= 2) add("geel", `Al ${sp.rood}× rood dit seizoen`);

    if (horizon) {
      const prog = this.programma(sp.club, horizon.rondes);
      if (prog.length) {
        const win = prog.reduce((s, m) => s + m.pWin, 0) / prog.length;
        const tegen = prog.map(m => `${this.clubAfk[m.tegen] || m.tegen} (${m.thuis ? "t" : "u"})`).join(", ");
        if (win < 0.3) add("geel", `Zwaar programma: gemiddeld ${pct(win)} winkans tegen ${tegen}`);
        else if (win > 0.55) add("groen", `Gunstig programma: gemiddeld ${pct(win)} winkans tegen ${tegen}`);
      } else {
        add("rood", "Club speelt niet in deze rondes");
      }
    }
    const heeftProbleem = redenen.some(r => r.niveau !== "groen");
    if (!heeftProbleem) {
      if (n > 0 && sp.basis >= Math.min(4, n)) add("groen", `Fit en vaste basisspeler (${sp.basis} van de laatste ${n} rondes 60+ min)`);
      else add("groen", "Fit en speelt regelmatig");
    }
    const vorm = sp.vorm.slice(-3).reduce((s, x) => s + x[1], 0);
    if (vorm >= 30) add("groen", `In vorm: ${vorm} CVHJ-punten in de laatste 3 rondes`);
    const info = [];
    if (sp.prijsBron === "geschat") info.push("Prijs is geschat (kan €0,50 mln afwijken). Vul de echte prijs in data/prijzen.csv in.");
    if (sp.posF && sp.posF !== sp.pos) info.push(`Positie aangepast naar ${sp.pos} (Fantasy: ${sp.posF}).`);
    const kleur = redenen.some(r => r.niveau === "rood") ? "rood"
      : redenen.some(r => r.niveau === "geel") ? "geel" : "groen";
    return { kleur, redenen, info };
  };

  function pct(x) { return Math.round(x * 100) + "%"; }

  /* ---------- Optimalisatie ---------- */

  // Hongaarse methode: wijst rijen (n) toe aan kolommen (m >= n) met minimale kosten.
  function hongaars(kosten) {
    const n = kosten.length, m = kosten[0].length;
    const INF = 1e18;
    const u = new Array(n + 1).fill(0), v = new Array(m + 1).fill(0);
    const p = new Array(m + 1).fill(0), way = new Array(m + 1).fill(0);
    for (let i = 1; i <= n; i++) {
      p[0] = i;
      let j0 = 0;
      const minv = new Array(m + 1).fill(INF);
      const used = new Array(m + 1).fill(false);
      do {
        used[j0] = true;
        const i0 = p[j0];
        let delta = INF, j1 = 0;
        for (let j = 1; j <= m; j++) {
          if (used[j]) continue;
          const cur = kosten[i0 - 1][j - 1] - u[i0] - v[j];
          if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
          if (minv[j] < delta) { delta = minv[j]; j1 = j; }
        }
        for (let j = 0; j <= m; j++) {
          if (used[j]) { u[p[j]] += delta; v[j] -= delta; }
          else minv[j] -= delta;
        }
        j0 = j1;
      } while (p[j0] !== 0);
      do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
    }
    const toewijzing = new Array(n).fill(-1);
    for (let j = 1; j <= m; j++) if (p[j]) toewijzing[p[j] - 1] = j - 1;
    return toewijzing;
  }

  // Posities in het veld voor een formatie: 11 basis + 4 reserves (1 per linie).
  function plekken(formatie, formaties) {
    const [v, m, a] = formaties[formatie];
    const uit = [{ sleutel: "K1", pos: "K", basis: true }];
    for (let i = 1; i <= v; i++) uit.push({ sleutel: "V" + i, pos: "V", basis: true });
    for (let i = 1; i <= m; i++) uit.push({ sleutel: "M" + i, pos: "M", basis: true });
    for (let i = 1; i <= a; i++) uit.push({ sleutel: "A" + i, pos: "A", basis: true });
    ["K", "V", "M", "A"].forEach(p => uit.push({ sleutel: "R" + p, pos: p, basis: false }));
    return uit;
  }

  /* Beste selectie: max 1 speler per club, optioneel binnen budget.
   * opties: { formatie, horizon, budget (getal of null), vast: {sleutel: spelerId} } */
  Model.prototype.optimaliseer = function (opties) {
    const self = this;
    const data = this.data;
    const f0 = data.spelregels.reserveFactor;
    // Gewicht van de reserve per linie (invalregel); eerst de helft, daarna
    // bijgesteld op de speelkansen van de gekozen basisspelers.
    const rf = { K: f0, V: f0, M: f0, A: f0 };
    const alle = plekken(opties.formatie, data.spelregels.formaties);
    const spelersById = {};
    data.spelers.forEach(s => (spelersById[s.id] = s));
    const score = s => self.verwachting(s, opties.horizon).totaal;
    const waarde = (plek, s) => (plek.basis ? 1 : rf[plek.pos]) * score(s);

    // Vastgezette spelers
    const team = {};
    const gebruikteClubs = new Set();
    let vastPrijs = 0;
    Object.entries(opties.vast || {}).forEach(([sleutel, id]) => {
      const plek = alle.find(p => p.sleutel === sleutel);
      const s = spelersById[id];
      if (!plek || !s || s.pos !== plek.pos || gebruikteClubs.has(s.club)) return;
      team[sleutel] = s;
      gebruikteClubs.add(s.club);
      vastPrijs += s.prijs || 0;
    });
    const vrij = alle.filter(p => !team[p.sleutel]);
    const clubs = data.clubs.map(c => c.naam).filter(c => !gebruikteClubs.has(c));
    // Kandidaten per club per positie
    const kand = {};
    clubs.forEach(c => (kand[c] = { K: [], V: [], M: [], A: [] }));
    data.spelers.forEach(s => { if (kand[s.club] && kand[s.club][s.pos] && !inactief(s)) kand[s.club][s.pos].push(s); });

    const budget = opties.budget ? opties.budget - vastPrijs : null;

    function oplossen(lambda) {
      // Beste speler per club en positie bij strafprijs lambda.
      const beste = {};
      clubs.forEach(c => {
        beste[c] = {};
        ["K", "V", "M", "A"].forEach(pos => {
          let b = null, bw = -Infinity;
          kand[c][pos].forEach(s => {
            const w = score(s) - lambda * (s.prijs || 0);
            if (w > bw) { bw = w; b = s; }
          });
          beste[c][pos] = b;
        });
      });
      if (vrij.length === 0) return {};
      if (clubs.length < vrij.length) return null;
      const kosten = vrij.map(plek => clubs.map(c => {
        const s = beste[c][plek.pos];
        if (!s) return 1e9;
        const f = plek.basis ? 1 : rf[plek.pos];
        return -(f * score(s) - lambda * (s.prijs || 0));
      }));
      const tw = hongaars(kosten);
      const uit = {};
      vrij.forEach((plek, i) => { uit[plek.sleutel] = beste[clubs[tw[i]]][plek.pos]; });
      return uit;
    }

    const prijsVan = sel => Object.values(sel).reduce((s, x) => s + (x ? x.prijs || 0 : 0), 0);
    const waardeVan = sel => vrij.reduce((s, p) => s + (sel[p.sleutel] ? waarde(p, sel[p.sleutel]) : 0), 0);

    function zoek() {
      let onhaalbaar = false;
      let gekozen = oplossen(0);
      if (gekozen && budget !== null && prijsVan(gekozen) > budget + 1e-9) {
        // Lagrange: verhoog de strafprijs tot de selectie binnen budget valt,
        // en verbeter daarna met losse wissels.
        let lo = 0, hi = 0.5;
        let haalbaar = null;
        for (let i = 0; i < 20 && !haalbaar; i++) {
          const s = oplossen(hi);
          if (s && prijsVan(s) <= budget + 1e-9) haalbaar = s; else { lo = hi; hi *= 2; }
        }
        if (!haalbaar) {
          // Budget niet haalbaar: neem de goedkoopste geldige selectie.
          gekozen = oplossen(1e6);
          onhaalbaar = true;
        } else {
          const kandidaten = [];
          for (let i = 0; i < 25; i++) {
            const mid = (lo + hi) / 2;
            const s = oplossen(mid);
            if (s && prijsVan(s) <= budget + 1e-9) { hi = mid; kandidaten.push(s); } else lo = mid;
          }
          kandidaten.push(haalbaar);
          let beste = null, bw = -Infinity;
          kandidaten.slice(-6).forEach(s => {
            const verbeterd = verbeter(Object.assign({}, s));
            const w = waardeVan(verbeterd);
            if (w > bw) { bw = w; beste = verbeterd; }
          });
          gekozen = beste;
        }
      } else if (gekozen && budget !== null) {
        gekozen = verbeter(gekozen);
      }
      return { gekozen, onhaalbaar };
    }

    // Lokale verbetering: vervang steeds één speler door de beste die past.
    function verbeter(sel) {
      for (let ronde = 0; ronde < 30; ronde++) {
        let verbeterd = false;
        vrij.forEach(plek => {
          const prijs = prijsVan(sel);
          const huidig = sel[plek.sleutel];
          const andereClubs = new Set(Object.entries(sel).filter(([k]) => k !== plek.sleutel).map(([, s]) => s.club));
          let beste = huidig, bw = huidig ? waarde(plek, huidig) : -Infinity;
          clubs.forEach(c => {
            if (andereClubs.has(c)) return;
            kand[c][plek.pos].forEach(s => {
              const nieuwPrijs = prijs - (huidig ? huidig.prijs : 0) + s.prijs;
              if (budget !== null && nieuwPrijs > budget + 1e-9) return;
              const w = waarde(plek, s);
              if (w > bw + 1e-9) { bw = w; beste = s; }
            });
          });
          if (beste !== huidig) { sel[plek.sleutel] = beste; verbeterd = true; }
        });
        // Ruil van twee plekken van dezelfde positie tussen basis en reserve
        vrij.forEach(p1 => vrij.forEach(p2 => {
          if (p1.pos !== p2.pos || !p1.basis || p2.basis) return;
          const a = sel[p1.sleutel], b = sel[p2.sleutel];
          if (a && b && score(b) > score(a)) { sel[p1.sleutel] = b; sel[p2.sleutel] = a; verbeterd = true; }
        }));
        if (!verbeterd) break;
      }
      return sel;
    }

    // Een paar keer: zoeken, dan het reservegewicht per linie bijstellen op de
    // speelkansen van de gekozen basisspelers. De beste uitkomst telt.
    const rondes = opties.horizon.rondes;
    let uit = null;
    for (let poging = 0; poging < 3; poging++) {
      const z = zoek();
      const t = Object.assign({}, team, z.gekozen || {});
      const sam = this.teamSamenvatting(opties.formatie, opties.horizon, t, opties.vast || {});
      sam.onhaalbaar = z.onhaalbaar || (opties.budget && sam.prijs > opties.budget + 1e-9);
      if (!uit || sam.punten > uit.punten + 1e-9) uit = sam;
      let veranderd = false;
      LINIES.forEach(pos => {
        const basis = alle.filter(p => p.basis && p.pos === pos).map(p => t[p.sleutel]).filter(Boolean);
        if (!rondes.length) return;
        const w = rondes.reduce((som, r) => som + reserveGewicht(basis.map(x => self.kansRonde(x, r)), f0), 0) / rondes.length;
        if (Math.abs(w - rf[pos]) > 0.01) veranderd = true;
        rf[pos] = w;
      });
      if (!veranderd) break;
    }
    return uit;
  };

  // Verwachte punten van een vaste opstelling over de horizon, met de invalregel.
  Model.prototype.teamSamenvatting = function (formatie, horizon, team, vast) {
    const alle = plekken(formatie, this.data.spelregels.formaties);
    const f = this.data.spelregels.reserveFactor;
    let prijs = 0;
    const regels = alle.map(plek => {
      const s = team[plek.sleutel] || null;
      if (s) prijs += s.prijs || 0;
      return Object.assign({}, plek, { speler: s, vast: !!(vast && vast[plek.sleutel]) });
    });
    const sp = regels.filter(x => x.speler);
    const idxPerLinie = {};
    LINIES.forEach(l => (idxPerLinie[l] = sp.map((x, i) => i).filter(i => sp[i].pos === l)));
    let punten = 0;
    horizon.rondes.forEach(r => {
      const pt = sp.map(x => this.puntenRonde(x.speler, r));
      const ks = sp.map(x => this.kansRonde(x.speler, r));
      LINIES.forEach(l => {
        const idx = idxPerLinie[l];
        const res = idx.find(i => !sp[i].basis);
        punten += linieScore(pt, ks, idx, res === undefined ? -1 : res, f);
      });
    });
    const n = horizon.rondes.length;
    return { formatie, regels, punten, prijs, rating: n ? Math.round(100 * punten / n) : 0 };
  };

  /* ---------- Verwachte punten per ronde (verder vooruit) ---------- */

  // Verwachte punten van een speler in één ronde (dubbele ronde opgeteld).
  // Volgorde: opbouw uit het uitslagenmodel (vp), compacte reeks (vpk), en
  // anders de eigen berekening van de app.
  Model.prototype.puntenRonde = function (sp, ronde) {
    if (!sp._pr) {
      sp._pr = {};
      if (sp.vpk && sp.vpk.length) sp.vpk.forEach(([r, p]) => (sp._pr[r] = p));
      else (sp.vp || []).forEach(x => (sp._pr[x[0]] = (sp._pr[x[0]] || 0) + x[11]));
    }
    if (sp._pr[ronde] !== undefined) return sp._pr[ronde];
    const bereik = this.data.vpBereik;
    const heeftVpk = sp.vpk && sp.vpk.length;
    const heeftVp = sp.vp && sp.vp.length;
    // Binnen de rondes van het uitslagenmodel en geen regel: club speelt niet.
    if (heeftVpk || (heeftVp && bereik && ronde >= bereik[0] && ronde <= bereik[1])) return (sp._pr[ronde] = 0);
    const prog = this.programma(sp.club, [ronde]);
    const k = Math.max(0, ronde - this.startRonde);
    return (sp._pr[ronde] = prog.reduce((s, m) => s + this.wedstrijdPunten(sp, m, k).totaal, 0));
  };

  // Kans dat een speler in een ronde minuten maakt (voor de invalregel).
  // Uit het uitslagenmodel (vp: speelkans per wedstrijd); anders de eigen schatting.
  Model.prototype.kansRonde = function (sp, ronde) {
    if (!sp._kr) {
      sp._kr = {};
      (sp.vp || []).forEach(x => {
        const geen = sp._kr[x[0]] === undefined ? 1 : 1 - sp._kr[x[0]];
        sp._kr[x[0]] = 1 - geen * (1 - Math.min(1, Math.max(0, x[5])));
      });
    }
    if (sp._kr[ronde] !== undefined) return sp._kr[ronde];
    const bereik = this.data.vpBereik;
    if (sp.vp && sp.vp.length && bereik && ronde >= bereik[0] && ronde <= bereik[1]) return (sp._kr[ronde] = 0);
    const aantal = this.programma(sp.club, [ronde]).length;
    if (aantal === 0) return (sp._kr[ronde] = 0);
    const k = Math.max(0, ronde - this.startRonde);
    // Twee wedstrijden in een ronde: kans dat hij in minstens één speelt.
    return (sp._kr[ronde] = 1 - Math.pow(1 - beschikbaar(sp, k) * speelkans(sp), aantal));
  };

  Model.prototype.laatsteRonde = function () {
    return Math.max(...this.data.rondes.map(r => r.ronde));
  };
  Model.prototype.periodeVan = function (ronde) {
    const per = this.data.spelregels.periodes;
    return Number(Object.keys(per).find(p => ronde >= per[p][0] && ronde <= per[p][1]));
  };
  Model.prototype.isPeriodeStart = function (ronde) {
    const per = this.data.spelregels.periodes;
    return Object.values(per).some(([a]) => a === ronde);
  };
  // Aantal transfers vóór een ronde: 3 aan het begin van een periode, anders 1.
  Model.prototype.transfersVoor = function (ronde) {
    return this.isPeriodeStart(ronde) ? 3 : 1;
  };

  /* ---------- Mijn team: selectie van 15 spelers ---------- */

  const LINIES = ["K", "V", "M", "A"];

  // Inactief: vertrokken of niet meer actief in het spel (mag gratis gewisseld).
  function inactief(sp) {
    return sp.status === "u" || sp.status === "n" || sp.inCvhj === false;
  }

  // Invalregel (spelregels CVHJ): speelt een basisspeler niet, dan valt de
  // reserve van dezelfde linie in en telt hij voor 100%. Alleen als alle
  // basisspelers van de linie spelen, telt de reserve voor de helft.
  // Verwachte waarde van de reserve: E_r × (1 − (1 − factor) × P(alle basis spelen)).
  function reserveGewicht(kansenBasis, factor) {
    const allen = kansenBasis.reduce((m, p) => m * Math.min(1, Math.max(0, p)), 1);
    return 1 - (1 - factor) * allen;
  }

  // Score van één linie met een gegeven reserve (index in idx, of -1 = geen).
  function linieScore(punten, kansen, idx, reserve, factor) {
    let t = 0;
    const kb = [];
    idx.forEach(i => { if (i !== reserve) { t += punten[i]; kb.push(kansen ? kansen[i] : 1); } });
    if (reserve >= 0) t += reserveGewicht(kb, factor) * punten[reserve];
    return t;
  }

  // Score van een selectie in één ronde. Per linie kiest de app de reserve
  // die het team de meeste verwachte punten geeft (met de invalregel), zoals
  // de spelregels toestaan: elke ronde mag je vrij schuiven tussen basis en bank.
  // kansen: per speler de kans dat hij in de ronde speelt (zonder: 1).
  function selectieScore(punten, posities, factor, kansen) {
    let totaal = 0;
    const perLinie = { K: [], V: [], M: [], A: [] };
    punten.forEach((p, i) => perLinie[posities[i]].push(i));
    const reserves = [];
    LINIES.forEach(l => {
      const idx = perLinie[l];
      if (!idx.length) return;
      if (idx.length < 2) { totaal += linieScore(punten, kansen, idx, -1, factor); return; }
      // Bij gelijke score: de laagste verwachte punten op de bank.
      let beste = -1, bw = -Infinity;
      idx.forEach(r => {
        const w = linieScore(punten, kansen, idx, r, factor);
        if (w > bw + 1e-9 || (Math.abs(w - bw) <= 1e-9 && punten[r] < punten[beste])) { bw = w; beste = r; }
      });
      totaal += bw;
      reserves.push(beste);
    });
    return { totaal, reserves };
  }

  /* Controle van een selectie: aantallen, formatie, clubs en budget. */
  Model.prototype.selectieInfo = function (spelers) {
    const regels = this.data.spelregels;
    const n = { K: 0, V: 0, M: 0, A: 0 };
    spelers.forEach(s => n[s.pos]++);
    const formatie = `${n.V - 1}-${n.M - 1}-${n.A - 1}`;
    const geldigeFormatie = n.K === 2 && !!regels.formaties[formatie];
    const clubs = {};
    spelers.forEach(s => (clubs[s.club] = (clubs[s.club] || 0) + 1));
    const dubbel = Object.keys(clubs).filter(c => clubs[c] > 1);
    const prijs = spelers.reduce((s, x) => s + (x.prijs || 0), 0);
    const problemen = [];
    if (spelers.length !== 15) problemen.push(`Je team heeft ${spelers.length} van de 15 spelers.`);
    else if (!geldigeFormatie) problemen.push(`Geen geldige selectie: ${n.K} keepers, ${n.V} verdedigers, ${n.M} middenvelders en ${n.A} aanvallers. Je hebt 2 keepers nodig en een geldige formatie plus 1 reserve per linie.`);
    if (dubbel.length) problemen.push(`Meer dan 1 speler van: ${dubbel.join(", ")}.`);
    if (prijs > regels.budget + 1e-9) problemen.push(`Je team kost €${prijs.toFixed(2).replace(".", ",")} mln, meer dan €${regels.budget} mln.`);
    const inact = spelers.filter(inactief);
    return { aantallen: n, formatie: geldigeFormatie ? formatie : null, prijs, dubbel, problemen, inactief: inact };
  };

  /* Punten van een selectie in een ronde, met wie er speelt. */
  Model.prototype.selectieRonde = function (spelers, ronde) {
    const punten = spelers.map(s => this.puntenRonde(s, ronde));
    const kansen = spelers.map(s => this.kansRonde(s, ronde));
    const sc = selectieScore(punten, spelers.map(s => s.pos), this.data.spelregels.reserveFactor, kansen);
    return { totaal: sc.totaal, punten, kansen, reserves: sc.reserves.map(i => spelers[i].id) };
  };

  /* Punten in een ronde met een vaste bank (bijv. zelf gekozen reserves). */
  Model.prototype.indelingScore = function (spelers, bankIds, ronde) {
    const f = this.data.spelregels.reserveFactor;
    const bank = new Set(bankIds);
    const punten = spelers.map(s => this.puntenRonde(s, ronde));
    const kansen = spelers.map(s => this.kansRonde(s, ronde));
    let t = 0;
    LINIES.forEach(l => {
      const idx = spelers.map((s, i) => i).filter(i => spelers[i].pos === l);
      const r = idx.find(i => bank.has(spelers[i].id));
      t += linieScore(punten, kansen, idx, r === undefined ? -1 : r, f);
    });
    return t;
  };

  Model.prototype.selectieTotaal = function (spelers, rondes) {
    return rondes.reduce((s, r) => s + this.selectieRonde(spelers, r).totaal, 0);
  };

  /* Beste transfers voor één moment.
   * opties: { spelers, rondes (waarover de winst telt), max (aantal transfers),
   *           budget, uitgesloten (ids die je niet wilt), alleenInactief,
   *           vast: [[uitId, inId], ...] (zelf gekozen transfers in plaats van zoeken),
   *           alternatieven: n (geef de n beste losse transfers terug) } */
  Model.prototype.besteTransfers = function (opties) {
    const self = this;
    const regels = this.data.spelregels;
    const factor = regels.reserveFactor;
    const rondes = opties.rondes;
    const budget = opties.budget || regels.budget;
    let team = opties.spelers.slice();
    const vector = sp => rondes.map(r => self.puntenRonde(sp, r));
    const kansVector = sp => rondes.map(r => self.kansRonde(sp, r));
    const item = sp => ({ s: sp, v: vector(sp), k: kansVector(sp) });
    const som = v => v.reduce((a, b) => a + b, 0);
    const teamIds = () => new Set(team.map(s => s.id));
    const uitgesloten = new Set(opties.uitgesloten || []);

    // Kandidaten per positie: de beste 60 op de verwachte punten in het venster.
    const kand = { K: [], V: [], M: [], A: [] };
    this.data.spelers.forEach(s => {
      if (inactief(s) || uitgesloten.has(s.id) || !s.prijs) return;
      kand[s.pos].push(item(s));
    });
    LINIES.forEach(l => {
      kand[l].sort((a, b) => som(b.v) - som(a.v));
      kand[l] = kand[l].slice(0, 60);
    });

    function score(lijst) {
      const vs = lijst.map(x => x.v);
      const ks = lijst.map(x => x.k);
      const pos = lijst.map(x => x.s.pos);
      let t = 0;
      for (let k = 0; k < rondes.length; k++) {
        t += selectieScore(vs.map(v => v[k]), pos, factor, ks.map(v => v[k])).totaal;
      }
      return t;
    }

    const transfers = [];
    // Is deze transfer toegestaan? Geeft de reden terug als dat niet zo is.
    function controle(i, c, prijs) {
      const uit = team[i];
      if (team.some(s => s.id === c.s.id)) return "staat al in je team";
      if (inactief(c.s)) return "is niet inzetbaar";
      if (team.some((s, j) => j !== i && s.club === c.s.club)) return "club zit al in je team";
      const n = { K: 0, V: 0, M: 0, A: 0 };
      team.forEach((s, j) => { n[j === i ? c.s.pos : s.pos]++; });
      const f = `${n.V - 1}-${n.M - 1}-${n.A - 1}`;
      if (team.length === 15 && (n.K !== 2 || !regels.formaties[f])) return "formatie wordt ongeldig";
      const nieuwPrijs = prijs - (uit.prijs || 0) + (c.s.prijs || 0);
      if (nieuwPrijs > Math.max(budget, prijs) + 1e-9) return "past niet in het budget";
      return null;
    }

    function stap(gratis, alle) {
      const huidig = team.map(item);
      const basis = score(huidig);
      const prijs = team.reduce((a, s) => a + (s.prijs || 0), 0);
      const ids = teamIds();
      let beste = null;
      huidig.forEach((uit, i) => {
        if (gratis && !inactief(uit.s)) return;
        const andereClubs = new Set(team.filter((_, j) => j !== i).map(s => s.club));
        const restN = { K: 0, V: 0, M: 0, A: 0 };
        team.forEach((s, j) => { if (j !== i) restN[s.pos]++; });
        LINIES.forEach(pos => {
          // Positie wisselen mag als de selectie geldig blijft.
          const n = Object.assign({}, restN); n[pos]++;
          const f = `${n.V - 1}-${n.M - 1}-${n.A - 1}`;
          if (team.length === 15 && (n.K !== 2 || !regels.formaties[f])) return;
          kand[pos].forEach(c => {
            if (ids.has(c.s.id) || andereClubs.has(c.s.club)) return;
            const nieuwPrijs = prijs - (uit.s.prijs || 0) + c.s.prijs;
            if (nieuwPrijs > Math.max(budget, prijs) + 1e-9) return;
            const lijst = huidig.slice(); lijst[i] = c;
            const winst = score(lijst) - basis;
            if (alle) { alle.push({ uit: uit.s, in: c.s, winst, gratis: !!gratis && inactief(uit.s), rondes: rondes.slice() }); return; }
            if (!beste || winst > beste.winst + 1e-9 || (Math.abs(winst - beste.winst) < 1e-9 && c.s.prijs < beste.in.prijs)) {
              beste = { uit: uit.s, in: c.s, winst, gratis: !!gratis, rondes: rondes.slice() };
            }
          });
        });
      });
      return beste;
    }

    if (opties.alternatieven) {
      const lijst = [];
      stap(false, lijst);
      lijst.forEach(t => (t.gratis = inactief(t.uit)));
      lijst.sort((a, b) => b.winst - a.winst || a.in.prijs - b.in.prijs);
      return { alternatieven: lijst.slice(0, opties.alternatieven), team };
    }
    if (opties.vast) {
      // Zelf gekozen transfers toepassen, in volgorde; ongeldige overslaan.
      const ongeldig = [];
      opties.vast.forEach(([uitId, inId]) => {
        const i = team.findIndex(s => s.id === uitId);
        const nieuw = self.data.spelers.find(s => s.id === inId);
        if (i < 0 || !nieuw) { ongeldig.push({ uitId, inId, reden: i < 0 ? "speler zit niet meer in je team" : "speler niet gevonden" }); return; }
        const prijs = team.reduce((a, s) => a + (s.prijs || 0), 0);
        const c = item(nieuw);
        const reden = controle(i, c, prijs);
        if (reden) { ongeldig.push({ uitId, inId, uit: team[i], in: nieuw, reden }); return; }
        const huidig = team.map(item);
        const basis = score(huidig);
        const lijst = huidig.slice(); lijst[i] = c;
        transfers.push({ uit: team[i], in: nieuw, winst: score(lijst) - basis, gratis: inactief(team[i]), rondes: rondes.slice(), eigen: true });
        team = team.map((s, j) => (j === i ? nieuw : s));
      });
      return { transfers, team, ongeldig };
    }

    // Eerst inactieve spelers gratis vervangen, daarna de gewone transfers.
    for (let i = 0; i < 15; i++) {
      if (!team.some(inactief)) break;
      const t = stap(true);
      if (!t) break;
      team = team.map(s => (s.id === t.uit.id ? t.in : s));
      transfers.push(t);
    }
    if (!opties.alleenInactief) {
      for (let i = 0; i < (opties.max || 1); i++) {
        const t = stap(false);
        if (!t || t.winst < (opties.drempel || 0.05)) break;
        team = team.map(s => (s.id === t.uit.id ? t.in : s));
        transfers.push(t);
      }
    }
    return { transfers, team };
  };

  /* Transferplanner: per ronde de beste transfers (1 per ronde, 3 aan het
   * begin van een periode, inactieve spelers gratis), steeds kijkend naar de
   * komende `vooruit` rondes. */
  Model.prototype.planTransfers = function (opties) {
    const laatste = this.laatsteRonde();
    const rondes = range(opties.van || this.startRonde, Math.min(opties.tot, laatste));
    let team = opties.spelers.slice();
    const plan = [];
    let metPlan = 0, zonder = 0;
    const verkocht = [];
    rondes.forEach(r => {
      const venster = range(r, Math.min(laatste, r + (opties.vooruit || 3) - 1));
      const keuze = (opties.keuzes || {})[r];
      const voor = team.slice();
      const uit = this.besteTransfers({
        spelers: team, rondes: venster, max: this.transfersVoor(r),
        budget: opties.budget, uitgesloten: (opties.uitgesloten || []).concat(verkocht),
        drempel: opties.drempel === undefined ? 0.5 : opties.drempel,
        vast: keuze || null,
      });
      // Een verkochte speler later terugkopen is zelden zinvol: sluit hem uit.
      uit.transfers.forEach(t => verkocht.push(t.uit.id));
      team = uit.team;
      const ronde = this.selectieRonde(team, r);
      const basisRonde = this.selectieRonde(opties.spelers, r);
      metPlan += ronde.totaal;
      zonder += basisRonde.totaal;
      plan.push({ ronde: r, periode: this.periodeVan(r), toegestaan: this.transfersVoor(r),
        transfers: uit.transfers, team: team.slice(), punten: ronde.totaal, puntenZonder: basisRonde.totaal,
        voor, venster, eigen: !!keuze, ongeldig: uit.ongeldig || [] });
    });
    return { plan, metPlan, zonder };
  };

  /* Routeplanner: plant alle transfers tot `tot` samen, als één route.
   * Waar planTransfers per ronde de beste transfer kiest, zoekt deze de
   * volgorde van transfers die over alle rondes samen de meeste punten geeft
   * (beam search). Zo kan hij bijvoorbeeld een speler verkopen vlak voor een
   * ronde waarin zijn club niet speelt, of een speler halen die in een ronde
   * twee wedstrijden speelt, ook als dat pas later echt loont.
   * opties: { spelers, van, tot, budget, keuzes: {ronde: [[uitId, inId], ...]},
   *           breedte (aantal routes dat hij openhoudt), drempel, geenVolgorde } */
  Model.prototype.planRoute = function (opties) {
    const self = this;
    const regels = this.data.spelregels;
    const f0 = regels.reserveFactor;
    const laatste = this.laatsteRonde();
    const R = range(opties.van || this.startRonde, Math.min(opties.tot, laatste));
    const n = R.length;
    const budget = opties.budget || regels.budget;
    const keuzes = opties.keuzes || {};
    const breedte = opties.breedte || 8;
    const drempel = opties.drempel === undefined ? 0.5 : opties.drempel;
    if (!n) return { plan: [], metPlan: 0, zonder: 0, route: true };

    // Spelerspool: wie in het hele venster, in een kort stuk of in één ronde goed scoort.
    const pool = new Map();
    const voegToe = s => { if (s && !pool.has(s.id)) pool.set(s.id, s); };
    opties.spelers.forEach(voegToe);
    Object.values(keuzes).forEach(l => (l || []).forEach(([, inId]) => voegToe(this.data.spelers.find(s => s.id === inId))));
    // Gids: de stapsgewijze planner. Zijn route blijft altijd in de zoekbundel,
    // zodat de routeplanner nooit slechter uitkomt dan de oude planner.
    const gids = opties.geenGids ? null : this.planTransfers({ spelers: opties.spelers, van: R[0], tot: R[n - 1],
      vooruit: 3, budget, keuzes, uitgesloten: opties.uitgesloten, drempel });
    if (gids) gids.plan.forEach(p => p.team.forEach(voegToe));
    const kies = this.data.spelers.filter(s => !inactief(s) && s.prijs);
    const vec = new Map();
    kies.forEach(s => vec.set(s.id, R.map(r => this.puntenRonde(s, r))));
    const somVan = (v, a, b) => { let t = 0; for (let k = a; k < b; k++) t += v[k]; return t; };
    LINIES.forEach(l => {
      const lijst = kies.filter(s => s.pos === l);
      const top = (fn, m) => lijst.slice().sort((a, b) => fn(b) - fn(a)).slice(0, m).forEach(voegToe);
      top(s => somVan(vec.get(s.id), 0, n), 40);
      for (let k = 0; k < n; k++) {
        top(s => vec.get(s.id)[k], 8);
        if (k + 1 < n) top(s => somVan(vec.get(s.id), k, k + 2), 6);
      }
    });
    const items = [...pool.values()];
    const idx = new Map(items.map((s, i) => [s.id, i]));
    const PT = items.map(s => R.map(r => this.puntenRonde(s, r)));
    const KS = items.map(s => R.map(r => this.kansRonde(s, r)));
    const posVan = items.map(s => s.pos);

    // Score van één linie (lijst met pool-indexen) in ronde k, met de beste reserve.
    function linie(lid, k) {
      if (!lid.length) return 0;
      if (lid.length === 1) return PT[lid[0]][k];
      let beste = -Infinity;
      for (let a = 0; a < lid.length; a++) {
        let t = 0, alle = 1;
        for (let b = 0; b < lid.length; b++) {
          if (b === a) continue;
          t += PT[lid[b]][k];
          alle *= Math.min(1, Math.max(0, KS[lid[b]][k]));
        }
        t += (1 - (1 - f0) * alle) * PT[lid[a]][k];
        if (t > beste) beste = t;
      }
      return beste;
    }
    const perLinie = team => { const o = { K: [], V: [], M: [], A: [] }; team.forEach(i => o[posVan[i]].push(i)); return o; };
    function rondeScore(team, k) {
      const o = perLinie(team);
      return LINIES.reduce((t, l) => t + linie(o[l], k), 0);
    }
    const prijsVan = team => team.reduce((t, i) => t + (items[i].prijs || 0), 0);
    const geldig = team => {
      const c = { K: 0, V: 0, M: 0, A: 0 };
      team.forEach(i => c[posVan[i]]++);
      return c.K === 2 && !!regels.formaties[`${c.V - 1}-${c.M - 1}-${c.A - 1}`];
    };

    // Alle losse transfers voor een team vanaf ronde k, met de winst per ronde.
    function losseTransfers(team, k, alleenInactief) {
      const o = perLinie(team);
      const basis = {};
      LINIES.forEach(l => (basis[l] = R.map((_, j) => (j >= k ? linie(o[l], j) : 0))));
      const prijs = prijsVan(team);
      const inTeam = new Set(team);
      const clubs = new Map();
      team.forEach(i => clubs.set(items[i].club, (clubs.get(items[i].club) || 0) + 1));
      const telling = { K: 0, V: 0, M: 0, A: 0 };
      team.forEach(i => telling[posVan[i]]++);
      const uit = [];
      team.forEach((u, ti) => {
        if (alleenInactief && !inactief(items[u])) return;
        const pu = posVan[u];
        items.forEach((c, ci) => {
          if (inTeam.has(ci) || inactief(c) || !c.prijs) return;
          if (c.club !== items[u].club && clubs.has(c.club)) return;
          if (prijs - (items[u].prijs || 0) + c.prijs > Math.max(budget, prijs) + 1e-9) return;
          const pc = posVan[ci];
          if (pc !== pu) {
            const t = Object.assign({}, telling); t[pu]--; t[pc]++;
            if (t.K !== 2 || !regels.formaties[`${t.V - 1}-${t.M - 1}-${t.A - 1}`]) return;
          }
          const lu = o[pu].filter(x => x !== u);
          const winst = new Array(n).fill(0);
          let tot = 0;
          if (pc === pu) {
            lu.push(ci);
            for (let j = k; j < n; j++) { winst[j] = linie(lu, j) - basis[pu][j]; tot += winst[j]; }
          } else {
            const lc = o[pc].concat([ci]);
            for (let j = k; j < n; j++) { winst[j] = linie(lu, j) - basis[pu][j] + linie(lc, j) - basis[pc][j]; tot += winst[j]; }
          }
          uit.push({ ti, u, ci, winst, tot });
        });
      });
      return uit;
    }

    const toepassen = (team, zet) => team.map((x, i) => (i === zet.ti ? zet.ci : x));
    const restScore = (team, k) => { let t = 0; for (let j = k; j < n; j++) t += rondeScore(team, j); return t; };

    // Zelf gekozen transfers controleren en toepassen.
    function eigenZetten(team, lijst) {
      const zetten = [], ongeldig = [];
      lijst.forEach(([uitId, inId]) => {
        const ti = team.findIndex(i => items[i].id === uitId);
        const ci = idx.get(inId);
        const nieuw = ci === undefined ? self.data.spelers.find(s => s.id === inId) : items[ci];
        if (ti < 0 || ci === undefined) { ongeldig.push({ uitId, inId, uit: ti >= 0 ? items[team[ti]] : null, in: nieuw, reden: ti < 0 ? "speler zit niet meer in je team" : "speler niet gevonden" }); return; }
        const u = team[ti];
        let reden = null;
        if (team.includes(ci)) reden = "staat al in je team";
        else if (inactief(items[ci])) reden = "is niet inzetbaar";
        else if (team.some((x, j) => j !== ti && items[x].club === items[ci].club)) reden = "club zit al in je team";
        else if (!geldig(toepassen(team, { ti, ci }))) reden = "formatie wordt ongeldig";
        else {
          const prijs = prijsVan(team);
          if (prijs - (items[u].prijs || 0) + (items[ci].prijs || 0) > Math.max(budget, prijs) + 1e-9) reden = "past niet in het budget";
        }
        if (reden) { ongeldig.push({ uitId, inId, uit: items[u], in: items[ci], reden }); return; }
        zetten.push({ ti, u, ci, eigen: true, gratis: inactief(items[u]) });
        team = toepassen(team, { ti, ci });
      });
      return { team, zetten, ongeldig };
    }

    // Combinaties van 2 of 3 transfers uit de beste losse (voor het begin van een periode).
    function combinaties(lijst, max) {
      const uit = [];
      const top = lijst.slice(0, 14);
      const pastBij = (a, b) => a.ti !== b.ti && a.ci !== b.ci && items[a.ci].club !== items[b.ci].club &&
        items[a.ci].club !== items[b.u].club && items[b.ci].club !== items[a.u].club;
      for (let a = 0; a < top.length; a++) {
        for (let b = a + 1; b < top.length; b++) {
          if (!pastBij(top[a], top[b])) continue;
          uit.push({ zetten: [top[a], top[b]], schat: top[a].tot + top[b].tot });
          if (max < 3) continue;
          for (let c = b + 1; c < top.length; c++) {
            if (!pastBij(top[a], top[c]) || !pastBij(top[b], top[c])) continue;
            uit.push({ zetten: [top[a], top[b], top[c]], schat: top[a].tot + top[b].tot + top[c].tot });
          }
        }
      }
      uit.sort((x, y) => y.schat - x.schat);
      return uit.slice(0, 10);
    }

    const sleutel = team => team.slice().sort((a, b) => a - b).join(",");
    const start = opties.spelers.map(s => idx.get(s.id));
    let beam = [{ team: start, acc: 0, stappen: [], waarde: restScore(start, 0) }];
    const gidsTeam = k => (k < 0 ? start : gids.plan[k].team.map(s => idx.get(s.id)));

    for (let k = 0; k < n; k++) {
      const r = R[k];
      const max = this.transfersVoor(r);
      const kinderen = new Map();
      const voeg = (st, team, zetten, ongeldig, eigen) => {
        const sl = sleutel(team);
        const hier = rondeScore(team, k);
        const waarde = st.acc + hier + restScore(team, k + 1);
        const oud = kinderen.get(sl);
        if (oud && oud.waarde >= waarde - 1e-9) return;
        kinderen.set(sl, { team, acc: st.acc + hier, waarde,
          stappen: st.stappen.concat([{ zetten, ongeldig: ongeldig || [], eigen: !!eigen, voor: st.team }]) });
      };
      const gidsVoor = gids ? sleutel(gidsTeam(k - 1)) : null;
      beam.forEach(st => {
        // Route van de stapsgewijze planner volgen (als dit die route is).
        if (gids && !keuzes[r] && sleutel(st.team) === gidsVoor) {
          let t = st.team;
          const zetten = [];
          gids.plan[k].transfers.forEach(tr => {
            const ti = t.indexOf(idx.get(tr.uit.id));
            const ci = idx.get(tr.in.id);
            if (ti < 0 || ci === undefined) return;
            zetten.push({ ti, u: t[ti], ci, gratis: !!tr.gratis });
            t = toepassen(t, { ti, ci });
          });
          voeg(st, t, zetten);
        }
        // Eerst inactieve spelers gratis vervangen.
        let team = st.team;
        const gratis = [];
        for (let i = 0; i < 15 && team.some(x => inactief(items[x])); i++) {
          const l = losseTransfers(team, k, true).sort((a, b) => b.tot - a.tot);
          if (!l.length) break;
          gratis.push(Object.assign({ gratis: true }, l[0]));
          team = toepassen(team, l[0]);
        }
        const eigen = keuzes[r];
        if (eigen) {
          const e = eigenZetten(team, eigen);
          voeg(st, e.team, gratis.concat(e.zetten), e.ongeldig, true);
          return;
        }
        voeg(st, team, gratis);
        const lijst = losseTransfers(team, k, false);
        const kort = Math.min(n, k + 2);
        const gekozen = new Map();
        const neem = (fn, m, min) => lijst.filter(z => fn(z) >= min).sort((a, b) => fn(b) - fn(a)).slice(0, m)
          .forEach(z => gekozen.set(z.ti + ":" + z.ci, z));
        neem(z => z.tot, 8, drempel);
        neem(z => somVan(z.winst, k, kort), 4, drempel);
        neem(z => z.winst[k], 3, drempel);
        const enkel = [...gekozen.values()].sort((a, b) => b.tot - a.tot);
        enkel.forEach(z => voeg(st, toepassen(team, z), gratis.concat([z])));
        if (max > 1) {
          const opTot = lijst.filter(z => z.tot >= drempel).sort((a, b) => b.tot - a.tot);
          combinaties(opTot, max).forEach(c => {
            let t = team;
            c.zetten.forEach(z => (t = toepassen(t, z)));
            if (!geldig(t) || prijsVan(t) > Math.max(budget, prijsVan(team)) + 1e-9) return;
            voeg(st, t, gratis.concat(c.zetten));
          });
        }
      });
      const gesorteerd = [...kinderen.values()].sort((a, b) => b.waarde - a.waarde);
      beam = gesorteerd.slice(0, breedte);
      if (gids) {
        const g = kinderen.get(sleutel(gidsTeam(k)));
        if (g && !beam.includes(g)) beam.push(g);
      }
    }

    // Beste route terugzetten naar het formaat van planTransfers.
    const uitBundel = beam.reduce((a, b) => (b.acc > a.acc ? b : a));
    const beste = opties.geenVolgorde ? uitBundel : verbeterVolgorde(uitBundel);

    /* Volgorde verbeteren: de zoekbundel kan een route missen waarin dezelfde
     * transfers in een andere ronde vallen (bijvoorbeeld een geblesseerde
     * speler al nu wisselen en een andere transfer pas bij de periodestart).
     * Probeer betaalde transfers tussen rondes te ruilen of te verschuiven
     * en houd elke wijziging die de route meer punten geeft. Eigen keuzes
     * en gratis wissels blijven waar ze staan. */
    function verbeterVolgorde(route) {
      const rondesZet = route.stappen.map(st => st.zetten.map(z => ({ u: z.u, ci: z.ci, gratis: !!z.gratis, eigen: !!z.eigen })));
      const vast = route.stappen.map(st => st.eigen);
      const doorrekenen = lijsten => {
        let team = start, acc = 0;
        const stappen = [];
        for (let k = 0; k < n; k++) {
          const voor = team;
          const zetten = [];
          let betaald = 0;
          for (const z of lijsten[k]) {
            const ti = team.indexOf(z.u);
            if (ti < 0 || team.includes(z.ci)) return null;
            if (team.some((x, j) => j !== ti && items[x].club === items[z.ci].club)) return null;
            const na = toepassen(team, { ti, ci: z.ci });
            const prijs = prijsVan(team);
            if (!geldig(na) || prijsVan(na) > Math.max(budget, prijs) + 1e-9) return null;
            if (!z.gratis) betaald++;
            zetten.push(Object.assign({ ti }, z));
            team = na;
          }
          if (betaald > self.transfersVoor(R[k])) return null;
          acc += rondeScore(team, k);
          stappen.push({ zetten, ongeldig: route.stappen[k].ongeldig, eigen: route.stappen[k].eigen, voor });
        }
        return { team, acc, stappen, waarde: acc };
      };
      let best = doorrekenen(rondesZet);
      if (!best) return route;
      let lijsten = rondesZet;
      const vrij = (k, i) => !vast[k] && !lijsten[k][i].gratis;
      for (let ronde = 0; ronde < 20; ronde++) {
        let beter = null;
        const probeer = kand => {
          const r = doorrekenen(kand);
          if (r && r.acc > (beter ? beter.r.acc : best.acc) + 1e-6) beter = { r, kand };
        };
        for (let a = 0; a < n; a++) {
          for (let b = a + 1; b < n; b++) {
            if (vast[a] || vast[b]) continue;
            // Ruilen: transfer i van ronde a en transfer j van ronde b wisselen van ronde.
            lijsten[a].forEach((_, i) => lijsten[b].forEach((__, j) => {
              if (!vrij(a, i) || !vrij(b, j)) return;
              const kand = lijsten.map(l => l.slice());
              kand[a][i] = lijsten[b][j];
              kand[b].splice(j, 1);
              kand[b].unshift(lijsten[a][i]);
              probeer(kand);
            }));
            // Verschuiven naar een ronde met een vrije transfer.
            lijsten[b].forEach((_, j) => {
              if (!vrij(b, j)) return;
              const kand = lijsten.map(l => l.slice());
              kand[b].splice(j, 1);
              kand[a].push(lijsten[b][j]);
              probeer(kand);
            });
            lijsten[a].forEach((_, i) => {
              if (!vrij(a, i)) return;
              const kand = lijsten.map(l => l.slice());
              kand[a].splice(i, 1);
              kand[b].unshift(lijsten[a][i]);
              probeer(kand);
            });
          }
        }
        if (!beter) break;
        best = beter.r; lijsten = beter.kand;
      }
      return best.acc > route.acc + 1e-6 ? best : route;
    }
    const plan = [];
    let metPlan = 0, zonder = 0;
    beste.stappen.forEach((stap, k) => {
      const r = R[k];
      const venster = R.slice(k);
      let team = stap.voor;
      const transfers = stap.zetten.map(z => {
        const ti = team.indexOf(z.u);
        const na = team.map((x, i) => (i === ti ? z.ci : x));
        // Winst over de rondes dat de nieuwe speler in de route blijft.
        let eind = n;
        for (let j = k + 1; j < n && eind === n; j++) if (beste.stappen[j].zetten.some(y => y.u === z.ci)) eind = j;
        let winst = 0;
        for (let j = k; j < eind; j++) winst += rondeScore(na, j) - rondeScore(team, j);
        team = na;
        return { uit: items[z.u], in: items[z.ci], winst, gratis: !!z.gratis, rondes: R.slice(k, eind), eigen: !!z.eigen,
          tijdelijk: eind < n };
      });
      const spelers = team.map(i => items[i]);
      const punten = rondeScore(team, k);
      const basis = rondeScore(start, k);
      metPlan += punten; zonder += basis;
      plan.push({ ronde: r, periode: this.periodeVan(r), toegestaan: this.transfersVoor(r), transfers, team: spelers,
        punten, puntenZonder: basis, voor: stap.voor.map(i => items[i]), venster, eigen: stap.eigen, ongeldig: stap.ongeldig });
    });
    return { plan, metPlan, zonder, route: true };
  };

  /* ---------- Spreiding: hoe zeker of riskant zijn de punten? ---------- */

  // Vaste toevalsgenerator, zodat de spreiding niet verspringt bij elk scherm.
  function rng(zaad) {
    let a = zaad >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function trekPoisson(lam, r) {
    if (lam <= 0) return 0;
    const L = Math.exp(-lam);
    let k = 0, p = 1;
    do { k++; p *= r(); } while (p > L && k < 30);
    return k - 1;
  }
  function trekBinomiaal(n, q, r) {
    let k = 0;
    for (let i = 0; i < n; i++) if (r() < q) k++;
    return k;
  }

  // Per wedstrijd de gegevens voor de simulatie.
  Model.prototype.simWedstrijden = function (sp, rondes) {
    if (!this.wPerId) {
      this.wPerId = {};
      this.data.wedstrijden.forEach(w => (this.wPerId[w.id] = w));
    }
    const uit = [];
    rondes.forEach(r => {
      let per = this.verwachting(sp, { id: "r" + r, rondes: [r] }).per;
      if (!per.length) per = this.programma(sp.club, [r]).map(m => this.wedstrijdPunten(sp, m, Math.max(0, r - this.startRonde)));
      per.forEach(x => {
        const w = x.m.w || this.wPerId[x.m.wid];
        if (!w || !w.v) return;
        const thuis = x.m.thuis;
        uit.push({
          ronde: r, pSpeel: x.pSpeel || 0, xg: x.xg || 0, xa: x.xa || 0,
          lv: thuis ? w.v.lt : w.v.lu, lt: thuis ? w.v.lu : w.v.lt,
          o: x.onderdelen, totaal: x.totaal,
        });
      });
    });
    return uit;
  };

  /* Monte Carlo per speler: trekt per wedstrijd een uitslag (goals voor en
   * tegen), of hij speelt, en zijn goals en assists als deel van de goals van
   * zijn ploeg. Zo hangen winst, clean sheet en goals logisch samen.
   * Geeft per trekking de punten en of hij minuten maakte. */
  Model.prototype.simSpeler = function (sp, rondes, N) {
    const sleutel = sp.id + "|" + rondes.join(",") + "|" + N;
    this.simCache = this.simCache || {};
    if (this.simCache[sleutel]) return this.simCache[sleutel];
    const P = this.P, pos = sp.pos;
    const ws = this.simWedstrijden(sp, rondes);
    const r = rng(Number(sp.id) * 31 + rondes[0] * 7 + rondes.length);
    const punten = new Float64Array(N);
    const speelt = new Uint8Array(N);
    const verwacht = ws.reduce((s, x) => s + x.totaal, 0);
    ws.forEach(x => {
      const p = Math.min(1, Math.max(0, x.pSpeel));
      if (p <= 0) return;
      const qg = x.lv > 0 ? Math.min(1, x.xg / p / x.lv) : 0;
      const qa = x.lv > 0 ? Math.min(1, x.xa / p / x.lv) : 0;
      const perGoal = x.xg > 0 ? x.o.goals / x.xg : P.goal[pos];
      const perAssist = x.xa > 0 ? x.o.assists / x.xa : P.assist[pos];
      const reddingen = (x.o.reddingen || 0) / p;
      const kGeel = Math.min(0.9, Math.max(0, -(x.o.kaarten || 0) / p / 3));
      for (let i = 0; i < N; i++) {
        if (r() >= p) continue;
        speelt[i] = 1;
        const g = trekPoisson(x.lv, r), t = trekPoisson(x.lt, r);
        let pt = g > t ? P.winst[pos] : g === t ? P.gelijk[pos] : 0;
        if (t === 0) pt += P.clean_sheet[pos];
        const eigen = trekBinomiaal(g, qg, r);
        pt += eigen * perGoal + trekBinomiaal(g - eigen, qa, r) * perAssist + reddingen;
        if (r() < kGeel) pt += P.geel[pos];
        punten[i] += pt;
      }
    });
    // Klein verschil met het uitslagenmodel (dat rekent iets anders met gelijke
    // spelen) wegwerken over de trekkingen waarin hij speelt: het gemiddelde is
    // zo altijd de verwachting van het model.
    let som = 0, nSpeelt = 0;
    for (let i = 0; i < N; i++) { som += punten[i]; nSpeelt += speelt[i]; }
    if (nSpeelt) {
      const shift = (verwacht - som / N) * N / nSpeelt;
      for (let i = 0; i < N; i++) if (speelt[i]) punten[i] += shift;
    }
    const uit = { punten, speelt, verwacht, wedstrijden: ws.length };
    this.simCache[sleutel] = uit;
    return uit;
  };

  // Samenvatting van een reeks getrokken totalen.
  function verdeling(waarden, verwacht, rondes) {
    const N = waarden.length;
    const lijst = Array.from(waarden).sort((a, b) => a - b);
    const q = f => lijst[Math.min(N - 1, Math.floor(f * N))];
    let v = 0;
    lijst.forEach(x => (v += (x - verwacht) * (x - verwacht)));
    const sd = Math.sqrt(v / N);
    const histo = {};
    lijst.forEach(x => { const k = Math.round(x); histo[k] = (histo[k] || 0) + 1; });
    return {
      gem: verwacht, sd, p10: q(0.1), p50: q(0.5), p90: q(0.9),
      kansNul: lijst.filter(x => x <= 0.5).length / N,
      kans10: lijst.filter(x => x >= 10).length / N,
      histo, n: N,
      // Variatiecoëfficiënt per ronde (over meer rondes middelt het uit, vandaar de wortel).
      risico: verwacht > 0.5 * rondes ? Math.sqrt(rondes) * sd / verwacht : null,
    };
  }

  /* Spreiding van de punten van een speler over de rondes: gemiddelde,
   * spreiding, 10%-, 50%- en 90%-grens en hoe vaak elk aantal punten voorkomt. */
  Model.prototype.spreiding = function (sp, rondes, aantal) {
    const sim = this.simSpeler(sp, rondes, aantal || 2000);
    return Object.assign(verdeling(sim.punten, sim.verwacht, rondes.length), { wedstrijden: sim.wedstrijden });
  };

  /* Spreiding van de punten van je team in één ronde, met de invalregel:
   * speelt een basisspeler niet, dan telt de reserve van die linie voor 100%,
   * anders voor de helft. bankIds: per linie de reserve. */
  Model.prototype.teamSpreiding = function (spelers, bankIds, ronde, aantal) {
    const N = aantal || 2000;
    const f = this.data.spelregels.reserveFactor;
    const bank = new Set(bankIds);
    const sims = spelers.map(s => this.simSpeler(s, [ronde], N));
    const tot = new Float64Array(N);
    let verwacht = 0;
    LINIES.forEach(l => {
      const idx = spelers.map((s, i) => i).filter(i => spelers[i].pos === l);
      const res = idx.find(i => bank.has(spelers[i].id));
      const basis = idx.filter(i => i !== res);
      for (let k = 0; k < N; k++) {
        let t = 0, allen = true;
        basis.forEach(i => { t += sims[i].punten[k]; if (!sims[i].speelt[k]) allen = false; });
        if (res !== undefined) t += (allen ? f : 1) * sims[res].punten[k];
        tot[k] += t;
      }
    });
    for (let k = 0; k < N; k++) verwacht += tot[k];
    return verdeling(tot, verwacht / N, 1);
  };

  // Indeling: zeker, gemiddeld of riskant (op de spreiding per ronde).
  function risicoLabel(s) {
    if (!s || s.risico === null) return null;
    if (s.risico < 1.1) return { id: "zeker", naam: "Zeker" };
    if (s.risico < 1.35) return { id: "gemiddeld", naam: "Gemiddeld" };
    return { id: "riskant", naam: "Riskant" };
  }

  /* ---------- Teamcode voor de deellink ---------- */
  // Code met formatie en spelers, bv. "1.433.ajr9.ca81...". Spelers-id's in base 36.
  function teamCode(ids, formatie) {
    return ["1", String(formatie || "").replace(/-/g, "")].concat(ids.map(id => Number(id).toString(36))).join(".");
  }
  function leesTeamCode(code) {
    let c = String(code || "").trim();
    const i = c.indexOf("team=");
    if (i >= 0) c = c.slice(i + 5);
    try { c = decodeURIComponent(c); } catch (e) { return null; }
    c = c.split(/[&\s#]/)[0];
    const delen = c.split(".");
    if (delen[0] !== "1" || !/^\d{3}$/.test(delen[1] || "")) return null;
    const formatie = delen[1].split("").join("-");
    const ids = delen.slice(2).filter(Boolean).map(x => String(parseInt(x, 36)));
    if (ids.some(x => x === "NaN") || ids.length > 15) return null;
    return { formatie, ids };
  }

  /* ---------- Shirtjes in clubkleuren (geen officiële logo's) ---------- */
  const SHIRTS = {
    AJA: { type: "band", k: ["#ffffff", "#d2122e"] },
    AZ: { type: "mouwen", k: ["#d6001c", "#ffffff"] },
    GRO: { type: "mouwen", k: ["#00843d", "#ffffff"] },
    TWE: { type: "effen", k: ["#c8102e", "#ffffff"] },
    UTR: { type: "sjerp", k: ["#d50f25", "#ffffff"] },
    FEY: { type: "helften", k: ["#e30613", "#ffffff"] },
    FOR: { type: "mouwen", k: ["#ffd200", "#00843d"] },
    GAE: { type: "helften", k: ["#e2001a", "#ffd200"] },
    NEC: { type: "strepen", k: ["#d0021b", "#008a3e"], n: 5 },
    PEC: { type: "mouwen", k: ["#0058a3", "#ffffff"] },
    PSV: { type: "strepen", k: ["#ed1c24", "#ffffff"], n: 7 },
    HEE: { type: "strepen", k: ["#0067b1", "#ffffff"], n: 7 },
    SPA: { type: "strepen", k: ["#e30613", "#ffffff"], n: 3 },
    TEL: { type: "mouwen", k: ["#ffffff", "#0055a4"] },
    EXC: { type: "strepen", k: ["#e30613", "#111111"], n: 5 },
    ADO: { type: "helften", k: ["#ffdd00", "#00843d"] },
    CAM: { type: "mouwen", k: ["#ffd400", "#0057a8"] },
    WIL: { type: "strepen", k: ["#d0021b", "#ffffff", "#1d3c8f"], n: 6 },
  };
  const SHIRT_PAD = "M32 8 L41 4 Q50 12 59 4 L68 8 L95 23 L86 41 L76 36 L76 96 L24 96 L24 36 L14 41 L5 23 Z";

  function shirtDefs() {
    let s = `<defs><clipPath id="shirt-clip"><path d="${SHIRT_PAD}"/></clipPath>`;
    Object.entries(SHIRTS).forEach(([afk, d]) => {
      const [c1, c2, c3] = d.k;
      let vulling = `<rect width="100" height="100" fill="${c1}"/>`;
      if (d.type === "band") vulling += `<rect x="38" y="0" width="24" height="100" fill="${c2}"/>`;
      if (d.type === "mouwen") vulling += `<path d="M0 0 L26 0 L26 100 L0 100 Z M74 0 L100 0 L100 100 L74 100 Z" fill="${c2}"/>`;
      if (d.type === "helften") vulling += `<rect x="50" y="0" width="50" height="100" fill="${c2}"/>`;
      if (d.type === "sjerp") vulling += `<path d="M18 30 L34 14 L90 92 L74 104 Z" fill="${c2}"/>`;
      if (d.type === "strepen") {
        const kleuren = c3 ? [c1, c2, c3] : [c1, c2];
        const n = d.n || 5;
        const breed = 52 / n;
        vulling = `<rect width="100" height="100" fill="${c1}"/>`;
        for (let i = 0; i < n; i++) {
          vulling += `<rect x="${24 + i * breed}" y="0" width="${breed + 0.2}" height="100" fill="${kleuren[i % kleuren.length]}"/>`;
        }
        // mouwen in de eerste kleur
      }
      s += `<symbol id="shirt-${afk}" viewBox="0 0 100 100"><g clip-path="url(#shirt-clip)">${vulling}</g>` +
        `<path d="${SHIRT_PAD}" fill="none" stroke="rgba(0,0,0,.35)" stroke-width="2.5"/>` +
        `<path d="M41 4 Q50 12 59 4" fill="none" stroke="rgba(0,0,0,.35)" stroke-width="2.5"/></symbol>`;
    });
    s += `<symbol id="shirt-ONB" viewBox="0 0 100 100"><path d="${SHIRT_PAD}" fill="#ccc" stroke="rgba(0,0,0,.35)" stroke-width="2.5"/></symbol>`;
    return s + "</defs>";
  }

  // Tekstkleur die leesbaar is op de hoofdkleur van het shirt
  function shirtTekst(afk) {
    const d = SHIRTS[afk];
    if (!d) return "#111";
    let c = d.type === "band" || d.type === "strepen" ? d.k[0] : d.k[0];
    if (d.type === "helften") c = d.k[0];
    const r = parseInt(c.slice(1, 3), 16), g = parseInt(c.slice(3, 5), 16), b = parseInt(c.slice(5, 7), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? "#111" : "#fff";
  }

  const api = { Model, PARAM, risicoLabel, selectieScore, reserveGewicht, teamCode, leesTeamCode, inactief, hongaars, plekken, beschikbaar, verwachtePer5, shirtDefs, shirtTekst, SHIRTS, poissonPmf };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.CVHJ = api;
})(typeof window !== "undefined" ? window : globalThis);
