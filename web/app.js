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
    wWeergave: localStorage.getItem("w-weergave") || "lijst",
    psRondes: localStorage.getItem("ps-rondes") || "",
    psMaat: localStorage.getItem("ps-maat") || "win",
    tWeergave: localStorage.getItem("t-weergave") || "mijn",
    mijn: leesJson("mijnTeam", null),       // { formatie, ids: [...] }
    teamRonde: null,
    planTot: localStorage.getItem("plan-tot") || "",
    planVooruit: Number(localStorage.getItem("plan-vooruit") || 3),
    planMethode: localStorage.getItem("plan-methode") || "route", // route = hele periode samen
    tbRonde: null,
    vergelijk: [],
    bankKeuze: leesJson("mijn-bank", {}),   // per ronde per linie de speler die jij op de bank zet
    planKeuzes: leesJson("plan-keuzes", {}), // per ronde je eigen transfers in de planner
  };
  const bewaarBank = () => localStorage.setItem("mijn-bank", JSON.stringify(staat.bankKeuze));
  const bewaarKeuzes = () => localStorage.setItem("plan-keuzes", JSON.stringify(staat.planKeuzes));
  function leesJson(sleutel, standaard) {
    try { const x = JSON.parse(localStorage.getItem(sleutel)); return x == null ? standaard : x; } catch (e) { return standaard; }
  }

  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // Alleen gewone webadressen als link; nooit javascript: of data:
  const veiligeLink = u => /^https:\/\/[^\s"'<>]+$/i.test(String(u || ""));
  const nl1 = x => (Math.round(x * 10) / 10).toLocaleString("nl-NL", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const nl2 = x => x.toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const geld = x => "€" + nl2(x) + " mln";
  const pct = x => Math.round(x * 100) + "%";
  const horizon = () => H.find(h => h.id === staat.horizon) || H[0];
  const afk = club => M.clubAfk[club] || "ONB";
  // Zoeken zonder accenten en hoofdletters: "cha" vindt Chávez, "odegaard" vindt Ødegaard.
  const EXTRA_TEKENS = { "ø": "o", "æ": "ae", "œ": "oe", "ß": "ss", "đ": "d", "ð": "d", "ł": "l", "ı": "i", "þ": "th" };
  const zoekVorm = t => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[øæœßđðłıþ]/g, c => EXTRA_TEKENS[c]);
  const zoekPast = (sp, q) => !q || zoekVorm(sp.naam).includes(q) || zoekVorm(sp.kort).includes(q) || zoekVorm(sp.club).includes(q);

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

  // Waarschuwing als de bron al meer dan 2 dagen niet is bijgewerkt (of de
  // laatste run onvolledig was). De bron draait normaal elke nacht.
  function toonBronMelding() {
    const b = D.bron, el = $("#bron-melding");
    if (!b || !b.laatste_run || !el) return;
    const uur = (Date.now() - new Date(b.laatste_run).getTime()) / 3600000;
    const meld = [];
    if (uur > 48) meld.push(`<b>Let op:</b> de databron is sinds ${esc(datum(b.laatste_run, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }))} niet meer bijgewerkt. Uitslagen, blessures en verwachte punten kunnen achterlopen.`);
    if (b.compleet === false || b.mislukt > 0) meld.push("De laatste ophaalrun van de bron was niet compleet: sommige spelers of wedstrijden kunnen ontbreken of verouderd zijn.");
    el.innerHTML = meld.join("<br>");
    el.hidden = !meld.length;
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
    // Tijdstip van de data zelf (laatste run van de bron), niet van het bouwen van de app.
    const kort = { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" };
    const bronTijd = D.bron && D.bron.laatste_run;
    $("#bijgewerkt").textContent = (bronTijd ? "Data van " + datum(bronTijd, kort) : "Bijgewerkt " + datum(D.bijgewerkt, kort)) +
      ` · volgende: speelronde ${M.startRonde}`;
    $("#bijgewerkt").title = "App bijgewerkt " + datum(D.bijgewerkt, kort);
    toonBronMelding();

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
        tekenOpstelling(); tekenSpelers(); tekenMijn();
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

    $("#s-verrassing-label").hidden = !D.cvhjLijst;
    ["#s-zoek", "#s-pos", "#s-club", "#s-fit", "#s-verrassing"].forEach(id => $(id).addEventListener("input", () => { staat.zichtbaar = 100; tekenSpelers(); }));
    $$("#s-tabel th[data-sort]").forEach(th => th.addEventListener("click", () => {
      const v = th.dataset.sort;
      if (staat.sorteer.veld === v) staat.sorteer.op = !staat.sorteer.op;
      else staat.sorteer = { veld: v, op: v === "naam" || v === "prijs" };
      $$("#s-tabel th").forEach(t => t.classList.toggle("actief", t === th));
      tekenSpelers();
    }));

    // Wedstrijden: lijst of programmaschema
    vulSchemaKeuzes();
    $("#ps-rondes").addEventListener("change", e => { staat.psRondes = e.target.value; localStorage.setItem("ps-rondes", staat.psRondes); tekenSchema(); });
    $("#ps-maat").value = staat.psMaat;
    $("#ps-maat").addEventListener("change", e => { staat.psMaat = e.target.value; localStorage.setItem("ps-maat", staat.psMaat); tekenSchema(); });
    $("#s-tabel tbody").addEventListener("change", e => {
      const t = e.target.closest("[data-vergelijk]");
      if (t) wisselVergelijk(t.dataset.vergelijk, t.checked);
    });
    staat.teamRonde = M.startRonde;

    // Klikken: status, spelerdetail, modal sluiten
    document.addEventListener("click", klik);
    document.addEventListener("keydown", e => { if (e.key === "Escape") sluitModal(); });
    window.addEventListener("hashchange", toonTab);

    tekenWedstrijden();
    tekenSchema();
    zetWeergaveW(staat.wWeergave);
    tekenOpstelling();
    zetWeergaveT(staat.tWeergave);
    tekenSpelers();
    tekenUitleg();
    toonTab();
  }

  function toonTab() {
    let tab = (location.hash || "#wedstrijden").slice(1);
    if (tab.startsWith("team=")) {
      // Deellink: team uit de link laden (na bevestiging)
      const code = tab;
      history.replaceState(null, "", "#team");
      tab = "team";
      setTimeout(() => vraagTeamLaden(code), 0);
    }
    if (tab === "opstelling") tab = "team"; // oude link
    // getElementById i.p.v. querySelector: een vreemde link (#a[b) mag de app niet laten vastlopen
    const bestaat = /^[a-z]+$/.test(tab) && document.getElementById("tab-" + tab) ? tab : "wedstrijden";
    $$(".tab").forEach(t => (t.hidden = t.id !== "tab-" + bestaat));
    $$("#tabs a").forEach(a => a.classList.toggle("actief", a.dataset.tab === bestaat));
    window.scrollTo(0, 0);
  }

  function klik(e) {
    const t = e.target.closest("[data-status],[data-speler],[data-sluit],[data-kies],[data-plek],[data-slot],[data-meer],[data-actie],[data-weergave],[data-tweergave],[data-vergelijk]");
    if (!t) return;
    if (t.dataset.vergelijk) { e.stopPropagation(); return; } // vinkje: afgehandeld via "change"
    if (t.dataset.sluit !== undefined) return sluitModal();
    if (t.dataset.weergave) return zetWeergaveW(t.dataset.weergave);
    if (t.dataset.tweergave) return zetWeergaveT(t.dataset.tweergave);
    if (t.dataset.actie) { e.stopPropagation(); return ACTIES[t.dataset.actie] && ACTIES[t.dataset.actie](t.dataset.id, t); }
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
      ${esc(sp.naam.split(" ").slice(-1)[0])} verzamelt naar verwachting <b>${nl1(v.totaal)} punten</b> in ${h.rondes.length} ronde${h.rondes.length > 1 ? "s" : ""},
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
        ${vorigTekst(sp)}
        ${P.clean_sheet[sp.pos] ? `<li><b>Clean sheet</b>: kans dat zijn ploeg de hele wedstrijd geen goal tegen krijgt (als hij speelt) × ${P.clean_sheet[sp.pos]} punten.</li>` : ""}
        ${sp.pos === "K" ? `<li><b>Reddingen</b> ${nl1(sp.red90)} per 90 min → 1 punt per 5 reddingen.</li>` : ""}
        <li><b>Kaarten</b>: ${nl2(sp.geel90)} geel en ${nl2(sp.rood90)} rood per 90 min (seizoen ${sp.geel}× geel, ${sp.rood}× rood) × −3 / −8.</li>
        <li>Goals en assists worden aangepast aan de tegenstander: tegen een zwakke verdediging verwacht het model meer.</li>
      </ul>

      ${spreidingHtml(sp, h)}

      <h3>Seizoen tot nu toe</h3>
      <div class="kaartjes">
        <div><b>${sp.pts}</b><small>CVHJ-punten (eigen telling)</small></div>
        ${sp.ptsCvhj !== undefined ? `<div><b>${sp.ptsCvhj}</b><small>officieel CVHJ</small></div>` : ""}
        ${sp.pctCoaches !== undefined ? `<div><b>${nl1(sp.pctCoaches)}%</b><small>van de coaches heeft hem</small></div>` : ""}
        <div><b>${sp.wedstr}</b><small>wedstrijden</small></div>
        <div><b>${sp.min}</b><small>minuten</small></div>
        <div><b>${sp.g}</b><small>goals</small></div>
        <div><b>${sp.a}</b><small>assists</small></div>
        <div><b>${sp.geel}/${sp.rood}</b><small>geel/rood</small></div>
        ${sp.pos === "K" ? `<div><b>${sp.red}</b><small>reddingen</small></div>` : ""}
      </div>
      ${carriereHtml(sp)}
      ${sp.vorm.length ? `<h3>Vorm (CVHJ-punten per ronde)</h3><div class="vorm">${sp.vorm.map(([r, p]) =>
        `<div><span style="height:${Math.max(4, Math.min(60, p * 2.5 + 4))}px" class="${p < 0 ? "neg" : ""}"></span><b>${p}</b><small>r${r}</small></div>`).join("")}</div>` : ""}

      <h3>Status: <span class="bol ${st.kleur} stil"></span></h3>
      <ul class="redenen">${st.redenen.map(r => `<li><span class="bol ${r.niveau} stil klein"></span>${esc(r.tekst)}</li>`).join("")}</ul>`);
  }

  /* Spreiding: hoe zeker of riskant zijn de punten van een speler? */
  function spreidingHtml(sp, h) {
    // Alles over de gekozen horizon; daarnaast los de eerstvolgende ronde.
    const rondes = h.rondes, r0 = rondes[0];
    const hor = M.spreiding(sp, rondes, 4000);
    if (!hor.wedstrijden || hor.gem < 0.3) return "";
    const meer = rondes.length > 1;
    const een = meer ? M.spreiding(sp, [r0], 4000) : hor;
    const lab = C.risicoLabel(hor);
    const naamR = meer ? `rondes ${r0}-${rondes[rondes.length - 1]}` : `ronde ${r0}`;
    // Staafjes: kans op elk aantal punten over de horizon (uitschieters samengevoegd).
    const keys = Object.keys(hor.histo).map(Number).sort((x, y) => x - y);
    let cum = 0, lo = keys[0], hi = keys[keys.length - 1];
    keys.forEach(k => { const v = cum; cum += hor.histo[k]; if (v < 0.01 * hor.n) lo = k; if (v < 0.99 * hor.n) hi = k; });
    lo = Math.min(lo, 0);
    const breedte = Math.max(1, Math.ceil((hi - lo + 1) / 30));
    lo = Math.floor(lo / breedte) * breedte;
    const vak = [];
    for (let k = lo; k <= hi; k += breedte) vak.push({ k, n: 0 });
    keys.forEach(k => { const i = Math.max(0, Math.min(vak.length - 1, Math.floor((k - lo) / breedte))); vak[i].n += hor.histo[k]; });
    const max = Math.max(...vak.map(v => v.n));
    const stap = breedte * Math.max(1, Math.round(5 / breedte));
    const staven = vak.map((v, i) => {
      const tot = v.k + breedte - 1;
      const naam = i === 0 ? `${tot} of minder` : i === vak.length - 1 ? `${v.k} of meer` : breedte > 1 ? `${v.k} t/m ${tot}` : `${v.k}`;
      return `<div title="${naam} punten: ${pct(v.n / hor.n)}"><span style="height:${Math.round(56 * v.n / max)}px" class="${v.k < 0 ? "neg" : ""}"></span>${v.k % stap === 0 ? `<small>${v.k}</small>` : "<small>&nbsp;</small>"}</div>`;
    }).join("");
    let uitschieter = hor.kans10, uitNaam = "kans op 10 of meer";
    if (meer) {
      const grens = 2 * hor.gem;
      uitschieter = keys.filter(k => k >= grens).reduce((t, k) => t + hor.histo[k], 0) / hor.n;
      uitNaam = `kans op ${Math.round(grens)} of meer (2× gemiddeld)`;
    }
    return `<h3>Spreiding ${esc(naamR)}${lab ? ` <span class="risico ${lab.id}">${lab.naam}</span>` : ""}</h3>
      <p class="uitleg-klein">${meer ? `De ${rondes.length} rondes van je horizon (${hor.wedstrijden} wedstrijden) zijn` : `Ronde ${r0}${hor.wedstrijden > 1 ? " (twee wedstrijden)" : ""} is`} ${hor.n.toLocaleString("nl-NL")} keer nagespeeld: per wedstrijd een uitslag, of hij speelt, en zijn goals en assists als deel van de goals van zijn ploeg.${meer ? ` De getallen zijn het totaal over ${esc(naamR)}.` : ""}</p>
      <div class="kaartjes">
        <div><b>${nl1(hor.gem)}</b><small>gemiddeld ${esc(korteHorizon(h))}</small></div>
        <div><b>${Math.round(hor.p10)}–${Math.round(hor.p90)}</b><small>8 van de 10 keer</small></div>
        <div><b>${pct(hor.kansNul)}</b><small>kans op 0 of minder</small></div>
        <div><b>${pct(uitschieter)}</b><small>${uitNaam}</small></div>
        ${meer ? `<div><b>${Math.round(een.p10)}–${Math.round(een.p90)}</b><small>alleen r${r0} (gem. ${nl1(een.gem)})</small></div>` : ""}
      </div>
      <div class="spreiding">${staven}</div>
      <p class="uitleg-klein">Staafjes: hoe vaak elk aantal punten voorkomt over ${esc(naamR)}. Zeker = punten liggen dicht bij het gemiddelde (vaste basisspeler, punten uit winst en clean sheets). Riskant = vaak weinig, soms een uitschieter (goals, of onzeker of hij speelt). De horizon kies je bovenaan de spelerslijst.</p>`;
  }

  /* ---------------- Carrière (Transfermarkt-dump) ---------------- */
  function leeftijd(geb) {
    if (!geb) return null;
    const d = new Date(geb), nu = new Date();
    let j = nu.getFullYear() - d.getFullYear();
    if (nu < new Date(nu.getFullYear(), d.getMonth(), d.getDate())) j--;
    return j;
  }
  function miljoen(eur) {
    if (!eur) return "-";
    return eur >= 1e6 ? "€" + nl1(eur / 1e6) + " mln" : "€" + Math.round(eur / 1e3) + "k";
  }
  /* Invloed van vorige seizoenen op de verwachte goals en assists van een speler:
     aandeel in het goalcijfer en het verschil in aanvalspunten per 90 minuten
     ten opzichte van alleen dit seizoen. */
  function vorigInvloed(sp) {
    if (sp.xg90k === undefined) return null;
    const P = D.spelregels.punten;
    const verschil = (sp.xg90 - sp.xg90k) * P.goal[sp.pos] + (sp.xa90 - sp.xa90k) * P.assist[sp.pos] * (D.assistFactor || 1);
    return { aandeel: sp.aVorig || 0, nu: sp.aNu || 0, verschil };
  }
  function vorigTekst(sp) {
    const v = vorigInvloed(sp);
    if (!v) return "";
    const gem = Math.max(0, 1 - v.aandeel - v.nu);
    if (v.aandeel < 0.005) {
      return `<li><b>Vorige seizoenen</b> tellen niet mee (geen carrièredata gevonden). Het goalcijfer steunt voor ${pct(v.nu)} op dit seizoen en voor ${pct(gem)} op het gemiddelde van zijn positie.</li>`;
    }
    const richting = Math.abs(v.verschil) < 0.05 ? "maakt dat bijna niets uit"
      : `is dat <b>${v.verschil > 0 ? "+" : "−"}${nl2(Math.abs(v.verschil))}</b> punten per 90 minuten (zonder: xG ${nl2(sp.xg90k)}, xA ${nl2(sp.xa90k)} per 90)`;
    return `<li><b>Vorige seizoenen</b>: het goalcijfer steunt voor <b>${pct(v.aandeel)}</b> op vorige seizoenen, ${pct(v.nu)} op dit seizoen en ${pct(gem)} op het gemiddelde van zijn positie. Ten opzichte van alleen dit seizoen ${richting}. Hoe meer hij dit seizoen speelt, hoe minder vorige seizoenen meetellen.</li>`;
  }
  // Gewicht waarmee een seizoen meetelt in de verwachte goals en assists
  // (zonder de afname per speler; die staat in sp.carF).
  function carriereGewicht(seizoen, comp) {
    const ci = D.carriere;
    if (!ci || comp.type !== "L") return null;
    const idx = parseInt(ci.huidigSeizoen, 10) - parseInt(seizoen, 10) - 1;
    if (idx < 0 || idx >= ci.gewichten.length) return null;
    return ci.gewichten[idx];
  }
  // Datum van de marktwaarde: van de speler zelf, anders de nieuwste in de dump.
  const korteDatum = d => { const x = new Date(d); return isNaN(x) ? d : x.toLocaleDateString("nl-NL", { day: "numeric", month: "short", year: "numeric" }); };
  function mwPeil(tm) {
    const d = (tm && tm.mwDatum) || (D.carriere && D.carriere.peildatum);
    return d ? korteDatum(d) : null;
  }
  function carriereRijen(sp) {
    const ci = D.carriere;
    if (!ci) return [];
    return (sp.car || []).map(([seizoen, c, club, w, min, g, a, geel, rood]) =>
      ({ seizoen, comp: ci.competities[c], club: ci.clubs[club], w, min, g, a, geel, rood }));
  }
  const kortSeizoen = x => x.replace(/^20(\d\d)\/20(\d\d)$/, "$1/$2");
  function carriereHtml(sp) {
    const ci = D.carriere;
    if (!ci) return "";
    const rijen = carriereRijen(sp);
    const tm = sp.tm;
    const kop = `<h3>Carrière</h3>`;
    if (!rijen.length && !tm) {
      return kop + `<p class="uitleg-klein">Geen carrièredata gevonden. De gratis Transfermarkt-dataset mist de Eerste Divisie en kleinere competities, en de koppeling op naam lukt niet altijd. Een koppeling zet je in <code>data/carriere/koppeling_handmatig.csv</code>.</p>`;
    }
    const comp = rijen.filter(r => r.comp.type === "L");
    const tot = comp.reduce((t, r) => ({ w: t.w + r.w, min: t.min + r.min, g: t.g + r.g, a: t.a + r.a }), { w: 0, min: 0, g: 0, a: 0 });
    const jr = tm && leeftijd(tm.geb);
    const kaartjes = `<div class="kaartjes">
      ${jr ? `<div><b>${jr}</b><small>jaar</small></div>` : ""}
      ${tm && tm.mw ? `<div><b>${miljoen(tm.mw)}</b><small>marktwaarde${tm.mwMax && tm.mwMax > tm.mw ? ` (top ${miljoen(tm.mwMax)})` : ""}${mwPeil(tm) ? `<br>peildatum ${mwPeil(tm)}` : ""}</small></div>` : ""}
      <div><b>${tot.w}</b><small>competitieduels t/m ${kortSeizoen(rijen[0] ? rijen[0].seizoen : "-")}</small></div>
      <div><b>${tot.g} / ${tot.a}</b><small>goals / assists in competitie</small></div>
      <div><b>${tot.min ? nl2((tot.g + tot.a) / tot.min * 90) : "-"}</b><small>G+A per 90</small></div>
    </div>`;
    const ditSeizoen = `<tr class="nu"><td class="links">${esc(kortSeizoen(ci.huidigSeizoen))}</td><td class="links">${esc(sp.club)}</td><td class="links">Eredivisie</td>
      <td>${sp.wedstr}</td><td>${sp.min}</td><td>${sp.g}</td><td>${sp.a}</td><td>${sp.min ? nl2((sp.g + sp.a) / sp.min * 90) : "-"}</td><td>volledig</td></tr>`;
    const regel = (r, i) => {
      const w0 = carriereGewicht(r.seizoen, r.comp);
      const w = w0 && sp.carF !== undefined ? w0 * sp.carF : w0;
      const telt = w ? `${pct(w)}${r.comp.factor !== 1 ? ` × ${nl2(r.comp.factor)}` : ""}` : "";
      return `<tr class="${r.comp.type === "L" ? "" : "beker"}${i >= 8 ? " meer-car" : ""}"${i >= 8 ? " hidden" : ""}>
        <td class="links">${esc(kortSeizoen(r.seizoen))}</td><td class="links">${esc(r.club)}</td><td class="links" title="${esc(r.comp.land || "")}">${esc(r.comp.naam)}</td>
        <td>${r.w}</td><td>${r.min}</td><td>${r.g}</td><td>${r.a}</td><td>${r.min ? nl2((r.g + r.a) / r.min * 90) : "-"}</td><td>${telt}</td></tr>`;
    };
    return kop + kaartjes + (rijen.length ? `
      <div class="tabel-wrap"><table class="opbouw carriere">
        <thead><tr><th class="links">Seizoen</th><th class="links">Club</th><th class="links">Competitie</th><th>W</th><th>Min</th><th>G</th><th>A</th><th>G+A/90</th><th title="Hoe zwaar dit seizoen meetelt in de verwachte goals en assists">Telt mee</th></tr></thead>
        <tbody>${ditSeizoen}${rijen.map(regel).join("")}</tbody>
      </table></div>
      ${rijen.length > 8 ? `<button type="button" class="knop licht klein" data-actie="carriere-meer">Toon hele carrière (${rijen.length} regels)</button>` : ""}` : "") +
      `<p class="uitleg-klein">Bron: gratis Transfermarkt-dataset (tot en met 2025/26), dit seizoen uit de Eredivisie-data. "Telt mee" is het gewicht in de verwachte goals en assists:
      competitieseizoenen van de laatste ${ci.gewichten.length} jaar tellen mee (${ci.gewichten.map(pct).join(", ")}), maal de sterkte van de competitie. Bekers en Europees voetbal (grijs) tellen niet mee.
      ${sp.carF !== undefined && sp.carF < 0.995 ? `Bij hem telt dat nog voor ${pct(sp.carF)}: samen hoogstens ${ci.maxMinuten} minuten${ci.afnameMinuten ? `, en minder naarmate hij dit seizoen meer speelt (na ${ci.afnameMinuten} minuten dit seizoen nog half)` : ""}.` : ""}
      De marktwaarde komt uit dezelfde dataset en kan achterlopen op de website van Transfermarkt: kijk naar de peildatum.
      ${tm && veiligeLink(tm.url) ? `<a href="${esc(tm.url)}" target="_blank" rel="noopener">Actueel profiel op Transfermarkt</a>.` : ""}${tm && !tm.zeker ? " Let op: gekoppeld op naam, even controleren." : ""}</p>`;
  }

  /* ---------------- Tab 1: wedstrijden ---------------- */
  function tekenWedstrijden() {
    const club = $("#w-club").value;
    const filter = $("#w-filter").value;
    let lijst = D.wedstrijden.filter(w => !club || w.thuis === club || w.uit === club);
    const gespeeld = w => w.afgelopen && w.tg !== null;
    if (filter === "komend") lijst = lijst.filter(w => !gespeeld(w));
    if (filter === "gespeeld") lijst = lijst.filter(gespeeld);
    // Afgelast zonder nieuwe datum (geen ronde, geen aftrap) achteraan.
    lijst.sort((a, b) => (!a.aftrap - !b.aftrap) || (a.aftrap || "").localeCompare(b.aftrap || "") || a.thuis.localeCompare(b.thuis));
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
    let html = "", huidige;
    lijst.forEach(w => {
      if (w.ronde !== huidige) {
        if (huidige !== undefined) html += "</div>";
        huidige = w.ronde;
        const r = D.rondes.find(x => x.ronde === w.ronde);
        if (w.ronde === null) html += `<h3 class="ronde-kop">Afgelast <small>nog geen nieuwe datum</small></h3><div class="wedstrijden">`;
        else html += `<h3 class="ronde-kop">Speelronde ${w.ronde} <small>periode ${r ? r.periode : "?"}${r && !r.afgelopen ? " · deadline " + datum(r.deadline, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : ""}</small></h3><div class="wedstrijden">`;
      }
      html += wedstrijdKaart(w, club);
    });
    if (huidige !== undefined) html += "</div>";
    $("#w-lijst").innerHTML = html || `<p class="leeg">Geen wedstrijden gevonden.</p>`;
  }

  function uitkomst(t, u) { return t > u ? "T" : t < u ? "U" : "G"; }
  function beoordeel(w) {
    const [vt, vu] = (w.v.score || "0-0").split("-").map(Number);
    const verwacht = w.v.pt >= w.v.pg && w.v.pt >= w.v.pu ? "T" : w.v.pu >= w.v.pg ? "U" : "G";
    return { toto: verwacht === uitkomst(w.tg, w.ug), exact: vt === w.tg && vu === w.ug, verwacht };
  }
  // Toto-tip: de uitkomst (thuis/gelijk/uit) met de grootste kans. Die kan afwijken van de
  // voorspelde uitslag: 1-1 is vaak de meest waarschijnlijke exacte uitslag, ook als een ploeg favoriet is.
  function totoTip(w) {
    const v = w.v, t = beoordeel(w).verwacht;
    return { code: t, kort: { T: "thuis", G: "gelijk", U: "uit" }[t],
      tekst: t === "G" ? "gelijkspel" : `${t === "T" ? w.thuis : w.uit} wint`,
      kans: t === "T" ? v.pt : t === "G" ? v.pg : v.pu };
  }

  function elo(club) {
    const t = D.teamRatings && D.teamRatings[club];
    return t && t.elo ? `<small class="elo">Elo ${t.elo}</small>` : "";
  }

  /* Uitleg bij een wedstrijdvoorspelling (tik op een kaartje) */
  function ratingVoor(club, w) {
    const u = D.ratingUitleg;
    const gespeeld = w.afgelopen && w.v && w.v.met && w.v.met !== "nu";
    if (u && gespeeld) {
      const h = (u.historie[club] || []).find(x => x[0] === w.ronde);
      if (h) return { elo: h[1], aanval: h[2], verdediging: h[3] };
    }
    return D.teamRatings && D.teamRatings[club];
  }
  function modelParams(w) {
    const u = D.ratingUitleg;
    if (!u) return null;
    const gespeeld = w.afgelopen && w.v && w.v.met && w.v.met !== "nu";
    return gespeeld ? u.perRonde[w.ronde] : u.nu;
  }
  // Laatste 5 gespeelde wedstrijden van een club vóór deze wedstrijd.
  function vormVoor(club, w) {
    return D.wedstrijden
      .filter(x => x.afgelopen && x.tg !== null && x.aftrap < w.aftrap && (x.thuis === club || x.uit === club))
      .sort((a, b) => (b.aftrap || "").localeCompare(a.aftrap || "")).slice(0, 5)
      .map(x => {
        const thuis = x.thuis === club;
        const v = thuis ? x.tg : x.ug, t = thuis ? x.ug : x.tg;
        return { r: v > t ? "W" : v === t ? "G" : "V", tekst: `${afk(thuis ? x.uit : x.thuis)} ${thuis ? "t" : "u"} ${v}-${t}` };
      });
  }
  function eloTrend(club, w) {
    const h = D.ratingUitleg && D.ratingUitleg.historie[club];
    if (!h || h.length < 2) return null;
    const tot = h.filter(x => x[0] <= w.ronde);
    const nu = tot.length ? tot[tot.length - 1] : h[h.length - 1];
    const eerder = h.find(x => x[0] >= nu[0] - 5) || h[0];
    return { nu: nu[1], verschil: nu[1] - eerder[1], vanaf: eerder[0] };
  }
  const poissonP = (k, l) => { let p = Math.exp(-l); for (let i = 1; i <= k; i++) p *= l / i; return p; };

  function wedstrijdUitleg(id) {
    const w = D.wedstrijden.find(x => String(x.id) === String(id));
    if (!w || !w.v) return;
    const v = w.v;
    const speeld = w.afgelopen && w.tg !== null;
    const rt = ratingVoor(w.thuis, w), ru = ratingVoor(w.uit, w);
    const mp = modelParams(w);
    const T = esc(w.thuis), U = esc(w.uit);
    const sterk = (x, soort) => {
      if (soort === "aanval") return x >= 1 ? `scoort ${pct(x - 1)} meer dan gemiddeld` : `scoort ${pct(1 - x)} minder dan gemiddeld`;
      return x <= 1 ? `krijgt ${pct(1 - x)} minder tegen dan gemiddeld` : `krijgt ${pct(x - 1)} meer tegen dan gemiddeld`;
    };
    // Berekening van de verwachte goals
    let berekening = "";
    if (mp && rt && ru && rt.aanval && ru.aanval) {
      const lt = mp.mu * mp.H * rt.aanval * ru.verdediging;
      const lu = mp.mu * ru.aanval * rt.verdediging;
      const klopt = Math.abs(lt - v.lt) / v.lt < 0.05 && Math.abs(lu - v.lu) / v.lu < 0.05;
      if (klopt) {
        berekening = `<h3>1. Verwachte goals</h3>
        <div class="tabel-wrap"><table class="opbouw uitleg-w">
          <thead><tr><th class="links"></th><th>${T}</th><th>${U}</th></tr></thead>
          <tbody>
            <tr><td class="links">Gemiddeld aantal goals per ploeg</td><td>${nl2(mp.mu)}</td><td>${nl2(mp.mu)}</td></tr>
            <tr><td class="links">× thuisvoordeel</td><td>${nl2(mp.H)}</td><td>–</td></tr>
            <tr><td class="links">× aanval eigen ploeg</td><td>${nl2(rt.aanval)}</td><td>${nl2(ru.aanval)}</td></tr>
            <tr><td class="links">× verdediging tegenstander</td><td>${nl2(ru.verdediging)}</td><td>${nl2(rt.verdediging)}</td></tr>
            <tr class="tot"><td class="links">= verwachte goals (xG)</td><td>${nl2(v.lt)}</td><td>${nl2(v.lu)}</td></tr>
          </tbody></table></div>
        <ul class="uitleg-lijst">
          <li><b>${T}</b>: aanval ${nl2(rt.aanval)} (${sterk(rt.aanval, "aanval")}), verdediging ${nl2(rt.verdediging)} (${sterk(rt.verdediging, "verdediging")}).</li>
          <li><b>${U}</b>: aanval ${nl2(ru.aanval)} (${sterk(ru.aanval, "aanval")}), verdediging ${nl2(ru.verdediging)} (${sterk(ru.verdediging, "verdediging")}).</li>
          <li>Thuisvoordeel ${nl2(mp.H)}: de thuisploeg maakt ${pct(mp.H - 1)} meer goals dan op neutraal terrein.</li>
        </ul>
        <p class="uitleg-klein">Aanval en verdediging komen uit alle uitslagen ${v.met === "vorig seizoen" ? "van vorig seizoen" : v.met && v.met !== "nu" ? "tot en met " + esc(v.met) : "tot nu toe"}, recente wedstrijden tellen zwaarder (halfwaarde 90 dagen). Een aanval van 1,30 betekent 30% meer goals dan een gemiddelde ploeg; bij verdediging is lager beter.</p>`;
      }
    }
    if (!berekening) {
      berekening = `<h3>1. Verwachte goals</h3><p>${T} ${nl2(v.lt)} en ${U} ${nl2(v.lu)} verwachte goals, op basis van de aanvals- en verdedigingskracht van beide ploegen en het thuisvoordeel.</p>`;
    }
    // Van verwachte goals naar kansen
    const top = v.top || [[v.score, v.pscore || 0]];
    const tip = totoTip(w);
    const kansen = `<h3>2. Van verwachte goals naar kansen</h3>
      <p>Met de verwachte goals rekent het model voor elke uitslag (0-0, 1-0, 1-1, …) de kans uit, met een Poisson-verdeling en een kleine correctie voor gelijke spelen bij weinig goals (Dixon-Coles). Opgeteld geeft dat:</p>
      <div class="kaartjes">
        <div><b>${pct(v.pt)}</b><small>${T} wint</small></div>
        <div><b>${pct(v.pg)}</b><small>gelijk</small></div>
        <div><b>${pct(v.pu)}</b><small>${U} wint</small></div>
      </div>
      <p>Meest waarschijnlijke uitslagen: ${top.map(([sc, p]) => `<b>${esc(sc)}</b> ${pct(p)}`).join(", ")}. De voorspelde uitslag is de meest waarschijnlijke; die heeft zelden meer dan 15% kans.</p>
      <p><b>Toto-tip: ${esc(tip.tekst)}</b> (${pct(tip.kans)}), de uitkomst met de grootste kans.${uitkomst(...(v.score || "0-0").split("-").map(Number)) !== tip.code ? ` Dat wijkt af van de voorspelde uitslag ${esc(v.score)}: los gezien is ${esc(v.score)} de meest waarschijnlijke uitslag, maar alle uitslagen met ${tip.code === "G" ? "een gelijkspel" : "winst voor " + esc(tip.tekst.replace(/ wint$/, ""))} samen hebben meer kans. De toto wordt beoordeeld op deze tip.` : ""}</p>
      <p>Kans op de nul houden (clean sheet): ${T} ${pct(v.cst)}, ${U} ${pct(v.csu)}.</p>`;
    // Vorm en Elo
    const vormRij = (club, naam) => {
      const vs = vormVoor(club, w);
      const e = eloTrend(club, w);
      return `<tr><td class="links"><b>${naam}</b></td><td class="vorm-bolletjes">${vs.length ? vs.map(x => `<span class="vb ${x.r}" title="${esc(x.tekst)}">${x.r}</span>`).join("") : "–"}</td>
        <td>${e ? `${e.nu} <small class="${e.verschil >= 0 ? "plus" : "min"}">${e.verschil >= 0 ? "+" : ""}${e.verschil}</small>` : "–"}</td></tr>`;
    };
    const vorm = `<h3>3. Vorm en Elo</h3>
      <div class="tabel-wrap"><table class="opbouw uitleg-w">
        <thead><tr><th class="links"></th><th>Laatste 5 (nieuwste links)</th><th>Elo (trend)</th></tr></thead>
        <tbody>${vormRij(w.thuis, T)}${vormRij(w.uit, U)}</tbody></table></div>
      <p class="uitleg-klein">W = winst, G = gelijk, V = verlies. Elo is een losse teamrating (1500 = gemiddeld) die na elke wedstrijd verschuift; de trend is de verandering over de laatste 5 rondes. Vorm en Elo staan hier ter vergelijking: de voorspelling zelf komt uit aanval en verdediging, waarin recente wedstrijden al zwaarder tellen.</p>`;
    // Gespeeld: voorspeld vs echt
    let achteraf = "";
    if (speeld) {
      const b = beoordeel(w);
      const echt = `${w.tg}-${w.ug}`;
      const inTop = top.find(([sc]) => sc === echt);
      const kansEcht = inTop ? inTop[1] : poissonP(w.tg, v.lt) * poissonP(w.ug, v.lu);
      achteraf = `<h3>4. Voorspeld en echt</h3>
        <p>Uitslag <b>${echt}</b>.</p>
        <ul class="uitleg-lijst">
          <li>Toto: de tip was <b>${esc(tip.tekst)}</b> (${pct(tip.kans)}): ${b.toto ? "<b>goed</b>" : "<b>fout</b>"}.</li>
          <li>Exacte uitslag: voorspeld <b>${esc(v.score)}</b>: ${b.exact ? "<b>precies goed</b>" : "niet goed"}.</li>
        </ul>
        <p>Het model gaf de uitslag ${echt} ${inTop ? "" : "ongeveer "}${pct(kansEcht)} kans.
        ${w.tg + w.ug > v.lt + v.lu + 1.5 ? " Er vielen veel meer goals dan verwacht." : w.tg + w.ug < v.lt + v.lu - 1.5 ? " Er vielen veel minder goals dan verwacht." : ""}</p>
        <p class="uitleg-klein">Voorspeld vooraf, met data ${v.met === "vorig seizoen" ? "van vorig seizoen" : v.met ? "tot " + esc(v.met) : "van vóór de wedstrijd"}: de uitslag zelf is niet gebruikt.</p>`;
    }
    openModal(`
      <h2>${T} - ${U}</h2>
      <div class="sub">Speelronde ${w.ronde} · ${datum(w.aftrap, { weekday: "short", day: "numeric", month: "short" })} · voorspelling ${esc(v.score)}${speeld ? ` · uitslag ${w.tg}-${w.ug}` : ""}</div>
      ${berekening}${kansen}${vorm}${achteraf}
      <p class="uitleg-klein">Meer over het model staat bij Uitleg.</p>`, "wijd");
  }

  function wedstrijdKaart(w, club) {
    const v = w.v;
    const speeld = w.afgelopen && w.tg !== null;
    const bezig = w.begonnen && !w.afgelopen && !w.afgelast;
    const tijd = !w.aftrap ? "datum volgt" : datum(w.aftrap, { weekday: "short", day: "numeric", month: "short" }) + " " + datum(w.aftrap, { hour: "2-digit", minute: "2-digit" });
    let midden;
    if (w.afgelast) {
      midden = `<div class="score">-</div><div class="voorspeld"><span class="label fout">afgelast</span>${w.ronde === null ? " nieuwe datum volgt" : ""}</div>`;
    } else if (speeld || bezig) {
      const b = v && speeld ? beoordeel(w) : null;
      const label = !b ? "" : b.exact ? `<span class="label goed">exact</span>` : b.toto ? `<span class="label half">toto goed</span>` : `<span class="label fout">mis</span>`;
      midden = `<div class="score">${w.tg ?? "-"} - ${w.ug ?? "-"}</div>
        <div class="voorspeld">${bezig ? "bezig · " : ""}voorspeld ${v ? esc(v.score) : "?"}${v ? ` · toto ${totoTip(w).kort}` : ""} ${label}</div>`;
    } else {
      midden = `<div class="score voorspelling">${v ? esc(v.score) : "?"}</div><div class="voorspeld">voorspelling</div>`;
    }
    const balk = v ? `<div class="kansbalk" title="Thuis ${pct(v.pt)}, gelijk ${pct(v.pg)}, uit ${pct(v.pu)}">
        <span class="t" style="width:${v.pt * 100}%">${v.pt > 0.12 ? pct(v.pt) : ""}</span><span class="g" style="width:${v.pg * 100}%">${v.pg > 0.12 ? pct(v.pg) : ""}</span><span class="u" style="width:${v.pu * 100}%">${v.pu > 0.12 ? pct(v.pu) : ""}</span>
      </div>
      <div class="kansuitleg"><span>Thuis</span><span>xG ${nl1(v.lt)} - ${nl1(v.lu)}</span><span>Uit</span></div>` : "";
    const nadruk = c => (club && c === club ? " nadruk" : "");
    return `<div class="wedstrijd${speeld ? " klaar" : ""}"${v ? ` data-actie="wedstrijd-uitleg" data-id="${esc(w.id)}" role="button" tabindex="0"` : ""}>
      <div class="tijd">${esc(tijd)}${v ? `<span class="waarom-hint">Waarom? ›</span>` : ""}</div>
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
      <div class="knoppen"><button type="button" class="knop licht" data-actie="beste-overnemen">Gebruik als mijn team</button></div>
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
    const q = zoekVorm(($("#k-zoek").value || "").trim());
    const andereClubs = new Set(staat.team.regels.filter(x => x.sleutel !== kiezerPlek && x.speler).map(x => x.speler.club));
    const h = horizon();
    const prijsNu = staat.team.prijs - (r.speler ? r.speler.prijs : 0);
    const lijst = D.spelers.filter(s => s.pos === r.pos)
      .filter(s => zoekPast(s, q))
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

  /* ---------------- Wedstrijden: lijst of programmaschema ---------------- */
  function zetWeergaveW(w) {
    staat.wWeergave = w === "schema" ? "schema" : "lijst";
    localStorage.setItem("w-weergave", staat.wWeergave);
    const schema = staat.wWeergave === "schema";
    $$("#w-weergave button").forEach(b => b.classList.toggle("actief", b.dataset.weergave === staat.wWeergave));
    $$(".w-lijst-veld").forEach(el => (el.hidden = schema));
    $$(".w-schema-veld").forEach(el => (el.hidden = !schema));
    $("#w-lijstweergave").hidden = schema;
    $("#w-schema").hidden = !schema;
  }

  // Keuzes voor de rondes in het schema: rest van de huidige periode, de
  // volgende periodes en een vast aantal rondes vooruit.
  function schemaOpties() {
    const r0 = M.startRonde, laatste = M.laatsteRonde();
    const per = D.spelregels.periodes;
    const tot = x => Math.min(laatste, x);
    const opties = [];
    Object.keys(per).map(Number).forEach(p => {
      const [a, b] = per[p];
      if (b < r0) return;
      const van = Math.max(a, r0);
      opties.push({ id: "p" + p, naam: (van > a ? `Rest van periode ${p}` : `Periode ${p}`) + ` (r${van}-${b})`, van, tot: b });
    });
    opties.push({ id: "n5", naam: `Volgende 5 rondes (r${r0}-${tot(r0 + 4)})`, van: r0, tot: tot(r0 + 4) });
    opties.push({ id: "n10", naam: `Volgende 10 rondes (r${r0}-${tot(r0 + 9)})`, van: r0, tot: tot(r0 + 9) });
    return opties;
  }
  function vulSchemaKeuzes() {
    const opties = schemaOpties();
    const sel = $("#ps-rondes");
    sel.innerHTML = opties.map(o => `<option value="${o.id}">${esc(o.naam)}</option>`).join("");
    if (!opties.some(o => o.id === staat.psRondes)) staat.psRondes = opties[0] ? opties[0].id : "";
    sel.value = staat.psRondes;
  }

  // Moeilijkheid 1 (makkelijk) tot 5 (zwaar), per maatstaf.
  const MAAT = {
    win: { naam: "verwachte winsten", waarde: m => m.pWin, grenzen: [0.52, 0.4, 0.3, 0.2], fmt: x => nl1(x) },
    goals: { naam: "verwachte goals", waarde: m => m.voor, grenzen: [2.3, 1.9, 1.6, 1.3], fmt: x => nl1(x) },
    cs: { naam: "verwachte clean sheets", waarde: m => m.pCs, grenzen: [0.24, 0.18, 0.13, 0.09], fmt: x => nl1(x) },
  };
  function niveau(maat, x) {
    const g = MAAT[maat].grenzen;
    for (let i = 0; i < g.length; i++) if (x >= g[i]) return i + 1;
    return 5;
  }

  function tekenSchema() {
    const o = schemaOpties().find(x => x.id === staat.psRondes) || schemaOpties()[0];
    if (!o) { $("#w-schema").innerHTML = `<p class="leeg">Geen wedstrijden meer dit seizoen.</p>`; return; }
    const maat = MAAT[staat.psMaat] ? staat.psMaat : "win";
    const rondes = [];
    for (let r = o.van; r <= o.tot; r++) rondes.push(r);
    const mijnClubs = new Set(mijnSpelers().map(s => s.club));
    const rijen = D.clubs.map(c => {
      const prog = M.programma(c.naam, rondes);
      const perRonde = rondes.map(r => prog.filter(m => m.ronde === r));
      const totaal = prog.reduce((s, m) => s + MAAT[maat].waarde(m), 0);
      return { club: c.naam, perRonde, totaal };
    }).sort((a, b) => b.totaal - a.totaal);
    const cel = lijst => {
      if (!lijst.length) return `<td class="ps-cel leeg" title="Speelt niet">–</td>`;
      return `<td class="ps-cel${lijst.length > 1 ? " dubbel" : ""}"${lijst.length > 1 ? ' title="Twee wedstrijden in deze ronde"' : ""}>${lijst.length > 1 ? '<b class="ps-2x">2×</b>' : ""}${lijst.map(m => {
        const x = MAAT[maat].waarde(m);
        const titel = `${m.thuis ? "Thuis" : "Uit"} tegen ${m.tegen}: winkans ${pct(m.pWin)}, verwachte goals ${nl1(m.voor)}, kans op clean sheet ${pct(m.pCs)}`;
        return `<span class="ps n${niveau(maat, x)}" title="${esc(titel)}">${esc(afk(m.tegen))}<small>${m.thuis ? "t" : "u"}</small></span>`;
      }).join("")}</td>`;
    };
    $("#w-schema").innerHTML = `
      <div class="ps-legenda"><span class="ps n1">makkelijk</span><span class="ps n2"></span><span class="ps n3"></span><span class="ps n4"></span><span class="ps n5">zwaar</span>
        <small>t = thuis, u = uit, – = speelt niet, 2× = twee wedstrijden in die ronde${mijnClubs.size ? ", ★ = club uit je team" : ""}. Gesorteerd op ${MAAT[maat].naam} (Totaal), makkelijkste programma bovenaan.</small></div>
      <div class="tabel-wrap ps-wrap"><table class="ps-tabel">
        <thead><tr><th class="links ps-club">Club</th>${rondes.map(r => `<th>r${r}</th>`).join("")}<th title="${esc(MAAT[maat].naam)}">Totaal</th></tr></thead>
        <tbody>${rijen.map(r => `<tr>
          <th class="links ps-club"><button type="button" class="ps-naam" data-actie="schema-club" data-id="${esc(r.club)}">${shirt(r.club)}<span>${esc(r.club)}${mijnClubs.has(r.club) ? " ★" : ""}</span></button></th>
          ${r.perRonde.map(cel).join("")}
          <td class="ps-tot">${MAAT[maat].fmt(r.totaal)}</td></tr>`).join("")}</tbody>
      </table></div>
      <p class="uitleg-klein">De kleur komt uit de wedstrijdvoorspelling: bij "Winst" de winkans, bij "Goals maken" het verwachte aantal goals van de club, bij "Clean sheet" de kans dat de tegenstander niet scoort. Tik op een club voor de wedstrijden.</p>`;
  }

  /* ---------------- Tab 2: mijn team ---------------- */
  function zetWeergaveT(w) {
    staat.tWeergave = w === "beste" ? "beste" : "mijn";
    localStorage.setItem("t-weergave", staat.tWeergave);
    $$("#t-weergave button").forEach(b => b.classList.toggle("actief", b.dataset.tweergave === staat.tWeergave));
    $("#t-mijn").hidden = staat.tWeergave !== "mijn";
    $("#t-beste").hidden = staat.tWeergave !== "beste";
    if (staat.tWeergave === "mijn") tekenMijn();
  }

  const mijnSpelers = () => (staat.mijn ? staat.mijn.ids.map(speler).filter(Boolean) : []);
  function bewaarMijn() {
    if (staat.mijn) {
      staat.mijn.pos = {};
      staat.mijn.ids.forEach(id => { const sp = speler(id); if (sp) staat.mijn.pos[id] = sp.pos; });
      localStorage.setItem("mijnTeam", JSON.stringify(staat.mijn));
    }
    else localStorage.removeItem("mijnTeam");
    tekenMijn();
    tekenSchema();
  }
  /* Opgeslagen team controleren tegen de huidige data. De data verandert
   * (positie aangepast, speler weg uit de bron), het opgeslagen team niet.
   * Wat veilig kan, herstellen we; de rest melden we met wat je moet doen. */
  const LINIE_NAAM = { K: ["keeper", "keepers"], V: ["verdediger", "verdedigers"], M: ["middenvelder", "middenvelders"], A: ["aanvaller", "aanvallers"] };
  function linieTekst(pos, n) { return `${n} ${LINIE_NAAM[pos][n === 1 ? 0 : 1]}`; }
  function aantallen(spelers) {
    const n = { K: 0, V: 0, M: 0, A: 0 };
    spelers.forEach(s => n[s.pos]++);
    return n;
  }
  // Hoeveel spelers erbij of eraf moeten om in deze formatie te passen.
  function afstand(n, formatie) {
    const nodig = nodigPerLinie(formatie);
    return ["K", "V", "M", "A"].reduce((t, p) => t + Math.abs(n[p] - nodig[p]), 0);
  }
  function herstelMijn() {
    const m = staat.mijn;
    if (!m || staat._hersteld === m) return;
    const meld = [];
    let gewijzigd = false;
    // Dubbele en onbekende spelers
    const uniek = [...new Set(m.ids)];
    const bekend = uniek.filter(id => speler(id));
    if (bekend.length < uniek.length) meld.push(`${uniek.length - bekend.length} speler(s) staan niet meer in de data en zijn uit je team gehaald.`);
    if (bekend.length !== m.ids.length) { m.ids = bekend; gewijzigd = true; }
    // Posities die in de data zijn veranderd
    const oud = m.pos || {};
    const anders = bekend.map(speler).filter(sp => oud[sp.id] && oud[sp.id] !== sp.pos);
    if (anders.length) meld.push(`Positie veranderd in de data: ${anders.map(sp => `${sp.kort} (${oud[sp.id]} → ${sp.pos})`).join(", ")}.`);
    // Formatie: als een linie te vol is, kies de formatie die het best past.
    if (!D.spelregels.formaties[m.formatie]) { m.formatie = "4-3-3"; gewijzigd = true; }
    const n = aantallen(bekend.map(speler));
    const nodig = nodigPerLinie(m.formatie);
    if (["V", "M", "A"].some(p => n[p] > nodig[p])) {
      const beste = Object.keys(D.spelregels.formaties).reduce((b, f) => (afstand(n, f) < afstand(n, b) ? f : b), m.formatie);
      if (beste !== m.formatie) {
        meld.push(`Formatie aangepast van ${m.formatie} naar ${beste}, die past het best bij je spelers.`);
        m.formatie = beste;
        gewijzigd = true;
      }
    }
    staat.herstelMeldingen = meld;
    staat._hersteld = m;
    if (gewijzigd || anders.length || !m.pos) {
      m.pos = {};
      m.ids.forEach(id => (m.pos[id] = speler(id).pos));
      localStorage.setItem("mijnTeam", JSON.stringify(m));
    }
  }

  // Wat er per linie te veel of te weinig is, met een concrete opdracht.
  function teamAdvies(spelers, formatie) {
    const n = aantallen(spelers);
    const nodig = nodigPerLinie(formatie);
    const teVeel = [], teWeinig = [];
    ["K", "V", "M", "A"].forEach(p => {
      if (n[p] > nodig[p]) teVeel.push({ p, x: n[p] - nodig[p] });
      if (n[p] < nodig[p]) teWeinig.push({ p, x: nodig[p] - n[p] });
    });
    if (!teVeel.length) return null;
    const veel = teVeel.map(t => `${linieTekst(t.p, n[t.p])} (${nodig[t.p]} nodig)`).join(" en ");
    let tekst = `Je team past niet in ${formatie}: je hebt ${veel}. De spelers met een rode rand zijn te veel.`;
    if (teWeinig.length) tekst += ` Tik op zo'n speler en vervang hem door een ${teWeinig.map(t => LINIE_NAAM[t.p][0]).join(" of ")}.`;
    else tekst += ` Tik op zo'n speler en haal hem uit je team.`;
    return { tekst, teVeel, teWeinig };
  }

  function nodigPerLinie(formatie) {
    const [v, m, a] = D.spelregels.formaties[formatie];
    return { K: 2, V: v + 1, M: m + 1, A: a + 1 };
  }
  // Formatie volgt uit de spelers als het team compleet en geldig is.
  function formatieUitSpelers(spelers, standaard) {
    const info = M.selectieInfo(spelers);
    return info.formatie || standaard;
  }

  function besteVoorMijn() {
    // Beste opstelling binnen €32 mln over de gekozen horizon, alle formaties.
    const h = horizon();
    const sleutel = h.id;
    if (staat._beste && staat._beste.sleutel === sleutel) return staat._beste;
    let beste = null;
    Object.keys(D.spelregels.formaties).forEach(f => {
      const t = M.optimaliseer({ formatie: f, horizon: h, budget: D.spelregels.budget, vast: {} });
      const sp = t.regels.map(r => r.speler).filter(Boolean);
      const punten = M.selectieTotaal(sp, h.rondes);
      if (!beste || punten > beste.punten) beste = { formatie: f, spelers: sp, punten, prijs: t.prijs };
    });
    staat._beste = Object.assign({ sleutel }, beste);
    return staat._beste;
  }

  function tekenMijn() {
    if (!M || staat.tWeergave !== "mijn") return;
    const doos = $("#t-mijn");
    if (!staat.mijn) {
      doos.innerHTML = `<div class="kaart leeg-team">
        <h2>Stel je eigen CVHJ-team in</h2>
        <p>Zet hier het team neer dat je echt in Coach van het Jaar hebt. De app laat dan per ronde zien wie er het beste kan spelen, welke transfer de meeste punten oplevert en hoe je team zich verhoudt tot de beste opstelling.</p>
        <p class="uitleg-klein">Je team wordt alleen in deze browser bewaard, niet op een server. Met een deellink zet je het op een ander apparaat.</p>
        <div class="knoppen">
          <button type="button" class="knop" data-actie="start-beste">Begin met de beste opstelling</button>
          <button type="button" class="knop licht" data-actie="start-leeg">Zelf samenstellen</button>
          <button type="button" class="knop licht" data-actie="code-laden">Team laden met code of link</button>
        </div></div>`;
      return;
    }
    herstelMijn();
    const spelers = mijnSpelers();
    const info = M.selectieInfo(spelers);
    if (info.formatie && info.formatie !== staat.mijn.formatie) staat.mijn.formatie = info.formatie;
    const advies = teamAdvies(spelers, staat.mijn.formatie);
    const formatie = staat.mijn.formatie;
    const h = horizon();
    const r0 = M.startRonde;
    const laatste = M.laatsteRonde();
    const rondeOpties = [];
    for (let r = r0; r <= Math.min(laatste, r0 + 4); r++) rondeOpties.push(r);
    if (!rondeOpties.includes(staat.teamRonde)) staat.teamRonde = r0;
    const ronde = staat.teamRonde;
    // Punten alleen over de spelers die in de formatie passen (niet de "te veel").
    const nodigF = nodigPerLinie(staat.mijn.formatie);
    const telt = [];
    ["K", "V", "M", "A"].forEach(pos => spelers.filter(x => x.pos === pos)
      .sort((x, y) => M.puntenRonde(y, ronde) - M.puntenRonde(x, ronde)).slice(0, nodigF[pos]).forEach(x => telt.push(x)));
    const rr = M.selectieRonde(telt, ronde);
    // Punten per ronde mét je eigen bankkeuzes (zelfde berekening voor beide kaartjes).
    const puntenRondeMijn = r => {
      const keuze = staat.bankKeuze[r] || {};
      const auto = M.selectieRonde(telt, r);
      if (!Object.keys(keuze).length) return auto.totaal;
      const bankIds = ["K", "V", "M", "A"].map(pos => {
        const lijn = telt.filter(x => x.pos === pos);
        if (lijn.length < 2) return null;
        if (lijn.some(x => x.id === keuze[pos])) return keuze[pos];
        const a = lijn.find(x => auto.reserves.includes(x.id));
        return a ? a.id : null;
      }).filter(Boolean);
      return M.indelingScore(telt, bankIds, r);
    };
    const puntenH = h.rondes.reduce((t, r) => t + puntenRondeMijn(r), 0);
    const beste = besteVoorMijn();
    const verschil = puntenH - beste.punten;
    const budget = D.spelregels.budget;
    const overBudget = info.prijs > budget + 1e-9;

    // Indeling voor de gekozen ronde: per linie de sterkste spelen, de zwakste is reserve.
    const nodig = nodigPerLinie(formatie);
    const basisN = { K: 1, V: nodig.V - 1, M: nodig.M - 1, A: nodig.A - 1 };
    const veld = { K: [], V: [], M: [], A: [] }, bank = [], teVeel = [];
    ["K", "V", "M", "A"].forEach(pos => {
      const lijn = spelers.filter(s => s.pos === pos)
        .map(s => ({ s, p: M.puntenRonde(s, ronde) }))
        .sort((a, b) => b.p - a.p);
      // Zelf gekozen reserve: naar de bankplek van deze linie. Anders de
      // reserve die het model kiest (met de invalregel).
      const eigen = (staat.bankKeuze[ronde] || {})[pos];
      const j = lijn.findIndex(x => x.s.id === eigen);
      const ja = lijn.findIndex(x => rr.reserves.includes(x.s.id));
      if (j >= 0 && j < nodig[pos] && lijn.length >= nodig[pos]) {
        const [x] = lijn.splice(j, 1);
        x.eigenBank = true;
        lijn.splice(basisN[pos], 0, x);
      } else if (ja >= 0 && ja < nodig[pos] && lijn.length >= nodig[pos]) {
        const [x] = lijn.splice(ja, 1);
        lijn.splice(basisN[pos], 0, x);
      }
      const plekken = [];
      for (let i = 0; i < Math.max(nodig[pos], lijn.length); i++) plekken.push(lijn[i] || { s: null, pos });
      // Lege plek eerst naar de bank als er spelers ontbreken? Nee: basis eerst vullen.
      plekken.forEach((x, i) => {
        x.pos = pos;
        if (i < basisN[pos]) veld[pos].push(x);
        else if (i < nodig[pos]) bank.push(x);
        else { x.teVeel = true; teVeel.push(x); } // meer spelers dan de formatie toestaat
      });
    });

    // Punten met jouw bankkeuze: basis telt volledig; de reserve valt in als
    // een basisspeler van zijn linie niet speelt, en telt anders voor de helft.
    const metKeuze = puntenRondeMijn(ronde);
    const eigenBank = bank.some(x => x.eigenBank);
    const bankKost = eigenBank ? rr.totaal - metKeuze : 0;
    staat._indeling = { ronde, bank: bank.filter(x => x.s).map(x => ({ id: x.s.id, eigen: !!x.eigenBank })), basis: ["K", "V", "M", "A"].flatMap(p => veld[p]).filter(x => x.s).map(x => x.s.id) };

    // Spreiding van je teampunten in deze ronde (Monte Carlo, met de invalregel).
    const opVeld = ["K", "V", "M", "A"].flatMap(p => veld[p]).concat(bank).filter(x => x.s).map(x => x.s);
    const teamSpr = opVeld.length === 15 ? M.teamSpreiding(opVeld, bank.filter(x => x.s).map(x => x.s.id), ronde, 2000) : null;
    const formatieKeuze = Object.keys(D.spelregels.formaties).map(f => `<option value="${f}"${f === formatie ? " selected" : ""}>${f}</option>`).join("");
    doos.innerHTML = `
      <div class="balk">
        <label class="veld">Formatie
          <select id="m-formatie">${formatieKeuze}</select>
        </label>
        <label class="veld">Opstelling voor
          <select id="m-ronde">${rondeOpties.map(r => `<option value="${r}"${r === ronde ? " selected" : ""}>Speelronde ${r}</option>`).join("")}</select>
        </label>
        <label class="veld">Horizon
          <select class="horizon" id="m-horizon">${H.map(x => `<option value="${x.id}"${x.id === h.id ? " selected" : ""}>${esc(x.naam)}</option>`).join("")}</select>
        </label>
        <div class="knoppen rechts">
          <button type="button" class="knop licht" data-actie="deellink">🔗 Deellink</button>
          <button type="button" class="knop licht" data-actie="code-laden">Code laden</button>
          <button type="button" class="knop licht" data-actie="team-wissen">Wissen</button>
        </div>
      </div>
      ${(staat.herstelMeldingen || []).length ? `<div class="melding">${staat.herstelMeldingen.map(esc).join("<br>")}</div>` : ""}
      ${info.problemen.length ? `<div class="melding fout">${info.problemen.map(esc).join("<br>")}${advies ? `<br><b>Wat te doen:</b> ${esc(advies.tekst)}` : ""}</div>` : ""}
      ${info.inactief.length ? `<div class="melding">Inactief (vertrokken of niet meer in het spel): <b>${info.inactief.map(s => esc(s.kort)).join(", ")}</b>. Die mag je gratis vervangen; de transferplanner doet dat ook.</div>` : ""}
      <div class="totalen"><div class="kaartjes">
        <div><b>${nl1(metKeuze)}</b><small>verw. punten opstelling r${ronde}</small></div>
        ${teamSpr ? `<div title="In 8 van de 10 gesimuleerde rondes zit je team hiertussen"><b>${Math.round(teamSpr.p10)}–${Math.round(teamSpr.p90)}</b><small>bandbreedte r${ronde} (80%)</small></div>` : ""}
        ${h.rondes.length === 1 && h.rondes[0] === ronde ? "" : `<div><b>${nl1(puntenH)}</b><small>verw. punten horizon ${esc(korteHorizon(h))}</small></div>`}
        <div class="${overBudget ? "fout" : ""}"><b>€${nl2(info.prijs)}</b><small>mln, ${overBudget ? "boven" : "binnen"} €${budget}</small></div>
        <div class="${verschil < -0.05 ? "min" : "plus"}"><b>${verschil >= 0 ? "+" : ""}${nl1(verschil)}</b><small>t.o.v. beste opstelling (${nl1(beste.punten)})</small></div>
      </div></div>
      <p class="uitleg-klein midden-tekst">Per linie speelt de speler met de meeste verwachte punten voor deze ronde (met de tegenstander erin verwerkt); de reserve valt in als een basisspeler niet speelt, en telt anders voor 50%. Tik op een speler om hem zelf op de bank te zetten of te vervangen.</p>
      <div class="veld-wrap"><div class="pitch">
        <div class="lijnen"><span class="middencirkel"></span><span class="strafschop"></span></div>
        ${["A", "M", "V", "K"].map(p => `<div class="linie">${veld[p].map(x => mijnVeldSpeler(x, ronde)).join("")}</div>`).join("")}
      </div></div>
      <h3 class="bank-kop">Reserves <small>(ronde ${ronde}${eigenBank ? ", eigen keuze" : ""})</small>
        ${eigenBank ? `<button type="button" class="knop licht klein" data-actie="bank-auto" data-id="${ronde}">Automatisch kiezen</button>` : ""}</h3>
      ${bankKost > 0.05 ? `<div class="melding">Jouw bankkeuze kost naar verwachting <b>${nl1(bankKost)} punten</b> in ronde ${ronde} t.o.v. de automatische keuze.</div>` : ""}
      <div class="bank">${bank.map(x => mijnVeldSpeler(x, ronde)).join("")}</div>
      ${teVeel.length ? `<h3 class="bank-kop fout-tekst">Te veel in je team <small>(passen niet in ${formatie})</small></h3>
        <div class="bank te-veel">${teVeel.map(x => mijnVeldSpeler(x, ronde)).join("")}</div>` : ""}
      <div id="m-planner"></div>
      <div id="m-terugblik"></div>`;
    $("#m-formatie").addEventListener("change", e => wijzigFormatie(e.target.value));
    $("#m-ronde").addEventListener("change", e => { staat.teamRonde = Number(e.target.value); tekenMijn(); });
    $("#m-horizon").addEventListener("change", e => {
      staat.horizon = e.target.value; localStorage.setItem("horizon", staat.horizon);
      $$(".horizon").forEach(s => (s.value = staat.horizon));
      tekenOpstelling(); tekenSpelers(); tekenMijn();
    });
    tekenPlanner(spelers, info);
    bewaarHistorie(spelers);
    tekenTerugblik();
  }

  function korteHorizon(h) {
    return h.rondes.length === 1 ? `r${h.rondes[0]}` : `r${h.rondes[0]}-${h.rondes[h.rondes.length - 1]}`;
  }

  function mijnVeldSpeler(x, ronde) {
    if (!x.s) return `<div class="vs leeg" data-actie="mijn-leeg" data-id="${x.pos}"><span class="shirt leeg">+</span><span class="naam">${POS_NAAM[x.pos]}</span></div>`;
    const sp = x.s;
    const inact = C.inactief(sp);
    return `<div class="vs${inact ? " inactief" : ""}${x.teVeel ? " te-veel" : ""}" data-actie="mijn-speler" data-id="${sp.id}">
      <div class="vs-shirt">${shirt(sp.club)}${bolletje(sp, "op-shirt")}</div>
      <span class="naam">${esc(sp.kort)}</span>
      <span class="info">${nl2(sp.prijs)} · ${nl1(x.p)} ptn</span>
    </div>`;
  }

  function wijzigFormatie(f) {
    const nodig = nodigPerLinie(f);
    const spelers = mijnSpelers();
    const weg = [];
    const h = horizon();
    ["V", "M", "A"].forEach(pos => {
      const lijn = spelers.filter(s => s.pos === pos).sort((a, b) => M.verwachting(b, h).totaal - M.verwachting(a, h).totaal);
      lijn.slice(nodig[pos]).forEach(s => weg.push(s));
    });
    staat.mijn = { formatie: f, ids: staat.mijn.ids.filter(id => !weg.some(s => s.id === id)) };
    bewaarMijn();
    if (weg.length) melding(`Formatie ${f}: ${weg.map(s => s.kort).join(", ")} uit je team gehaald, want die linie is kleiner. Vul de lege plekken weer aan.`);
  }

  function melding(tekst) {
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = tekst;
    document.body.appendChild(el);
    setTimeout(() => el.classList.add("weg"), 3800);
    setTimeout(() => el.remove(), 4300);
  }

  /* Zelf kiezen wie er in een ronde op de bank zit */
  function bankKnop(sp) {
    const ind = staat._indeling;
    if (!ind) return "";
    const r = ind.ronde;
    const opBank = ind.bank.find(x => x.id === sp.id);
    if (opBank && opBank.eigen) return `<div class="knoppen"><button type="button" class="knop licht" data-actie="bank-auto" data-id="${r}">Bank in ronde ${r} weer automatisch</button></div>`;
    if (opBank) return `<p class="uitleg-klein">${esc(sp.kort)} zit in ronde ${r} op de bank. Zet een andere ${LINIE_NAAM[sp.pos][0]} op de bank om hem te laten spelen.</p>`;
    if (ind.basis.includes(sp.id)) return `<div class="knoppen"><button type="button" class="knop licht" data-actie="bank-zet" data-id="${sp.id}">Op de bank in ronde ${r}</button></div>`;
    return "";
  }

  /* Spelermenu in mijn team */
  /* Hoe zwaar zijn de komende wedstrijden voor deze speler?
   * Keepers en verdedigers: kans op een clean sheet. Middenvelders en aanvallers:
   * verwachte goals van zijn club. Beide vergeleken met alle wedstrijden in
   * dezelfde rondes: beste derde groen, middelste geel, slechtste derde rood. */
  function moeilijkheid(sp, rondes) {
    const maat = m => (sp.pos === "K" || sp.pos === "V") ? m.pCs : m.voor;
    const sleutel = rondes.join(",") + (sp.pos === "K" || sp.pos === "V" ? "cs" : "g");
    staat._moeilijk = staat._moeilijk || {};
    if (!staat._moeilijk[sleutel]) {
      const alle = [];
      D.clubs.forEach(c => M.programma(c.naam, rondes).forEach(m => alle.push(maat(m))));
      alle.sort((a, b) => a - b);
      const q = f => alle.length ? alle[Math.min(alle.length - 1, Math.floor(f * alle.length))] : 0;
      staat._moeilijk[sleutel] = { laag: q(1 / 3), hoog: q(2 / 3) };
    }
    const g = staat._moeilijk[sleutel];
    return m => {
      const x = maat(m);
      return { kleur: x >= g.hoog ? "groen" : x >= g.laag ? "geel" : "rood", tekst: (sp.pos === "K" || sp.pos === "V") ? `cs ${pct(x)}` : `xG ${nl1(x)}` };
    };
  }
  // Rondes voor het programma in het spelermenu: de Horizon, minimaal 3 en maximaal 6.
  function menuRondes() {
    const h = horizon();
    const r0 = h.rondes[0] || M.startRonde;
    const n = Math.max(3, Math.min(6, h.rondes.length));
    const rondes = [];
    for (let r = r0; r <= Math.min(M.laatsteRonde(), r0 + n - 1); r++) rondes.push(r);
    return rondes;
  }

  function mijnSpelerMenu(id) {
    const sp = speler(id);
    const rondes = menuRondes();
    const prog = M.programma(sp.club, rondes);
    const moeilijk = moeilijkheid(sp, rondes);
    const tel = { groen: 0, geel: 0, rood: 0 };
    prog.forEach(m => tel[moeilijk(m).kleur]++);
    const oordeel = !prog.length ? "" : tel.groen > tel.rood + 1 ? "makkelijk" : tel.rood > tel.groen + 1 ? "zwaar" : "gemiddeld";
    openModal(`
      <div class="modal-kop">${shirt(sp.club, "groot")}<div><h2>${esc(sp.naam)} ${bolletje(sp)}</h2>
        <div class="sub">${esc(sp.club)} · ${POS_NAAM[sp.pos]} · ${geld(sp.prijs)}</div></div></div>
      <h3 class="prog-kop">Programma komende ${rondes.length} rondes${oordeel ? `: <span class="oordeel ${oordeel}">${oordeel}</span>` : ""}</h3>
      <div class="mini-prog">${rondes.map(r => {
        const ms = prog.filter(m => m.ronde === r);
        return `<div><small>r${r}</small><b>${nl1(M.puntenRonde(sp, r))}</b>${ms.map(m => {
          const x = moeilijk(m);
          return `<span class="tegen" title="${m.thuis ? "Thuis" : "Uit"} tegen ${esc(m.tegen)}: winkans ${pct(m.pWin)}, verwachte goals ${nl1(m.voor)}, clean sheet ${pct(m.pCs)}"><span class="bol ${x.kleur} stil"></span>${esc(afk(m.tegen))} ${m.thuis ? "t" : "u"}</span><span class="maat">${x.tekst}</span>`;
        }).join("") || "<span>–</span>"}</div>`;
      }).join("")}</div>
      <p class="uitleg-klein">Groot getal = verwachte CVHJ-punten in die ronde. Bolletje = hoe makkelijk de wedstrijd is voor een ${POS_NAAM[sp.pos].toLowerCase()}: ${sp.pos === "K" || sp.pos === "V" ? "kans op een clean sheet (cs)" : "verwachte goals van zijn club (xG)"}, vergeleken met alle wedstrijden in deze rondes. Groen = beste derde, geel = middelste, rood = zwaarste derde. t = thuis, u = uit. Het aantal rondes volgt je <b>Horizon</b> (minimaal 3, maximaal 6).</p>
      ${bankKnop(sp)}
      <div class="knoppen">
        <button type="button" class="knop" data-actie="vervang" data-id="${sp.id}">Vervangen (transfer)</button>
        <button type="button" class="knop licht" data-speler="${sp.id}">Statistieken</button>
        <button type="button" class="knop licht rood" data-actie="verwijder" data-id="${sp.id}">Uit team halen</button>
      </div>`, "smal");
  }

  /* Kiezer voor een lege plek of een transfer, gesorteerd op winst voor je team. */
  let mijnKiezer = null;
  function openMijnKiezer(pos, uitId) {
    // Vervang je een speler die te veel is, begin dan bij de linie die tekortkomt.
    if (uitId) {
      const a = teamAdvies(mijnSpelers(), staat.mijn.formatie);
      if (a && a.teVeel.some(t => t.p === pos) && a.teWeinig.length) pos = a.teWeinig[0].p;
    }
    mijnKiezer = { pos, uit: uitId || null };
    const uit = uitId ? speler(uitId) : null;
    openModal(`<h2>${uit ? `${esc(uit.kort)} vervangen` : `${POS_NAAM[pos]} toevoegen`}</h2>
      <p class="uitleg-klein">Gesorteerd op hoeveel verwachte punten je team erbij krijgt over ${esc(horizon().naam.toLowerCase())}, met de juiste reserve per linie.
      Spelers van een club die al in je team staat zijn grijs (max 1 per club).</p>
      ${uitId ? `<div class="schakel" id="k-pos">${["K", "V", "M", "A"].map(p => `<button type="button" data-kpos="${p}" class="${p === pos ? "actief" : ""}">${POS_MEERV[p]}</button>`).join("")}</div>` : ""}
      <input type="search" id="k-zoek" placeholder="Zoek op naam of club" autocomplete="off">
      <div id="k-lijst" class="kiezer"></div>`, "wijd");
    const inp = $("#k-zoek");
    inp.addEventListener("input", tekenMijnKiezer);
    $$("#k-pos button").forEach(b => b.addEventListener("click", e => {
      e.stopPropagation();
      mijnKiezer.pos = b.dataset.kpos;
      $$("#k-pos button").forEach(x => x.classList.toggle("actief", x === b));
      tekenMijnKiezer();
    }));
    tekenMijnKiezer();
    if (window.matchMedia("(pointer: fine)").matches) inp.focus();
  }

  function tekenMijnKiezer() {
    const { pos, uit } = mijnKiezer;
    const h = horizon();
    const q = zoekVorm(($("#k-zoek").value || "").trim());
    const team = mijnSpelers();
    const zonder = team.filter(s => s.id !== uit);
    const clubs = new Set(zonder.map(s => s.club));
    const basis = M.selectieTotaal(team, h.rondes);
    const prijsZonder = zonder.reduce((a, s) => a + (s.prijs || 0), 0);
    const ids = new Set(team.map(s => s.id));
    const lijst = D.spelers.filter(s => s.pos === pos && !ids.has(s.id) && !C.inactief(s))
      .filter(s => zoekPast(s, q))
      .map(s => ({ s, winst: M.selectieTotaal(zonder.concat([s]), h.rondes) - basis }))
      .sort((a, b) => b.winst - a.winst)
      .slice(0, 80);
    $("#k-lijst").innerHTML = lijst.map(({ s, winst }) => {
      const bezet = clubs.has(s.club);
      const teDuur = prijsZonder + s.prijs > D.spelregels.budget + 1e-9;
      return `<button type="button" class="kies${bezet ? " bezet" : ""}" ${bezet ? "disabled" : `data-actie="mijn-kies" data-id="${s.id}"`}>
        ${shirt(s.club)}
        <span class="k-naam"><b>${esc(s.naam)}</b><small>${esc(s.club)}${bezet ? " · club al in team" : ""}${teDuur ? " · past niet in €32 mln" : ""}</small></span>
        <span class="k-prijs">${nl2(s.prijs)}</span>
        <span class="k-winst ${winst >= 0 ? "plus" : "min"}">${winst >= 0 ? "+" : ""}${nl1(winst)}</span>
        <span class="bol ${M.status(s, h).kleur} stil"></span>
      </button>`;
    }).join("") || `<p class="leeg">Niemand gevonden.</p>`;
  }

  function mijnKies(id) {
    const { uit } = mijnKiezer;
    if (!uit && staat.mijn.ids.length >= 15) { sluitModal(); melding("Je team heeft al 15 spelers."); return; }
    let ids = staat.mijn.ids.slice();
    if (uit) ids = ids.map(x => (x === uit ? id : x)); else ids.push(id);
    const sp = ids.map(speler).filter(Boolean);
    staat.mijn = { formatie: formatieUitSpelers(sp, staat.mijn.formatie), ids };
    sluitModal();
    bewaarMijn();
  }

  /* ---------------- Terugblik per ronde ---------------- */
  // Je team per ronde: bewaard zolang de deadline van die ronde nog niet voorbij is.
  function bewaarHistorie(spelers) {
    if (spelers.length !== 15) return;
    const r0 = M.startRonde;
    const hist = leesJson("team-historie", {});
    const ind = staat._indeling && staat._indeling.ronde === r0 ? staat._indeling.bank.map(x => x.id) : null;
    const auto = M.selectieRonde(spelers, r0).reserves;
    hist[r0] = { ids: spelers.map(s => s.id), bank: ind || auto };
    // Rondes ná de eerstvolgende zijn nog niet vast: weghalen (bv. na een datafout).
    Object.keys(hist).forEach(r => { if (Number(r) > r0) delete hist[r]; });
    localStorage.setItem("team-historie", JSON.stringify(hist));
  }

  function tbVan(sp, r) {
    const x = (sp.tb || []).find(y => y[0] === r);
    return x ? { verw: x[1], echt: x[2], min: x[3] } : { verw: 0, echt: 0, min: 0 };
  }

  // Echte punten van een selectie in een ronde, met de CVHJ-invalregel.
  function echtTeam(spelers, bankIds, r) {
    const f = D.spelregels.reserveFactor;
    let echt = 0, verw = 0;
    ["K", "V", "M", "A"].forEach(pos => {
      const lijn = spelers.filter(s => s.pos === pos);
      const res = lijn.find(s => bankIds.includes(s.id));
      const basis = lijn.filter(s => s !== res);
      const allen = basis.every(s => tbVan(s, r).min > 0);
      basis.forEach(s => { echt += tbVan(s, r).echt; verw += tbVan(s, r).verw; });
      if (res) { echt += (allen ? f : 1) * tbVan(res, r).echt; verw += f * tbVan(res, r).verw; }
    });
    return { echt, verw };
  }

  // Beste bank achteraf: per linie de reserve die de meeste echte punten gaf.
  function besteBankAchteraf(spelers, r) {
    const ids = [];
    ["K", "V", "M", "A"].forEach(pos => {
      const lijn = spelers.filter(s => s.pos === pos);
      if (lijn.length < 2) return;
      let beste = null, bw = -Infinity;
      lijn.forEach(res => {
        const w = echtTeam(lijn, [res.id], r).echt;
        if (w > bw) { bw = w; beste = res; }
      });
      ids.push(beste.id);
    });
    return ids;
  }

  function tekenTerugblik() {
    const doos = $("#m-terugblik");
    if (!doos) return;
    const rondes = Object.keys(D.terugblik || {}).map(Number).sort((a, b) => b - a);
    if (!rondes.length) { doos.innerHTML = ""; return; }
    if (!rondes.includes(staat.tbRonde)) staat.tbRonde = rondes[0];
    const r = staat.tbRonde;
    const hist = leesJson("team-historie", {});
    const huidig = mijnSpelers();
    const teamVan = x => {
      const h = hist[x];
      if (h) return { spelers: h.ids.map(speler).filter(Boolean), bank: h.bank || [], bewaard: true };
      const sp = huidig;
      const auto = sp.slice();
      // Bank: per linie de laagste verwachting van toen
      const bank = [];
      ["K", "V", "M", "A"].forEach(pos => {
        const lijn = auto.filter(s => s.pos === pos).sort((a, b) => tbVan(a, x).verw - tbVan(b, x).verw);
        if (lijn.length > 1) bank.push(lijn[0].id);
      });
      return { spelers: sp, bank, bewaard: false };
    };
    const t = teamVan(r);
    if (t.spelers.length < 11) { doos.innerHTML = ""; return; }
    const tot = echtTeam(t.spelers, t.bank, r);
    const besteBank = besteBankAchteraf(t.spelers, r);
    const metBeste = echtTeam(t.spelers, besteBank, r).echt;
    const rijen = ["K", "V", "M", "A"].flatMap(pos => t.spelers.filter(s => s.pos === pos)).map(s => {
      const x = tbVan(s, r);
      const d = x.echt - x.verw;
      const opBank = t.bank.includes(s.id);
      return `<tr${opBank ? ' class="op-bank"' : ""}><td class="links">${shirt(s.club)} ${esc(s.kort)} <small>${s.pos}${opBank ? " · reserve" : ""}${x.min === 0 ? " · speelde niet" : ""}</small></td>
        <td>${nl1(x.verw)}</td><td><b>${x.echt}</b></td><td class="${d >= 0 ? "plus" : "min"}">${d >= 0 ? "+" : ""}${nl1(d)}</td></tr>`;
    }).join("");

    // Keuzes die goed of slecht uitpakten
    const keuzes = [];
    const bankVerschil = metBeste - tot.echt;
    if (bankVerschil >= 0.5) {
      const andere = besteBank.filter(id => !t.bank.includes(id)).map(speler).filter(Boolean);
      const namen = andere.map(s => esc(s.kort));
      const lijst = namen.length > 1 ? namen.slice(0, -1).join(", ") + " en " + namen[namen.length - 1] : namen[0];
      keuzes.push(`<li><span class="bol geel stil"></span><span>Bankkeuze: met ${lijst} op de bank had ${t.bewaard ? "je" : "dit team"} ${nl1(bankVerschil)} punten meer gehad.</span></li>`);
    } else keuzes.push(`<li><span class="bol groen stil"></span> Bankkeuze: achteraf de beste (of bijna).</li>`);
    const vorige = hist[r - 1];
    if (t.bewaard && vorige) {
      const voor = new Set(vorige.ids), na = new Set(hist[r].ids);
      const uit = vorige.ids.filter(id => !na.has(id)).map(speler).filter(Boolean);
      const inn = hist[r].ids.filter(id => !voor.has(id)).map(speler).filter(Boolean);
      inn.forEach((s, i) => {
        const o = uit.find(u => u.pos === s.pos) || uit[i];
        if (!o) return;
        const a = tbVan(s, r).echt, b = tbVan(o, r).echt;
        const later = rondes.filter(x => x >= r);
        const somA = later.reduce((q, x) => q + tbVan(s, x).echt, 0), somB = later.reduce((q, x) => q + tbVan(o, x).echt, 0);
        keuzes.push(`<li><span class="bol ${a >= b ? "groen" : "rood"} stil"></span> Transfer ${esc(o.kort)} → ${esc(s.kort)}: ${a} tegen ${b} punten in ronde ${r}${later.length > 1 ? ` (sinds dan ${somA} tegen ${somB})` : ""}.</li>`);
      });
    }
    const verschillen = t.spelers.map(s => ({ s, d: tbVan(s, r).echt - tbVan(s, r).verw })).sort((a, b) => b.d - a.d);
    const top = verschillen[0], flop = verschillen[verschillen.length - 1];
    if (top && top.d >= 3) keuzes.push(`<li><span class="bol groen stil"></span> Meevaller: ${esc(top.s.kort)} haalde ${nl1(top.d)} punten meer dan verwacht.</li>`);
    if (flop && flop.d <= -3) keuzes.push(`<li><span class="bol rood stil"></span> Tegenvaller: ${esc(flop.s.kort)} haalde ${nl1(-flop.d)} punten minder dan verwacht.</li>`);

    // Overzicht over alle rondes
    const overzicht = rondes.slice().reverse().map(x => {
      const tt = teamVan(x);
      const s = echtTeam(tt.spelers, tt.bank, x);
      return { r: x, ...s, bewaard: tt.bewaard };
    });
    const somV = overzicht.reduce((q, x) => q + x.verw, 0), somE = overzicht.reduce((q, x) => q + x.echt, 0);
    const maxH = Math.max(1, ...overzicht.map(x => Math.max(x.verw, x.echt)));
    const balk = overzicht.map(x => `<div class="tb-kolom${x.r === r ? " actief" : ""}" data-actie="tb-ronde" data-id="${x.r}" title="Ronde ${x.r}: verwacht ${nl1(x.verw)}, echt ${nl1(x.echt)}">
        <div class="tb-staven"><span class="tb-v" style="height:${Math.round(60 * x.verw / maxH)}px"></span><span class="tb-e" style="height:${Math.round(60 * Math.max(0, x.echt) / maxH)}px"></span></div>
        <small>r${x.r}${x.bewaard ? "" : "*"}</small></div>`).join("");
    const bron = D.terugblik[r] === "archief" ? "de voorspelling die de app toen gaf" : "nagerekend met alleen de data van vóór de ronde (zonder het blessurenieuws van toen)";
    const voorlopig = (D.terugblikVoorlopig || []).includes(r);
    doos.innerHTML = `<h2 class="sectie-kop">Terugblik</h2>
      <div class="balk"><label class="veld">Ronde
        <select id="tb-ronde">${rondes.map(x => `<option value="${x}"${x === r ? " selected" : ""}>Speelronde ${x}${(D.terugblikVoorlopig || []).includes(x) ? " (voorlopig)" : ""}</option>`).join("")}</select></label></div>
      <div class="tb-grafiek">${balk}</div>
      <p class="uitleg-klein"><span class="tb-v legenda"></span> verwacht <span class="tb-e legenda"></span> echt. Over ${overzicht.length} rondes: ${nl1(somV)} verwacht, ${nl1(somE)} echt. * = je huidige team (de app bewaart je team pas vanaf nu per ronde).</p>
      <div class="kaartjes">
        <div><b>${nl1(tot.verw)}</b><small>verwacht r${r}</small></div>
        <div><b>${nl1(tot.echt)}</b><small>echt (eigen telling)</small></div>
        <div class="${tot.echt >= tot.verw ? "plus" : "min"}"><b>${tot.echt >= tot.verw ? "+" : ""}${nl1(tot.echt - tot.verw)}</b><small>verschil</small></div>
      </div>
      ${voorlopig ? `<div class="melding">Ronde ${r} is gespeeld maar nog niet officieel afgesloten. De punten zijn voorlopig en kunnen nog net veranderen.</div>` : ""}
      ${t.bewaard ? "" : `<div class="melding">Voor ronde ${r} is je team van toen niet bewaard. Je ziet hoe je <b>huidige team</b> het in die ronde deed.</div>`}
      <ul class="redenen">${keuzes.join("")}</ul>
      <div class="tabel-wrap"><table class="opbouw tb-tabel">
        <thead><tr><th class="links">Speler</th><th>Verwacht</th><th>Echt</th><th>Verschil</th></tr></thead>
        <tbody>${rijen}</tbody></table></div>
      <p class="uitleg-klein">Verwacht = ${bron}. Echt = eigen telling van de CVHJ-punten; die kan een paar punten afwijken van de officiële (assists, penalty's). Reserve: valt in voor 100% als een basisspeler van zijn linie niet speelde, anders 50%.</p>`;
    $("#tb-ronde").addEventListener("change", e => { staat.tbRonde = Number(e.target.value); tekenTerugblik(); });
  }

  /* Transferplanner */
  function planOpties() {
    const r0 = M.startRonde, laatste = M.laatsteRonde();
    const per = D.spelregels.periodes;
    const opties = [];
    Object.keys(per).map(Number).forEach(p => {
      const b = per[p][1];
      if (b >= r0 && opties.length < 3) opties.push({ tot: Math.min(b, laatste), naam: `Tot einde periode ${p} (r${b})` });
    });
    return opties;
  }

  function tekenPlanner(spelers, info) {
    const doos = $("#m-planner");
    const r0 = M.startRonde;
    const opties = planOpties();
    if (!opties.some(o => String(o.tot) === staat.planTot)) staat.planTot = String(opties[Math.min(1, opties.length - 1)].tot);
    const gedaan = localStorage.getItem("plan-gedaan") === String(r0);
    const kop = `<h2 class="sectie-kop">Transferplanner</h2>
      <div class="balk">
        <label class="veld">Plannen
          <select id="p-tot">${opties.map(o => `<option value="${o.tot}"${String(o.tot) === staat.planTot ? " selected" : ""}>${esc(o.naam)}</option>`).join("")}</select>
        </label>
        <label class="veld">Manier
          <select id="p-methode">
            <option value="route"${staat.planMethode === "route" ? " selected" : ""}>Hele route samen (aanbevolen)</option>
            <option value="ronde"${staat.planMethode === "ronde" ? " selected" : ""}>Per transfer een paar rondes vooruit</option>
          </select>
        </label>
        ${staat.planMethode === "ronde" ? `<label class="veld">Elke transfer kijkt vooruit
          <select id="p-vooruit">${[1, 2, 3, 4, 5].map(n => `<option value="${n}"${n === staat.planVooruit ? " selected" : ""}>${n} ronde${n > 1 ? "s" : ""}</option>`).join("")}</select>
        </label>` : ""}
        <label class="vink"><input type="checkbox" id="p-gedaan"${gedaan ? " checked" : ""}> Transfer voor r${r0} al gedaan</label>
      </div>`;
    if (spelers.length !== 15) {
      doos.innerHTML = kop + `<p class="leeg">Maak je team eerst compleet (15 spelers), dan rekent de planner je transfers uit.</p>`;
      bindPlanner();
      return;
    }
    const van = gedaan ? r0 + 1 : r0;
    const tot = Number(staat.planTot);
    // Oude eigen keuzes (rondes die voorbij zijn) opruimen.
    Object.keys(staat.planKeuzes).forEach(r => { if (Number(r) < van) delete staat.planKeuzes[r]; });
    bewaarKeuzes();
    const uit = staat.planMethode === "route"
      ? M.planRoute({ spelers, van, tot, budget: D.spelregels.budget, keuzes: staat.planKeuzes })
      : M.planTransfers({ spelers, van, tot, vooruit: staat.planVooruit, budget: D.spelregels.budget, keuzes: staat.planKeuzes });
    staat.plan = uit;
    const winst = uit.metPlan - uit.zonder;
    doos.innerHTML = kop + `
      <div class="kaartjes">
        <div><b>${nl1(uit.metPlan)}</b><small>verw. punten met plan (r${van}-${tot})</small></div>
        <div><b>${nl1(uit.zonder)}</b><small>zonder transfers</small></div>
        <div class="plus"><b>+${nl1(winst)}</b><small>winst door transfers</small></div>
      </div>
      ${afwijkendProgramma(van, tot)}
      <div class="plan">${uit.plan.map((p, i) => planRonde(p, i === 0 && !gedaan)).join("")}</div>
      ${Object.keys(staat.planKeuzes).length ? `<div class="knoppen"><button type="button" class="knop licht klein" data-actie="plan-herstel-alles">Alle eigen keuzes wissen</button></div>` : ""}
      <p class="uitleg-klein">Elke ronde mag 1 transfer, vóór de eerste ronde van een periode 3. Niet gebruikte transfers vervallen. Inactieve spelers vervangt de planner gratis.
      ${staat.planMethode === "route"
        ? `De planner zoekt de hele route in één keer: welke transfers in welke volgorde samen de meeste punten opleveren tot en met ronde ${tot}. Speelt een club in een ronde niet (0 wedstrijden) of juist twee keer, dan telt dat mee. Daarom verkoopt hij soms een speler vlak voor een ronde zonder wedstrijd en haalt hem later terug (<b>tijdelijk</b>).`
        : `Per moment kiest de planner de transfer die over de komende ${staat.planVooruit} ronde${staat.planVooruit > 1 ? "s" : ""} de meeste punten oplevert.`}
      Binnen €${D.spelregels.budget} mln en max 1 per club. Een transfer mag van positie wisselen als je formatie geldig blijft. Tik op <b>Waarom?</b> onder een transfer voor de redenen.</p>`;
    bindPlanner();
  }

  // Aantal wedstrijden per club per ronde (alleen nog niet begonnen wedstrijden).
  function aantalWedstrijden(club, r) {
    return D.wedstrijden.filter(w => w.ronde === r && !w.afgelast && (w.thuis === club || w.uit === club)).length;
  }
  // Rondes waarin clubs niet of twee keer spelen, met wat dat voor je team betekent.
  function afwijkendProgramma(van, tot) {
    const regels = [];
    const mijn = new Set(mijnSpelers().map(s => s.club));
    for (let r = van; r <= tot; r++) {
      const geen = [], dubbel = [];
      D.clubs.forEach(c => {
        const n = aantalWedstrijden(c.naam, r);
        if (n === 0) geen.push(c.naam); else if (n > 1) dubbel.push(c.naam);
      });
      if (!geen.length && !dubbel.length) continue;
      const lijst = l => l.map(c => `<b${mijn.has(c) ? ' class="mijn-club"' : ""}>${esc(afk(c))}</b>`).join(", ");
      regels.push(`<li>Ronde ${r}: ${geen.length ? `${lijst(geen)} spe${geen.length > 1 ? "len" : "elt"} niet` : ""}${geen.length && dubbel.length ? "; " : ""}${dubbel.length ? `${lijst(dubbel)} spe${dubbel.length > 1 ? "len" : "elt"} twee keer` : ""}</li>`);
    }
    if (!regels.length) return "";
    return `<div class="programma-melding"><b>Afwijkend programma</b> <small>(onderstreept: club uit je team)</small><ul>${regels.join("")}</ul></div>`;
  }

  function bindPlanner() {
    $("#p-tot").addEventListener("change", e => { staat.planTot = e.target.value; localStorage.setItem("plan-tot", staat.planTot); tekenMijn(); });
    const vooruit = $("#p-vooruit");
    if (vooruit) vooruit.addEventListener("change", e => { staat.planVooruit = Number(e.target.value); localStorage.setItem("plan-vooruit", staat.planVooruit); tekenMijn(); });
    $("#p-methode").addEventListener("change", e => { staat.planMethode = e.target.value; localStorage.setItem("plan-methode", staat.planMethode); tekenMijn(); });
    $("#p-gedaan").addEventListener("change", e => {
      if (e.target.checked) localStorage.setItem("plan-gedaan", String(M.startRonde)); else localStorage.removeItem("plan-gedaan");
      tekenMijn();
    });
  }

  /* Waarom deze transfer? Uitleg per advies in de planner. */
  const ONDERDEEL_NAAM = { resultaat: "winst/gelijk", goals: "goals", assists: "assists", cleanSheet: "clean sheets", reddingen: "reddingen", kaarten: "kaarten" };
  function transferWaarom(t) {
    const rondes = t.rondes || [];
    // Per wedstrijd de opbouw; buiten het bereik van het uitslagenmodel rekent de app zelf.
    const opbouw = sp => ({ per: rondes.flatMap(r => {
      const v = M.verwachting(sp, { id: "r" + r, rondes: [r] }).per;
      return v.length ? v : M.programma(sp.club, [r]).map(m => M.wedstrijdPunten(sp, m, Math.max(0, r - M.startRonde)));
    }) });
    const vu = opbouw(t.uit), vi = opbouw(t.in);
    const naamR = rondes.length === 1 ? `ronde ${rondes[0]}` : `rondes ${rondes[0]}-${rondes[rondes.length - 1]}`;
    const redenen = [`Levert over ${naamR} naar verwachting <b>+${nl1(t.winst)}</b> punten op voor je team.`];
    // Status: waarom de speler eruit moet, of waarom de nieuwe speler zeker lijkt
    const stU = M.status(t.uit, null), stI = M.status(t.in, null);
    const zorgen = stU.redenen.filter(r => r.niveau !== "groen");
    if (t.gratis) redenen.push(`<b>${esc(t.uit.kort)}</b> is niet meer inzetbaar, dus deze wissel is gratis.`);
    zorgen.slice(0, 2).forEach(r => redenen.push(`<span class="bol ${r.niveau} stil"></span> ${esc(t.uit.kort)}: ${esc(r.tekst)}`));
    stI.redenen.filter(r => r.niveau !== "groen").slice(0, 2)
      .forEach(r => redenen.push(`<span class="bol ${r.niveau} stil"></span> Let op, ${esc(t.in.kort)}: ${esc(r.tekst)}`));
    // Vorige seizoenen: leunt de verwachting sterk op eerdere seizoenen?
    [t.uit, t.in].forEach(sp => {
      const v = vorigInvloed(sp);
      if (v && v.aandeel >= 0.35 && Math.abs(v.verschil) >= 0.4) {
        redenen.push(`Vorige seizoenen: de goalverwachting van ${esc(sp.kort)} steunt voor ${pct(v.aandeel)} op eerdere seizoenen. Dat is ${v.verschil > 0 ? "+" : "−"}${nl1(Math.abs(v.verschil))} punt per 90 minuten ten opzichte van alleen dit seizoen.`);
      }
    });
    // Speelkans in het venster
    const gemKans = v => (v.per.length ? v.per.reduce((s, x) => s + (x.pSpeel || 0), 0) / v.per.length : 0);
    const kU = gemKans(vu), kI = gemKans(vi);
    if (kI - kU >= 0.15) redenen.push(`Speelzekerder: ${esc(t.in.kort)} speelt naar verwachting ${pct(kI)} van de wedstrijden, ${esc(t.uit.kort)} ${pct(kU)}.`);
    // Programma
    const winkans = sp => { const p = M.programma(sp.club, rondes); return p.length ? p.reduce((s, m) => s + m.pWin, 0) / p.length : null; };
    const wU = winkans(t.uit), wI = winkans(t.in);
    if (wU !== null && wI !== null && wI - wU >= 0.1) redenen.push(`Makkelijker programma: ${esc(afk(t.in.club))} heeft gemiddeld ${pct(wI)} winkans, ${esc(afk(t.uit.club))} ${pct(wU)}.`);
    if (wU === null && wI !== null) redenen.push(`${esc(afk(t.uit.club))} speelt niet in ${naamR}.`);
    const geenU = rondes.filter(r => aantalWedstrijden(t.uit.club, r) === 0);
    const geenI = rondes.filter(r => aantalWedstrijden(t.in.club, r) === 0);
    const dubI = rondes.filter(r => aantalWedstrijden(t.in.club, r) > 1);
    const dubU = rondes.filter(r => aantalWedstrijden(t.uit.club, r) > 1);
    const rl = l => l.map(r => "r" + r).join(", ");
    if (geenU.length && wU !== null) redenen.push(`${esc(afk(t.uit.club))} speelt niet in ${rl(geenU)}: ${esc(t.uit.kort)} levert dan 0 punten op.`);
    if (dubI.length) redenen.push(`${esc(afk(t.in.club))} speelt twee wedstrijden in ${rl(dubI)}: twee keer kans op punten.`);
    if (geenI.length) redenen.push(`Let op: ${esc(afk(t.in.club))} speelt niet in ${rl(geenI)}.`);
    if (dubU.length) redenen.push(`Let op: ${esc(afk(t.uit.club))} speelt twee keer in ${rl(dubU)}; dat is al meegeteld.`);
    if (t.tijdelijk) redenen.push(`Tijdelijk: de planner haalt ${esc(t.in.kort)} na ronde ${rondes[rondes.length - 1]} weer weg, omdat een andere transfer dan meer oplevert.`);
    const aantal = sp => M.programma(sp.club, rondes).length;
    const nU = aantal(t.uit), nI = aantal(t.in);
    if (nI > nU) redenen.push(`Meer wedstrijden: ${esc(afk(t.in.club))} speelt er ${nI} in ${naamR}, ${esc(afk(t.uit.club))} ${nU}${rondes.some(r => M.programma(t.in.club, [r]).length > 1) ? " (dubbele ronde)" : ""}.`);
    // Waar het puntenverschil vandaan komt
    const som = (v, k) => v.per.reduce((s, x) => s + (x.onderdelen[k] || 0), 0);
    const verschil = Object.keys(ONDERDEEL_NAAM).map(k => ({ k, d: som(vi, k) - som(vu, k) }))
      .filter(x => Math.abs(x.d) >= 0.2).sort((a, b) => Math.abs(b.d) - Math.abs(a.d)).slice(0, 3);
    if (verschil.length) redenen.push(`Verschil zit vooral in ${verschil.map(x => `${ONDERDEEL_NAAM[x.k]} (${x.d > 0 ? "+" : ""}${nl1(x.d)})`).join(", ")}.`);
    // Vorm
    const vorm = sp => sp.vorm.slice(-3).reduce((s, x) => s + x[1], 0);
    if (vorm(t.in) - vorm(t.uit) >= 10) redenen.push(`Betere vorm: ${esc(t.in.kort)} ${vorm(t.in)} punten in de laatste 3 rondes, ${esc(t.uit.kort)} ${vorm(t.uit)}.`);
    // Prijs en positie
    const dp = (t.in.prijs || 0) - (t.uit.prijs || 0);
    if (Math.abs(dp) >= 0.005) redenen.push(dp > 0 ? `Kost ${geld(dp)} extra, dat past binnen je budget.` : `Levert ${geld(-dp)} op voor latere transfers.`);
    if (t.in.pos !== t.uit.pos) redenen.push(`Andere positie (${t.uit.pos} → ${t.in.pos}): je formatie blijft geldig.`);
    // Per ronde
    const tegen = (sp, r) => M.programma(sp.club, [r]).map(m => `${esc(afk(m.tegen))} ${m.thuis ? "t" : "u"}`).join("+") || "–";
    const rijen = rondes.map(r => {
      const pu = M.puntenRonde(t.uit, r), pi = M.puntenRonde(t.in, r);
      return `<tr><td class="links">r${r}</td><td>${nl1(pu)} <small>${tegen(t.uit, r)}</small></td><td>${nl1(pi)} <small>${tegen(t.in, r)}</small></td><td class="${pi >= pu ? "plus" : "min"}">${pi >= pu ? "+" : ""}${nl1(pi - pu)}</td></tr>`;
    }).join("");
    const totU = rondes.reduce((s, r) => s + M.puntenRonde(t.uit, r), 0), totI = rondes.reduce((s, r) => s + M.puntenRonde(t.in, r), 0);
    const reserveNoot = Math.abs((totI - totU) - t.winst) >= 0.3
      ? ` Voor je team is dat +${nl1(t.winst)}, omdat de zwakste speler per linie reserve staat en maar half meetelt.` : "";
    return `<details class="t-waarom"><summary>Waarom?</summary>
      ${redenen.length ? `<ul>${redenen.map(r => `<li>${r}</li>`).join("")}</ul>` : ""}
      <table class="waarom-tabel"><thead><tr><th class="links">Verw. ptn</th><th>${esc(t.uit.kort)}</th><th>${esc(t.in.kort)}</th><th>Verschil</th></tr></thead>
        <tbody>${rijen}<tr class="tot"><td class="links">Totaal</td><td>${nl1(totU)}</td><td>${nl1(totI)}</td><td>${totI >= totU ? "+" : ""}${nl1(totI - totU)}</td></tr></tbody></table>
      <p class="uitleg-klein">Verwachte CVHJ-punten in ${naamR} (t = thuis, u = uit).${reserveNoot}</p>
    </details>`;
  }

  function planRonde(p, doorvoerbaar) {
    const r = D.rondes.find(x => x.ronde === p.ronde);
    const dl = r && r.deadline ? " · deadline " + datum(r.deadline, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
    const regels = p.transfers.length ? p.transfers.map((t, i) => `
      <div class="transfer">
        <span class="t-uit">${shirt(t.uit.club)}<span><b>${esc(t.uit.kort)}</b><small>${t.uit.pos} · ${nl2(t.uit.prijs)}</small></span></span>
        <span class="pijl">→</span>
        <span class="t-in">${shirt(t.in.club)}<span><b>${esc(t.in.kort)}</b><small>${t.in.pos} · ${nl2(t.in.prijs)}</small></span></span>
        <span class="t-winst">${t.gratis ? `<span class="label goed">gratis</span>` : ""}${t.tijdelijk ? `<span class="label tijd" title="De planner haalt deze speler later weer weg">tijdelijk</span>` : ""} ${t.winst >= 0 ? "+" : ""}${nl1(t.winst)}</span>
      </div>
      <div class="t-acties">${transferWaarom(t)}
        <button type="button" class="link-knop" data-actie="plan-anders" data-id="${p.ronde}:${i}">Andere kiezen</button>
        <button type="button" class="link-knop" data-actie="plan-negeer" data-id="${p.ronde}:${i}">Negeren</button>
      </div>`).join("") : `<div class="geen-transfer">${p.eigen ? "Je doet in deze ronde geen transfer." : "Geen transfer die punten oplevert. Laat je team staan."}</div>`;
    const betaald = p.transfers.filter(t => !t.gratis).length;
    const extra = betaald < p.toegestaan ? `<button type="button" class="link-knop" data-actie="plan-anders" data-id="${p.ronde}:${p.transfers.length}">+ Zelf een transfer kiezen</button>` : "";
    const ongeldig = p.ongeldig.length ? `<div class="melding">Je eigen keuze ${p.ongeldig.map(o => `${esc(o.uit ? o.uit.kort : "?")} → ${esc(o.in ? o.in.kort : "?")}`).join(", ")} kan niet meer (${p.ongeldig.map(o => esc(o.reden)).join(", ")}), door een eerdere transfer. Kies een andere.</div>` : "";
    return `<div class="plan-ronde">
      <div class="plan-kop"><b>Voor ronde ${p.ronde}</b> <small>periode ${p.periode} · ${p.toegestaan} transfer${p.toegestaan > 1 ? "s" : ""}${dl}</small>
        <span class="plan-ptn">${nl1(p.punten)} ptn</span></div>
      ${p.eigen ? `<div class="eigen-keuze"><span class="label">eigen keuze</span> <button type="button" class="link-knop" data-actie="plan-herstel" data-id="${p.ronde}">Advies terugzetten</button></div>` : ""}
      ${ongeldig}${rondeNoot(p)}${regels}
      <div class="t-acties">${extra}</div>
      ${doorvoerbaar && p.transfers.length ? `<div class="knoppen"><button type="button" class="knop" data-actie="doorvoeren">Doorvoeren in mijn team</button></div>` : ""}
    </div>`;
  }

  // Welke spelers in je team (na de transfers) in deze ronde niet of twee keer spelen.
  function rondeNoot(p) {
    const geen = p.team.filter(s => aantalWedstrijden(s.club, p.ronde) === 0);
    const dubbel = p.team.filter(s => aantalWedstrijden(s.club, p.ronde) > 1);
    const naam = l => l.map(s => esc(s.kort)).join(", ");
    const delen = [];
    if (geen.length) delen.push(`${naam(geen)} ${geen.length > 1 ? "spelen" : "speelt"} niet (0 punten, de reserve valt in)`);
    if (dubbel.length) delen.push(`${naam(dubbel)} ${dubbel.length > 1 ? "spelen" : "speelt"} twee wedstrijden`);
    return delen.length ? `<div class="ronde-noot">In ronde ${p.ronde}: ${delen.join("; ")}.</div>` : "";
  }

  /* Eigen keuzes in de planner */
  function planDeel(id) {
    const [r, i] = id.split(":").map(Number);
    const p = staat.plan && staat.plan.plan.find(x => x.ronde === r);
    return { r, i, p };
  }
  const paren = p => p.transfers.map(t => [t.uit.id, t.in.id]);
  function planNegeer(id) {
    const { r, i, p } = planDeel(id);
    if (!p) return;
    const lijst = paren(p); lijst.splice(i, 1);
    staat.planKeuzes[r] = lijst; bewaarKeuzes();
    melding(`Transfer voor ronde ${r} genegeerd. De planner rekent de rondes daarna opnieuw uit.`);
    tekenMijn();
  }
  function planAnders(id) {
    const { r, i, p } = planDeel(id);
    if (!p) return;
    // Team op het moment van deze transfer: eerdere transfers van deze ronde al gedaan.
    let team = p.voor.slice();
    p.transfers.slice(0, i).forEach(t => (team = team.map(s => (s.id === t.uit.id ? t.in : s))));
    const alt = M.besteTransfers({ spelers: team, rondes: p.venster, budget: D.spelregels.budget, alternatieven: 20 }).alternatieven
      .filter(t => t.winst > 0.05);
    const huidig = p.transfers[i];
    const naamR = p.venster.length === 1 ? `ronde ${p.venster[0]}` : `rondes ${p.venster[0]}-${p.venster[p.venster.length - 1]}`;
    openModal(`<h2>Transfer voor ronde ${r}</h2>
      <p class="uitleg-klein">Transfers die je team punten opleveren over ${naamR}, de beste bovenaan.${huidig ? ` Nu gekozen: ${esc(huidig.uit.kort)} → ${esc(huidig.in.kort)} (+${nl1(huidig.winst)}).` : ""}</p>
      ${alt.length ? `<div class="alt-lijst">${alt.map(t => `
        <div class="transfer${huidig && huidig.uit.id === t.uit.id && huidig.in.id === t.in.id ? " gekozen" : ""}">
          <span class="t-uit">${shirt(t.uit.club)}<span><b>${esc(t.uit.kort)}</b><small>${t.uit.pos} · ${nl2(t.uit.prijs)}</small></span></span>
          <span class="pijl">→</span>
          <span class="t-in">${shirt(t.in.club)}<span><b>${esc(t.in.kort)}</b><small>${t.in.pos} · ${nl2(t.in.prijs)}</small></span></span>
          <span class="t-winst">+${nl1(t.winst)} <button type="button" class="knop klein" data-actie="plan-kies" data-id="${r}:${i}:${t.uit.id}:${t.in.id}">Kies</button></span>
        </div>`).join("")}</div>` : `<p class="leeg">Geen transfer die punten oplevert.</p>`}
      <p class="uitleg-klein">Binnen €${D.spelregels.budget} mln, max 1 per club en met een geldige formatie. Kies je een transfer, dan rekent de planner de rondes daarna opnieuw uit.</p>`, "wijd");
  }
  function planKies(id) {
    const [r, i, uitId, inId] = id.split(":");
    const p = planDeel(`${r}:${i}`).p;
    if (!p) return;
    const lijst = paren(p);
    lijst.splice(Number(i), 1, [uitId, inId]);
    staat.planKeuzes[r] = lijst; bewaarKeuzes();
    sluitModal();
    melding(`Gekozen voor ronde ${r}: ${speler(uitId).kort} → ${speler(inId).kort}.`);
    tekenMijn();
  }

  function doorvoeren() {
    const p = staat.plan && staat.plan.plan[0];
    if (!p) return;
    let ids = staat.mijn.ids.slice();
    p.transfers.forEach(t => (ids = ids.map(x => (x === t.uit.id ? t.in.id : x))));
    const sp = ids.map(speler).filter(Boolean);
    staat.mijn = { formatie: formatieUitSpelers(sp, staat.mijn.formatie), ids };
    if (p.transfers.some(t => !t.gratis)) localStorage.setItem("plan-gedaan", String(M.startRonde));
    delete staat.planKeuzes[p.ronde]; bewaarKeuzes();
    bewaarMijn();
    melding(`Doorgevoerd: ${p.transfers.map(t => `${t.uit.kort} → ${t.in.kort}`).join(", ")}. Vergeet niet de transfer ook in Coach van het Jaar te doen.`);
  }

  /* Deellink en code */
  function deellink() {
    const sp = mijnSpelers();
    const code = C.teamCode(sp.map(s => s.id), staat.mijn.formatie);
    const link = location.href.split("#")[0] + "#team=" + code;
    openModal(`<h2>Je team op een ander apparaat</h2>
      <p>Open deze link op je telefoon of computer. Je team wordt daar dan in de browser gezet. Er is geen account nodig en er wordt niets op een server bewaard.</p>
      <input type="text" class="deel-veld" id="deel-link" readonly value="${esc(link)}">
      <div class="knoppen">
        <button type="button" class="knop" data-actie="kopieer">Kopieer link</button>
        ${navigator.share ? `<button type="button" class="knop licht" data-actie="deel">Delen…</button>` : ""}
      </div>
      <p class="uitleg-klein">Alleen de code? <code>${esc(code)}</code>. Plak die op het andere apparaat bij <b>Code laden</b>. Let op: wie de link heeft, ziet je team.</p>`, "smal");
  }
  async function kopieer() {
    const inp = $("#deel-link");
    try { await navigator.clipboard.writeText(inp.value); melding("Link gekopieerd."); }
    catch (e) { inp.select(); document.execCommand && document.execCommand("copy"); melding("Link geselecteerd: kopieer hem met je toetsenbord of menu."); }
  }
  function codeLaden() {
    openModal(`<h2>Team laden</h2>
      <p>Plak hier de deellink of de code van je team.</p>
      <textarea id="code-veld" class="deel-veld" rows="3" placeholder="https://…#team=1.433… of 1.433…"></textarea>
      <div id="code-fout"></div>
      <div class="knoppen"><button type="button" class="knop" data-actie="code-ok">Laden</button></div>`, "smal");
  }
  function laadCode(tekst) {
    const t = C.leesTeamCode(tekst);
    if (!t || !D.spelregels.formaties[t.formatie]) return { fout: "Dit is geen geldige teamcode." };
    const gevonden = t.ids.filter(id => speler(id));
    return { formatie: t.formatie, ids: gevonden, mist: t.ids.length - gevonden.length };
  }
  function zetGeladen(t) {
    staat.mijn = { formatie: t.formatie, ids: t.ids.slice(0, 15) };
    staat.tWeergave = "mijn";
    sluitModal();
    bewaarMijn();
    zetWeergaveT("mijn");
    melding(`Team geladen (${t.ids.length} spelers)${t.mist ? `; ${t.mist} speler(s) niet meer gevonden` : ""}.`);
  }
  function vraagTeamLaden(code) {
    const t = laadCode(code);
    if (t.fout) return melding(t.fout);
    staat._teLaden = t;
    const namen = t.ids.map(speler).map(s => esc(s.kort)).join(", ");
    openModal(`<h2>Team uit link laden?</h2>
      <p>Formatie ${t.formatie}, ${t.ids.length} spelers: ${namen}.</p>
      ${staat.mijn ? `<div class="melding">Dit vervangt het team dat nu op dit apparaat staat.</div>` : ""}
      <div class="knoppen"><button type="button" class="knop" data-actie="link-ok">Laden</button><button type="button" class="knop licht" data-sluit>Annuleren</button></div>`, "smal");
  }
  function teamWissen() {
    openModal(`<h2>Team wissen?</h2><p>Je team wordt van dit apparaat verwijderd. Maak eerst een deellink als je het wilt bewaren.</p>
      <div class="knoppen"><button type="button" class="knop rood" data-actie="wissen-ok">Wissen</button><button type="button" class="knop licht" data-sluit>Annuleren</button></div>`, "smal");
  }

  /* ---------------- Spelers vergelijken ---------------- */
  const perMiljoen = x => (x.s.prijs ? x.v.totaal / x.s.prijs : 0);
  function wisselVergelijk(id, aan) {
    staat.vergelijk = staat.vergelijk.filter(x => x !== id);
    if (aan) {
      if (staat.vergelijk.length >= 3) {
        melding("Je kunt maximaal 3 spelers vergelijken.");
        const cb = $(`[data-vergelijk="${id}"]`); if (cb) cb.checked = false;
        return;
      }
      staat.vergelijk.push(id);
    }
    const rij = $(`tr[data-speler="${id}"]`); if (rij) rij.classList.toggle("gekozen", aan);
    tekenVergelijkbalk();
  }
  function tekenVergelijkbalk() {
    const n = staat.vergelijk.length;
    const balk = $("#s-vergelijk");
    balk.hidden = n === 0;
    if (!n) return;
    balk.innerHTML = `<span>${staat.vergelijk.map(id => esc(speler(id).kort)).join(", ")}</span>
      <button type="button" class="knop" data-actie="vergelijk"${n < 2 ? " disabled" : ""}>Vergelijk${n < 2 ? " (kies er nog 1)" : ` (${n})`}</button>
      <button type="button" class="knop licht" data-actie="vergelijk-wis">Wis</button>`;
  }
  function toonVergelijk() {
    const h = horizon();
    const sps = staat.vergelijk.map(speler);
    const vs = sps.map(s => ({ s, v: M.verwachting(s, h) }));
    const r0 = M.startRonde;
    const rondes = [];
    for (let r = r0; r <= Math.min(M.laatsteRonde(), r0 + 4); r++) rondes.push(r);
    // Rij met de beste waarde vetgedrukt
    const rij = (naam, f, fmt, hoogIsBeter = true) => {
      const w = vs.map(f);
      const best = hoogIsBeter ? Math.max(...w) : Math.min(...w);
      return `<tr><th class="links">${naam}</th>${w.map(x => `<td class="${x === best && w.some(y => y !== best) ? "beste" : ""}">${fmt(x)}</td>`).join("")}</tr>`;
    };
    const getal = x => String(Math.round(x));
    openModal(`<h2>Spelers vergelijken</h2>
      <div class="tabel-wrap"><table class="opbouw vergelijk">
        <thead><tr><th></th>${vs.map(({ s }) => `<th><div class="v-kop">${shirt(s.club)}<b>${esc(s.kort)}</b><small>${esc(afk(s.club))} · ${s.pos}</small></div></th>`).join("")}</tr></thead>
        <tbody>
          ${rij("Prijs (€ mln)", x => x.s.prijs, nl2, false)}
          ${rij("Rating", x => x.v.rating, getal)}
          ${rij(`Verw. punten (${esc(korteHorizon(h))})`, x => x.v.totaal, nl1)}
          ${rij("Verw. punten per €M", perMiljoen, nl2)}
          ${rij("CVHJ-punten seizoen", x => x.s.pts, getal)}
          ${D.cvhjLijst ? rij("Officiële CVHJ-punten", x => x.s.ptsCvhj || 0, getal) : ""}
          ${D.cvhjLijst ? `<tr><th class="links">% coaches</th>${vs.map(({ s }) => `<td>${s.pctCoaches !== undefined ? nl1(s.pctCoaches) + "%" : "-"}</td>`).join("")}</tr>` : ""}
          ${rij("Seizoenspunten per €M", x => (x.s.prijs ? x.s.pts / x.s.prijs : 0), nl1)}
          ${rij("Minuten", x => x.s.min, getal)}
          ${rij("Goals", x => x.s.g, getal)}
          ${rij("Assists", x => x.s.a, getal)}
          ${rij("xG per 90", x => x.s.xg90, nl2)}
          ${rij("xA per 90", x => x.s.xa90, nl2)}
          ${rij("Speelkans (laatste rondes)", x => x.s.pSpeel, pct)}
          ${D.carriere ? `<tr><th class="links">Leeftijd</th>${vs.map(({ s }) => `<td>${s.tm && leeftijd(s.tm.geb) ? leeftijd(s.tm.geb) : "-"}</td>`).join("")}</tr>
          <tr><th class="links">Marktwaarde</th>${vs.map(({ s }) => `<td>${miljoen(s.tm && s.tm.mw)}${s.tm && s.tm.mw && mwPeil(s.tm) ? `<small>${mwPeil(s.tm)}</small>` : ""}</td>`).join("")}</tr>
          ${rij("Competitiegoals vorig seizoen", x => vorigSeizoen(x.s).g, getal)}
          ${rij("Competitie-assists vorig seizoen", x => vorigSeizoen(x.s).a, getal)}
          ${rij("Competitieduels carrière", x => carriereRijen(x.s).filter(r => r.comp.type === "L").reduce((t, r) => t + r.w, 0), getal)}` : ""}
          ${rij("Gele kaarten", x => x.s.geel, getal, false)}
          <tr><th class="links">Status</th>${vs.map(({ s }) => { const st = M.status(s, h); return `<td><span class="bol ${st.kleur} stil"></span> <small>${esc(st.redenen[0] ? st.redenen[0].tekst : "")}</small></td>`; }).join("")}</tr>
          ${rondes.map(r => `<tr><th class="links">r${r}</th>${vs.map(({ s }) => {
            const ms = M.programma(s.club, [r]);
            return `<td>${nl1(M.puntenRonde(s, r))} <small>${ms.map(m => `${esc(afk(m.tegen))} ${m.thuis ? "t" : "u"}`).join("+") || "–"}</small></td>`;
          }).join("")}</tr>`).join("")}
        </tbody></table></div>
      <p class="uitleg-klein">Vet = beste van de ${vs.length}. Verwachte punten per ronde met de tegenstander (t = thuis, u = uit).</p>`, "wijd");
  }

  function vorigSeizoen(sp) {
    const ci = D.carriere;
    const jaar = parseInt(ci.huidigSeizoen, 10) - 1;
    return carriereRijen(sp).filter(r => r.comp.type === "L" && parseInt(r.seizoen, 10) === jaar)
      .reduce((t, r) => ({ g: t.g + r.g, a: t.a + r.a }), { g: 0, a: 0 });
  }

  /* ---------------- Acties ---------------- */
  const ACTIES = {
    "tb-ronde": id => { staat.tbRonde = Number(id); tekenTerugblik(); },
    "schema-club": club => {
      $("#w-club").value = club; localStorage.setItem("w-club", club);
      $("#w-filter").value = "komend"; localStorage.setItem("w-filter", "komend");
      tekenWedstrijden(); zetWeergaveW("lijst"); window.scrollTo(0, 0);
    },
    "start-beste": () => {
      const b = besteVoorMijn();
      staat.mijn = { formatie: b.formatie, ids: b.spelers.map(s => s.id) };
      bewaarMijn();
      melding("De beste opstelling staat nu als je team. Pas hem aan naar je echte CVHJ-team.");
    },
    "start-leeg": () => { staat.mijn = { formatie: "4-3-3", ids: [] }; bewaarMijn(); },
    "beste-overnemen": () => {
      const t = staat.team;
      const ids = t.regels.map(r => r.speler).filter(Boolean).map(s => s.id);
      if (staat.mijn && staat.mijn.ids.length) {
        staat._teLaden = { formatie: t.formatie, ids, mist: 0 };
        openModal(`<h2>Beste opstelling als mijn team?</h2><p>Dit vervangt het team dat je nu hebt.</p>
          <div class="knoppen"><button type="button" class="knop" data-actie="link-ok">Vervangen</button><button type="button" class="knop licht" data-sluit>Annuleren</button></div>`, "smal");
      } else zetGeladen({ formatie: t.formatie, ids, mist: 0 });
    },
    "mijn-speler": id => mijnSpelerMenu(id),
    "wedstrijd-uitleg": id => wedstrijdUitleg(id),
    "bank-zet": id => {
      const r = staat._indeling.ronde, sp = speler(id);
      staat.bankKeuze[r] = Object.assign({}, staat.bankKeuze[r], { [sp.pos]: id });
      bewaarBank(); sluitModal(); tekenMijn();
    },
    "bank-auto": r => { delete staat.bankKeuze[r]; bewaarBank(); sluitModal(); tekenMijn(); },
    "plan-negeer": id => planNegeer(id),
    "plan-anders": id => planAnders(id),
    "plan-kies": id => planKies(id),
    "plan-herstel-alles": () => { staat.planKeuzes = {}; bewaarKeuzes(); tekenMijn(); },
    "plan-herstel": r => { delete staat.planKeuzes[r]; bewaarKeuzes(); tekenMijn(); },
    "mijn-leeg": pos => {
      if (staat.mijn.ids.length >= 15) {
        const a = teamAdvies(mijnSpelers(), staat.mijn.formatie);
        openModal(`<h2>Je team is al vol</h2><p>Je hebt al 15 spelers, dus je kunt geen ${LINIE_NAAM[pos][0]} toevoegen.
          Vervang een speler die te veel is (rode rand) of een andere speler door een ${LINIE_NAAM[pos][0]}.</p>
          ${a ? `<p class="uitleg-klein">${esc(a.tekst)}</p>` : ""}
          <div class="knoppen"><button type="button" class="knop" data-sluit>Oké</button></div>`, "smal");
        return;
      }
      openMijnKiezer(pos, null);
    },
    "vervang": id => openMijnKiezer(speler(id).pos, id),
    "verwijder": id => { staat.mijn.ids = staat.mijn.ids.filter(x => x !== id); sluitModal(); bewaarMijn(); },
    "mijn-kies": id => mijnKies(id),
    "doorvoeren": () => doorvoeren(),
    "deellink": () => deellink(),
    "kopieer": () => kopieer(),
    "deel": () => navigator.share({ title: "Mijn CVHJ-team", url: $("#deel-link").value }).catch(() => {}),
    "code-laden": () => codeLaden(),
    "code-ok": () => {
      const t = laadCode($("#code-veld").value);
      if (t.fout) { $("#code-fout").innerHTML = `<div class="melding fout">${esc(t.fout)}</div>`; return; }
      zetGeladen(t);
    },
    "link-ok": () => zetGeladen(staat._teLaden),
    "team-wissen": () => teamWissen(),
    "wissen-ok": () => { staat.mijn = null; sluitModal(); bewaarMijn(); },
    "vergelijk": () => toonVergelijk(),
    "carriere-meer": (id, knop) => { $$(".meer-car").forEach(r => (r.hidden = false)); knop.hidden = true; },
    "vergelijk-wis": () => { staat.vergelijk = []; tekenSpelers(); },
  };

  /* ---------------- Tab 3: spelers ---------------- */
  function tekenSpelers() {
    const h = horizon();
    const q = zoekVorm($("#s-zoek").value.trim());
    const pos = $("#s-pos").value;
    const club = $("#s-club").value;
    const fit = $("#s-fit").checked;
    let lijst = D.spelers
      .filter(s => !pos || s.pos === pos)
      .filter(s => !club || s.club === club)
      .filter(s => zoekPast(s, q))
      .filter(s => !fit || !C.inactief(s))
      .map(s => ({ s, v: M.verwachting(s, h) }));
    // Verrassingen: weinig gekozen (< 10% coaches) en bij de beste 15% op rating per positie.
    if ($("#s-verrassing").checked && D.cvhjLijst) {
      const grens = verrassingsGrens(h);
      lijst = lijst.filter(x => x.s.pctCoaches !== undefined && x.s.pctCoaches < 10 && x.v.rating >= grens[x.s.pos]);
    }
    const { veld, op } = staat.sorteer;
    const spr = x => (x.spr = x.spr || M.spreiding(x.s, h.rondes, 800));
    // Spreiding sorteren: hoogste ondergrens (10%-grens) bovenaan, dan het gemiddelde.
    const waarde = x => veld === "risico" ? spr(x).p10 + spr(x).gem / 1000 : veld === "rating" ? x.v.rating : veld === "ep" ? x.v.totaal : veld === "pm" ? perMiljoen(x) : veld === "naam" ? x.s.naam : veld === "pct" ? (x.s.pctCoaches ?? -1) : x.s[veld];
    lijst.sort((a, b) => {
      const va = waarde(a), vb = waarde(b);
      const c = typeof va === "string" ? va.localeCompare(vb, "nl") : va - vb;
      return (op ? c : -c) || b.v.rating - a.v.rating;
    });
    const totaal = lijst.length;
    lijst = lijst.slice(0, staat.zichtbaar);
    $("#s-tabel tbody").innerHTML = lijst.map((x, i) => { const { s, v } = x; return `
      <tr data-speler="${s.id}"${staat.vergelijk.includes(s.id) ? ' class="gekozen"' : ""}>
        <td class="vk"><input type="checkbox" data-vergelijk="${s.id}" aria-label="Vergelijk ${esc(s.naam)}"${staat.vergelijk.includes(s.id) ? " checked" : ""}></td>
        <td class="nr">${i + 1}</td>
        <td class="links speler-cel">${shirt(s.club)}<span><b>${esc(s.naam)}</b><small>${esc(s.club)} · ${s.pos}</small></span></td>
        <td>${nl2(s.prijs)}${s.prijsBron === "geschat" ? "<sup title='geschat'>*</sup>" : ""}</td>
        <td class="rating">${v.rating}</td>
        <td>${nl1(v.totaal)}</td>
        <td>${s.prijs ? nl2(perMiljoen({ s, v })) : "-"}</td>
        <td>${spreidingCel(x, h)}</td>
        <td class="breed">${s.pctCoaches !== undefined ? nl1(s.pctCoaches) + "%" : "-"}</td>
        <td class="breed">${s.pts}</td>
        <td class="breed">${s.min}</td>
        <td class="breed">${s.g}</td>
        <td class="breed">${s.a}</td>
        <td class="breed">${s.geel}</td>
        <td>${bolletje(s)}</td>
      </tr>`; }).join("");
    $("#s-meer").innerHTML = (totaal > lijst.length ? `<button type="button" class="knop" data-meer="1">Toon meer (${totaal - lijst.length} over)</button>` : "") +
      `<p class="uitleg-klein">${totaal} spelers. Prijs in € mln, * = geschatte prijs. Ptn/€M = verwachte punten per miljoen. Tik op een speler voor de opbouw van de rating, of vink 2 of 3 spelers aan om ze te vergelijken.</p>`;
    tekenVergelijkbalk();
  }

  // Bandbreedte (8 van de 10 keer) over de horizon, met zeker/riskant.
  function spreidingCel(x, h) {
    const sp = x.spr || (x.spr = M.spreiding(x.s, h.rondes, 800));
    if (!sp.wedstrijden || sp.gem < 0.3) return "-";
    const lab = C.risicoLabel(sp);
    return `<span class="band">${Math.round(sp.p10)}–${Math.round(sp.p90)}</span>${lab ? ` <span class="risico ${lab.id}" title="${lab.naam}">${lab.naam[0]}</span>` : ""}`;
  }

  // Rating-grens per positie: de beste 15% van de kiesbare spelers.
  function verrassingsGrens(h) {
    const grens = {};
    ["K", "V", "M", "A"].forEach(p => {
      const r = D.spelers.filter(s => s.pos === p && !C.inactief(s)).map(s => M.verwachting(s, h).rating).sort((a, b) => b - a);
      grens[p] = r.length ? r[Math.floor(r.length * 0.15)] : 0;
    });
    return grens;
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
      <p>De app voorspelt Eredivisie-wedstrijden, rekent per speler uit hoeveel punten hij naar verwachting scoort volgens de spelregels van <b>Coach van het Jaar</b> (klassiek) stelt daarmee de beste CVHJ-opstelling samen en helpt je met je eigen team en transfers.
      De data komt uit de officiële Eredivisie Fantasy-gegevens (via TopMarx/eredivisie) en wordt twee keer per dag automatisch ververst.</p>

      <h3>1. Wedstrijdvoorspellingen</h3>
      ${D.model === "poisson" ? `<div class="melding">Het uitslagenmodel ontbreekt in deze data. De app gebruikt nu een eenvoudig vervangend model: aanval- en verdedigingssterkte uit de uitslagen van dit seizoen.</div>` : ""}
      <p>Elk team krijgt een <b>aanvalssterkte</b> (hoeveel het scoort vergeleken met een gemiddeld Eredivisie-team; 1,30 = 30% meer goals) en een <b>verdedigingssterkte</b> (hoeveel het tegen krijgt; lager is beter).
      Die worden geschat uit alle uitslagen van dit en vorig seizoen, waarbij recente wedstrijden zwaarder tellen: een wedstrijd van 90 dagen geleden telt half. Elk team begint met een paar "denkbeeldige" wedstrijden op zijn startwaarde, zodat één grote uitslag niet alles bepaalt. Promovendi starten op het niveau van de laagst geëindigde clubs van vorig seizoen. Ook het thuisvoordeel wordt geschat.</p>
      <p>Verwachte goals thuisploeg = gemiddelde × thuisvoordeel × aanval thuis × verdediging uit (en andersom voor de uitploeg). Daarna geeft een Poisson-verdeling (met de Dixon-Coles-correctie, die 0-0 en 1-1 iets vaker maakt) de kans op elke uitslag. Opgeteld geven die de kansen op winst, gelijk en verlies, en op een clean sheet.</p>
      <p>De getoonde voorspelling is de uitslag met de grootste kans. Dat is vaak 1-1 of 2-1, ook als een team duidelijk favoriet is, omdat geen enkele uitslag echt waarschijnlijk is (meestal 8 tot 15%). Kijk daarom vooral naar de kansbalk.</p>
      <p>Voor gespeelde wedstrijden zie je de voorspelling zoals die <b>vóór die ronde</b> was, zonder de uitslag zelf te kennen. Zo zie je eerlijk hoe goed het model is. "Toto goed" betekent winst/gelijk/verlies juist voorspeld. Daarvoor telt de <b>toto-tip</b>: de uitkomst (thuis, gelijk of uit) met de grootste kans. Die kan afwijken van de voorspelde uitslag. Bijvoorbeeld: 1-1 is de meest waarschijnlijke exacte uitslag, maar de uitploeg heeft 45% kans om te winnen en gelijkspel maar 30%. Dan is de toto-tip "uit", en een uitslag van 0-1 is toto goed, al was 1-1 voorspeld.</p>
      ${toetsTekst()}
      <p>Het <b>Elo</b>-getal bij de clubs is een tweede, eenvoudige teamrating (1500 = gemiddeld): na elke wedstrijd krijgt de winnaar punten van de verliezer, meer als de winst onverwacht was. Het is makkelijk te lezen, maar de voorspellingen zelf komen uit het model hierboven, omdat dat in de terugtoets beter scoorde.</p>

      <h3>2. Verwachte CVHJ-punten per speler</h3>
      <p>Voor elke komende wedstrijd van zijn club wordt per speler berekend:</p>
      <ul>
        <li><b>Minuten en speelkans</b>: zijn gemiddelde minuten van de laatste rondes, maal de kans om te spelen (blessures en schorsingen uit de bron, en hoe vaak hij de laatste rondes speelde). Die kans is getoetst op eerdere rondes: wie de laatste vijf rondes altijd speelde, speelt in de praktijk zo'n 91% van de wedstrijden (onverwachte blessures, kaarten, rotatie). De app rekent daarom nooit met 100%.</li>
        <li><b>Winst/gelijk</b>: kans op winst × 3 + kans op gelijk × 1, uit de wedstrijdvoorspelling, als hij speelt.</li>
        <li><b>Goals en assists</b>: eigen verwachte goals (xG90) en assists (xA90) per 90 minuten × minuten × punten voor zijn positie × de <b>tegenstanderfactor</b>: hoeveel goals zijn team in deze wedstrijd naar verwachting maakt, gedeeld door wat het tegen een gemiddelde tegenstander maakt. Thuis tegen de zwakste verdediging is dat bijvoorbeeld 1,4: 40% meer goals en assists dan normaal.</li>
        <li><b>Clean sheet</b> (keepers en verdedigers): kans dat de ploeg de hele wedstrijd geen goal tegen krijgt, als hij speelt. CVHJ geeft de clean sheet voor de hele wedstrijd, ook aan een invaller; dat bleek uit een vergelijking met de officiële punten.</li>
        <li><b>Reddingen</b> (keepers): reddingen per 90 minuten, meer tegen een sterke aanval; 1 punt per 5.</li>
        <li><b>Kaarten</b>: eigen gele en rode kaarten per 90 minuten (naar het gemiddelde getrokken) × −3 en −8.</li>
      </ul>
      <p><b>Penalty's.</b> Een benutte penalty levert in CVHJ 4 punten op <i>in plaats van</i> de goalpunten (een aanvaller krijgt dus 4 in plaats van 6, een middenvelder 4 in plaats van 8). Onze bron telt een penalty als gewone goal. Wie de penalty's neemt, leidt de app daarom af uit het verschil tussen de officiële CVHJ-punten en onze eigen telling. Bij een penaltynemer telt het deel van zijn verwachte goals dat uit penalty's komt voor 4 punten. Gemiste penalty's (−2) en gestopte penalty's (+4) staan wel in de bron. Ze tellen mee in de punten tot nu toe, maar zijn niet apart voorspeld.</p>

      <h3>3. Verwachte goals (xG90 en xA90)</h3>
      <p>Echte xG gebruikt schotgegevens die niet gratis zijn. Deze app gebruikt een eigen, eenvoudigere versie: het geschatte onderliggende tempo van goals en assists per 90 minuten.</p>
      <ul>
        <li>Recente wedstrijden wegen iets zwaarder: een wedstrijd van 40 rondes geleden telt half. Binnen dit seizoen telt dus bijna elke wedstrijd even zwaar.</li>
        <li><b>Carrière</b>: vorige seizoenen tellen mee (vorig seizoen volledig, twee terug half, drie terug een kwart), alleen in de nationale competitie. Bekers en Europees voetbal tellen niet mee, omdat de tegenstand daar te wisselend is. Samen tellen ze voor hoogstens ${D.carriere ? D.carriere.maxMinuten : 3000} minuten, zodat een oud topseizoen het lopende seizoen niet overstemt.</li>
        <li>Hoe meer minuten een speler dit seizoen maakt, hoe minder vorige seizoenen meetellen: na ${D.carriere && D.carriere.afnameMinuten ? D.carriere.afnameMinuten : 900} minuten dit seizoen (zo'n 10 volle wedstrijden) nog half. Bij elke speler staat onder <b>Zo is de rating berekend</b> hoeveel van zijn goalcijfer uit vorige seizoenen komt, en wat het zonder zou zijn. Voor een vaste basisspeler steunt het goalcijfer halverwege het seizoen voor ongeveer 37% op dit seizoen en 32% op vorige seizoenen, de rest is het positiegemiddelde. In de terugtoets (rondes 6-17) voorspelde die verdeling iets beter dan de oude, waarin vorige seizoenen zwaarder telden. Vorige seizoenen helemaal weglaten maakte de voorspellingen duidelijk slechter.</li>
        <li>Goals en assists uit een andere competitie worden omgerekend naar de Eredivisie met een ruwe sterktefactor, bijvoorbeeld Premier League × 1,35, Bundesliga × 1,3, België × 0,95 en onbekende competities × 0,75. In de terugtoets hielp de carrièredata het meest van alles; de factoren zelf maakten weinig verschil, omdat weinig spelers uit het buitenland komen.</li>
        <li>Iedereen wordt naar het gemiddelde van zijn positie getrokken (1000 minuten voor goals, 1700 voor assists). Eén goal in een invalbeurt maakt van een verdediger dus geen spits.</li>
      </ul>
      <p>Hetzelfde idee (terugtrekken naar het positiegemiddelde) geldt voor kaarten en reddingen, met 900 minuten.</p>
      <p><b>Carrièredata bekijken</b>: tik op een speler. Onder "Carrière" staan leeftijd, marktwaarde en per seizoen club, competitie, wedstrijden, minuten, goals en assists, met in de kolom "Telt mee" hoe zwaar dat seizoen in zijn verwachte goals weegt. De bron is een gratis Transfermarkt-dataset die tot en met 2025/26 loopt en de Eerste Divisie mist; dit seizoen komt uit de Eredivisie-data. Bij spelers vergelijken staan leeftijd, marktwaarde en de cijfers van vorig seizoen erbij.</p>
      <div class="melding"><b>Let op bij de marktwaarde.</b> De marktwaarde komt uit de gratis Transfermarkt-dataset, niet live van de website. Die dataset wordt niet elke dag bijgewerkt, zodat een nieuwe waardering op transfermarkt.co.uk${D.carriere && D.carriere.peildatum ? ` (de nieuwste in onze data is van ${korteDatum(D.carriere.peildatum)})` : ""} hier pas later of soms helemaal niet verschijnt. Bij elke speler staat daarom de <b>peildatum</b>: de datum van de waardering die de app gebruikt. Wijkt die af van de website, dan geldt de website. De marktwaarde telt niet mee in de verwachte punten of de ratings; hij is alleen ter informatie.</div>

      <h3>4. Rating (onze "ELO" voor spelers)</h3>
      <p>Echte ELO is gemaakt voor teams die tegen elkaar spelen, niet voor spelers. Daarom gebruikt de app een eigen <b>rating</b>: de verwachte CVHJ-punten per speelronde × 100 over de gekozen horizon. Rating 450 betekent dus 4,5 verwachte punten per ronde.</p>
      <p>Omdat de rating op CVHJ-punten draait, komen de spelregels er vanzelf in: een keeper scoort zelden en krijgt daarom meestal een lagere rating dan een goede spits, terwijl een verdediger van een sterke club veel clean sheets pakt. Tik op een speler om de opbouw per wedstrijd te zien.</p>
      <p>De <b>horizon</b> kies je zelf: alleen de volgende ronde, de rest van de periode, of 3 of 5 rondes vooruit. Zo zie je ook het programma van de tegenstanders.</p>

      <h3>5. Mijn team</h3>
      <p>Op het tabblad <b>Mijn team</b> zet je je echte CVHJ-team neer: 15 spelers, 11 basisspelers in een formatie en 1 reserve per linie, maximaal 1 per club en samen maximaal €${D.spelregels.budget} mln. Je kunt beginnen met de beste opstelling en die aanpassen, of zelf spelers kiezen. Tik op een speler om hem te vervangen; de kiezer zet bovenaan de spelers die je team de meeste verwachte punten opleveren (het getal met + of −).</p>
      <p>Volgens de spelregels mag je elke ronde onbeperkt schuiven tussen basis en bank. De app kiest daarom per ronde in elke linie de reserve die je de meeste verwachte punten oplevert. Daarbij telt de <b>invalregel</b>: speelt een basisspeler niet, dan valt de reserve van zijn linie automatisch in en telt hij voor 100%; alleen als alle basisspelers van de linie spelen, telt de reserve voor de helft. Een reserve met een goede kans om te spelen is dus meer waard dan de helft van zijn punten, zeker als er in de basis van die linie twijfelgevallen staan. Meestal komt de speler met de minste verwachte punten op de bank. Dat gaat op de verwachte punten voor die ene ronde, dus inclusief de wedstrijdvoorspelling: wie een zware tegenstander heeft, zakt eerder naar de bank. Kies bij <b>Opstelling voor</b> de ronde die je wilt zien.</p>
      <p><b>Drie instellingen, drie vragen.</b> <b>Opstelling voor</b> = welke ronde je op het veld ziet (wie speelt en wie op de bank zit; dat verschilt per ronde). <b>Horizon</b> = over hoeveel rondes de app punten optelt: de totalen, de ratings, de kiezer bij een transfer en het programma als je op een speler tikt (daar minimaal 3 en maximaal 6 rondes). <b>Elke transfer kijkt vooruit</b> (in de transferplanner) = hoe ver de planner per transfer vooruitkijkt; de planner rekent ronde voor ronde, dus daar hoort een eigen, korte termijn bij.</p>
      <p>Tik je in Mijn team op een speler, dan zie je zijn programma met gekleurde bolletjes: hoe makkelijk elke wedstrijd is voor zijn positie. Voor keepers en verdedigers telt de kans op een clean sheet, voor middenvelders en aanvallers de verwachte goals van zijn club, vergeleken met alle wedstrijden in die rondes (groen = beste derde, rood = zwaarste derde).</p>
      <p>Wil je zelf kiezen? Tik op een basisspeler en kies <b>Op de bank in ronde …</b>. Hij ruilt dan met de reserve van zijn linie. De app laat zien hoeveel punten jouw keuze naar verwachting kost; met <b>Automatisch kiezen</b> zet je het terug. Je keuze geldt per ronde en wordt in je browser bewaard.</p>
      <p><b>Opslaan zonder account.</b> Je team wordt alleen in je eigen browser bewaard (localStorage), niet op een server. Op een ander apparaat zet je het met <b>Deellink</b>: die link bevat je formatie en spelers als korte code. Open hem op je telefoon of computer, of plak hem bij <b>Code laden</b>. Wis je je browsergegevens, dan is het team weg, dus bewaar de link ergens. Wie de link heeft, ziet je team, maar kan er niets aan veranderen.</p>
      <p><b>Als de data verandert.</b> Je opgeslagen team verandert niet mee als een positie in de data wordt aangepast of een speler uit de bron verdwijnt. Bij het openen controleert de app je team daarom opnieuw. Verdwenen spelers haalt hij weg. Staat een linie te vol, dan kiest hij de formatie die het best past. Wat hij niet zelf kan beslissen, zoals welke speler eruit moet, meldt hij onder "Wat te doen": de spelers die te veel zijn krijgen een rode rand en tellen niet mee in de punten. Een team kan nooit meer dan 15 spelers krijgen.</p>
      <p>Het kaartje <b>t.o.v. beste opstelling</b> vergelijkt je team met de beste opstelling binnen €${D.spelregels.budget} mln over dezelfde horizon. Die beste opstelling zie je zelf via de knop <b>Beste opstelling</b> bovenaan.</p>

      <h3>6. Transferplanner</h3>
      <p>Onder je team rekent de planner per ronde uit welke transfer de meeste punten oplevert, volgens de CVHJ-regels:</p>
      <ul>
        <li>Na elke speelronde 1 transfer; vóór de eerste ronde van een nieuwe periode 3. Transfers sparen kan niet.</li>
        <li>Inactieve spelers (vertrokken, verhuurd of niet meer in het spel) vervang je gratis. De planner doet dat eerst en telt het niet als transfer.</li>
        <li>Na elke transfer blijft het team geldig: €${D.spelregels.budget} mln, 1 per club, 2 keepers en een geldige formatie met 1 reserve per linie. Een verdediger voor een middenvelder ruilen mag dus als je formatie daarna nog bestaat.</li>
        <li>Onder elke transfer staat <b>Waarom?</b>: de verwachte punten van beide spelers per ronde met de tegenstander, en de belangrijkste redenen, zoals blessure of weinig speeltijd, speelkans, programma (winkans), waar het verschil in punten vandaan komt (goals, assists, clean sheets), vorm en prijsverschil. Het totaal voor je team kan iets afwijken van het verschil tussen de twee spelers, omdat per linie één speler reserve staat: die telt voor de helft, of helemaal als hij invalt voor een basisspeler die niet speelt.</li>
        <li>Ben je het niet eens met een advies? Kies <b>Negeren</b> om die transfer over te slaan, of <b>Andere kiezen</b> voor een lijst met andere transfers die punten opleveren, de beste bovenaan. Met <b>+ Zelf een transfer kiezen</b> vul je een ronde zonder advies. De planner rekent de rondes daarna opnieuw uit met jouw keuze. Met <b>Advies terugzetten</b> haal je een eigen keuze weg.</li>
      </ul>
      <p><b>Hele route samen</b> (standaard). De planner kijkt over alle rondes tot het gekozen einde en zoekt de <b>volgorde</b> van transfers die samen de meeste punten oplevert: de 3 transfers aan het begin van een periode plus 1 per ronde. Hij houdt daarbij steeds de 8 beste routes open en probeert per ronde de beste losse transfers (over de hele rest, over de komende 2 rondes en over alleen deze ronde) en aan het begin van een periode combinaties van 2 of 3. Zo ziet hij dingen die je per ronde mist:</p>
      <ul>
        <li><b>Club speelt niet</b> (0 wedstrijden in een ronde, bijvoorbeeld door een uitgestelde wedstrijd): die spelers halen die ronde 0 punten. De planner kan zo'n speler vlak ervoor verkopen en later terughalen.</li>
        <li><b>Club speelt twee keer</b> (een inhaalwedstrijd in dezelfde ronde): de verwachte punten van beide wedstrijden tellen op, dus twee keer kans op goals, assists en clean sheets. De planner haalt zulke spelers op tijd.</li>
        <li>Een transfer met het label <b>tijdelijk</b> haalt de route later weer terug; de winst geldt voor de rondes dat de speler in je team zit.</li>
      </ul>
      <p>Boven het plan staat welke rondes een afwijkend programma hebben, en per ronde welke spelers uit je team dan niet of twee keer spelen. Het programmaschema bij Wedstrijden toont dat ook (– = speelt niet, 2× = twee wedstrijden).</p>
      <p><b>Per transfer een paar rondes vooruit</b> is de oude manier: per ronde de ruil die over de komende rondes (instelbaar, standaard 3) de meeste punten toevoegt, zonder vooruit te plannen. Een verkochte speler koopt hij dan niet terug.</p>
      <p>Bij beide geldt: per ronde de sterkste elf en de invalregel voor de reserves, en een transfer moet minstens 0,5 punt opleveren. Het blijft een zoektocht, geen garantie op het allerbeste plan, maar de route vindt in de proef op echte data steeds minstens zoveel punten als de oude manier.</p>
      <p>Met <b>Doorvoeren in mijn team</b> neem je de transfer van de eerstvolgende ronde over. De app weet niet wat je in Coach van het Jaar zelf al hebt gedaan: heb je je transfer voor deze ronde al gebruikt, vink dan <b>Transfer al gedaan</b> aan, dan begint het plan een ronde later.</p>
      <p>Verder vooruit dan een paar rondes worden verwachtingen onzekerder: blessures, schorsingen en vorm zijn dan nog niet bekend.</p>

      <h3>6b. Terugblik</h3>
      <p>Onder de planner staat per afgelopen ronde wat er verwacht werd naast wat je spelers echt haalden, met een staafje per ronde (licht = verwacht, groen = echt). Daaronder de keuzes die goed of slecht uitpakten: je bankkeuze (had een andere reserve meer opgeleverd?), je transfers (de nieuwe speler tegenover de verkochte) en de grootste mee- en tegenvallers.</p>
      <p>De app bewaart vanaf nu je team per ronde in deze browser, zolang de deadline van die ronde nog niet voorbij is. Open de app dus even na je transfer. Voor rondes van vóór dat moment zie je hoe je <b>huidige</b> team het deed. De verwachting komt uit het archief (wat de app toen voorspelde) of, voor oudere rondes, nagerekend met alleen de data van vóór die ronde; daar zit het blessurenieuws van toen niet in.</p>

      <h3>6c. Spreiding: zeker of riskant</h3>
      <p>Naast het gemiddelde laat de app zien hoe ver de punten kunnen uitschieten. Elke wedstrijd wordt 2.000 tot 4.000 keer nagespeeld (Monte Carlo): een uitslag uit de verwachte goals van beide ploegen, of de speler speelt, en zijn goals en assists als deel van de goals van zijn ploeg. Winst, clean sheet en goals hangen zo logisch samen. Het gemiddelde blijft gelijk aan de verwachte punten.</p>
      <ul>
        <li><b>8 van de 10 keer</b>: tussen deze twee getallen valt het aantal punten in 80% van de simulaties.</li>
        <li><b>Zeker / Gemiddeld / Riskant</b>: hoe groot de spreiding is ten opzichte van het gemiddelde. Een vaste verdediger van een topclub is zeker; een aanvaller die het van goals moet hebben, of een speler die vaak op de bank zit, is riskant.</li>
        <li>In de spelerslijst staat de kolom <b>Spreiding</b> (over de horizon); sorteer erop voor de spelers met de hoogste ondergrens (de 10%-grens): die halen ook in een slechte week nog punten. Bij Mijn team staat de bandbreedte van je hele team, met de invalregel.</li>
      </ul>

      <h3>7. De beste opstelling</h3>
      <p>Bij <b>Beste opstelling</b> stelt de app zelf het team met de meeste verwachte punten samen. Door de regel "1 per club" kun je niet zomaar de 15 hoogste ratings pakken. De app lost het daarom op als een <b>toewijzingsprobleem</b>: elke club mag op hoogstens één plek, en de app zoekt met de Hongaarse methode de verdeling met de meeste verwachte punten. Met het vinkje <b>max €32 mln</b> krijgt elke miljoen een strafprijs die stapsgewijs omhoog gaat tot de selectie binnen budget valt; daarna probeert de app nog losse wissels die binnen het budget passen.</p>
      <p>De keuzelijst toont de verwachte punten per formatie, en "Beste formatie" kiest automatisch de hoogste. Met <b>Opstelling bewerken</b> zet je spelers vast (🔒) en wordt de rest eromheen geoptimaliseerd. Met <b>Gebruik als mijn team</b> neem je de opstelling over als je eigen team.</p>
      <p>De <b>teamrating</b> is 100 × de verwachte teampunten per ronde: de basisspelers volledig, en de reserves met de invalregel (de helft, of alles als hij invalt voor een basisspeler die niet speelt). De app houdt bij het samenstellen rekening met die regel.</p>

      <h3>8. Programmaschema</h3>
      <p>Bij <b>Wedstrijden</b> schakel je tussen de lijst en het <b>Programma</b>: per club de tegenstanders per ronde, gekleurd van makkelijk (groen) tot zwaar (rood). Kies waarvoor je kijkt: <b>winst</b> (winkans, telt voor iedereen), <b>goals maken</b> (verwachte goals van de club, belangrijk voor aanvallers en middenvelders) of <b>clean sheet</b> (kans dat de tegenstander niet scoort, voor keepers en verdedigers). Tik in de lijst op een wedstrijd (<b>Waarom?</b>) voor de uitleg van de voorspelling: hoe de verwachte goals uit aanval, verdediging en thuisvoordeel volgen, de kansen per uitslag, vorm en Elo van beide ploegen en, bij gespeelde wedstrijden, voorspeld tegenover echt.
      De kolom Totaal telt dat op over de gekozen rondes, dus een club met twee wedstrijden in een ronde scoort hoger en een club die een ronde niet speelt lager. Clubs met een ★ heb je in je team.</p>

      <h3>9. Officiële CVHJ-gegevens</h3>
      <p>Prijzen, posities, officiële punten en het percentage coaches komen uit de spelerslijst van Coach van het Jaar zelf (een export die regelmatig wordt ingelezen). Spelers die daar niet in staan, kun je niet kiezen; de app slaat ze over.</p>
      <p><b>IJking.</b> Onze eigen puntentelling is vergeleken met de officiële punten. Daaruit bleek dat CVHJ de clean sheet geeft voor de hele wedstrijd van de ploeg, ook aan invallers. En dat CVHJ minder assists telt dan onze bron: ongeveer ${pct(D.assistFactor || 1)}. De verwachte assists worden daarom met die factor vermenigvuldigd. Ook bleek dat een benutte penalty 4 punten oplevert in plaats van de goalpunten; daaruit leidt de app per speler af wie penalty's benutte (zie hoofdstuk 2). Factor en penaltynemers worden bij elke nieuwe export opnieuw bepaald.</p>
      <p><b>Verrassingen.</b> Met het vinkje <b>Verrassingen</b> in de spelerslijst zie je spelers die minder dan 10% van de coaches heeft, maar die bij de beste 15% van hun positie horen op rating. Scoort zo'n speler, dan win je punten op bijna iedereen; daarmee stijg je in de klassementen. De kolom <b>% coaches</b> kun je ook sorteren.</p>

      <h3>10. Waarde per miljoen en vergelijken</h3>
      <p>In de spelerslijst staat <b>Ptn/€M</b>: verwachte punten over de horizon gedeeld door de prijs. Sorteer erop om goedkope uitblinkers te vinden, handig als je budget krap is. Vink 2 of 3 spelers aan en tik op <b>Vergelijk</b> om ze naast elkaar te zien, met de beste waarde per regel vetgedrukt en hun komende wedstrijden.</p>

      <h3>11. Statusbolletjes</h3>
      <p><span class="bol rood stil"></span> <b>Rood</b>: geblesseerd, geschorst, vertrokken, kans om te spelen 25% of minder, of geen minuut gespeeld in de laatste rondes.<br>
      <span class="bol geel stil"></span> <b>Geel</b>: twijfelachtig, kans om te spelen 50-75%, speelde maar de helft of minder van de laatste rondes, meestal invaller, al ${C.PARAM.geelWaarschuwing} of meer gele kaarten (schorsingsgevaar), veel kaarten per 90 minuten, weinig data, of een zwaar programma (gemiddeld minder dan 30% winkans).<br>
      <span class="bol groen stil"></span> <b>Groen</b>: geen van die punten. Een gunstig programma of goede vorm staat er als pluspunt bij.</p>
      <p>Tik op een bolletje om de redenen te zien.</p>

      <h3>12. Prijzen en posities</h3>
      <p>CVHJ-prijzen staan niet in de bron. Ingevoerde prijzen komen uit <code>data/prijzen.csv</code>; voor de rest schat de app een prijs uit de Eredivisie Fantasy-startprijs (0,14 + 0,29 × startprijs, afgerond op €0,25 mln). Die schatting kan €0,50 mln afwijken. CVHJ-posities die afwijken van de bron zet je in <code>data/posities.csv</code>.</p>

      <h3>13. Databronnen en verversing</h3>
      <p>De app haalt alles uit gratis bronnen en draait op GitHub, zonder eigen server. Zo komt de data binnen:</p>
      <ul>
        <li><b>Wedstrijden, uitslagen en spelersstatistieken</b> komen uit de officiële Eredivisie Fantasy-gegevens. Die worden verzameld door het openbare project TopMarx/eredivisie op GitHub, dat elke nacht (rond 03:30) en na het afsluiten van een speelronde bijwerkt. Blessures, schorsingen en de kans om te spelen komen ook daaruit.</li>
        <li><b>Ophalen en doorrekenen</b>: twee keer per dag haalt de app die data op, om <b>06:15</b> en <b>20:15</b> Nederlandse tijd (in de zomertijd om 07:15 en 21:15). Daarna worden de verwachte goals, het uitslagenmodel en de verwachte punten opnieuw berekend en wordt de app opnieuw gepubliceerd. Dat duurt samen zo'n 3 tot 5 minuten, en GitHub start geplande taken soms een half uur later. Uitslagen van een speelronde zie je daardoor meestal de ochtend erna, soms dezelfde avond al.</li>
        <li><b>Carrièredata</b> (vorige seizoenen en marktwaarde) komt uit een gratis Transfermarkt-dataset. De app kijkt elke <b>maandag om 05:30</b> (zomertijd 06:30) of er een nieuwe versie is. De maker werkt die dataset op dit moment niet bij${D.carriere && D.carriere.peildatum ? `; de nieuwste gegevens zijn van ${korteDatum(D.carriere.peildatum)}` : ""}.</li>
        <li><b>CVHJ-prijzen, posities, officiële punten en % coaches</b> komen uit een export van de spelerslijst in de CVHJ-app. Die wordt <b>met de hand</b> ingelezen, af en toe en in elk geval na de wintertransfers. Na een nieuwe export of een aanpassing van prijzen of posities rekent GitHub alles vanzelf opnieuw door en staat de nieuwe versie binnen 3 tot 5 minuten online.</li>
      </ul>
      <p><b>Hoe vers is de data?</b> Bovenaan staat "Data van …": het moment waarop de bron voor het laatst is bijgewerkt. Is dat langer dan 2 dagen geleden, of was de laatste run van de bron onvolledig, dan verschijnt bovenaan een rode waarschuwing. De dagelijkse taak op GitHub mislukt dan ook, en GitHub stuurt daar een e-mail over.</p>

      <h3>Puntentabel CVHJ</h3>
      <div class="tabel-wrap"><table class="opbouw">
        <thead><tr><th class="links"></th><th>K</th><th>V</th><th>M</th><th>A</th></tr></thead>
        <tbody>${rij("Winst", "winst")}${rij("Gelijk", "gelijk")}${rij("Goal", "goal")}${rij("Assist", "assist")}${rij("Clean sheet", "clean_sheet")}${rij("Per 5 reddingen", "per_5_reddingen")}${rij("Geel", "geel")}${rij("Rood", "rood")}</tbody>
      </table></div>
      <p class="uitleg-klein">${D.bron && D.bron.laatste_run ? `Bron bijgewerkt: ${datum(D.bron.laatste_run, { dateStyle: "long", timeStyle: "short" })}. ` : ""}App bijgewerkt: ${datum(D.bijgewerkt, { dateStyle: "long", timeStyle: "short" })}. Shirtjes zijn eenvoudige tekeningen in clubkleuren, geen officiële logo's.</p>`;
  }

  start();
})();
