/* Schermen van de webapp. Rekenwerk staat in model.js. */
(function () {
  "use strict";
  const C = window.CVHJ;
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const POS_NAAM = { K: "Keeper", V: "Verdediger", M: "Middenvelder", A: "Aanvaller" };
  const POS_MEERV = { K: "Keepers", V: "Verdedigers", M: "Middenvelders", A: "Aanvallers" };

  let D, M, H;                     // data, model, horizonopties
  const staat = {
    horizon: localStorage.getItem("horizon") || "periode",
    formatie: localStorage.getItem("formatie") || "beste",
    budget: localStorage.getItem("budget") === "1",
    bewerk: false,
    vast: JSON.parse(localStorage.getItem("vast") || "{}"), // {formatie: {sleutel: id}}
    sorteer: { veld: "rating", op: false },
    zichtbaar: 100,
  };

  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const nl1 = x => (Math.round(x * 10) / 10).toLocaleString("nl-NL", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const nl2 = x => x.toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const geld = x => "€" + nl2(x) + " mln";
  const pct = x => Math.round(x * 100) + "%";
  const horizon = () => H.find(h => h.id === staat.horizon) || H[0];
  const afk = club => M.clubAfk[club] || "ONB";

  function shirt(club, klasse) {
    const a = afk(club);
    const sym = C.SHIRTS[a] ? a : "ONB";
    return `<span class="shirt ${klasse || ""}" title="${esc(club)}"><svg viewBox="0 0 100 100"><use href="#shirt-${sym}"/></svg>` +
      `<b style="color:${C.shirtTekst(a)}">${esc(a)}</b></span>`;
  }

  function bolletje(sp, extra) {
    const st = M.status(sp, horizon());
    return `<button type="button" class="bol ${st.kleur} ${extra || ""}" data-status="${sp.id}" aria-label="Status: ${st.kleur}, tik voor uitleg"></button>`;
  }

  function datum(iso, opties) {
    return new Date(iso).toLocaleString("nl-NL", Object.assign({ timeZone: "Europe/Amsterdam" }, opties));
  }

  /* ---------------- Opstarten ---------------- */
  async function start() {
    try {
      D = window.CVHJ_DATA;
      if (!D) throw new Error("data.js ontbreekt");
    } catch (e) {
      $("#bijgewerkt").textContent = "Data kon niet geladen worden.";
      return;
    }
    M = new C.Model(D);
    H = M.horizonOpties();
    $("#shirt-defs").innerHTML = C.shirtDefs();
    $("#bijgewerkt").textContent = "Bijgewerkt " + datum(D.bijgewerkt, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) +
      ` · volgende: speelronde ${M.startRonde}`;

    // Filters vullen
    const clubs = D.clubs.map(c => c.naam).sort((a, b) => a.localeCompare(b, "nl"));
    ["#w-club", "#s-club"].forEach(id => {
      $(id).insertAdjacentHTML("beforeend", clubs.map(c => `<option>${esc(c)}</option>`).join(""));
    });
    $$(".horizon").forEach(sel => {
      sel.innerHTML = H.map(h => `<option value="${h.id}">${esc(h.naam)}</option>`).join("");
      sel.value = horizon().id;
      sel.addEventListener("change", () => {
        staat.horizon = sel.value;
        localStorage.setItem("horizon", sel.value);
        $$(".horizon").forEach(s => (s.value = sel.value));
        tekenOpstelling(); tekenSpelers();
      });
    });
    $("#w-club").value = localStorage.getItem("w-club") || "";
    $("#w-filter").value = localStorage.getItem("w-filter") || "komend";
    $("#w-club").addEventListener("change", () => { localStorage.setItem("w-club", $("#w-club").value); tekenWedstrijden(); });
    $("#w-filter").addEventListener("change", () => { localStorage.setItem("w-filter", $("#w-filter").value); tekenWedstrijden(); });

    $("#o-budget").checked = staat.budget;
    $("#o-budget").addEventListener("change", e => { staat.budget = e.target.checked; localStorage.setItem("budget", staat.budget ? "1" : "0"); tekenOpstelling(); });
    $("#o-bewerk").addEventListener("change", e => { staat.bewerk = e.target.checked; tekenOpstelling(); });
    $("#o-formatie").addEventListener("change", e => { staat.formatie = e.target.value; localStorage.setItem("formatie", staat.formatie); tekenOpstelling(); });
    $("#o-vrij").addEventListener("click", () => { delete staat.vast[actieveFormatie()]; bewaarVast(); tekenOpstelling(); });

    ["#s-zoek", "#s-pos", "#s-club", "#s-fit"].forEach(id => $(id).addEventListener("input", () => { staat.zichtbaar = 100; tekenSpelers(); }));
    $$("#s-tabel th[data-sort]").forEach(th => th.addEventListener("click", () => {
      const v = th.dataset.sort;
      if (staat.sorteer.veld === v) staat.sorteer.op = !staat.sorteer.op;
      else staat.sorteer = { veld: v, op: v === "naam" || v === "prijs" };
      $$("#s-tabel th").forEach(t => t.classList.toggle("actief", t === th));
      tekenSpelers();
    }));

    // Klikken: status, spelerdetail, modal sluiten
    document.addEventListener("click", klik);
    document.addEventListener("keydown", e => { if (e.key === "Escape") sluitModal(); });
    window.addEventListener("hashchange", toonTab);

    tekenWedstrijden();
    tekenOpstelling();
    tekenSpelers();
    tekenUitleg();
    toonTab();
  }

  function toonTab() {
    const tab = (location.hash || "#wedstrijden").slice(1);
    const bestaat = $("#tab-" + tab) ? tab : "wedstrijden";
    $$(".tab").forEach(t => (t.hidden = t.id !== "tab-" + bestaat));
    $$("#tabs a").forEach(a => a.classList.toggle("actief", a.dataset.tab === bestaat));
    window.scrollTo(0, 0);
  }

  function klik(e) {
    const t = e.target.closest("[data-status],[data-speler],[data-sluit],[data-kies],[data-plek],[data-slot],[data-meer]");
    if (!t) return;
    if (t.dataset.sluit !== undefined) return sluitModal();
    if (t.dataset.status) { e.stopPropagation(); return toonStatus(t.dataset.status); }
    if (t.dataset.kies) return kiesSpeler(t.dataset.kies);
    if (t.dataset.slot) { e.stopPropagation(); return wisselVast(t.dataset.slot); }
    if (t.dataset.plek) {
      if (staat.bewerk) return openKiezer(t.dataset.plek);
      if (t.dataset.speler) return toonSpeler(t.dataset.speler);
      return;
    }
    if (t.dataset.meer) { staat.zichtbaar += 200; return tekenSpelers(); }
    if (t.dataset.speler) return toonSpeler(t.dataset.speler);
  }

  /* ---------------- Modal ---------------- */
  function openModal(html, klasse) {
    $("#modal-inhoud").innerHTML = html;
    $("#modal .modal-doos").className = "modal-doos " + (klasse || "");
    $("#modal").hidden = false;
    document.body.classList.add("geen-scroll");
  }
  function sluitModal() {
    $("#modal").hidden = true;
    document.body.classList.remove("geen-scroll");
  }
  const speler = id => D.spelers.find(s => s.id === id);

  function toonStatus(id) {
    const sp = speler(id);
    const st = M.status(sp, horizon());
    const kop = { rood: "Risicovolle keuze", geel: "Twijfelachtige keuze", groen: "Goede keuze" }[st.kleur];
    openModal(`
      <div class="modal-kop">${shirt(sp.club, "groot")}<div><h2>${esc(sp.naam)}</h2><div class="sub">${esc(sp.club)} · ${POS_NAAM[sp.pos]}</div></div></div>
      <h3><span class="bol ${st.kleur} stil"></span> ${kop}</h3>
      <ul class="redenen">${st.redenen.map(r => `<li><span class="bol ${r.niveau} stil klein"></span>${esc(r.tekst)}</li>`).join("")}</ul>
      ${st.info.length ? `<ul class="redenen info">${st.info.map(t => `<li>ℹ️ ${esc(t)}</li>`).join("")}</ul>` : ""}
      <button type="button" class="knop" data-speler="${sp.id}">Bekijk rating en statistieken</button>`, "smal");
  }

  function toonSpeler(id) {
    const sp = speler(id);
    const h = horizon();
    const v = M.verwachting(sp, h);
    const st = M.status(sp, h);
    const namen = { resultaat: "Winst/gelijk", goals: "Goals", assists: "Assists", cleanSheet: "Clean sheet", reddingen: "Reddingen", kaarten: "Kaarten" };
    const sleutels = Object.keys(namen).filter(k => k !== "reddingen" || sp.pos === "K").filter(k => k !== "cleanSheet" || D.spelregels.punten.clean_sheet[sp.pos] > 0);
    const som = {};
    sleutels.forEach(k => (som[k] = v.per.reduce((s, x) => s + x.onderdelen[k], 0)));
    const P = D.spelregels.punten;
    const rijen = v.per.map(x => `
      <tr>
        <td class="links">r${x.m.ronde} ${x.m.thuis ? "thuis" : "uit"} ${esc(afk(x.m.tegen))}</td>
        <td>${pct(x.pSpeel)}</td>
        <td>${pct(x.m.pWin)}</td>
        ${sleutels.map(k => `<td>${nl1(x.onderdelen[k])}</td>`).join("")}
        <td><b>${nl1(x.totaal)}</b></td>
      </tr>`).join("");
    const eerste = v.per[0];
    openModal(`
      <div class="modal-kop">${shirt(sp.club, "groot")}<div>
        <h2>${esc(sp.naam)} ${bolletje(sp)}</h2>
        <div class="sub">${esc(sp.club)} · ${POS_NAAM[sp.pos]} · ${geld(sp.prijs)}${sp.prijsBron === "geschat" ? " (geschat)" : ""}</div>
      </div><div class="rating-groot"><span>${v.rating}</span><small>rating</small></div></div>

      <h3>Zo is de rating berekend</h3>
      <p class="uitleg-klein">Rating = verwachte CVHJ-punten per speelronde × 100, over <b>${esc(h.naam.toLowerCase())}</b>.
      ${sp.naam.split(" ").slice(-1)[0]} verzamelt naar verwachting <b>${nl1(v.totaal)} punten</b> in ${h.rondes.length} ronde${h.rondes.length > 1 ? "s" : ""},
      dus ${nl2(v.gemPerRonde)} per ronde → rating ${v.rating}.</p>
      <div class="tabel-wrap"><table class="opbouw">
        <thead><tr><th class="links">Wedstrijd</th><th>Speelt</th><th>Winst</th>${sleutels.map(k => `<th>${namen[k]}</th>`).join("")}<th>Totaal</th></tr></thead>
        <tbody>${rijen || `<tr><td colspan="9">Geen wedstrijden in deze rondes.</td></tr>`}</tbody>
        <tfoot><tr><td class="links">Totaal</td><td></td><td></td>${sleutels.map(k => `<td>${nl1(som[k])}</td>`).join("")}<td><b>${nl1(v.totaal)}</b></td></tr></tfoot>
      </table></div>
      <ul class="bouwstenen">
        <li><b>Speelkans</b> ${eerste ? pct(eerste.pSpeel) : "-"} in de eerste wedstrijd, ${eerste ? Math.round(eerste.min) : "-"} verwachte minuten. Bron: blessure-/schorsingsinfo${sp.kans !== null ? ` (kans ${sp.kans}%)` : ""} en hoe vaak hij speelde: ${Math.round(sp.pSpeel * sp.rondesGeteld)} van de laatste ${sp.rondesGeteld} rondes, gemiddeld ${Math.round(sp.minSpeel)} minuten als hij speelt.</li>
        <li><b>Verwachte goals</b> ${nl2(sp.xg90)} per 90 min (seizoen: ${sp.g} in ${sp.min} min) × ${P.goal[sp.pos]} punten per goal voor een ${POS_NAAM[sp.pos].toLowerCase()}.</li>
        <li><b>Verwachte assists</b> ${nl2(sp.xa90)} per 90 min (seizoen: ${sp.a}) × ${P.assist[sp.pos]} punten.</li>
        ${P.clean_sheet[sp.pos] ? `<li><b>Clean sheet</b>: kans dat de tegenstander niet scoort terwijl hij speelt × ${P.clean_sheet[sp.pos]} punten.</li>` : ""}
        ${sp.pos === "K" ? `<li><b>Reddingen</b> ${nl1(sp.red90)} per 90 min → 1 punt per 5 reddingen.</li>` : ""}
        <li><b>Kaarten</b>: ${nl2(sp.geel90)} geel en ${nl2(sp.rood90)} rood per 90 min (seizoen ${sp.geel}× geel, ${sp.rood}× rood) × −3 / −8.</li>
        <li>Goals en assists worden aangepast aan de tegenstander: tegen een zwakke verdediging verwacht het model meer.</li>
      </ul>

      <h3>Seizoen tot nu toe</h3>
      <div class="kaartjes">
        <div><b>${sp.pts}</b><small>CVHJ-punten</small></div>
        <div><b>${sp.wedstr}</b><small>wedstrijden</small></div>
        <div><b>${sp.min}</b><small>minuten</small></div>
        <div><b>${sp.g}</b><small>goals</small></div>
        <div><b>${sp.a}</b><small>assists</small></div>
        <div><b>${sp.geel}/${sp.rood}</b><small>geel/rood</small></div>
        ${sp.pos === "K" ? `<div><b>${sp.red}</b><small>reddingen</small></div>` : ""}
      </div>
      ${sp.vorm.length ? `<h3>Vorm (CVHJ-punten per ronde)</h3><div class="vorm">${sp.vorm.map(([r, p]) =>
        `<div><span style="height:${Math.max(4, Math.min(60, p * 2.5 + 4))}px" class="${p < 0 ? "neg" : ""}"></span><b>${p}</b><small>r${r}</small></div>`).join("")}</div>` : ""}

      <h3>Status: <span class="bol ${st.kleur} stil"></span></h3>
      <ul class="redenen">${st.redenen.map(r => `<li><span class="bol ${r.niveau} stil klein"></span>${esc(r.tekst)}</li>`).join("")}</ul>`);
  }

  /* ---------------- Tab 1: wedstrijden ---------------- */
  function tekenWedstrijden() {
    const club = $("#w-club").value;
    const filter = $("#w-filter").value;
    let lijst = D.wedstrijden.filter(w => !club || w.thuis === club || w.uit === club);
    const gespeeld = w => w.afgelopen && w.tg !== null;
    if (filter === "komend") lijst = lijst.filter(w => !gespeeld(w));
    if (filter === "gespeeld") lijst = lijst.filter(gespeeld);
    lijst.sort((a, b) => a.aftrap.localeCompare(b.aftrap) || a.thuis.localeCompare(b.thuis));
    if (filter === "gespeeld") lijst.reverse();

    // Samenvatting: hoe goed waren de voorspellingen?
    const klaar = lijst.filter(gespeeld).filter(w => w.v);
    let sam = "";
    if (klaar.length) {
      let toto = 0, exact = 0;
      klaar.forEach(w => { const b = beoordeel(w); if (b.toto) toto++; if (b.exact) exact++; });
      sam = `<div><b>${klaar.length}</b><small>gespeeld</small></div>
        <div><b>${pct(toto / klaar.length)}</b><small>toto goed (${toto})</small></div>
        <div><b>${pct(exact / klaar.length)}</b><small>exacte uitslag (${exact})</small></div>`;
    }
    const model = D.model === "poisson" ? `<div class="melding">Voorspellingen komen nu uit een eenvoudig vervangend model, omdat het uitslagenmodel ontbreekt.</div>` : "";
    $("#w-samenvatting").innerHTML = (sam ? `<div class="kaartjes">${sam}</div>` : "") + model;

    // Groeperen per ronde
    let html = "", huidige = null;
    lijst.forEach(w => {
      if (w.ronde !== huidige) {
        if (huidige !== null) html += "</div>";
        huidige = w.ronde;
        const r = D.rondes.find(x => x.ronde === w.ronde);
        html += `<h3 class="ronde-kop">Speelronde ${w.ronde} <small>periode ${r ? r.periode : "?"}${r && !r.afgelopen ? " · deadline " + datum(r.deadline, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""}</small></h3><div class="wedstrijden">`;
      }
      html += wedstrijdKaart(w, club);
    });
    if (huidige !== null) html += "</div>";
    $("#w-lijst").innerHTML = html || `<p class="leeg">Geen wedstrijden gevonden.</p>`;
  }

  function uitkomst(t, u) { return t > u ? "T" : t < u ? "U" : "G"; }
  function beoordeel(w) {
    const [vt, vu] = (w.v.score || "0-0").split("-").map(Number);
    const verwacht = w.v.pt >= w.v.pg && w.v.pt >= w.v.pu ? "T" : w.v.pu >= w.v.pg ? "U" : "G";
    return { toto: verwacht === uitkomst(w.tg, w.ug), exact: vt === w.tg && vu === w.ug, verwacht };
  }

  function elo(club) {
    const t = D.teamRatings && D.teamRatings[club];
    return t && t.elo ? `<small class="elo">Elo ${t.elo}</small>` : "";
  }

  function wedstrijdKaart(w, club) {
    const v = w.v;
    const speeld = w.afgelopen && w.tg !== null;
    const bezig = w.begonnen && !w.afgelopen;
    const tijd = datum(w.aftrap, { weekday: "short", day: "numeric", month: "short" }) + " " + datum(w.aftrap, { hour: "2-digit", minute: "2-digit" });
    let midden;
    if (speeld || bezig) {
      const b = v && speeld ? beoordeel(w) : null;
      const label = !b ? "" : b.exact ? `<span class="label goed">exact</span>` : b.toto ? `<span class="label half">toto goed</span>` : `<span class="label fout">mis</span>`;
      midden = `<div class="score">${w.tg ?? "-"} - ${w.ug ?? "-"}</div>
        <div class="voorspeld">${bezig ? "bezig · " : ""}voorspeld ${v ? esc(v.score) : "?"} ${label}</div>`;
    } else {
      midden = `<div class="score voorspelling">${v ? esc(v.score) : "?"}</div><div class="voorspeld">voorspelling</div>`;
    }
    const balk = v ? `<div class="kansbalk" title="Thuis ${pct(v.pt)}, gelijk ${pct(v.pg)}, uit ${pct(v.pu)}">
        <span class="t" style="width:${v.pt * 100}%">${v.pt > 0.12 ? pct(v.pt) : ""}</span><span class="g" style="width:${v.pg * 100}%">${v.pg > 0.12 ? pct(v.pg) : ""}</span><span class="u" style="width:${v.pu * 100}%">${v.pu > 0.12 ? pct(v.pu) : ""}</span>
      </div>
      <div class="kansuitleg"><span>Thuis</span><span>xG ${nl1(v.lt)} - ${nl1(v.lu)}</span><span>Uit</span></div>` : "";
    const nadruk = c => (club && c === club ? " nadruk" : "");
    return `<div class="wedstrijd${speeld ? " klaar" : ""}">
      <div class="tijd">${esc(tijd)}</div>
      <div class="teams">
        <div class="team thuis${nadruk(w.thuis)}">${shirt(w.thuis)}<span>${esc(w.thuis)}</span>${elo(w.thuis)}</div>
        <div class="midden">${midden}</div>
        <div class="team uit${nadruk(w.uit)}">${shirt(w.uit)}<span>${esc(w.uit)}</span>${elo(w.uit)}</div>
      </div>
      ${balk}
    </div>`;
  }

  /* ---------------- Tab 2: opstelling ---------------- */
  const actieveFormatie = () => staat.formatie === "beste" ? (staat.besteFormatie || "4-3-3") : staat.formatie;
  function bewaarVast() { localStorage.setItem("vast", JSON.stringify(staat.vast)); }

  function berekenTeam(formatie) {
    return M.optimaliseer({
      formatie, horizon: horizon(),
      budget: staat.budget ? D.spelregels.budget : null,
      vast: staat.vast[formatie] || {},
    });
  }

  function tekenOpstelling() {
    const formaties = Object.keys(D.spelregels.formaties);
    // Alle formaties doorrekenen voor de keuzelijst
    const uitkomsten = {};
    formaties.forEach(f => (uitkomsten[f] = berekenTeam(f)));
    staat.besteFormatie = formaties.reduce((b, f) => (uitkomsten[f].punten > uitkomsten[b].punten ? f : b), formaties[0]);
    const sel = $("#o-formatie");
    sel.innerHTML = `<option value="beste">Beste formatie (${staat.besteFormatie})</option>` +
      formaties.map(f => `<option value="${f}">${f} · ${nl1(uitkomsten[f].punten)} ptn</option>`).join("");
    sel.value = staat.formatie;
    const formatie = actieveFormatie();
    const team = uitkomsten[formatie];
    staat.team = team;

    const h = horizon();
    const budget = D.spelregels.budget;
    const overBudget = team.prijs > budget + 1e-9;
    $("#o-totalen").innerHTML = `
      <div class="kaartjes">
        <div><b>${nl1(team.punten)}</b><small>verw. punten in ${h.rondes.length} ronde${h.rondes.length > 1 ? "s" : ""}</small></div>
        <div><b>${team.rating}</b><small>teamrating</small></div>
        <div class="${overBudget ? "fout" : ""}"><b>€${nl2(team.prijs)}</b><small>mln, ${overBudget ? "boven" : "binnen"} €${budget}</small></div>
        <div><b>${formatie}</b><small>formatie</small></div>
      </div>
      ${team.onhaalbaar ? `<div class="melding fout">Met de vastgezette spelers past de selectie niet binnen €${budget} mln. Dit is de goedkoopste optie.</div>` : ""}`;
    $("#o-bewerkbalk").hidden = !staat.bewerk;

    const rijen = { A: [], M: [], V: [], K: [] };
    const bank = [];
    team.regels.forEach(r => (r.basis ? rijen[r.pos] : bank).push(r));
    $("#o-veld").innerHTML = `<div class="lijnen"><span class="middencirkel"></span><span class="strafschop"></span></div>` +
      ["A", "M", "V", "K"].map(p => `<div class="linie">${rijen[p].map(veldSpeler).join("")}</div>`).join("");
    $("#o-bank").innerHTML = bank.map(veldSpeler).join("");
    $("#o-veld").classList.toggle("bewerk", staat.bewerk);
    $("#o-bank").classList.toggle("bewerk", staat.bewerk);
  }

  function veldSpeler(r) {
    const sp = r.speler;
    if (!sp) return `<div class="vs leeg" data-plek="${r.sleutel}"><span class="shirt leeg">?</span><span class="naam">${POS_NAAM[r.pos]}</span></div>`;
    const v = M.verwachting(sp, horizon());
    const slot = staat.bewerk ? `<button type="button" class="slot ${r.vast ? "aan" : ""}" data-slot="${r.sleutel}" aria-label="${r.vast ? "Vrijgeven" : "Vastzetten"}">${r.vast ? "🔒" : "🔓"}</button>` : "";
    return `<div class="vs${r.vast ? " vast" : ""}" data-plek="${r.sleutel}" data-speler="${sp.id}">
      <div class="vs-shirt">${shirt(sp.club)}${bolletje(sp, "op-shirt")}${slot}</div>
      <span class="naam">${esc(sp.kort)}</span>
      <span class="info">${nl2(sp.prijs)} · ${v.rating}</span>
    </div>`;
  }

  function wisselVast(sleutel) {
    const f = actieveFormatie();
    const vast = staat.vast[f] = staat.vast[f] || {};
    if (vast[sleutel]) delete vast[sleutel];
    else {
      const r = staat.team.regels.find(x => x.sleutel === sleutel);
      if (r && r.speler) vast[sleutel] = r.speler.id;
    }
    bewaarVast();
    tekenOpstelling();
  }

  let kiezerPlek = null;
  function openKiezer(sleutel) {
    kiezerPlek = sleutel;
    const r = staat.team.regels.find(x => x.sleutel === sleutel);
    openModal(`<h2>${r.basis ? "" : "Reserve "}${POS_NAAM[r.pos].toLowerCase()} kiezen</h2>
      <p class="uitleg-klein">Huidig: <b>${r.speler ? esc(r.speler.naam) : "leeg"}</b>. Spelers van een club die al in je team staat zijn grijs (max 1 per club).
      Je keuze zit daarna vast; de rest van het team wordt opnieuw geoptimaliseerd.</p>
      <input type="search" id="k-zoek" placeholder="Zoek op naam of club" autocomplete="off">
      <div id="k-lijst" class="kiezer"></div>`, "wijd");
    const inp = $("#k-zoek");
    inp.addEventListener("input", tekenKiezer);
    tekenKiezer();
    if (window.matchMedia("(pointer: fine)").matches) inp.focus();
  }

  function tekenKiezer() {
    const r = staat.team.regels.find(x => x.sleutel === kiezerPlek);
    const q = ($("#k-zoek").value || "").toLowerCase();
    const andereClubs = new Set(staat.team.regels.filter(x => x.sleutel !== kiezerPlek && x.speler).map(x => x.speler.club));
    const h = horizon();
    const prijsNu = staat.team.prijs - (r.speler ? r.speler.prijs : 0);
    const lijst = D.spelers.filter(s => s.pos === r.pos)
      .filter(s => !q || s.naam.toLowerCase().includes(q) || s.club.toLowerCase().includes(q))
      .map(s => ({ s, v: M.verwachting(s, h) }))
      .sort((a, b) => b.v.totaal - a.v.totaal)
      .slice(0, 80);
    $("#k-lijst").innerHTML = lijst.map(({ s, v }) => {
      const bezet = andereClubs.has(s.club);
      const teDuur = staat.budget && prijsNu + s.prijs > D.spelregels.budget + 1e-9;
      const huidig = r.speler && r.speler.id === s.id;
      return `<button type="button" class="kies${bezet ? " bezet" : ""}${huidig ? " huidig" : ""}" ${bezet ? "disabled" : `data-kies="${s.id}"`}>
        ${shirt(s.club)}
        <span class="k-naam"><b>${esc(s.naam)}</b><small>${esc(s.club)}${bezet ? " · club al in team" : ""}${teDuur ? " · past niet in budget" : ""}</small></span>
        <span class="k-prijs">${nl2(s.prijs)}</span>
        <span class="k-rating">${v.rating}</span>
        <span class="bol ${M.status(s, h).kleur} stil"></span>
      </button>`;
    }).join("") || `<p class="leeg">Niemand gevonden.</p>`;
  }

  function kiesSpeler(id) {
    const f = actieveFormatie();
    const vast = staat.vast[f] = staat.vast[f] || {};
    vast[kiezerPlek] = id;
    // Als dezelfde speler elders vastzat, daar loshalen
    Object.keys(vast).forEach(k => { if (k !== kiezerPlek && vast[k] === id) delete vast[k]; });
    if (staat.formatie === "beste") { staat.formatie = f; localStorage.setItem("formatie", f); }
    bewaarVast();
    sluitModal();
    tekenOpstelling();
  }

  /* ---------------- Tab 3: spelers ---------------- */
  function tekenSpelers() {
    const h = horizon();
    const q = $("#s-zoek").value.trim().toLowerCase();
    const pos = $("#s-pos").value;
    const club = $("#s-club").value;
    const fit = $("#s-fit").checked;
    let lijst = D.spelers
      .filter(s => !pos || s.pos === pos)
      .filter(s => !club || s.club === club)
      .filter(s => !q || s.naam.toLowerCase().includes(q) || s.club.toLowerCase().includes(q))
      .filter(s => !fit || !["u", "n"].includes(s.status))
      .map(s => ({ s, v: M.verwachting(s, h) }));
    const { veld, op } = staat.sorteer;
    const waarde = x => veld === "rating" ? x.v.rating : veld === "ep" ? x.v.totaal : veld === "naam" ? x.s.naam : x.s[veld];
    lijst.sort((a, b) => {
      const va = waarde(a), vb = waarde(b);
      const c = typeof va === "string" ? va.localeCompare(vb, "nl") : va - vb;
      return (op ? c : -c) || b.v.rating - a.v.rating;
    });
    const totaal = lijst.length;
    lijst = lijst.slice(0, staat.zichtbaar);
    $("#s-tabel tbody").innerHTML = lijst.map(({ s, v }, i) => `
      <tr data-speler="${s.id}">
        <td class="nr">${i + 1}</td>
        <td class="links speler-cel">${shirt(s.club)}<span><b>${esc(s.naam)}</b><small>${esc(s.club)} · ${s.pos}</small></span></td>
        <td>${nl2(s.prijs)}${s.prijsBron === "geschat" ? "<sup title='geschat'>*</sup>" : ""}</td>
        <td class="rating">${v.rating}</td>
        <td>${nl1(v.totaal)}</td>
        <td class="breed">${s.pts}</td>
        <td class="breed">${s.min}</td>
        <td class="breed">${s.g}</td>
        <td class="breed">${s.a}</td>
        <td class="breed">${s.geel}</td>
        <td>${bolletje(s)}</td>
      </tr>`).join("");
    $("#s-meer").innerHTML = (totaal > lijst.length ? `<button type="button" class="knop" data-meer="1">Toon meer (${totaal - lijst.length} over)</button>` : "") +
      `<p class="uitleg-klein">${totaal} spelers. Prijs in € mln, * = geschatte prijs. Tik op een speler voor de opbouw van de rating.</p>`;
  }

  /* ---------------- Tab 4: uitleg ---------------- */
  function toetsTekst() {
    const t = D.modelToets || [];
    if (!t.length) return "";
    const model = t[0];
    const elo = t.find(x => /elo/i.test(x.model));
    const thuis = t.find(x => /altijd/i.test(x.model));
    return `<h3>Hoe goed is het uitslagenmodel?</h3>
      <p>Elke gespeelde wedstrijd van dit seizoen (${model.wedstrijden} tot nu toe) is achteraf voorspeld met alleen de data van vóór die ronde, alsof het model toen al bestond.
      In <b>${pct(model.toto)}</b> van de wedstrijden had het de toto goed: winst thuis, gelijk of winst uit. Het gaat dus niet om de exacte uitslag; die raak je veel minder vaak (${pct(model.exact)}).</p>
      <div class="tabel-wrap"><table class="opbouw toets">
        <thead><tr><th class="links">Model</th><th>Toto goed</th><th>Exacte uitslag</th></tr></thead>
        <tbody>${t.map(x => `<tr><td class="links">${esc(x.model)}</td><td>${pct(x.toto)}</td><td>${pct(x.exact)}</td></tr>`).join("")}</tbody>
      </table></div>
      <p>Ter vergelijking haalt ${elo ? `een Elo-model ${pct(elo.toto)}` : "een Elo-model minder"}${thuis ? ` en blind gokken op de meest voorkomende uitkomst ${pct(thuis.toto)}` : ""}.
      Rond de 50 tot 55% is in voetbal een goede score, want toeval speelt een grote rol. De cijfers worden bij elke data-update opnieuw berekend.</p>`;
  }

  function tekenUitleg() {
    const P = D.spelregels.punten;
    const rij = (naam, k) => `<tr><td class="links">${naam}</td>${["K", "V", "M", "A"].map(p => `<td>${P[k][p]}</td>`).join("")}</tr>`;
    const modelTekst = D.model === "poisson"
      ? `<p><b>Nu actief: het vervangende model.</b> Het echte uitslagenmodel (met simulaties) wordt nog gebouwd. Zodra het bestand <code>data/voorspellingen.csv</code> er is, gebruikt de app automatisch dat model.</p>`
      : `<p><b>Nu actief: het uitslagenmodel</b> uit <code>data/voorspellingen.csv</code>.</p>`;
    $("#tab-uitleg").innerHTML = `
      <h2>Wat doet deze app?</h2>
      <p>De app voorspelt Eredivisie-wedstrijden, rekent per speler uit hoeveel punten hij naar verwachting scoort volgens de spelregels van <b>Coach van het Jaar</b> (klassiek) en stelt daarmee de beste CVHJ-opstelling samen.
      De data komt uit de officiële Eredivisie Fantasy-gegevens (via TopMarx/eredivisie) en wordt twee keer per dag automatisch ververst.</p>

      <h3>1. Wedstrijdvoorspellingen</h3>
      ${D.model === "poisson" ? `<div class="melding">Het uitslagenmodel ontbreekt in deze data. De app gebruikt nu een eenvoudig vervangend model: aanval- en verdedigingssterkte uit de uitslagen van dit seizoen.</div>` : ""}
      <p>Elk team krijgt een <b>aanvalssterkte</b> (hoeveel het scoort vergeleken met een gemiddeld Eredivisie-team; 1,30 = 30% meer goals) en een <b>verdedigingssterkte</b> (hoeveel het tegen krijgt; lager is beter).
      Die worden geschat uit alle uitslagen van dit en vorig seizoen, waarbij recente wedstrijden zwaarder tellen: een wedstrijd van 90 dagen geleden telt half. Elk team begint met een paar "denkbeeldige" wedstrijden op zijn startwaarde, zodat één grote uitslag niet alles bepaalt. Promovendi starten op het niveau van de laagst geëindigde clubs van vorig seizoen. Ook het thuisvoordeel wordt geschat.</p>
      <p>Verwachte goals thuisploeg = gemiddelde × thuisvoordeel × aanval thuis × verdediging uit (en andersom voor de uitploeg). Daarna geeft een Poisson-verdeling (met de Dixon-Coles-correctie, die 0-0 en 1-1 iets vaker maakt) de kans op elke uitslag. Opgeteld geven die de kansen op winst, gelijk en verlies, en op een clean sheet.</p>
      <p>De getoonde voorspelling is de uitslag met de grootste kans. Dat is vaak 1-1 of 2-1, ook als een team duidelijk favoriet is, omdat geen enkele uitslag echt waarschijnlijk is (meestal 8 tot 15%). Kijk daarom vooral naar de kansbalk.</p>
      <p>Voor gespeelde wedstrijden zie je de voorspelling zoals die <b>vóór die ronde</b> was, zonder de uitslag zelf te kennen. Zo zie je eerlijk hoe goed het model is. "Toto goed" betekent winst/gelijk/verlies juist voorspeld.</p>
      ${toetsTekst()}
      <p>Het <b>Elo</b>-getal bij de clubs is een tweede, eenvoudige teamrating (1500 = gemiddeld): na elke wedstrijd krijgt de winnaar punten van de verliezer, meer als de winst onverwacht was. Het is makkelijk te lezen, maar de voorspellingen zelf komen uit het model hierboven, omdat dat in de terugtoets beter scoorde.</p>

      <h3>2. Verwachte CVHJ-punten per speler</h3>
      <p>Voor elke komende wedstrijd van zijn club wordt per speler berekend:</p>
      <ul>
        <li><b>Minuten en speelkans</b>: zijn gemiddelde minuten van de laatste rondes, maal de kans om te spelen (blessures en schorsingen uit de bron, en hoe vaak hij de laatste rondes speelde).</li>
        <li><b>Winst/gelijk</b>: kans op winst × 3 + kans op gelijk × 1, uit de wedstrijdvoorspelling, als hij speelt.</li>
        <li><b>Goals en assists</b>: eigen verwachte goals (xG90) en assists (xA90) per 90 minuten × minuten × punten voor zijn positie × de <b>tegenstanderfactor</b>: hoeveel goals zijn team in deze wedstrijd naar verwachting maakt, gedeeld door wat het tegen een gemiddelde tegenstander maakt. Thuis tegen de zwakste verdediging is dat bijvoorbeeld 1,4: 40% meer goals en assists dan normaal.</li>
        <li><b>Clean sheet</b> (keepers en verdedigers): kans dat de tegenstander niet scoort terwijl hij op het veld staat.</li>
        <li><b>Reddingen</b> (keepers): reddingen per 90 minuten, meer tegen een sterke aanval; 1 punt per 5.</li>
        <li><b>Kaarten</b>: eigen gele en rode kaarten per 90 minuten (naar het gemiddelde getrokken) × −3 en −8.</li>
      </ul>
      <p>Penalty's (+4, −2, gestopt +4) zitten er niet apart in: de bron maakt geen onderscheid tussen een goal uit een penalty en een gewone goal.</p>

      <h3>3. Verwachte goals (xG90 en xA90)</h3>
      <p>Echte xG gebruikt schotgegevens die niet gratis zijn. Deze app gebruikt een eigen, eenvoudigere versie: het geschatte onderliggende tempo van goals en assists per 90 minuten.</p>
      <ul>
        <li>Recente wedstrijden wegen zwaarder: een wedstrijd van 10 rondes geleden telt half.</li>
        <li>Vorige seizoenen tellen mee (vorig seizoen volledig, twee terug half, drie terug een kwart), gecorrigeerd voor de sterkte van de competitie.</li>
        <li>Iedereen wordt naar het gemiddelde van zijn positie getrokken (1500 minuten voor goals, 2500 voor assists). Eén goal in een invalbeurt maakt van een verdediger dus geen spits.</li>
      </ul>
      <p>Hetzelfde idee (terugtrekken naar het positiegemiddelde) geldt voor kaarten en reddingen, met 900 minuten.</p>

      <h3>4. Rating (onze "ELO" voor spelers)</h3>
      <p>Echte ELO is gemaakt voor teams die tegen elkaar spelen, niet voor spelers. Daarom gebruikt de app een eigen <b>rating</b>: de verwachte CVHJ-punten per speelronde × 100 over de gekozen horizon. Rating 450 betekent dus 4,5 verwachte punten per ronde.</p>
      <p>Omdat de rating op CVHJ-punten draait, komen de spelregels er vanzelf in: een keeper scoort zelden en krijgt daarom meestal een lagere rating dan een goede spits, terwijl een verdediger van een sterke club veel clean sheets pakt. Tik op een speler om de opbouw per wedstrijd te zien.</p>
      <p>De <b>horizon</b> kies je zelf: alleen de volgende ronde, de rest van de periode, of 3 of 5 rondes vooruit. Zo zie je ook het programma van de tegenstanders.</p>

      <h3>5. De beste opstelling</h3>
      <p>Je kiest 15 spelers: 11 basisspelers in een formatie en 1 reserve per linie, met maximaal 1 speler per club. Een reserve die niet invalt telt voor de helft, dus de app rekent reserves voor 50% mee.</p>
      <p>Door de regel "1 per club" kun je niet zomaar de 15 hoogste ratings pakken. De app lost het daarom op als een <b>toewijzingsprobleem</b>: elke club mag op hoogstens één plek, en de app zoekt met de Hongaarse methode de verdeling met de meeste verwachte punten. Met het vinkje <b>max €32 mln</b> krijgt elke miljoen een strafprijs die stapsgewijs omhoog gaat tot de selectie binnen budget valt; daarna probeert de app nog losse wissels die binnen het budget passen.</p>
      <p>De keuzelijst toont de verwachte punten per formatie, en "Beste formatie" kiest automatisch de hoogste. Met <b>Opstelling bewerken</b> tik je op een speler om hem te vervangen. Spelers die je zelf kiest zitten vast (🔒), de rest wordt eromheen opnieuw geoptimaliseerd. Je keuzes blijven bewaard op dit apparaat.</p>
      <p>De <b>teamrating</b> is de som van de ratings van de basisspelers plus de helft van die van de reserves, dus 100 × de verwachte teampunten per ronde.</p>

      <h3>6. Statusbolletjes</h3>
      <p><span class="bol rood stil"></span> <b>Rood</b>: geblesseerd, geschorst, vertrokken, kans om te spelen 25% of minder, of geen minuut gespeeld in de laatste rondes.<br>
      <span class="bol geel stil"></span> <b>Geel</b>: twijfelachtig, kans om te spelen 50-75%, speelde maar de helft of minder van de laatste rondes, meestal invaller, al ${C.PARAM.geelWaarschuwing} of meer gele kaarten (schorsingsgevaar), veel kaarten per 90 minuten, weinig data, of een zwaar programma (gemiddeld minder dan 30% winkans).<br>
      <span class="bol groen stil"></span> <b>Groen</b>: geen van die punten. Een gunstig programma of goede vorm staat er als pluspunt bij.</p>
      <p>Tik op een bolletje om de redenen te zien.</p>

      <h3>7. Prijzen en posities</h3>
      <p>CVHJ-prijzen staan niet in de bron. Ingevoerde prijzen komen uit <code>data/prijzen.csv</code>; voor de rest schat de app een prijs uit de Eredivisie Fantasy-startprijs (0,14 + 0,29 × startprijs, afgerond op €0,25 mln). Die schatting kan €0,50 mln afwijken. CVHJ-posities die afwijken van de bron zet je in <code>data/posities.csv</code>.</p>

      <h3>Puntentabel CVHJ</h3>
      <div class="tabel-wrap"><table class="opbouw">
        <thead><tr><th class="links"></th><th>K</th><th>V</th><th>M</th><th>A</th></tr></thead>
        <tbody>${rij("Winst", "winst")}${rij("Gelijk", "gelijk")}${rij("Goal", "goal")}${rij("Assist", "assist")}${rij("Clean sheet", "clean_sheet")}${rij("Per 5 reddingen", "per_5_reddingen")}${rij("Geel", "geel")}${rij("Rood", "rood")}</tbody>
      </table></div>
      <p class="uitleg-klein">Data bijgewerkt: ${datum(D.bijgewerkt, { dateStyle: "long", timeStyle: "short" })}. Shirtjes zijn eenvoudige tekeningen in clubkleuren, geen officiële logo's.</p>`;
  }

  start();
})();
