// Vite eklentisi: programdaki yardım sayfaları. Belgelerin kullanıcı metni (geliştirici notları ayıklanmış) derlemede yardim/<ad>.md dosyalarına
// yazılır; geliştirme sunucusu aynı adresten verir. Ana pakete girmez, sayfa açılınca alınır (src/help/page.js). Web görüntüleyicide yoktur.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// değişken adresle alınır: vite yapılandırmayı paketlerken üretici ve i18n içine girmez
const pages = async () => (await import(pathToFileURL(path.resolve('tools/build-help-index.mjs')).href)).helpPages();

export default function helpPagesPlugin() {
  return {
    name: 'voltcad-help-pages',
    async generateBundle() { for (const [name, source] of await pages()) this.emitFile({ type: 'asset', fileName: `yardim/${name}.md`, source }); },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const m = /\/yardim\/([\w-]+)\.md(?:\?|$)/.exec(req.url || ''), s = m ? (await pages()).get(m[1]) : null;
        if (s == null) { next(); return; }
        res.setHeader('Content-Type', 'text/markdown; charset=utf-8'); res.end(s);
      });
    },
  };
}
