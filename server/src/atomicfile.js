// Atomik dosya yazımı (geçici dosya + diske boşaltma + ad değiştirme). Windows'ta virüs tarayıcı ya da eşitleme programı (OneDrive)
// hedef dosyayı kısa süre açık tutabilir: ad değiştirme birkaç kez yeniden denenir. Dosyayı yalnız sahibi okur (0600).
import fs from 'node:fs';
import path from 'node:path';

const BUSY = new Set(['EPERM', 'EACCES', 'EBUSY']);
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function writeFileAtomic(file, text, { io = fs, tries = 6 } = {}) {
  io.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  const fd = io.openSync(tmp, 'w', 0o600);
  try { io.writeFileSync(fd, text); io.fsyncSync(fd); } finally { io.closeSync(fd); }
  for (let i = 1; ; i++) {
    try { io.renameSync(tmp, file); return; } catch (err) {
      if (!BUSY.has(err?.code) || i >= tries) { try { io.unlinkSync(tmp); } catch { /* kalabilir */ } throw err; }
      pause(10 * i);
    }
  }
}
