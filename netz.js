/* Verbindung über PeerJS (WebRTC): Die Gäste hängen direkt am Gastgeber. */
(function (global) {
  "use strict";

  const PRAEFIX = "denns-schocken-";
  const ZEICHEN = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // ohne leicht verwechselbare
  const PULS = 3000, STILL = 20000;

  const neuerCode = () => Array.from({ length: 5 }, () => ZEICHEN[Math.floor(Math.random() * ZEICHEN.length)]).join("");

  function fehlertext(art) {
    if (art === "peer-unavailable") return "Diesen Raum gibt es nicht. Code prüfen.";
    if (art === "browser-incompatible") return "Dieser Browser kann keine Direktverbindung.";
    if (art === "network" || art === "server-error" || art === "socket-error" || art === "socket-closed") {
      return "Der Vermittlungsdienst ist nicht erreichbar.";
    }
    return "Verbindung fehlgeschlagen (" + art + ").";
  }

  /* Eine Leitung mit Herzschlag: meldet genau einmal, wenn die Gegenseite weg ist. */
  function leitung(conn, beiNachricht, beiWeg) {
    let zuletzt = Date.now(), tot = false;
    const l = {
      sende: n => { if (!tot && conn.open) conn.send(n); },
      schliesse: () => { if (!tot) { tot = true; clearInterval(uhr); conn.close(); } }
    };
    const weg = () => { if (!tot) { l.schliesse(); beiWeg(l); } };
    const uhr = setInterval(() => {
      if (Date.now() - zuletzt > STILL) weg(); else l.sende({ t: "puls" });
    }, PULS);
    conn.on("data", n => {
      zuletzt = Date.now();
      if (!n || typeof n !== "object" || n.t === "puls") return;
      if (n.t === "tschuess") weg(); else beiNachricht(l, n);
    });
    conn.on("close", weg);
    conn.on("error", weg);
    return l;
  }

  function gastgeber(h) {
    const leitungen = new Set();
    let peer, zu = false, versuche = 0;

    function oeffne() {
      const code = neuerCode();
      let offen = false;
      peer = new Peer(PRAEFIX + code);
      peer.on("open", () => { if (!offen) { offen = true; h.beiRaum(code); } });
      peer.on("connection", conn => {
        conn.on("open", () => {
          if (zu) return conn.close();
          const l = leitung(conn, h.beiNachricht, x => { leitungen.delete(x); h.beiWeg(x); });
          leitungen.add(l);
        });
      });
      // Bestehende Spieler bleiben verbunden; nur Neue brauchen den Dienst wieder.
      peer.on("disconnected", () => setTimeout(() => { if (!zu && !peer.destroyed) peer.reconnect(); }, 2000));
      peer.on("error", e => {
        if (zu) return;
        if (e.type === "unavailable-id" && !offen && versuche++ < 5) { peer.destroy(); oeffne(); }
        else if (!offen) h.beiFehler(fehlertext(e.type));
      });
    }
    oeffne();

    return {
      anAlle: n => leitungen.forEach(l => l.sende(n)),
      schliesse() {
        zu = true;
        leitungen.forEach(l => { l.sende({ t: "tschuess" }); setTimeout(l.schliesse, 200); });
        setTimeout(() => peer.destroy(), 300);
      }
    };
  }

  function gast(code, h) {
    const peer = new Peer();
    let l = null, zu = false;
    const ende = text => {
      if (zu) return;
      zu = true;
      clearTimeout(frist);
      peer.destroy();
      h.beiEnde(text);
    };
    const frist = setTimeout(() => ende("Keine Verbindung zum Raum. Manche Firmennetze blockieren das."), 20000);
    peer.on("open", () => {
      const conn = peer.connect(PRAEFIX + code, { reliable: true, serialization: "json" });
      conn.on("open", () => {
        clearTimeout(frist);
        l = leitung(conn, (x, n) => h.beiNachricht(n), () => ende("Verbindung zum Gastgeber verloren."));
        h.beiOffen();
      });
    });
    peer.on("error", e => { if (!l) ende(fehlertext(e.type)); });

    return {
      sende: n => { if (l) l.sende(n); },
      schliesse() {
        if (zu) return;
        zu = true;
        clearTimeout(frist);
        if (l) l.sende({ t: "tschuess" });
        setTimeout(() => peer.destroy(), 200);
      }
    };
  }

  global.Netz = { gastgeber, gast, verfuegbar: () => typeof global.Peer === "function" };
})(window);
