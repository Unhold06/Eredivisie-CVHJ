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
      .filter(w => rondes.includes(w.ronde) && !w.begonnen && w.v && (w.thuis === club || w.uit === club))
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
    if (this.programma(sp.club, [ronde]).length === 0) return (sp._kr[ronde] = 0);
    const k = Math.max(0, ronde - this.startRonde);
    return (sp._kr[ronde] = beschikbaar(sp, k) * speelkans(sp));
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

  const api = { Model, PARAM, selectieScore, reserveGewicht, teamCode, leesTeamCode, inactief, hongaars, plekken, beschikbaar, verwachtePer5, shirtDefs, shirtTekst, SHIRTS, poissonPmf };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.CVHJ = api;
})(typeof window !== "undefined" ? window : globalThis);
