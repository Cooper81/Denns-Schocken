/* Schocken: reine Spielregeln ohne Oberfläche (läuft auch in test.html). */
(function (global) {
  "use strict";

  const DECKEL = 13;

  function bewerte(augen, opt) {
    const [a, b, c] = [...augen].sort((x, y) => y - x);
    const jule = !opt || opt.jule !== false || opt.amStueck === true;

    if (a === 1) return { typ: "schockaus", name: "Schock aus!", rang: [6, 0], deckel: DECKEL };
    if (b === 1) return { typ: "schock", name: "Schock " + a, rang: [4, a], deckel: a };
    if (jule && a === 4 && b === 2 && c === 1) return { typ: "jule", name: "Jule", rang: [5, 0], deckel: 7 };
    if (a === c) return { typ: "general", name: "General " + a, rang: [3, a], deckel: 3 };
    if (a === b + 1 && b === c + 1) return { typ: "strasse", name: "Straße " + c + "-" + b + "-" + a, rang: [2, a], deckel: 2 };
    return { typ: "haus", name: "" + a + b + c, rang: [1, a * 100 + b * 10 + c], deckel: 1 };
  }

  function vergleiche(x, y) {
    return x.rang[0] - y.rang[0] || x.rang[1] - y.rang[1];
  }

  /* ---------- ein Zug ---------- */

  /* Fallen alle drei Würfel zusammen, zählt die Jule immer. Gesammelt nur mit Häkchen (opt.jule). */
  const wertung = (z, opt) => bewerte(z.augen, { ...opt, amStueck: z.frisch.every(f => f) });

  function neuerZug(max) {
    return {
      augen: [1, 2, 3],
      raus: [false, false, false],
      frisch: [false, false, false], // im letzten Wurf gefallen
      muss: false,                   // nach dem Sechsen-Drehen muss geworfen werden
      pflicht: -1,                   // die übrige Sechs, die dann zurück in den Becher muss
      wurf: 0,
      max: max
    };
  }

  const kannWerfen = z => z.wurf < z.max && z.raus.some(r => !r);
  const kannFertig = z => z.wurf > 0 && !z.muss;
  const frischeSechsen = z => [0, 1, 2].filter(i => z.frisch[i] && z.augen[i] === 6);
  const kannDrehen = z => z.wurf < z.max && frischeSechsen(z).length >= 2;

  function werfen(z, zufall) {
    const rnd = zufall || Math.random;
    for (let i = 0; i < 3; i++) {
      z.frisch[i] = !z.raus[i];
      if (z.frisch[i]) z.augen[i] = 1 + Math.floor(rnd() * 6);
    }
    z.muss = false;
    z.pflicht = -1;
    z.wurf++;
  }

  /* Zwei Sechsen -> eine Eins, drei Sechsen -> zwei Einsen. Der Rest muss neu geworfen werden. */
  function drehen(z) {
    const s = frischeSechsen(z);
    const letzter = s.pop();
    for (const i of s) {
      z.augen[i] = 1;
      z.raus[i] = true;
    }
    z.raus[letzter] = false;
    z.frisch = [false, false, false];
    z.muss = true;
    z.pflicht = letzter;
  }

  /* ---------- Computergegner ---------- */

  /* Liefert "werfen", "drehen" oder "fertig" und legt dabei Würfel raus. */
  function kiZug(z, bisher, opt) {
    if (z.wurf === 0) return "werfen";
    if (kannDrehen(z)) return "drehen";
    if (z.muss) {
      // Vorhandene Einsen bleiben liegen, auch wenn sie erst nach dem Drehen rausgelegt werden
      z.raus = z.augen.map((a, i) => i !== z.pflicht && (z.raus[i] || a === 1));
      return "werfen";
    }
    if (z.wurf >= z.max) return "fertig";

    const w = wertung(z, opt);
    const einsen = z.augen.filter(a => a === 1).length;

    if (w.typ === "schockaus" || w.typ === "jule") return "fertig";
    if (w.typ === "schock") {
      if (w.rang[1] >= 5) return "fertig";
    } else if (w.typ === "general") {
      return "fertig";
    } else if (bisher.length) {
      const schlechtester = bisher.reduce((m, e) => (vergleiche(e.wert, m) < 0 ? e.wert : m), bisher[0].wert);
      if (vergleiche(w, schlechtester) > 0 && (w.typ === "strasse" || w.rang[1] >= 500)) return "fertig";
    } else if (w.typ === "strasse") {
      return "fertig";
    }

    z.raus = z.augen.map(a => einsen > 0 && a === 1);
    return "werfen";
  }

  /* ---------- Partie ---------- */

  function neuePartie(anzahl) {
    return {
      anzahl: anzahl,
      chips: new Array(anzahl).fill(0),
      stock: DECKEL,
      haelfte: 1, // 3 = Finale
      halbVerlierer: [],
      teilnehmer: [...Array(anzahl).keys()],
      starter: 0
    };
  }

  /* Wer in der laufenden Runde mitwürfelt, in Sitzreihenfolge ab dem Starter. */
  function reihenfolge(p) {
    const n = p.anzahl, liste = [];
    for (let k = 0; k < n; k++) {
      const i = (p.starter + k) % n;
      if (p.teilnehmer.includes(i) && (p.stock > 0 || p.chips[i] > 0)) liste.push(i);
    }
    return liste;
  }

  /* ergebnisse: [{spieler, wert}] in Wurfreihenfolge. Verändert die Partie. */
  function werteRunde(p, ergebnisse) {
    let hoch = ergebnisse[0], tief = ergebnisse[0];
    for (const e of ergebnisse.slice(1)) {
      if (vergleiche(e.wert, hoch.wert) > 0) hoch = e;    // Gleichstand: der Frühere bleibt oben
      if (vergleiche(e.wert, tief.wert) <= 0) tief = e;   // Gleichstand: der Spätere verliert
    }
    const g = hoch.spieler, v = tief.spieler;
    const transfers = [];
    const gib = (von, menge) => {
      if (menge <= 0) return;
      if (von === "stock") p.stock -= menge; else p.chips[von] -= menge;
      p.chips[v] += menge;
      transfers.push({ von: von, an: v, menge: menge });
    };

    if (hoch.wert.typ === "schockaus") {
      gib("stock", p.stock);
      p.teilnehmer.filter(i => i !== v).forEach(i => gib(i, p.chips[i]));
    } else if (p.stock > 0) {
      gib("stock", Math.min(hoch.wert.deckel, p.stock));
    } else {
      gib(g, Math.min(hoch.wert.deckel, p.chips[g]));
    }

    p.starter = v;
    return {
      gewinner: g,
      verlierer: v,
      wert: hoch.wert,
      transfers: transfers,
      menge: transfers.reduce((s, t) => s + t.menge, 0),
      halbVorbei: p.chips[v] === DECKEL
    };
  }

  /* Nach einer verlorenen Hälfte aufrufen. Liefert den Spielverlierer oder null. */
  function naechsteHaelfte(p, verlierer) {
    p.halbVerlierer.push(verlierer);
    if (p.haelfte === 3) return verlierer;
    if (p.haelfte === 2) {
      const [a, b] = p.halbVerlierer;
      if (a === b) return verlierer;
      p.teilnehmer = [a, b].sort((x, y) => x - y);
    }
    p.haelfte++;
    p.chips.fill(0);
    p.stock = DECKEL;
    p.starter = verlierer;
    return null;
  }

  global.Regeln = {
    DECKEL, bewerte, wertung, vergleiche,
    neuerZug, werfen, drehen, kannWerfen, kannFertig, kannDrehen, kiZug,
    neuePartie, reihenfolge, werteRunde, naechsteHaelfte
  };
})(window);
