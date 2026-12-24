// Tek örnek kilidi. Windows'ta kilit iki nedenle alınamaz ve Electron ikisini ayırmaz:
//   1. Program açık: dosyalar ona iletildi, bu süreç hemen kapanmalı.
//   2. Önceki süreç az önce çöktü / öldürüldü, dosyaları birkaç saniye daha tutuyor: kimse iletiyi almadı. Süreç sessizce
//      kapanırsa kullanıcı çift tıklar ve hiçbir şey olmaz.
// Ayırmak için ikinci örnek bir işaret gönderir; açık olan program onu userData/instance-ack dosyasına yazar. İşaret
// gelmezse kilit yeniden istenir ve alınınca program normal açılır.
'use strict';
const path = require('node:path');
const FILE = 'instance-ack';
const TOKEN = /^[0-9a-f-]{36}$/;
const KEEP = 64; // Gezgin'de çoklu seçim: ikinci örnekler aynı anda gelir, biri öbürünün işaretini ezmemeli
const acks = [];
const sleep = (ms, bg) => new Promise((r) => { const x = setTimeout(r, ms); if (bg) x.unref?.(); });

/** Açık program: 'second-instance' iletisindeki işareti yanıtlar */
function acknowledge(fsx, dir, data) {
  const token = data && data.ack;
  if (typeof token !== 'string' || !TOKEN.test(token)) return false;
  if (!acks.includes(token)) acks.push(token);
  if (acks.length > KEEP) acks.shift();
  try { fsx.writeFileSync(path.join(dir, FILE), acks.join('\n')); return true; } catch { return false; }
}

/**
 * Kilit ilk istekte alınamadıysa: yanıt beklenir, yoksa yeniden istenir.
 * @returns {Promise<'open'|'locked'|'timeout'>} open: çalışan program aldı · locked: kilit artık bizde · timeout
 */
async function waitForLock({ request, fs: fsx, dir, token, ackWait = 1500, limit = 45000, pause = 50, background = false }) {
  const end = Date.now() + limit;
  const acked = () => { try { return fsx.readFileSync(path.join(dir, FILE), 'utf8').split('\n').includes(token); } catch { return false; } };
  for (;;) {
    for (const stop = Date.now() + ackWait; Date.now() < stop;) { if (acked()) return 'open'; await sleep(pause, background); }
    if (Date.now() >= end) return 'timeout';
    if (request()) return 'locked';
  }
}
module.exports = { acknowledge, waitForLock, FILE };
