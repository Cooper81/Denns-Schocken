/* Schocken: alles, was man sieht und hört. Bekommt nur fertige Spielstände. */
(function (global) {
  "use strict";
  const R = window.Regeln;
  const $ = id => document.getElementById(id);
  // Drehung, bei der die jeweilige Augenzahl vorne liegt
  const DREHUNG = { 1: [0, 0], 2: [0, -90], 3: [-90, 0], 4: [90, 0], 5: [0, 90], 6: [0, 180] };
  const SEITE = { 1: "rotateY(0deg)", 2: "rotateY(90deg)", 3: "rotateX(90deg)", 4: "rotateX(-90deg)", 5: "rotateY(-90deg)", 6: "rotateY(180deg)" };
  const PUNKTE = { 1: [5], 2: [3, 7], 3: [3, 5, 7], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };


  let tonAn = true, audio = null;
  let beiKlick = () => {};
  let S = null;        // zuletzt gezeigter Spielstand
  let ich = null;      // eigener Platz beim Online-Spiel, sonst null
  let anim = 0;        // bricht überholte Wurf-Animationen ab
  const umdrehungen = [0, 0, 0];
  const warte = ms => new Promise(r => setTimeout(r, ms));

  /* ---------- Ton ---------- */

  function klack(wann, hoehe, laut) {
    if (!tonAn) return;
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const dauer = .05;
      const puffer = audio.createBuffer(1, audio.sampleRate * dauer, audio.sampleRate);
      const d = puffer.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
      const q = audio.createBufferSource(), f = audio.createBiquadFilter(), g = audio.createGain();
      q.buffer = puffer;
      f.type = "bandpass";
      f.frequency.value = hoehe;
      g.gain.value = laut;
      q.connect(f).connect(g).connect(audio.destination);
      q.start(audio.currentTime + wann);
    } catch (e) { tonAn = false; }
  }
  const rasseln = () => { for (let i = 0; i < 14; i++) klack(i * .05 + Math.random() * .03, 1200 + Math.random() * 2200, .7); };

  const plaetze = [0, 1, 2].map(i => {
    const platz = document.createElement("button");
    platz.className = "platz leer";
    platz.type = "button";
    const neigung = document.createElement("div");
    neigung.className = "neigung";
    const w = document.createElement("div");
    w.className = "wuerfel";
    for (let n = 1; n <= 6; n++) {
      const s = document.createElement("div");
      s.className = "seite" + (n === 1 ? " eins" : "");
      s.style.transform = SEITE[n] + " translateZ(calc(var(--w) / 2))";
      for (const p of PUNKTE[n]) {
        const a = document.createElement("i");
        a.className = "auge";
        a.style.gridArea = (Math.floor((p - 1) / 3) + 1) + " / " + ((p - 1) % 3 + 1);
        s.appendChild(a);
      }
      w.appendChild(s);
    }
    neigung.appendChild(w);
    platz.appendChild(neigung);
    platz.addEventListener("click", () => beiKlick(i));
    $("wuerfel").appendChild(platz);
    return { platz, w };
  });


  function dreheWuerfel(i, augen, wirbeln) {
    if (wirbeln) umdrehungen[i] += 2;
    const [x, y] = DREHUNG[augen];
    const k = umdrehungen[i] * 360;
    plaetze[i].w.style.transform = "rotateX(" + (x + k) + "deg) rotateY(" + (y + k) + "deg)";
  }

  // Darf dieses Gerät gerade handeln?
  const amZug = () => !!S && !!S.zug && S.eingabe !== null && (ich === null || S.eingabe === ich);

  /* Verdeckt wird bis zum Ende der Runde. Offen sind nur rausgelegte Würfel und
   * die eigenen: online die vom eigenen Platz, an einem PC die von dem Menschen,
   * der gerade dran ist. */
  const sieht = i => !!S.aufgedeckt || (ich === null ? i === S.dran && !S.istKi[i] : i === ich);

  function zeichneWuerfel() {
    const z = S && S.zug;
    plaetze.forEach((p, i) => {
      const leer = !z || z.wurf === 0;
      p.platz.classList.toggle("leer", leer);
      p.platz.classList.toggle("raus", !leer && z.raus[i]);
      p.platz.disabled = !(amZug() && z.wurf > 0 && z.wurf < z.max) || (z.muss && i === z.pflicht);
      const offen = !leer && (z.raus[i] || sieht(S.dran));
      // Beim Ausblenden bleibt die Abdeckung, sonst blitzt die Ersatz-Eins auf
      if (!leer) p.platz.classList.toggle("verdeckt", !offen);
      p.platz.setAttribute("aria-label", leer ? "Würfel" : !offen ? "verdeckter Würfel"
        : "Würfel zeigt " + z.augen[i] + (z.raus[i] ? ", rausgelegt" : ""));
      // Verdeckte Würfel verraten auch über ihre Drehung nichts
      if (!leer) dreheWuerfel(i, offen ? z.augen[i] : 1, false);
    });
  }

  function zeichneKnoepfe() {
    const z = S && S.zug, an = amZug();
    $("bWerfen").disabled = !an || !R.kannWerfen(z);
    $("bDrehen").disabled = !an || !R.kannDrehen(z);
    $("bFertig").disabled = !an || !R.kannFertig(z);
  }

  function zeichne(s, marken) {
    const p = s.partie, aktive = R.reihenfolge(p);
    $("spieler").textContent = "";
    $("spieler").classList.toggle("viele", s.namen.length > 4);
    s.namen.forEach((name, i) => {
      const karte = element("div", "karte");
      karte.id = "karte" + i;
      if (i === s.dran) karte.classList.add("dran");
      const erg = s.ergebnisse.find(e => e.spieler === i);
      if (!aktive.includes(i) && !erg && !p.chips[i]) karte.classList.add("pause");
      if (marken && marken.verlierer === i) karte.classList.add("verliert");
      if (marken && marken.gewinner === i) karte.classList.add("gewinnt");

      const kopf = element("div", "name");
      kopf.append(element("span", "", (s.istKi[i] ? "🤖 " : "") + name + (i === ich ? " (du)" : "")),
        element("span", "", "⬤ " + p.chips[i]));
      const chips = element("div", "stapel");
      chips.id = "chips" + i;
      stapel(chips, p.chips[i]);
      const zeile = element("div", "wurfzeile");
      if (erg) {
        const offen = !!s.aufgedeckt || i === ich;
        // Schock (Einsen links), Straße und Jule (1 2 4) stehen aufsteigend, alles andere absteigend.
        const auf = offen && (erg.wert.typ.startsWith("schock") || erg.wert.typ === "strasse" || erg.wert.typ === "jule");
        const bekannt = erg.augen.filter((a, k) => offen || erg.raus[k]).sort((a, b) => (auf ? a - b : b - a));
        bekannt.forEach(a => zeile.append(element("span", "mini", a)));
        for (let k = bekannt.length; k < 3; k++) zeile.append(element("span", "mini zu", "?"));
        zeile.append(element("div", "", (offen ? erg.wert.name : "verdeckt") + " · " + erg.wuerfe + (erg.wuerfe === 1 ? " Wurf" : " Würfe")));
      } else if (!p.teilnehmer.includes(i)) {
        zeile.textContent = "nicht im Finale";
      } else if (!aktive.includes(i)) {
        zeile.textContent = "setzt aus";
      }
      karte.append(kopf, chips, zeile);
      $("spieler").appendChild(karte);
    });
    stapel($("stockChips"), p.stock);
    $("stockText").textContent = p.stock ? "Topf: " + p.stock + " Deckel" : "Topf leer – Rückrunde";
    $("stand").textContent = ["", "1. Hälfte", "2. Hälfte", "Finale"][p.haelfte] +
      (p.halbVerlierer.length ? " · verloren: " + p.halbVerlierer.map(i => s.namen[i]).join(", ") : "");
  }

  function zeige(s, marken) {
    anim++;
    $("becher").classList.remove("schuettelt", "da");
    S = s;
    zeichne(s, marken);
    zeichneWuerfel();
    zeichneKnoepfe();
  }

  async function wurf(s, wirft) {
    const nr = ++anim, becher = $("becher");
    S = Object.assign({}, s, { eingabe: null });
    zeichneKnoepfe();
    ansage("");
    becher.classList.add("da");
    await warte(380);
    if (nr !== anim) return;
    // unter dem Becher verschwinden die Würfel, die neu fallen
    wirft.forEach((w, i) => { if (w) plaetze[i].platz.classList.add("leer"); });
    becher.classList.add("schuettelt");
    rasseln();
    await warte(750);
    if (nr !== anim) return;
    becher.classList.remove("schuettelt", "da");
    wirft.forEach((w, i) => { if (w) dreheWuerfel(i, sieht(s.dran) ? s.zug.augen[i] : 1, true); });
    zeichneWuerfel();
    await warte(950);
    if (nr !== anim) return;
    [0, .09, .17].forEach(t => klack(t, 700 + Math.random() * 500, .9));
  }

  /* Deckel fliegen lassen. Wartet bewusst nicht: In verdeckten Tabs stehen Animationen. */
  function fliege(transfers) {
    let k = 0;
    for (const t of transfers) {
      const start = t.von === "stock" ? $("stockChips") : $("chips" + t.von), ziel = $("chips" + t.an);
      if (!start || !ziel) continue;
      const von = start.getBoundingClientRect(), nach = ziel.getBoundingClientRect();
      for (let n = 0; n < t.menge; n++, k++) {
        const d = element("i", "deckel fliegt");
        d.style.left = (von.left + von.width / 2 - 12) + "px";
        d.style.top = von.top + "px";
        document.body.appendChild(d);
        const dx = nach.left + 20 - (von.left + von.width / 2 - 12), dy = nach.top - von.top;
        d.animate([
          { transform: "translate(0,0) scale(1)" },
          { transform: "translate(" + dx / 2 + "px," + (dy / 2 - 70) + "px) scale(1.6)", offset: .5 },
          { transform: "translate(" + dx + "px," + dy + "px) scale(1)" }
        ], { duration: 650, delay: k * 90, easing: "ease-in-out", fill: "forwards" });
        setTimeout(() => d.remove(), k * 90 + 700);
        klack(k * .09 + .65, 2600, .5);
      }
    }
  }

  function ansage(text) {
    const a = $("ansage");
    a.textContent = text;
    a.classList.remove("neu");
    void a.offsetWidth;
    if (text) a.classList.add("neu");
  }
  const info = t => { $("info").textContent = t; };

  function stapel(el, n) {
    el.textContent = "";
    for (let i = 0; i < n; i++) {
      const d = document.createElement("i");
      d.className = "deckel";
      el.appendChild(d);
    }
  }

  const element = (art, klasse, text) => {
    const e = document.createElement(art);
    if (klasse) e.className = klasse;
    if (text !== undefined) e.textContent = text;
    return e;
  };

  function konfetti() {
    const farben = ["#22d3ee", "#8b5cf6", "#ec4899", "#4fe3c1", "#f5f6fd"];
    for (let i = 0; i < 90; i++) {
      const k = element("i", "konfetti");
      k.style.left = Math.random() * 100 + "vw";
      k.style.background = farben[i % farben.length];
      document.body.appendChild(k);
      k.animate([
        { transform: "translate(0,0) rotate(0)" },
        { transform: "translate(" + (Math.random() * 200 - 100) + "px,105vh) rotate(" + (Math.random() * 1400) + "deg)" }
      ], { duration: 1600 + Math.random() * 1600, delay: Math.random() * 500, fill: "forwards" })
        .finished.then(() => k.remove(), () => k.remove());
    }
  }

  /* ---------- Hintergrund: Schimmer und Liniennetz, nur einmal gezeichnet ---------- */

  function zeichneNetz() {
    const c = $("netz"), b = c.width = window.innerWidth, h = c.height = window.innerHeight;
    const g = c.getContext("2d");
    const schimmer = (x, y, radius, farbe) => {
      const v = g.createRadialGradient(x, y, 0, x, y, radius * Math.min(b, h));
      v.addColorStop(0, farbe);
      v.addColorStop(1, farbe.slice(0, 7) + "00");
      g.fillStyle = v;
      g.fillRect(0, 0, b, h);
    };
    g.fillStyle = "#05060d";
    g.fillRect(0, 0, b, h);
    schimmer(0, h, 1.1, "#0b2e36ff");
    schimmer(b, 0, 1.1, "#261b4bff");
    schimmer(b * .7, h * 1.05, .6, "#1f0a2299");

    let saat = 11; // fester Startwert: immer dasselbe Muster
    const zufall = () => (saat = (saat * 16807) % 2147483647) / 2147483647;
    const punkte = Array.from({ length: 38 }, () => [zufall() * b, zufall() * h, 1.2 + zufall() * 2.2]);
    const weite = Math.min(Math.max(b, h) * .16, 260);
    const kreis = (x, y, r, farbe) => {
      g.fillStyle = farbe;
      g.beginPath();
      g.arc(x, y, r, 0, 2 * Math.PI);
      g.fill();
    };
    punkte.forEach(([x, y], i) => punkte.slice(i + 1).forEach(([u, v]) => {
      const d = Math.hypot(x - u, y - v);
      if (d > weite) return;
      g.strokeStyle = "rgba(34,211,238," + .16 * (1 - d / weite) + ")";
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(u, v);
      g.stroke();
    }));
    punkte.forEach(([x, y, r]) => {
      kreis(x, y, r * 3, "rgba(34,211,238,.12)");
      kreis(x, y, r, "rgba(165,232,242,.45)");
    });
  }

  window.addEventListener("resize", zeichneNetz);
  zeichneNetz();

  function leere() {
    anim++;
    S = null;
    document.querySelectorAll(".fliegt").forEach(e => e.remove());
    $("becher").classList.remove("schuettelt", "da");
    $("spieler").textContent = "";
    $("stockChips").textContent = "";
    ["stockText", "stand", "ansage", "info"].forEach(id => { $(id).textContent = ""; });
    zeichneWuerfel();
    zeichneKnoepfe();
  }

  global.Ansicht = {
    zeige, wurf, fliege, konfetti, ansage, info, leere, element,
    klack: () => klack(0, 900, .8),
    setzeIch: platz => { ich = platz; },
    beiWuerfelKlick: f => { beiKlick = f; },
    tonUm: () => (tonAn = !tonAn)
  };
})(window);
