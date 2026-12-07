// Controle van het rekenmodel van de webapp (web/model.js) op de echte data.
// Wordt gestart door tests/test_webmodel.py; faalt met een foutmelding.
const assert = require("assert");
const fs = require("fs");
const path = require("path");
const C = require(path.join(__dirname, "..", "web", "model.js"));
const tekst = fs.readFileSync(path.join(__dirname, "..", "web", "data.js"), "utf8");
const D = JSON.parse(tekst.slice(tekst.indexOf("{"), tekst.lastIndexOf("}") + 1));
const M = new C.Model(D);
const H = M.horizonOpties();

// Teamcode heen en terug
const opt = M.optimaliseer({ formatie: "4-3-3", horizon: H[0], budget: D.spelregels.budget, vast: {} });
const team = opt.regels.map(r => r.speler);
const code = C.teamCode(team.map(s => s.id), "4-3-3");
const terug = C.leesTeamCode("https://voorbeeld.nl/app/#team=" + code);
assert.strictEqual(terug.formatie, "4-3-3");
assert.deepStrictEqual(terug.ids, team.map(s => s.id));
assert.strictEqual(C.leesTeamCode("onzin"), null);

// Selectie: geldig team, reserve per linie telt de helft
const info = M.selectieInfo(team);
assert.strictEqual(info.formatie, "4-3-3");
assert.deepStrictEqual(info.problemen, []);
const sc = C.selectieScore([4, 2, 6, 5, 1], ["K", "K", "V", "V", "V"], 0.5);
assert.strictEqual(sc.totaal, 4 + 1 + 6 + 5 + 0.5);
// Invalregel: speelt een basisspeler misschien niet, dan valt de reserve in (100%).
// V: 6 (kans 0,5), 5 en 1 (zeker). Reserve 1: 6 + 5 + 1 × (1 − 0,5 × 0,5) = 11,75.
const inval = C.selectieScore([6, 5, 1], ["V", "V", "V"], 0.5, [0.5, 1, 1]);
assert.ok(Math.abs(inval.totaal - 11.75) < 1e-9, "invalregel: " + inval.totaal);
assert.deepStrictEqual(inval.reserves, [2]);
// Zonder kansen precies als vroeger: reserve telt de helft.
assert.ok(Math.abs(C.reserveGewicht([1, 1, 1], 0.5) - 0.5) < 1e-9);
assert.ok(Math.abs(C.reserveGewicht([0.9, 0.9], 0.5) - (1 - 0.5 * 0.81)) < 1e-9);
// Teamsamenvatting en selectieRonde tellen hetzelfde bij dezelfde bank
const r0 = M.startRonde;
const sr = M.selectieRonde(team, r0);
assert.ok(Math.abs(M.indelingScore(team, sr.reserves, r0) - sr.totaal) < 1e-6, "indelingScore = selectieRonde");

// Transferplanner: regels per ronde en een geldig team na elke ronde
const plan = M.planTransfers({ spelers: team, tot: M.laatsteRonde(), vooruit: 3, budget: D.spelregels.budget });
assert.ok(plan.metPlan >= plan.zonder - 1e-6, "plan mag niet slechter zijn dan niets doen");
plan.plan.forEach(p => {
  const gewoon = p.transfers.filter(t => !t.gratis).length;
  assert.ok(gewoon <= M.transfersVoor(p.ronde), `te veel transfers voor ronde ${p.ronde}`);
  const i = M.selectieInfo(p.team);
  assert.ok(i.formatie, `ongeldige formatie na ronde ${p.ronde}`);
  assert.strictEqual(i.dubbel.length, 0, `dubbele club na ronde ${p.ronde}`);
  assert.ok(i.prijs <= D.spelregels.budget + 1e-9, `boven budget na ronde ${p.ronde}`);
});
assert.strictEqual(M.transfersVoor(18), 3);
assert.strictEqual(M.transfersVoor(16), 1);

// Inactieve speler wordt gratis vervangen
const weg = D.spelers.find(s => C.inactief(s) && s.pos === team[0].pos && !team.some(t => t.club === s.club && t.id !== team[0].id));
if (weg) {
  const metWeg = [weg].concat(team.slice(1));
  const uit = M.besteTransfers({ spelers: metWeg, rondes: [M.startRonde], max: 1, budget: 99 });
  assert.ok(uit.transfers[0].gratis && uit.transfers[0].uit.id === weg.id);
}
// Eigen keuzes in de planner: alternatieven, zelf kiezen, negeren
const r1 = M.startRonde;
const alt = M.besteTransfers({ spelers: team, rondes: [r1, r1 + 1, r1 + 2], budget: D.spelregels.budget, alternatieven: 10 }).alternatieven;
for (let i = 1; i < alt.length; i++) assert.ok(alt[i - 1].winst >= alt[i].winst - 1e-9, "alternatieven gesorteerd");
if (alt.length) {
  const k = alt[alt.length - 1];
  const eigen = M.planTransfers({ spelers: team, tot: r1 + 2, vooruit: 3, budget: D.spelregels.budget, keuzes: { [r1]: [[k.uit.id, k.in.id]] } });
  assert.ok(eigen.plan[0].eigen && eigen.plan[0].transfers[0].in.id === k.in.id, "eigen keuze toegepast");
  assert.ok(Math.abs(eigen.plan[0].transfers[0].winst - k.winst) < 1e-6, "zelfde winst als in de lijst");
}
const leeg = M.planTransfers({ spelers: team, tot: r1, vooruit: 3, budget: D.spelregels.budget, keuzes: { [r1]: [] } });
assert.strictEqual(leeg.plan[0].transfers.length, 0, "genegeerde transfer");
// Ongeldige keuze (speler al in team) wordt overgeslagen met reden
const fout = M.planTransfers({ spelers: team, tot: r1, vooruit: 3, budget: D.spelregels.budget, keuzes: { [r1]: [[team[0].id, team[1].id]] } });
assert.strictEqual(fout.plan[0].transfers.length, 0);
assert.strictEqual(fout.plan[0].ongeldig.length, 1);
console.log("webmodel ok");

// Routeplanner: geldige teams, aantal transfers, en minstens zo goed als de oude planner
const rTot = Math.min(M.laatsteRonde(), M.startRonde + 6);
const route = M.planRoute({ spelers: team, tot: rTot, budget: D.spelregels.budget });
const stapsgewijs = M.planTransfers({ spelers: team, tot: rTot, vooruit: 3, budget: D.spelregels.budget });
assert.ok(route.metPlan >= route.zonder - 1e-6, "route mag niet slechter zijn dan niets doen");
assert.ok(route.metPlan >= stapsgewijs.metPlan - 1, `route ${route.metPlan} veel slechter dan stapsgewijs ${stapsgewijs.metPlan}`);
route.plan.forEach(p => {
  assert.ok(p.transfers.filter(t => !t.gratis).length <= M.transfersVoor(p.ronde), `route: te veel transfers r${p.ronde}`);
  const i = M.selectieInfo(p.team);
  assert.ok(i.formatie && !i.dubbel.length && i.prijs <= D.spelregels.budget + 1e-9, `route: ongeldig team r${p.ronde}`);
  assert.ok(Math.abs(p.punten - M.selectieRonde(p.team, p.ronde).totaal) < 1e-6, `route: punten r${p.ronde}`);
});
// Volgorde verbeteren maakt de route nooit slechter dan de zoekbundel alleen
const zonderVolgorde = M.planRoute({ spelers: team, tot: rTot, budget: D.spelregels.budget, geenVolgorde: true });
assert.ok(route.metPlan >= zonderVolgorde.metPlan - 1e-6, "volgorde verbeteren mag de route niet slechter maken");
// Eigen keuze (geen transfer) wordt gevolgd
const rLeeg = M.planRoute({ spelers: team, tot: M.startRonde, budget: D.spelregels.budget, keuzes: { [M.startRonde]: [] } });
assert.strictEqual(rLeeg.plan[0].transfers.length, 0);

// Club die een ronde niet speelt: 0 punten en 0 speelkans in die ronde
const telling = {};
D.wedstrijden.forEach(w => { [w.thuis, w.uit].forEach(c => { telling[w.ronde + "|" + c] = (telling[w.ronde + "|" + c] || 0) + 1; }); });
for (let r = M.startRonde; r <= M.laatsteRonde(); r++) {
  const geen = D.clubs.find(c => !telling[r + "|" + c.naam]);
  if (!geen) continue;
  const s = D.spelers.find(x => x.club === geen.naam && !C.inactief(x) && M.puntenRonde(x, r + 1) > 1);
  if (!s) continue;
  assert.strictEqual(M.puntenRonde(s, r), 0, "speelt niet: 0 punten");
  assert.strictEqual(M.kansRonde(s, r), 0, "speelt niet: kans 0");
  // De routeplanner houdt geen speler zonder wedstrijd in de basis als het zonder kan: test alleen het model hier.
  break;
}

// Spreiding: gemiddelde = verwachting, grenzen op volgorde, teamspreiding redelijk
const ster = D.spelers.filter(s => !C.inactief(s)).sort((a, b) => M.puntenRonde(b, M.startRonde) - M.puntenRonde(a, M.startRonde))[0];
const spr = M.spreiding(ster, [M.startRonde], 3000);
const som = Object.entries(spr.histo).reduce((t, [, n]) => t + n, 0);
assert.strictEqual(som, 3000);
assert.ok(Math.abs(spr.gem - M.puntenRonde(ster, M.startRonde)) < 0.05, "spreiding: gemiddelde");
assert.ok(spr.p10 <= spr.p50 && spr.p50 <= spr.p90 && spr.sd > 0, "spreiding: grenzen");
const ts = M.teamSpreiding(team, M.selectieRonde(team, M.startRonde).reserves, M.startRonde, 2000);
assert.ok(Math.abs(ts.gem - M.selectieRonde(team, M.startRonde).totaal) < 3, `teamspreiding ${ts.gem}`);
console.log("route", route.metPlan.toFixed(1), "stapsgewijs", stapsgewijs.metPlan.toFixed(1));
