'use strict';
// A-0670: Durchlauf für Trainer-App-Mitteilungen (alle paar Minuten, 07–21 Uhr). Nur mit WA_TRAINER_APP_PUSH=1 + VAPID-Schlüsseln; sonst passiert nichts.
// Sendet nie einen Inhalt. Ausgabe nur Zahlen.
require('../lib/trainerAppPush').scan().then((r) => { console.log('[trainer-app-push-scan] ' + JSON.stringify(r)); process.exit(0); }).catch((e) => { console.log('[trainer-app-push-scan] fehler ' + String(e && e.name)); process.exit(1); });
