'use strict';
// A-0670: Durchlauf für Trainer-App-Mitteilungen (alle 5 Minuten, nur 07–21 Uhr Studio-Zeit). Nur mit WA_TRAINER_APP_PUSH=1 + VAPID-Schlüsseln; sonst passiert nichts.
// Sendet nie einen Inhalt. Ausgabe nur Zahlen.
const h = Number(new Date().toLocaleString('de-DE', { timeZone: 'Europe/Berlin', hour: '2-digit', hour12: false })) % 24;
if (h < 7 || h >= 21) { console.log('[trainer-app-push-scan] ruhe'); process.exit(0); }
require('../lib/trainerAppPush').scan().then((r) => { console.log('[trainer-app-push-scan] ' + JSON.stringify(r)); process.exit(0); }).catch((e) => { console.log('[trainer-app-push-scan] fehler ' + String(e && e.name)); process.exit(1); });
