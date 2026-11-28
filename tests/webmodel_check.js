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
console.log("webmodel ok");
