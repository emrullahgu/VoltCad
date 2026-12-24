// PLC sayfası nesne işaretlerinin (_plcpg = "pid:kanal", src/plc/pages.js) şema modülleri için kısa sorguları — bağımlılıksız.
import { getTag, DT_TAG } from '../devtag.js';

const CH = /^[A-Za-z0-9_-]{1,24}:\d{1,3}$/;
/** PLC sayfasında kanal makrosunun ürettiği nesne */
export const isPlcChannel = (e) => typeof e?._plcpg === 'string' && CH.test(e._plcpg);
/** Kart ucu: VC_KLEMENS ile çizilir ama pano klemensi değildir (klemens planına ve malzeme listesine girmez) */
export const isCardPin = (e) => isPlcChannel(e) && e.type === 'INSERT' && e.name === 'VC_KLEMENS';
/** Saha cihazının DT'siz gösterimi (kontak / bobin): cihaz kendi şema sayfasında tanımlıdır, burada ikinci kez sayılmaz */
export const isFieldSymbol = (e) => isPlcChannel(e) && e.type === 'INSERT' && !String(getTag(e, DT_TAG) ?? '').trim();
