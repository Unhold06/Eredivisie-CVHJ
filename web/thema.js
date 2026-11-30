// Licht of donker thema. Standaard volgt de app de instelling van het apparaat;
// met de zon/maan-knop in de kopbalk kies je zelf, en die keuze wordt onthouden.
// Dit script staat in <head> zodat de juiste kleuren er meteen staan (geen witte flits).
(function () {
  const SLEUTEL = "cvhj-thema";
  const systeem = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  const systeemThema = () => (systeem && systeem.matches ? "donker" : "licht");
  const eigenKeuze = () => {
    try { const v = localStorage.getItem(SLEUTEL); return v === "donker" || v === "licht" ? v : null; } catch (e) { return null; }
  };
  const huidig = () => eigenKeuze() || systeemThema();

  function toepassen() {
    const t = huidig();
    document.documentElement.setAttribute("data-thema", t);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", t === "donker" ? "#0c3b25" : "#0f5132");
    const knop = document.getElementById("thema-knop");
    if (knop) {
      const tekst = t === "donker" ? "Lichte modus" : "Donkere modus";
      knop.setAttribute("aria-label", tekst);
      knop.title = tekst;
    }
  }

  function wissel() {
    const nieuw = huidig() === "donker" ? "licht" : "donker";
    try {
      // Kies je hetzelfde als je apparaat, dan volgt de app het apparaat weer.
      if (nieuw === systeemThema()) localStorage.removeItem(SLEUTEL);
      else localStorage.setItem(SLEUTEL, nieuw);
    } catch (e) { /* geen opslag: alleen deze sessie */ }
    document.documentElement.setAttribute("data-thema", nieuw);
    toepassen();
  }

  toepassen();
  if (systeem) {
    const bij = () => { if (!eigenKeuze()) toepassen(); };
    if (systeem.addEventListener) systeem.addEventListener("change", bij); else if (systeem.addListener) systeem.addListener(bij);
  }
  document.addEventListener("DOMContentLoaded", () => {
    const knop = document.getElementById("thema-knop");
    if (knop) knop.addEventListener("click", wissel);
    toepassen();
  });
})();
