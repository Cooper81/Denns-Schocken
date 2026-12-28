/* Faire Würfel beim Online-Spiel.
 *
 * 1. Der Gastgeber legt sich fest: Er schickt nur den Fingerabdruck (SHA-256) seiner Geheimzahl.
 * 2. Jeder Gast schickt eine eigene Zufallszahl.
 * 3. Der Gastgeber deckt seine Zahl auf. Jeder Browser errechnet daraus die Augen selbst.
 *
 * Augen werden nie übertragen. Hält sich der Gastgeber nicht an den Ablauf, gelten
 * Augen, die er nicht wählen konnte. Das Spiel läuft weiter. */
(function (global) {
  "use strict";

  const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  const geheim = () => hex(crypto.getRandomValues(new Uint8Array(16)));
  const sha = async text => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  const hash = async text => hex(await sha(text));

  /* Augen für die Würfel, die laut Maske fallen; die übrigen bleiben null. */
  async function wuerfel(nr, h, anteile, maske) {
    const saat = [nr, h, Object.keys(anteile).sort().map(k => k + ":" + anteile[k]).join(","), maske.map(Number).join("")].join("|");
    const augen = [null, null, null];
    let bytes = [], runde = 0;
    for (let i = 0; i < 3; i++) {
      if (!maske[i]) continue;
      let b;
      do {
        if (!bytes.length) bytes = Array.from(await sha(saat + "|" + runde++));
        b = bytes.shift();
      } while (b >= 252); // sonst wären kleine Augen minimal häufiger
      augen[i] = b % 6 + 1;
    }
    return augen;
  }

  /* Die Prüfung beim Gast. platz: eigener Sitz. mittendrin: nach Wiedereinstieg. */
  function neuerPruefer(platz, mittendrin) {
    const lose = new Map(); // Wurfnummer -> {hash, anteil}
    let letzte = null, offen = false, nachsicht = !!mittendrin;

    return {
      vergiss(nr) { lose.delete(nr); offen = false; },

      /* Ankündigung eines Wurfs. Gibt {anteil, fehler} zurück. */
      start(n) {
        const fehler = [];
        if (offen) fehler.push("Der Gastgeber hat einen Wurf abgebrochen und neu begonnen.");
        if (letzte !== null && n.nr !== letzte + 1) fehler.push("Die Wurfnummern haben eine Lücke.");
        letzte = n.nr;
        offen = true;
        // Eine einmal genannte Nummer wird nicht überschrieben
        if (!lose.has(n.nr)) lose.set(n.nr, { hash: n.hash, anteil: geheim() });
        return { anteil: lose.get(n.nr).anteil, fehler };
      },

      /* Auflösung: gibt die Augen zurück, die wirklich zählen. */
      async ende(n, maske) {
        offen = false;
        const los = lose.get(n.nr);
        lose.delete(n.nr);
        if (!los) {
          const fehler = nachsicht ? [] : ["Ein Wurf kam ohne Ankündigung."];
          const augen = nachsicht ? await wuerfel(n.nr, n.h, n.anteile, maske)
            : await wuerfel(n.nr, geheim(), {}, maske);
          nachsicht = false;
          return { augen, fehler };
        }
        nachsicht = false;
        const fehler = [];
        if (await hash(n.h) !== los.hash) fehler.push("Der Gastgeber hat seine Geheimzahl nachträglich geändert.");
        if (n.anteile[platz] !== los.anteil) fehler.push("Dein Zufallsanteil wurde nicht verwendet.");
        const augen = fehler.length
          ? await wuerfel(n.nr, los.hash, { [platz]: los.anteil }, maske)
          : await wuerfel(n.nr, n.h, n.anteile, maske);
        return { augen, fehler };
      }
    };
  }

  global.Fair = { geheim, hash, wuerfel, neuerPruefer };
})(window);
