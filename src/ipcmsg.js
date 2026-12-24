// Ana süreçten gelen hata iletisi: Electron'un "Error invoking remote method 'save-file': Error: …" öneki atılır (r6 bozuk-dosya).
export const ipcMessage = (err) => String(err?.message || err || '').replace(/^Error invoking remote method '[^']*':\s*(?:[A-Za-z]*Error:\s*)?/, '');
