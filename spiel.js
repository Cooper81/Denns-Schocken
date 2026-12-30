/* Schocken: Ablauf, Menüs und Online-Spiel.
 * Jeder Browser rechnet das Spiel selbst. Übers Netz gehen nur die Klicks und die
 * Loszahlen für die Würfel. Der Gastgeber verteilt sie an alle, sich selbst
 * eingeschlossen. Augen, Deckel und Ergebnisse schickt niemand. */
(function () {
  "use strict";
  const R = window.Regeln, A = window.Ansicht, N = window.Netz, F = window.Fair;
  const $ = id => document.getElementById(id);
  const element = A.element;

  let modus = "lokal";   // "lokal" | "gastgeber" | "gast"
  let netz = null;
  let raum = "";
  let sitze = [];        // Gastgeber: [{name, art: "mensch"|"ki", id, leitung}]
  let optionen = { jule: true };

  // Spielstand (auf jedem Gerät selbst errechnet)
  let namen = [], istKi = [];
  let partie = null, zug = null, ergebnisse = [], dran = -1;
  let aufgedeckt = false; // erst am Ende der Runde sieht jeder alles
  let lauf = 0;          // zählt neue Spiele, damit alte Abläufe enden
  let laeuft = false;
  let ich = 0;           // eigener Platz beim Online-Spiel

  // Der Strom: alles, was von außen ins Spiel kommt, der Reihe nach
  let strom = [], weck = null;
  let unterwegs = new Set(); // Plätze, deren Klick von hier noch nicht zurück ist
  let eingabeFrei = null; // Platz, der gerade klicken darf

  // Nur beim Gastgeber
  let wurfNr = 0, sammel = null, verlauf = [], losnachricht = null;
  let wuerfelKette = Promise.resolve();

  // Nur beim Gast
  let pruefer = null, nachgeholt = false, kette = Promise.resolve();

  const ABBRUCH = Symbol("abbruch");
  const pause = async (ms, mein) => {
    // Wer hinterherhinkt (Wiedereinstieg, verdeckter Tab), holt ohne Pausen auf
    if (strom.length < 3) await new Promise(r => setTimeout(r, ms));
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

  /* ---------- Anzeige ---------- */

  const kopie = o => JSON.parse(JSON.stringify(o));
  const stand = () => kopie({ namen, istKi, partie, ergebnisse, dran, zug, aufgedeckt, eingabe: eingabeFrei });
  const zeige = marken => { schliesseDialoge(); A.zeige(stand(), marken); };

  /* ---------- Chat ---------- */

  let zuletztGeschrieben = []; // Gastgeber: gegen Dauerfeuer, je Platz

  function zeigeChat(name, text, eigen) {
    const liste = $("chatListe");
    const zeile = element("li", eigen ? "eigen" : "");
    zeile.append(element("b", "", name + ": "), String(text));
    liste.appendChild(zeile);
    while (liste.children.length > 100) liste.firstChild.remove();
    liste.scrollTop = liste.scrollHeight;
  }

  /* Gastgeber: Name und Platz bestimmt er selbst, niemand kann für andere schreiben. */
  function chatVerteile(platz, roh) {
    const text = String(roh || "").trim().slice(0, 200);
    if (!text || Date.now() - (zuletztGeschrieben[platz] || 0) < 500) return false;
    zuletztGeschrieben[platz] = Date.now();
    const n = { t: "chat", platz, name: sitze[platz].name, text };
    netz.anAlle(n);
    zeigeChat(n.name, n.text, platz === 0);
    return true;
  }

  function chatSenden() {
    const text = $("chatText").value.trim();
    if (!text || !netz) return;
    if (modus === "gastgeber") {
      if (!chatVerteile(0, text)) return;
    } else netz.sende({ t: "chat", text });
    $("chatText").value = "";
  }

  /* Im Raum-Fenster liegt der Chat im Dialog, sonst unter dem Tisch. */
  function chatOrt() {
    const ziel = $("dLobby").open ? $("lChat") : document.querySelector("main");
    if ($("chat").parentElement !== ziel) ziel.appendChild($("chat"));
    $("chat").hidden = modus === "lokal" || $("dStart").open;
  }

  function chatLeeren() {
    $("chatListe").textContent = "";
    $("chatText").value = "";
  }

  /* ---------- Wurfprotokoll ---------- */

  function protokoll(text, art) {
    const uhr = new Date().toLocaleTimeString("de-DE");
    const liste = $("pListe");
    liste.prepend(element("li", art || "", uhr + "  " + text));
    while (liste.children.length > 500) liste.lastChild.remove();
  }


  /* Meldet einen Verstoß. Das Spiel läuft weiter, gezählt wird nur Ausgelostes. */
  function alarm(fehler) {
    if (!fehler.length) return;
    for (const f of fehler) protokoll("⚠ " + f, "schlecht");
    $("alarm").textContent = "⚠ Schummelversuch abgewehrt: " + fehler[0] + " (Antippen für das Protokoll)";
    $("alarm").hidden = false;
  }

  /* ---------- Strom ---------- */

  function rein(n) {
    strom.push(n);
    if (weck) { const w = weck; weck = null; w(); }
  }

  async function naechstes(mein) {
    while (!strom.length) {
      await new Promise(r => { weck = r; });
      if (mein !== lauf) throw ABBRUCH;
    }
    const n = strom.shift();
    if (n.t === "aktion" && !n.alt) {
      if (modus === "gast" && n.platz === ich && !istKi[ich] && !unterwegs.has(ich)) {
        alarm(["Der Gastgeber hat für dich geklickt."]);
      }
      unterwegs.delete(n.platz);
    }
    return n;
  }

  /* Gastgeber: an alle Gäste und an sich selbst. */
  function verteile(n) {
    netz.anAlle(n);
    verlauf.push(n);
    rein(n);
  }

  /* Gastgeber: eine Entscheidung weitergeben; zu "werfen" gehört ein Los. */
  function relais(n) {
    verteile(n);
    if (n.aktion === "werfen") {
      const mein = lauf;
      wuerfelKette = wuerfelKette.then(() => lose(mein)).catch(e => console.error(e));
    }
  }

  async function lose(mein) {
    if (mein !== lauf) return;
    const nr = ++wurfNr, h = F.geheim(), hash = await F.hash(h);
    const offen = new Set(sitze.map((s, i) => (s.leitung ? i : 0)).filter(i => i > 0));
    const anteile = {};
    await new Promise(fertig => {
      const uhr = setTimeout(fertig, 10000);
      sammel = { nr, anteile, offen, pruefe: () => { if (!offen.size) { clearTimeout(uhr); fertig(); } } };
      netz.anAlle({ t: "fairStart", nr, hash });
      sammel.pruefe();
    });
    if (mein !== lauf) return;
    sammel = null;
    verteile({ t: "wurf", nr, h, anteile });
  }

  /* ---------- Eingaben ---------- */

  function entscheide(platz, aktion, extra) {
    if (unterwegs.has(platz)) return; // Doppelklick
    unterwegs.add(platz);
    const n = Object.assign({ t: "aktion", platz, aktion }, extra);
    if (modus === "lokal") rein(n);
    else if (modus === "gastgeber") relais(n);
    else netz.sende(n);
  }

  function klick(aktion, i) {
    if (eingabeFrei === null || !zug || (modus !== "lokal" && eingabeFrei !== ich)) return;
    if (aktion === "halt") A.klack();
    else ["bWerfen", "bDrehen", "bFertig"].forEach(id => { $(id).disabled = true; });
    entscheide(eingabeFrei, aktion, { i });
  }

  /* ---------- Spielablauf ---------- */

  function hinweis() {
    const wer = namen[dran];
    if (zug.wurf === 0) return wer + " ist dran." + (ergebnisse.length ? "" : " " + wer + " legt die Zahl der Würfe fest.");
    if (zug.muss) return wer + ": Jetzt muss der Rest neu geworfen werden.";
    if (zug.wurf >= zug.max) return wer + ": Das war der letzte Wurf.";
    return wer + ": Wurf " + zug.wurf + " von " + zug.max + " – Würfel antippen zum Rauslegen.";
  }

  function darfHalten(i) {
    return [0, 1, 2].includes(i) && zug.wurf > 0 && zug.wurf < zug.max && !(zug.muss && i === zug.pflicht);
  }

  /* Die Augen eines Wurfs: immer selbst errechnet. */
  async function augenVon(n, maske) {
    if (modus !== "gast" || n.alt) return F.wuerfel(n.nr, n.h, n.anteile, maske);
    const e = await pruefer.ende(n, maske);
    alarm(e.fehler);
    return e.augen;
  }

  async function wirf(mein) {
    const maske = zug.raus.map(r => !r);
    if (modus === "lokal") R.werfen(zug);
    else {
      let n;
      do {
        n = await naechstes(mein);
        if (n.t === "wechsel") istKi[n.platz] = n.ki;
      } while (n.t !== "wurf");
      const augen = (await augenVon(n, maske)).filter(a => a !== null);
      if (mein !== lauf) throw ABBRUCH;
      R.werfen(zug, () => (augen.shift() - .5) / 6);
    }
    // Während der Runde steht nur drin, was man sehen darf
    const eigen = modus !== "lokal" && dran === ich;
    const raus = zug.augen.filter((a, i) => zug.raus[i]);
    protokoll(namen[dran] + " · Wurf " + zug.wurf + ": " +
      (eigen ? zug.augen.join(" ") : raus.length ? "rausgelegt " + raus.join(" ") : "verdeckt"));
    A.wurf(stand(), maske);
    await pause(2150, mein);
    const sichtbar = modus === "lokal" ? !istKi[dran] : dran === ich;
    A.ansage(sichtbar ? R.wertung(zug, optionen).name : "");
  }

  async function spieleZug(spieler, max, mein) {
    dran = spieler;
    zug = R.neuerZug(max);
    A.ansage("");
    for (;;) {
      eingabeFrei = istKi[spieler] ? null : spieler;
      zeige();
      A.info(hinweis());
      // Für Computer entscheidet lokal dieses Gerät, online der Gastgeber
      if (istKi[spieler] && modus !== "gast" && !unterwegs.has(spieler) && !strom.length) {
        await pause(zug.wurf ? 900 : 700, mein);
        if (!strom.length) {
          const probe = kopie(zug);
          // Der Computer darf die verdeckten Würfe der anderen nicht kennen
          const aktion = R.kiZug(probe, [], optionen);
          entscheide(spieler, aktion, { raus: probe.raus });
        }
      }

      const n = await naechstes(mein);
      if (n.t === "wechsel") { istKi[n.platz] = n.ki; continue; }
      // Los ohne passenden Klick: verfällt
      if (n.t === "wurf" && modus === "gast" && !n.alt) pruefer.vergiss(n.nr);
      if (n.t !== "aktion" || n.platz !== spieler) continue;
      eingabeFrei = null;

      if (istKi[spieler] && Array.isArray(n.raus)) {
        n.raus.forEach((r, i) => { if (!!r !== zug.raus[i] && darfHalten(i)) zug.raus[i] = !!r; });
      }
      if (n.aktion === "halt") {
        if (darfHalten(n.i)) zug.raus[n.i] = !zug.raus[n.i];
      } else if (n.aktion === "fertig" && R.kannFertig(zug)) {
        break;
      } else if (n.aktion === "drehen" && R.kannDrehen(zug)) {
        R.drehen(zug);
        zeige();
        A.ansage("Gedreht!");
        protokoll(namen[spieler] + " dreht Sechsen zu Einsen.");
        await pause(800, mein);
      } else if (n.aktion === "werfen" && R.kannWerfen(zug)) {
        await wirf(mein);
      }
    }
    ergebnisse.push({ spieler, augen: [...zug.augen], raus: [...zug.raus], wuerfe: zug.wurf, wert: R.wertung(zug, optionen) });
    const wuerfe = zug.wurf;
    dran = -1;
    zug = null;
    zeige();
    return wuerfe;
  }

  /* Meldung für alle; weiter geht es mit dem Knopf des Gastgebers. */
  async function meldung(titel, text, knopf, mein, ende) {
    zeigeMeldung({ titel, text, knopf, ende });
    let n;
    do {
      n = await naechstes(mein);
      if (n.t === "wechsel") istKi[n.platz] = n.ki;
    } while (n.t !== "weiter");
    $("dMeldung").close();
  }

  async function spielen(mein) {
    for (;;) {
      ergebnisse = [];
      aufgedeckt = false;
      const folge = R.reihenfolge(partie);
      let max = 3;
      for (let k = 0; k < folge.length; k++) {
        const gebraucht = await spieleZug(folge[k], max, mein);
        if (k === 0) max = gebraucht;
        await pause(500, mein);
      }

      // Erst den alten Stand zeigen, damit die Deckel sichtbar fliegen
      aufgedeckt = true;
      for (const x of ergebnisse) protokoll("Aufgedeckt: " + namen[x.spieler] + " " + x.augen.join(" ") + " (" + x.wert.name + ")");
      const vorher = stand();
      const e = R.werteRunde(partie, ergebnisse);
      A.zeige(vorher, e);
      A.ansage(e.wert.name);
      A.info(namen[e.gewinner] + " liegt vorn. " + namen[e.verlierer] + " bekommt " + e.menge + " Deckel.");
      protokoll(namen[e.verlierer] + " bekommt " + e.menge + " Deckel (" + e.wert.name + " von " + namen[e.gewinner] + ").");
      if (e.wert.typ === "schockaus") A.konfetti();
      await pause(900, mein);
      A.fliege(e.transfers);
      await pause(700 + e.menge * 90, mein);
      zeige(e);
      await pause(4000, mein); // Zeit zum Anschauen der aufgedeckten Würfel

      if (e.halbVorbei) {
        const welche = partie.haelfte;
        const spielVerlierer = R.naechsteHaelfte(partie, e.verlierer);
        A.konfetti();
        if (spielVerlierer !== null) {
          await meldung("🍺 " + namen[spielVerlierer] + " hat verloren!",
            "Die Runde geht auf " + namen[spielVerlierer] + ".", "Neues Spiel", mein, true);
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
    strom = [];
    weck = null;
    zug = null;
    dran = -1;
    aufgedeckt = false;
    eingabeFrei = null;
    laeuft = false;
    sammel = null;
    unterwegs = new Set();
    verlauf = [];
    losnachricht = null;
    A.leere();
  }

  /* los: {namen, istKi, jule}. Auf jedem Gerät gleich. */
  function starte(los) {
    beende();
    namen = [...los.namen];
    istKi = [...los.istKi];
    optionen = { jule: los.jule };
    partie = R.neuePartie(namen.length);
    ergebnisse = [];
    laeuft = true;
    spielen(lauf).catch(e => { if (e !== ABBRUCH) throw e; });
  }

  /* ---------- Dialoge ---------- */

  function oeffne(id) {
    document.querySelectorAll("dialog[open]").forEach(d => { if (d.id !== id) d.close(); });
    if (!$(id).open) $(id).showModal();
    chatOrt();
  }
  function schliesseDialoge() {
    ["dStart", "dLobby"].forEach(id => { if ($(id).open) $(id).close(); });
    chatOrt();
  }

  function zeigeMeldung(n) {
    $("mTitel").textContent = n.titel;
    $("mText").textContent = n.text;
    $("mKnopf").textContent = n.knopf;
    $("mEnde").hidden = !n.ende; // nur wenn das ganze Spiel aus ist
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
    if (modus === "gast") return A.info("Warte auf den Gastgeber …");
    beende();
    if (modus === "gastgeber") {
      sitze = sitze.filter(s => s.leitung || (s.art === "ki" && !s.weg) || s === sitze[0]);
      zeigeLobby();
    } else zeigeStart();
  }

  function verlasse(fehler) {
    if (netz) netz.schliesse();
    netz = null;
    pruefer = null;
    modus = "lokal";
    sitze = [];
    A.setzeIch(null);
    ich = 0;
    beende();
    zeigeStart(fehler);
  }

  /* ---------- Raum (Lobby) ---------- */

  const PLAETZE = 6;

  const sauber = (name, ersatz) => String(name || "").replace(/\s+/g, " ").trim().slice(0, 14) || ersatz;

  function freierName(name) {
    let n = name, k = 2;
    while (sitze.some(s => s.name === n)) n = name.slice(0, 12) + " " + k++;
    return n;
  }

  const BOTS = ["Kalle", "Uschi", "Bruno", "Frieda", "Heinz", "Lotte", "Otto", "Trude", "Manni", "Erna", "Kuddel", "Hilde"];

  /* Ein zufälliger Name, den am Tisch noch niemand hat. */
  function botName(belegt) {
    const frei = BOTS.filter(n => !belegt.includes(n) && !belegt.includes(n + " (Bot)"));
    return frei[Math.floor(Math.random() * frei.length)] + " (Bot)";
  }

  function malLobby(liste, ichBin) {
    const gastgeberIstHier = modus === "gastgeber";
    $("lCode").textContent = raum;
    $("lListe").textContent = "";
    for (let i = 0; i < PLAETZE; i++) {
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
    ["bKi", "bStart", "lJule", "bLink", "bCode"].forEach(id => {
      const el = id === "lJule" ? $("oJuleRaum").parentElement : $(id);
      el.hidden = !gastgeberIstHier;
    });
    $("bKi").disabled = liste.length >= PLAETZE;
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
    wurfNr = 0;
    ich = 0;
    neuesProtokoll();
    chatLeeren();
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
    if (platz < 1) return;
    if (n.t === "chat") chatVerteile(platz, n.text);
    if (n.t === "aktion" && ["werfen", "drehen", "fertig", "halt"].includes(n.aktion)) {
      // Der Platz kommt aus der Verbindung, nicht aus der Nachricht
      relais({ t: "aktion", platz, aktion: n.aktion, i: n.i });
    }
    if (n.t === "anteil" && sammel && n.nr === sammel.nr && sammel.offen.has(platz) && /^[0-9a-f]{32}$/.test(n.anteil)) {
      sammel.anteile[platz] = n.anteil;
      sammel.offen.delete(platz);
      sammel.pruefe();
    }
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
      leitung.sende({ t: "willkommen", platz, raum });
      leitung.sende({ t: "nachholen", los: losnachricht, liste: verlauf });
      verteile({ t: "wechsel", platz, ki: false });
      return;
    }
    const alt = sitze.find(s => s.id === id);
    if (alt) {
      if (alt.leitung) alt.leitung.schliesse();
      alt.leitung = leitung;
    } else {
      if (sitze.length >= PLAETZE) return ablehnen(leitung, "Der Raum ist voll.");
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
    if (sammel) { sammel.offen.delete(platz); sammel.pruefe(); }
    if (!laeuft) {
      sitze.splice(platz, 1);
      return zeigeLobby();
    }
    // Im laufenden Spiel übernimmt der Computer, bis der Spieler zurück ist
    Object.assign(sitze[platz], { leitung: null, weg: true, art: "ki" });
    verteile({ t: "wechsel", platz, ki: true });
    protokoll(namen[platz] + " ist weg, der Computer übernimmt.");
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
    pruefer = null;
    neuesProtokoll();
    chatLeeren();
    netz = N.gast(code, {
      beiOffen: () => netz.sende({ t: "hallo", name, id: meineId }),
      beiEnde: text => { netz = null; verlasse(text); },
      // Nacheinander abarbeiten, weil das Nachrechnen kurz dauert
      beiNachricht: n => {
        const von = netz;
        kette = kette.then(() => (netz === von ? vomGastgeber(n) : null)).catch(e => {
          console.error(e);
          alarm(["Eine Nachricht vom Gastgeber war fehlerhaft."]);
        });
      }
    });
  }

  async function vomGastgeber(n) {
    if (n.t === "lobby") {
      raum = n.raum;
      ich = n.platz;
      A.setzeIch(ich);
      // Ein Abbruch mitten im Spiel soll im Protokoll stehen
      if (laeuft) protokoll("Der Gastgeber hat das Spiel beendet.");
      pruefer = F.neuerPruefer(ich, false);
      nachgeholt = false;
      beende();
      malLobby(n.liste, ich);
    } else if (n.t === "willkommen") {
      ich = n.platz;
      A.setzeIch(ich);
      // nur beim ersten Mal: sonst könnte der Gastgeber die Prüfung zurücksetzen
      if (!pruefer) pruefer = F.neuerPruefer(ich, true);
    } else if (n.t === "abgelehnt") {
      verlasse(n.text);
    } else if (n.t === "chat") {
      zeigeChat(n.name, n.text, n.platz === ich);
      if (n.platz !== ich) A.klack();
    } else if (n.t === "los") {
      starte(n);
    } else if (n.t === "nachholen") {
      if (laeuft || nachgeholt || !n.los) return;
      nachgeholt = true;
      starte(n.los);
      for (const e of n.liste) {
        rein(Object.assign({}, e, { alt: true }));
      }
    } else if (n.t === "fairStart") {
      if (!pruefer) return;
      const antwort = pruefer.start(n);
      netz.sende({ t: "anteil", nr: n.nr, anteil: antwort.anteil });
      alarm(antwort.fehler);
    } else if (["aktion", "wurf", "weiter", "wechsel"].includes(n.t)) {
      // "alt" darf nur aus dem Nachholen stammen; alles andere am Gastgeber ist egal
      delete n.alt;
      rein(n);
    }
  }

  function neuesProtokoll() {
    $("pListe").textContent = "";
    $("alarm").hidden = true;
  }

  /* ---------- Menüs ---------- */

  function merkeName(name) {
    try { localStorage.setItem("schockenName", name); } catch (e) { /* ohne Speicher geht es auch */ }
  }

  const lokalSitze = Array.from({ length: PLAETZE }, (_, i) => (i < 2 ? "mensch" : "aus")).map((art, i) => {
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
    neuesProtokoll();
    $("dStart").close();
    // Computer mit unverändertem Platznamen bekommen einen eigenen Namen
    const namen = mit.map((s, i) => sauber(s.name.value, "Spieler " + (i + 1)));
    mit.forEach((s, i) => {
      if (s.wahl.value !== "ki") return;
      namen[i] = /^Spieler \d$/.test(namen[i]) ? botName(namen) : namen[i] + " (Bot)";
    });
    starte({
      namen,
      istKi: mit.map(s => s.wahl.value === "ki"),
      jule: $("oJule").checked
    });
  });
  $("bRaum").addEventListener("click", eroeffne);
  $("bBeitreten").addEventListener("click", trittBei);
  $("oCode").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); trittBei(); } });

  $("bKi").addEventListener("click", () => {
    if (sitze.length < PLAETZE) sitze.push({ name: botName(sitze.map(s => s.name)), art: "ki" });
    zeigeLobby();
  });
  $("bStart").addEventListener("click", () => {
    if (sitze.length < 2) return;
    schliesseDialoge();
    const los = { t: "los", namen: sitze.map(s => s.name), istKi: sitze.map(s => s.art === "ki"), jule: $("oJuleRaum").checked };
    netz.anAlle(los);
    starte(los);
    losnachricht = los;
  });
  $("bVerlassen").addEventListener("click", () => verlasse());
  async function kopiere(knopf, text) {
    const beschriftung = knopf.id === "bCode" ? "Code kopieren" : "Link kopieren";
    try {
      await navigator.clipboard.writeText(text);
      knopf.textContent = "Kopiert ✔";
    } catch (e) {
      $("lHinweis").textContent = text; // dann eben zum Abschreiben
    }
    setTimeout(() => { knopf.textContent = beschriftung; }, 2000);
  }
  $("bLink").addEventListener("click", () => kopiere($("bLink"), location.origin + location.pathname + "?raum=" + raum));
  $("bCode").addEventListener("click", () => kopiere($("bCode"), raum));

  $("mKnopf").addEventListener("click", () => {
    $("dMeldung").close();
    if (modus === "gastgeber") verteile({ t: "weiter" });
    else rein({ t: "weiter" });
  });

  // Beendet das Spiel: Raum verlassen, zurück zum Startbildschirm
  $("mEnde").addEventListener("click", () => {
    $("dMeldung").close();
    verlasse();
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

  const zeigeProtokoll = () => { if (!$("dProtokoll").open) $("dProtokoll").showModal(); };
  $("bProtokoll").addEventListener("click", zeigeProtokoll);
  $("alarm").addEventListener("click", zeigeProtokoll);
  $("chatSenden").addEventListener("click", chatSenden);
  // Enter darf den Raum-Dialog nicht schliessen
  $("chatText").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); chatSenden(); } });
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
