/* Schocken: Ablauf, Menüs und Online-Spiel.
 * Lokal und beim Gastgeber läuft hier das Spiel. Gäste bekommen nur Ereignisse
 * zum Anzeigen und schicken ihre Klicks zurück. */
(function () {
  "use strict";
  const R = window.Regeln, A = window.Ansicht, N = window.Netz;
  const $ = id => document.getElementById(id);
  const element = A.element;

  let modus = "lokal";   // "lokal" | "gastgeber" | "gast"
  let netz = null;
  let raum = "";
  let sitze = [];        // Gastgeber: [{name, art: "mensch"|"ki", id, leitung}]
  let optionen = { jule: true };

  // Spielstand (nur lokal und beim Gastgeber)
  let namen = [], istKi = [];
  let partie = null, zug = null, ergebnisse = [], dran = -1;
  let lauf = 0;          // zählt neue Spiele, damit alte Abläufe enden
  let warten = null;     // {platz, fertig}: auf diesen Menschen wird gewartet
  let laeuft = false;
  let offeneMeldung = null;

  const ABBRUCH = Symbol("abbruch");
  const pause = async (ms, mein) => {
    await new Promise(r => setTimeout(r, ms));
    if (mein !== lauf) throw ABBRUCH;
  };

  // Damit ein neu geladener Tab wieder auf seinen Platz kommt
  const meineId = (() => {
    const neu = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
    try {
      const id = sessionStorage.getItem("schockenId") || neu();
      sessionStorage.setItem("schockenId", id);
      return id;
    } catch (e) { return neu(); }
  })();

  /* ---------- Ereignisse: hier anzeigen und an die Gäste schicken ---------- */

  const kopie = o => JSON.parse(JSON.stringify(o));
  const stand = () => kopie({
    namen, istKi, partie, ergebnisse, dran, zug,
    eingabe: warten ? warten.platz : null
  });

  function zeigeEreignis(n) {
    switch (n.t) {
      case "stand": schliesseDialoge(); A.zeige(n.s, n.marken); break;
      case "wurf": A.wurf(n.s, n.wirft); break;
      case "ansage": A.ansage(n.text); break;
      case "info": A.info(n.text); break;
      case "fliege": A.fliege(n.transfers); break;
      case "konfetti": A.konfetti(); break;
      case "meldung": zeigeMeldung(n); break;
      case "meldungZu": $("dMeldung").close(); break;
    }
  }

  function sende(n) {
    zeigeEreignis(n);
    if (modus === "gastgeber") netz.anAlle(n);
  }
  const sendeStand = marken => sende({ t: "stand", s: stand(), marken });

  /* ---------- Eingaben ---------- */

  /* Prüft jede Aktion, auch die von Gästen. */
  function eingabe(platz, aktion, i) {
    if (!warten || warten.platz !== platz || !zug) return;
    if (aktion === "halt") {
      if (![0, 1, 2].includes(i) || zug.wurf === 0 || zug.wurf >= zug.max || (zug.muss && !zug.raus[i])) return;
      zug.raus[i] = !zug.raus[i];
      A.klack();
      sendeStand();
      return;
    }
    const darf = { werfen: R.kannWerfen, drehen: R.kannDrehen, fertig: R.kannFertig }[aktion];
    if (!darf || !darf(zug)) return;
    const w = warten;
    warten = null;
    w.fertig(aktion);
  }

  function klick(aktion, i) {
    if (modus === "gast") netz.sende({ t: "aktion", aktion, i });
    else if (warten) eingabe(modus === "gastgeber" ? 0 : warten.platz, aktion, i);
  }

  /* ---------- Spielablauf ---------- */

  function hinweis() {
    const wer = namen[dran];
    if (zug.wurf === 0) return wer + " ist dran." + (ergebnisse.length ? "" : " " + wer + " legt die Zahl der Würfe fest.");
    if (zug.muss) return wer + ": Jetzt muss der Rest neu geworfen werden.";
    if (zug.wurf >= zug.max) return wer + ": Das war der letzte Wurf.";
    return wer + ": Wurf " + zug.wurf + " von " + zug.max + " – Würfel antippen zum Rauslegen.";
  }

  async function spieleZug(spieler, max, mein) {
    dran = spieler;
    zug = R.neuerZug(max);
    sende({ t: "ansage", text: "" });
    sendeStand();
    for (;;) {
      let aktion;
      if (istKi[spieler]) {
        sende({ t: "info", text: hinweis() });
        await pause(zug.wurf ? 900 : 700, mein);
        if (!istKi[spieler]) continue; // Mensch ist zurück
        aktion = R.kiZug(zug, ergebnisse, optionen);
        sendeStand();
        if (aktion === "werfen" && zug.wurf) await pause(600, mein);
      } else {
        aktion = await new Promise(fertig => {
          warten = { platz: spieler, fertig };
          sendeStand();
          sende({ t: "info", text: hinweis() });
        });
        if (mein !== lauf) throw ABBRUCH;
        if (aktion === "computer") continue;
      }

      if (aktion === "fertig") break;
      if (aktion === "drehen") {
        R.drehen(zug);
        sendeStand();
        sende({ t: "ansage", text: "Gedreht!" });
        await pause(800, mein);
        continue;
      }
      const wirft = zug.raus.map(r => !r);
      R.werfen(zug);
      sende({ t: "wurf", s: stand(), wirft });
      await pause(2150, mein);
      sende({ t: "ansage", text: R.bewerte(zug.augen, optionen).name });
    }
    ergebnisse.push({ spieler, augen: [...zug.augen], wuerfe: zug.wurf, wert: R.bewerte(zug.augen, optionen) });
    const wuerfe = zug.wurf;
    dran = -1;
    zug = null;
    sendeStand();
    return wuerfe;
  }

  /* Meldung für alle; weiter geht es mit dem Knopf des Gastgebers. */
  async function meldung(titel, text, knopf, mein) {
    await new Promise(weiter => {
      offeneMeldung = { t: "meldung", titel, text, knopf, weiter };
      zeigeMeldung(offeneMeldung);
      if (modus === "gastgeber") netz.anAlle({ t: "meldung", titel, text, knopf });
    });
    if (mein !== lauf) throw ABBRUCH;
    offeneMeldung = null;
    sende({ t: "meldungZu" });
  }

  async function spielen(mein) {
    for (;;) {
      ergebnisse = [];
      const folge = R.reihenfolge(partie);
      let max = 3;
      for (let k = 0; k < folge.length; k++) {
        const gebraucht = await spieleZug(folge[k], max, mein);
        if (k === 0) max = gebraucht;
        await pause(500, mein);
      }

      // Erst den alten Stand zeigen, damit die Deckel sichtbar fliegen
      const vorher = stand();
      const e = R.werteRunde(partie, ergebnisse);
      sende({ t: "stand", s: vorher, marken: e });
      sende({ t: "ansage", text: e.wert.name });
      sende({ t: "info", text: namen[e.gewinner] + " liegt vorn. " + namen[e.verlierer] + " bekommt " + e.menge + " Deckel." });
      if (e.wert.typ === "schockaus") sende({ t: "konfetti" });
      await pause(900, mein);
      sende({ t: "fliege", transfers: e.transfers });
      await pause(700 + e.menge * 90, mein);
      sendeStand(e);
      await pause(1300, mein);

      if (e.halbVorbei) {
        const welche = partie.haelfte;
        const spielVerlierer = R.naechsteHaelfte(partie, e.verlierer);
        sende({ t: "konfetti" });
        if (spielVerlierer !== null) {
          await meldung("🍺 " + namen[spielVerlierer] + " hat verloren!",
            "Die Runde geht auf " + namen[spielVerlierer] + ".", "Neues Spiel", mein);
          zurueck();
          return;
        }
        await meldung(welche + ". Hälfte vorbei",
          namen[e.verlierer] + " hat alle 13 Deckel. " +
          (partie.haelfte === 3
            ? "Jetzt kommt das Finale: " + partie.teilnehmer.map(i => namen[i]).join(" gegen ") + "."
            : "Weiter mit der 2. Hälfte."),
          "Weiter", mein);
      }
    }
  }

  function beende() {
    lauf++;
    warten = null;
    zug = null;
    dran = -1;
    laeuft = false;
    offeneMeldung = null;
    A.leere();
  }

  function starte(mitspieler, jule) {
    beende();
    namen = mitspieler.map(s => s.name);
    istKi = mitspieler.map(s => s.art === "ki");
    optionen = { jule };
    partie = R.neuePartie(mitspieler.length);
    ergebnisse = [];
    laeuft = true;
    spielen(lauf).catch(e => { if (e !== ABBRUCH) throw e; });
  }

  /* ---------- Dialoge ---------- */

  function oeffne(id) {
    document.querySelectorAll("dialog[open]").forEach(d => { if (d.id !== id) d.close(); });
    if (!$(id).open) $(id).showModal();
  }
  function schliesseDialoge() {
    ["dStart", "dLobby"].forEach(id => { if ($(id).open) $(id).close(); });
  }

  function zeigeMeldung(n) {
    $("mTitel").textContent = n.titel;
    $("mText").textContent = n.text;
    $("mKnopf").textContent = n.knopf;
    $("mKnopf").hidden = modus === "gast";
    $("mWarte").hidden = modus !== "gast";
    oeffne("dMeldung");
  }

  function zeigeStart(fehler) {
    $("startFehler").textContent = fehler || "";
    oeffne("dStart");
  }

  /* Nach Spielende: lokal zum Start, online zurück in den Raum. */
  function zurueck() {
    beende();
    if (modus === "gastgeber") {
      sitze = sitze.filter(s => s.art === "ki" || s.leitung || s === sitze[0]);
      zeigeLobby();
    } else zeigeStart();
  }

  function verlasse(fehler) {
    if (netz) netz.schliesse();
    netz = null;
    modus = "lokal";
    sitze = [];
    A.setzeIch(null);
    beende();
    zeigeStart(fehler);
  }

  /* ---------- Raum (Lobby) ---------- */

  const sauber = (name, ersatz) => String(name || "").replace(/\s+/g, " ").trim().slice(0, 14) || ersatz;

  function freierName(name) {
    let n = name, k = 2;
    while (sitze.some(s => s.name === n)) n = name.slice(0, 12) + " " + k++;
    return n;
  }

  function malLobby(liste, ichBin) {
    const gastgeberIstHier = modus === "gastgeber";
    $("lCode").textContent = raum;
    $("lListe").textContent = "";
    for (let i = 0; i < 4; i++) {
      const s = liste[i];
      const zeile = element("li", s ? "" : "frei",
        s ? (s.art === "ki" ? "🤖 " : "👤 ") + s.name + (i === ichBin ? " (du)" : "") + (i === 0 ? " · Gastgeber" : "") : "frei");
      if (s && i > 0 && gastgeberIstHier) {
        const raus = element("button", "klein", "entfernen");
        raus.type = "button";
        raus.addEventListener("click", () => {
          if (s.leitung) {
            s.leitung.sende({ t: "abgelehnt", text: "Der Gastgeber hat dich aus dem Raum entfernt." });
            setTimeout(s.leitung.schliesse, 300);
          }
          sitze.splice(sitze.indexOf(s), 1);
          zeigeLobby();
        });
        zeile.appendChild(raus);
      }
      $("lListe").appendChild(zeile);
    }
    ["bKi", "bStart", "lJule", "bLink"].forEach(id => {
      const el = id === "lJule" ? $("oJuleRaum").parentElement : $(id);
      el.hidden = !gastgeberIstHier;
    });
    $("bKi").disabled = liste.length >= 4;
    $("bStart").disabled = liste.length < 2;
    $("lHinweis").textContent = gastgeberIstHier
      ? "Schick den anderen den Link oder den Code. Lass diese Seite offen, sie ist der Spielleiter."
      : "Warte, bis der Gastgeber startet.";
    oeffne("dLobby");
  }

  function zeigeLobby() {
    const liste = sitze.map(s => ({ name: s.name, art: s.art }));
    malLobby(sitze, 0);
    sitze.forEach((s, i) => { if (s.leitung) s.leitung.sende({ t: "lobby", liste, platz: i, raum }); });
  }

  /* ---------- Gastgeber ---------- */

  function eroeffne() {
    if (!N.verfuegbar()) return zeigeStart("Online-Teil konnte nicht geladen werden. Internet prüfen und Seite neu laden.");
    const name = sauber($("oName").value, "Gastgeber");
    merkeName(name);
    $("startFehler").textContent = "Raum wird geöffnet …";
    modus = "gastgeber";
    sitze = [{ name, art: "mensch" }];
    A.setzeIch(0);
    netz = N.gastgeber({
      beiRaum: code => { raum = code; zeigeLobby(); },
      beiFehler: verlasse,
      beiNachricht: vonGast,
      beiWeg: gastWeg
    });
  }

  function vonGast(leitung, n) {
    if (n.t === "hallo") return beitritt(leitung, n);
    const platz = sitze.findIndex(s => s.leitung === leitung);
    if (platz > 0 && n.t === "aktion") eingabe(platz, n.aktion, n.i);
  }

  function beitritt(leitung, n) {
    if (sitze.some(s => s.leitung === leitung)) return;
    const id = String(n.id), name = sauber(n.name, "Gast");
    if (laeuft) {
      // Rückkehr: gleicher Tab, oder gleicher Name auf einem verlassenen Platz
      let platz = sitze.findIndex(s => s.id === id);
      if (platz < 0) platz = sitze.findIndex(s => s.weg && s.name === name);
      if (platz < 1) return ablehnen(leitung, "In diesem Raum läuft schon ein Spiel.");
      const s = sitze[platz];
      if (s.leitung) s.leitung.schliesse();
      Object.assign(s, { leitung, id, weg: false, art: "mensch" });
      istKi[platz] = false;
      leitung.sende({ t: "willkommen", platz, raum });
      leitung.sende({ t: "stand", s: stand() });
      if (offeneMeldung) leitung.sende({ t: "meldung", titel: offeneMeldung.titel, text: offeneMeldung.text, knopf: offeneMeldung.knopf });
      sendeStand();
      return;
    }
    const alt = sitze.find(s => s.id === id);
    if (alt) {
      if (alt.leitung) alt.leitung.schliesse();
      alt.leitung = leitung;
    } else {
      if (sitze.length >= 4) return ablehnen(leitung, "Der Raum ist voll.");
      sitze.push({ name: freierName(name), art: "mensch", id, leitung });
    }
    zeigeLobby();
  }

  function ablehnen(leitung, text) {
    leitung.sende({ t: "abgelehnt", text });
    setTimeout(leitung.schliesse, 500);
  }

  function gastWeg(leitung) {
    const platz = sitze.findIndex(s => s.leitung === leitung);
    if (platz < 1) return;
    if (!laeuft) {
      sitze.splice(platz, 1);
      return zeigeLobby();
    }
    // Im laufenden Spiel übernimmt der Computer, bis der Spieler zurück ist
    Object.assign(sitze[platz], { leitung: null, weg: true, art: "ki" });
    istKi[platz] = true;
    if (warten && warten.platz === platz) {
      const w = warten;
      warten = null;
      w.fertig("computer");
    }
    sendeStand();
    sende({ t: "ansage", text: namen[platz] + " ist weg" });
  }

  /* ---------- Gast ---------- */

  function trittBei() {
    if (!N.verfuegbar()) return zeigeStart("Online-Teil konnte nicht geladen werden. Internet prüfen und Seite neu laden.");
    const code = $("oCode").value.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (code.length !== 5) return zeigeStart("Der Raumcode hat 5 Zeichen.");
    const name = sauber($("oName").value, "Gast");
    merkeName(name);
    $("startFehler").textContent = "Verbinde …";
    if (netz) netz.schliesse();
    modus = "gast";
    raum = code;
    netz = N.gast(code, {
      beiOffen: () => netz.sende({ t: "hallo", name, id: meineId }),
      beiEnde: text => { netz = null; verlasse(text); },
      beiNachricht: vomGastgeber
    });
  }

  function vomGastgeber(n) {
    if (n.t === "lobby") {
      raum = n.raum;
      A.setzeIch(n.platz);
      beende();
      malLobby(n.liste, n.platz);
    } else if (n.t === "willkommen") {
      A.setzeIch(n.platz);
    } else if (n.t === "abgelehnt") {
      verlasse(n.text);
    } else {
      zeigeEreignis(n);
    }
  }

  /* ---------- Menüs ---------- */

  function merkeName(name) {
    try { localStorage.setItem("schockenName", name); } catch (e) { /* ohne Speicher geht es auch */ }
  }

  const lokalSitze = ["mensch", "mensch", "aus", "aus"].map((art, i) => {
    const zeile = element("div", "sitz");
    const name = element("input");
    name.value = "Spieler " + (i + 1);
    name.maxLength = 14;
    name.setAttribute("aria-label", "Name Spieler " + (i + 1));
    const wahl = element("select");
    wahl.setAttribute("aria-label", "Art Spieler " + (i + 1));
    [["mensch", "Mensch"], ["ki", "Computer"], ["aus", "frei"]].forEach(([v, t]) => wahl.add(new Option(t, v)));
    wahl.value = art;
    zeile.append(name, wahl);
    $("sitze").appendChild(zeile);
    return { name, wahl };
  });

  $("bLos").addEventListener("click", () => {
    const mit = lokalSitze.filter(s => s.wahl.value !== "aus");
    if (mit.length < 2) return zeigeStart("Mindestens 2 Plätze besetzen.");
    if (netz) netz.schliesse();
    netz = null;
    modus = "lokal";
    A.setzeIch(null);
    $("dStart").close();
    starte(mit.map((s, i) => ({ name: sauber(s.name.value, "Spieler " + (i + 1)), art: s.wahl.value })), $("oJule").checked);
  });
  $("bRaum").addEventListener("click", eroeffne);
  $("bBeitreten").addEventListener("click", trittBei);
  $("oCode").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); trittBei(); } });

  $("bKi").addEventListener("click", () => {
    if (sitze.length < 4) sitze.push({ name: freierName("Computer"), art: "ki" });
    zeigeLobby();
  });
  $("bStart").addEventListener("click", () => {
    if (sitze.length < 2) return;
    $("dLobby").close();
    starte(sitze, $("oJuleRaum").checked);
  });
  $("bVerlassen").addEventListener("click", () => verlasse());
  $("bLink").addEventListener("click", async () => {
    const link = location.origin + location.pathname + "?raum=" + raum;
    try {
      await navigator.clipboard.writeText(link);
      $("bLink").textContent = "Kopiert ✔";
    } catch (e) {
      $("lHinweis").textContent = link;
    }
    setTimeout(() => { $("bLink").textContent = "Link kopieren"; }, 2000);
  });

  $("mKnopf").addEventListener("click", () => {
    const m = offeneMeldung;
    $("dMeldung").close();
    if (m) m.weiter();
  });

  // Zweiter Klick bestätigt, damit niemand aus Versehen das Spiel abbricht
  let sicher = 0;
  $("bNeu").addEventListener("click", () => {
    if (laeuft || modus !== "lokal") {
      if (Date.now() - sicher > 3000) {
        sicher = Date.now();
        $("bNeu").textContent = "Wirklich?";
        setTimeout(() => { $("bNeu").textContent = "Neues Spiel"; }, 3000);
        return;
      }
    }
    sicher = 0;
    $("bNeu").textContent = "Neues Spiel";
    if (modus === "gast") verlasse();
    else zurueck();
  });

  $("bRegeln").addEventListener("click", () => $("dRegeln").showModal());
  $("bTon").addEventListener("click", () => { $("bTon").textContent = A.tonUm() ? "🔊" : "🔇"; });
  $("bWerfen").addEventListener("click", () => klick("werfen"));
  $("bDrehen").addEventListener("click", () => klick("drehen"));
  $("bFertig").addEventListener("click", () => klick("fertig"));
  A.beiWuerfelKlick(i => klick("halt", i));

  // Escape soll Menüs nicht wegklicken
  ["dStart", "dLobby", "dMeldung"].forEach(id => $(id).addEventListener("cancel", e => e.preventDefault()));

  document.addEventListener("keydown", e => {
    if (document.querySelector("dialog[open]") || e.target.closest("button, input, select")) return;
    if (e.code === "Space") { e.preventDefault(); if (!$("bWerfen").disabled) klick("werfen"); }
    if (e.code === "Enter" && !$("bFertig").disabled) klick("fertig");
  });

  window.addEventListener("beforeunload", e => { if (modus === "gastgeber") e.preventDefault(); });
  window.addEventListener("pagehide", () => { if (netz) netz.schliesse(); });

  try { $("oName").value = localStorage.getItem("schockenName") || ""; } catch (e) { /* egal */ }
  const eingeladen = new URLSearchParams(location.search).get("raum");
  if (eingeladen) $("oCode").value = eingeladen.toUpperCase().slice(0, 5);

  A.leere();
  zeigeStart(eingeladen ? "Du bist eingeladen: Name eintragen und beitreten." : "");
})();
