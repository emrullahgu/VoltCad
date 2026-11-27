// Dağıtım ayarları
export const APP_NAME = 'VoltCAD Viewer';
// GitHub Pages üzerinde çalışırken depo adresi otomatik bulunur (kullanici.github.io/depo)
function detectRepo() {
  const h = location.hostname;
  if (h.endsWith('.github.io')) {
    const owner = h.split('.')[0];
    const repo = location.pathname.split('/').filter(Boolean)[0] || `${owner}.github.io`;
    return `${owner}/${repo}`;
  }
  return 'OWNER/voltcad-viewer'; // özel alan adı kullanılırsa burayı güncelleyin
}
export const GITHUB_REPO = detectRepo();
export const DOWNLOAD_URL = `https://github.com/${GITHUB_REPO}/releases/latest`;
