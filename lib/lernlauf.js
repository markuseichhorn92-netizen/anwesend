'use strict';
// A-0464 Täglicher Lernlauf (läuft IM Zentrale-Container: `node -e 'require("/srv/app/lib/lernlauf").main()'`).
// Liest die WhatsApp-Vorgänge des Tages (lib/inbox), wertet sie mit lib/waLernen aus (anonymisiert), lässt das Modell
// (Bedrock, gleiche Guardrails wie Lena) Lern-Notizen, Wissens-Vorschläge, offene Fragen und Code-Hinweise formulieren
// und gibt EIN JSON auf stdout aus. Dateien schreibt der Host-Wrapper (/usr/local/bin/lena-lernlauf). Nichts wird gesendet.
// Nur lesen. Kein Text eines Mitglieds mit Gesundheitsbezug geht ans Modell; Namen/Nummern/E-Mails sind ersetzt.
// Argumente (process.argv): --tag YYYY-MM-DD (Berlin, Standard heute) · --tage N (Zeitraum rückwärts, Standard 1) · --ohne-modell

const L = require('./waLernen');

function berlinTag(d) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d || new Date()); }
// Beginn eines Berliner Kalendertags als Zeitstempel (robust gegen Sommer-/Winterzeit)
function tagBeginn(tag) {
  const [y, m, d] = String(tag).split('-').map(Number);
  let t = Date.UTC(y, m - 1, d, 0, 0, 0) - 60 * 60 * 1000;   // grob MEZ
  for (let i = 0; i < 4; i++) { const b = berlinTag(new Date(t)); if (b === tag) { while (berlinTag(new Date(t - 60000)) === tag) t -= 60000; return t; } t += (b < tag ? 1 : -1) * 3600 * 1000; }
  return t;
}
function arg(name, def) { const i = process.argv.indexOf(name); return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def; }

const TOOL = {
  name: 'lernen', description: 'Ergebnis der Tagesauswertung',
  input_schema: { type: 'object', required: ['lernnotizen', 'wissensvorschlaege', 'offene_fragen', 'codevorschlaege'], properties: {
    lernnotizen: { type: 'array', items: { type: 'string' }, description: '3–8 kurze Sätze: was heute gut/schlecht lief, Muster, Ursache (anonym)' },
    wissensvorschlaege: { type: 'array', items: { type: 'object', required: ['text', 'quelle', 'belegt'], properties: { text: { type: 'string', description: 'ein Satz Studio-Wissen für Lenas Prompt' }, quelle: { type: 'string', description: 'woher belegt (Team-Antwort, Werkzeug, Studio-Fakt)' }, belegt: { type: 'boolean', description: 'true NUR wenn eine Team-/Menschen-Antwort oder ein Studio-Fakt im Material den Satz direkt belegt' } } } },
    offene_fragen: { type: 'array', items: { type: 'string' }, description: 'Fragen an den Inhaber, die nur er beantworten kann (Preise, Regeln, Wünsche)' },
    codevorschlaege: { type: 'array', items: { type: 'string' }, description: 'konkrete Verbesserungen am Verhalten (nur Vorschlag)' },
  } },
};
const SYSTEM = [
  'Du bist die Lern-Assistentin von Lena, der WhatsApp-KI des Fitnessstudios Fit-Inn Trier. Du bekommst eine anonymisierte Tagesauswertung der Gespräche (Zähler, Fehlerarten mit Beispielen aus Lenas eigenen Texten, Themen, Team-Antworten).',
  'Aufgabe: kurz und ehrlich festhalten, was Lena heute falsch, ausweichend oder unnötig gemacht hat und was gut war; daraus Wissens-Sätze ableiten, die Lena künftig im Prompt helfen; Fragen an den Inhaber sammeln, wenn ein Fakt fehlt; Verhaltensverbesserungen als Vorschlag.',
  'Regeln: Erfinde keine Fakten (Preise, Zeiten, Angebote). Die BEKANNTEN FAKTEN unten gelten und dürfen nicht umgedeutet werden – z. B. legt Lena Trainingspläne selbst in die Technogym-App; ein Fehler „Plan ist fertig“ heißt nur, dass der Eintrag fehlte, nicht dass Lena keine Pläne macht. „belegt“ = true NUR, wenn eine Antwort eines MENSCHEN aus dem Team (Fehlerart team_hand) oder ein bekannter Fakt den Satz wörtlich stützt; Schlussfolgerungen aus Fehlern sind NICHT belegt. Zustellfehler (Codes) sind Technik, keine Wissenslücke. Keine Namen, Nummern, Gesundheitsangaben. Deutsch, Alltagssprache, über Lena in dritter Person („Lena hat …“).',
  'Umfang: höchstens 6 Lernnotizen (je ein Satz), höchstens 5 Wissensvorschläge, höchstens 5 offene Fragen, höchstens 5 Verhaltensvorschläge. Kurz.',
  'Antworte ausschließlich über das Werkzeug lernen.',
].join('\n');

async function main() {
  const tag = arg('--tag', berlinTag());
  const tage = Math.max(1, Math.min(31, Number(arg('--tage', '1')) || 1));
  const bis = tagBeginn(tag) + 24 * 3600 * 1000;
  const von = bis - tage * 24 * 3600 * 1000;
  const Inbox = require('./inbox');
  const all = await Inbox.listAll({ limit: 1000 });
  const vs = (all || []).filter(function (v) { return v && v.channel === 'whatsapp' && (v.updatedAt || 0) >= von && (v.createdAt || 0) < bis; });
  const zf = L.zusammenfassen(vs, { von: von, bis: bis });
  const tests = L.testfaelle(zf);
  const out = { tag: tag, tage: tage, von: new Date(von).toISOString(), bis: new Date(bis).toISOString(), zusammenfassung: zf, testfaelle: tests, modell: null };
  if (process.argv.indexOf('--ohne-modell') < 0) {
    try {
      const AI = require('./ai');
      if (AI.hasAI) {
        const material = JSON.stringify({ zaehler: zf.zaehler, verlaeufe: zf.verlaeufe, dialoge: zf.dialoge, themen: zf.themen, fehlerarten: zf.arten, beispiele: zf.beispiele }).slice(0, 14000);
        // Bekannte Fakten als Boden: Studio-Fakten der Über-Lena + gelerntes Wissen – damit das Modell Fehler nicht zu falschen „Fakten“ umdeutet
        let fakten = []; try { fakten = require('./ueberLena').FAKTEN.concat(await require('./lenaWissen').zeilen()); } catch (e) {}
        const anfrage = { system: SYSTEM + (fakten.length ? ('\n\nBEKANNTE FAKTEN (gelten so, nicht widersprechen):\n- ' + fakten.join('\n- ')) : ''), messages: [{ role: 'user', content: 'TAG ' + tag + '\n' + material }], tools: [TOOL], tool_choice: { type: 'tool', name: 'lernen' }, maxTokens: 2500, temperature: 0 };
        // Bedrock drosselt bei dichter Nutzung (18.12.: ThrottlingException) → bis zu 4 Versuche mit wachsender Pause
        let r = null;
        for (let i = 0; i < 4; i++) {
          r = await AI.messagesRaw(anfrage);
          if (r && r.ok) break;
          if (!/throttl|429|too\s*many|503/i.test(String((r && r.error) || '') + String((r && r.status) || ''))) break;
          await new Promise(function (res) { setTimeout(res, [3000, 10000, 30000][i] || 30000); });
        }
        const tu = r && r.ok && (r.content || []).find(function (b) { return b && b.type === 'tool_use' && b.name === 'lernen'; });
        out.modell = tu ? Object.assign({ ok: true, usage: r.usage || null }, tu.input) : { ok: false, fehler: String((r && r.error) || 'unlesbar').slice(0, 60) };
      } else out.modell = { ok: false, fehler: 'kein Modell' };
    } catch (e) { out.modell = { ok: false, fehler: String(e && e.message).slice(0, 60) }; }
  }
  process.stdout.write(JSON.stringify(out));
}

module.exports = { main, berlinTag, tagBeginn, TOOL, SYSTEM };
if (require.main === module) main().catch(function (e) { console.error(String(e && e.stack || e)); process.exit(1); });
