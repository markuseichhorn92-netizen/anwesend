'use strict';
/**
 * A-0575 E-Mail mit dem Link zur Ergebnisseite nach dem Probetraining (Versand: lib/ptDirekt.js sendeMail → lib/ausweich.js sendMail).
 *
 * Eigene Vorlage statt lib/emailTemplate.js: Foto, Knopf auch für Outlook (VML) und der Link als Text darunter. Farben und Fußzeile sind dieselben.
 * Nie Messwerte in die Mail: Sie nennt nur, was auf der Seite steht. Die Werte gibt es erst nach dem Geburtsdatum.
 */

const { STUDIO, BASE } = require('./emailTemplate');

const TAGE = require('./ptErgebnisse').LINK_TAGE;
const TEL = '0651 308524', TEL_LINK = 'tel:+49651308524';
const IMPRESSUM = STUDIO.website + '/impressum-fit-inn-trier', DATENSCHUTZ = STUDIO.website + '/datenschutz-fit-inn-trier';
const BETREFF = 'Deine Ergebnisse vom Probetraining – einfach erklärt';
const PREHEADER = 'Mit deiner persönlichen Einschätzung und deinem nächsten Schritt.';
const KNOPF = 'Meine Ergebnisse ansehen';
// A-0577: für alle gleich. Nichts aus den Messwerten ableiten, auch nicht „gut“ oder „ausbaufähig“: Eine E-Mail ist kein geschützter Ort für Gesundheitsdaten.
const EINSCHAETZUNG = ['Deine persönliche Einschätzung', 'Ganz oben auf der Seite steht dein Gesamtbild: ein paar Sätze dazu, was du schon mitbringst, worauf du achten kannst und was dein nächster Schritt ist. Besprich es gern mit deinem Trainer.'];
const INHALT = [
  'Deine Messwerte vom Probetraining auf einen Blick',
  'Zu jedem Wert eine Einschätzung und was er bedeutet',
  'Zu jedem Wert ein Tipp, was du tun kannst',
];
const SICHER = 'Zur Sicherheit fragt die Seite dein Geburtsdatum ab. Der Link ist ' + TAGE + ' Tage gültig und nur für dich.';
const FRAGEN = 'Wenn du Fragen zu deinen Werten hast, antworte einfach auf diese E-Mail oder sprich im Studio einen Trainer an.';
const ABLEHNEN = ['Du möchtest die Ergebnisse nicht? Dann antworte einfach kurz auf diese E-Mail oder ruf uns an (', ') – dann ist der Link erledigt.'];
const GRUND = 'Du bekommst diese E-Mail wegen deines Probetrainings bei Fit-Inn Trier.';

const FONT = "Outfit,'Helvetica Neue',Helvetica,Arial,sans-serif";
const F = { petrol: '#0a4958', tuerkis: '#107e97', tinte: '#14252d', text: '#33464e', leise: '#566a72', linie: '#dceaee', feld: '#f4fafb', seite: '#eef4f6' };

function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

const DUNKEL = [
  ['.m-seite', 'background:#0b1417!important'], ['.m-karte', 'background:#13222a!important'],
  ['.m-h', 'color:#eef6f8!important'], ['.m-t', 'color:#cbd9de!important'], ['.m-l', 'color:#9db0b7!important'],
  ['.m-a', 'color:#6fd3e6!important'], ['.m-linie', 'border-color:#2a3d46!important'], ['.m-feld', 'background:#1a2d36!important'],
];

function stil() {
  const regeln = DUNKEL.map((r) => r[0] + '{' + r[1] + '}').join('');
  const outlook = DUNKEL.map((r) => '[data-ogsc] ' + r[0] + ',[data-ogsb] ' + r[0] + '{' + r[1] + '}').join('');
  return ':root{color-scheme:light dark;supported-color-schemes:light dark}'
    + 'body{margin:0;padding:0;-webkit-text-size-adjust:100%}table{border-collapse:separate}img{border:0;display:block}'
    + '@media only screen and (max-width:600px){.m-aussen{padding:0!important}.m-karte{border-radius:0!important}.m-rand{padding-left:22px!important;padding-right:22px!important}'
    + '.m-h1{font-size:26px!important}.m-knopf,.m-knopf a{display:block!important;width:auto!important}.m-knopft{width:100%!important}}'
    + '@media (prefers-color-scheme:dark){' + regeln + '}' + outlook;
}

function knopf(url) {
  const h = esc(url);
  return '<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="' + h + '" style="height:54px;v-text-anchor:middle;width:330px" arcsize="22%" stroke="f" fillcolor="' + F.tuerkis + '">'
    + '<w:anchorlock/><center style="color:#ffffff;font-family:Arial,sans-serif;font-size:18px;font-weight:bold">' + KNOPF + '</center></v:roundrect><![endif]-->'
    + '<!--[if !mso]><!--><table role="presentation" class="m-knopft" cellpadding="0" cellspacing="0" border="0"><tr><td class="m-knopf" align="center" bgcolor="' + F.tuerkis + '" style="background:' + F.tuerkis + ';border-radius:12px">'
    + '<a href="' + h + '" target="_blank" style="display:inline-block;padding:16px 34px;font-family:' + FONT + ';font-size:18px;line-height:22px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:12px">' + KNOPF + '</a></td></tr></table><!--<![endif]-->';
}

function zeile(inhalt, oben) { return '<tr><td class="m-rand" style="padding:' + oben + 'px 40px 0">' + inhalt + '</td></tr>'; }
function absatz(inhalt, klein) {
  return '<p class="' + (klein ? 'm-l' : 'm-t') + '" style="margin:0;font-family:' + FONT + ';font-size:' + (klein ? '14px;line-height:21px' : '17px;line-height:26px') + ';color:' + (klein ? F.leise : F.text) + '">' + inhalt + '</p>';
}
function link(href, text) { return '<a class="m-a" href="' + esc(href) + '" style="color:' + F.tuerkis + ';text-decoration:underline">' + text + '</a>'; }
const ABSTAND = '<div style="height:12px;line-height:12px;font-size:12px">&nbsp;</div>';

/** { vorname, url, hinweis } → { betreff, preheader, html, text }. hinweis = Satz „Messwerte, keine ärztliche Beratung“ aus lib/ptDirekt.js. */
function ergebnisMail(o) {
  const name = String((o && o.vorname) || '').trim();
  const url = String((o && o.url) || ''), hinweis = String((o && o.hinweis) || '');
  const titel = name && name.toLowerCase() !== 'du' ? 'Hi ' + name + ', deine Ergebnisse sind da' : 'Deine Ergebnisse sind da';
  const danke = 'Danke für dein Probetraining bei uns. Wir haben deine Messwerte für dich zusammengestellt und jeden einzelnen einfach erklärt.';

  const punkte = INHALT.map((t) => '<tr><td class="m-a" valign="top" width="22" style="padding:0 0 8px;font-family:Arial,sans-serif;font-size:17px;line-height:25px;color:' + F.tuerkis + '">&bull;</td>'
    + '<td class="m-t" style="padding:0 0 8px;font-family:' + FONT + ';font-size:16px;line-height:25px;color:' + F.text + '">' + esc(t) + '</td></tr>').join('');

  const html = '<!doctype html><html lang="de" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">'
    + '<meta name="format-detection" content="telephone=no,date=no,address=no"><title>' + esc(BETREFF) + '</title><style>' + stil() + '</style></head>'
    + '<body class="m-seite" style="margin:0;padding:0;background:' + F.seite + '">'
    + '<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">' + esc(PREHEADER) + '&#8199;&#847;'.repeat(40) + '</div>'
    + '<table role="presentation" class="m-seite" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="' + F.seite + '" style="background:' + F.seite + '"><tr><td class="m-aussen" align="center" style="padding:28px 12px">'
    + '<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->'
    + '<table role="presentation" class="m-karte" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="max-width:600px;background:#ffffff;border-radius:18px;overflow:hidden">'
    + '<tr><td class="m-rand" bgcolor="' + F.petrol + '" style="background:' + F.petrol + ';padding:24px 40px"><img src="' + esc(BASE) + '/assets/fitinn-logo-white.png" width="168" height="28" alt="Fit-Inn Trier" style="width:168px;height:auto;color:#ffffff;font-family:Arial,sans-serif;font-size:20px;font-weight:bold"></td></tr>'
    + '<tr><td bgcolor="' + F.petrol + '" style="background:' + F.petrol + '"><img src="' + esc(BASE) + '/assets/pt-ergebnisse-studio.jpg" width="600" alt="" style="width:100%;max-width:600px;height:auto"></td></tr>'
    + zeile('<h1 class="m-h m-h1" style="margin:0;font-family:' + FONT + ';font-size:30px;line-height:1.2;font-weight:700;letter-spacing:-.01em;color:' + F.tinte + '">' + esc(titel) + '</h1>', 32)
    + zeile(absatz(danke), 14)
    + zeile(knopf(url), 26)
    + zeile(absatz(esc(SICHER), true), 14)
    + zeile(absatz('Der Knopf geht nicht? Dann öffne diesen Link:<br><a class="m-a" href="' + esc(url) + '" style="color:' + F.tuerkis + ';text-decoration:underline;word-break:break-all">' + esc(url) + '</a>', true), 14)
    + zeile('<h2 class="m-h" style="margin:0 0 8px;font-family:' + FONT + ';font-size:19px;line-height:25px;font-weight:700;color:' + F.tinte + '">' + esc(EINSCHAETZUNG[0]) + '</h2>' + absatz(esc(EINSCHAETZUNG[1])), 30)
    + zeile('<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="m-feld" bgcolor="' + F.feld + '" style="background:' + F.feld + ';border-radius:14px;padding:22px 24px 14px">'
      + '<h2 class="m-h" style="margin:0 0 12px;font-family:' + FONT + ';font-size:19px;line-height:25px;font-weight:700;color:' + F.tinte + '">Das findest du auf der Seite</h2>'
      + '<table role="presentation" cellpadding="0" cellspacing="0" border="0">' + punkte + '</table></td></tr></table>', 30)
    + zeile(absatz(esc(FRAGEN)), 26)
    + zeile(absatz('Bis bald im Studio<br><b class="m-h" style="color:' + F.tinte + '">Lena und das Team vom Fit-Inn Trier</b>'), 20)
    + '<tr><td class="m-rand" style="padding:30px 40px 34px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td class="m-linie" style="border-top:1px solid ' + F.linie + ';padding-top:20px">'
      + (hinweis ? absatz(esc(hinweis), true) + ABSTAND : '')
      + absatz(esc(ABLEHNEN[0]) + link(TEL_LINK, TEL.replace(' ', '&nbsp;')) + esc(ABLEHNEN[1]), true) + ABSTAND
      + absatz(esc(GRUND) + '<br>' + esc(STUDIO.name) + ', ' + esc(STUDIO.address) + '<br>' + link('mailto:' + STUDIO.email, esc(STUDIO.email)) + ' &nbsp; ' + link(STUDIO.website, 'fit-inn-trier.de')
        + '<br>' + link(IMPRESSUM, 'Impressum') + ' &nbsp; ' + link(DATENSCHUTZ, 'Datenschutz'), true)
    + '</td></tr></table></td></tr></table>'
    + '<!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>';

  const text = [
    titel, '', danke, '', KNOPF + ':', url, '', SICHER, '',
    EINSCHAETZUNG[0] + ':', EINSCHAETZUNG[1], '',
    'Das findest du auf der Seite:', ...INHALT.map((t) => '- ' + t), '',
    FRAGEN, '', 'Bis bald im Studio', 'Lena und das Team vom Fit-Inn Trier', '', '--',
    ...(hinweis ? [hinweis, ''] : []), ABLEHNEN[0] + TEL + ABLEHNEN[1], '',
    GRUND, STUDIO.name + ', ' + STUDIO.address, STUDIO.email + ' | ' + STUDIO.website, 'Impressum: ' + IMPRESSUM, 'Datenschutz: ' + DATENSCHUTZ,
  ].join('\n');

  return { betreff: BETREFF, preheader: PREHEADER, html, text };
}

module.exports = { ergebnisMail, BETREFF, KNOPF };
