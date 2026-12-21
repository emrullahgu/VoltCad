# Ortak çalışma değişmezleri ve tek onarım kiracısı (collab-invariants, Dalga 4C)

CRDT yalnız yakınsamayı garanti eder. Anlamsal doğruluğu garanti etmez. İki kişi aynı anda düzenleyince birleşmiş çizim her eşte aynıdır, ama kısıtları, ilişkili nesneleri ya da hesap verisini bozabilir. Bu birim birleşmiş durumu denetler. Onarılabilen bozulmayı tek bir eş onarır. Onarılamayanı uyarı olarak bildirir.

Arayüz, ağ ve rıza bu birimde yoktur. Onlar collab-session-ui (4D) ve aktarım birimlerindedir. Bu birim ağa hiçbir şey göndermez. Onarım yalnız ortak CRDT belgesine yazılır, o belge de ancak kullanıcı oturumu açınca (açık rıza) eşlere gider.

## Dosyalar

| Dosya | Görev |
|---|---|
| `src/collab/invariants.js` | `checkInvariants(doc, opts)`, `registerInvariant(def)`, `INVARIANT_KINDS`, `findingsSig`, `findingsKeySig` |
| `src/collab/repair.js` | `createRepairTenant(opts)`, `planRepair(doc, bulgular)`, `tenantRank`, `sortPeers`, `knownClients`, `REPAIR_ROOT` |
| `tests/collab-invariants.test.js` | Kabul testleri |

## Neden gerekli: örnekler

- A bir çizginin ucunu sürükler. B aynı anda o çizginin uzunluk kısıtını 10'dan 20'ye çıkarır. İkisi de kendi makinesinde çözer, ikisinin sonucu da kendi içinde doğrudur. Birleşimde geometri alanı (`g`) A'nın, kısıt değeri (`v`) B'nin olabilir. Kısıt sağlanmaz.
- A bir çizgiyi siler. B aynı anda o çizgiye paralellik kısıtı ekler. Çizgi silinir, CRDT'de başvurusu kopuk bir kısıt kaydı kalır.
- A taramanın sınır çizgisini taşır, B taramayı düzenler. İlişkili tarama ya da ilişkili ölçü eski geometriye göre kalır.
- İki kişi aynı panoya aynı numarayla devre ekler. Hesap çizelgesi çelişir.

## "Yazar çözer" kuralı

Kısıt çözücü (PlaneGCS ya da yedek çözücü) yalnız adımı yazan eşte çalışır. Uzak commit kısıt çözmez (`document.js` `commit(…, {remote: true})`). Değişmez denetimi de çözücü çalıştırmaz, yalnız artıkları ölçer.

Gerekçe: PlaneGCS kayan noktalı bir WASM çözücüsüdür. Eşler arasında bit düzeyinde aynı sonuç verdiği güvence altında değildir. Test bunu ölçer (aşağıda). Her eş birleşik durumu kendisi çözseydi eşler ayrışırdı.

### PlaneGCS belirlenimcilik ölçümü

`tests/collab-invariants.test.js` aynı eksik kısıtlı taslağı aynı süreçte altı kez çözer. Sonuç test çıktısına tanılama satırı olarak yazılır.

Ölçülen (2026-12-21, Windows 11, Node, @salusoft89/planegcs 1.3.0): **aynı süreçte bile sonuçlar farklı çıktı.** Eksik kısıtlı taslakta ("serbest" deneme kipi) aynı girdiden farklı çözümler geldi (bir uç noktasının x değeri −2,58 ile 0,48 arasında). Çözücü durumu çağrılar arasında taşınıyor olabilir. Bu, "yazar çözer" kuralının neden zorunlu olduğunu gösterir. Farklı makine ve tarayıcılar arasındaki davranış ayrıca **doğrulanmalı**.

Test ayrıca çözücüyü kasıtlı olarak her çağrıda farklı sonuç verecek biçimde bozar. Eşler yine aynı duruma varır, çünkü çözücü yalnız onarım kiracısında çalışır. Kiracı olmayan eşte çözücü çağrı sayısı 0'dır.

## Denetlenen değişmezler

| Tür | Sınıf | Ne zaman | Onarım |
|---|---|---|---|
| `constraint-residual` | onarım | Kısıt bileşeninin en büyük artığı 1e-6'yı aşıyor (`constraints.js` `solve()` başarı ölçütüyle aynı) | Kiracı çözer. Çözücü bileşeni sağlayamazsa geometriye dokunulmaz, bulgu "çözülemedi" kalır. |
| `constraint-orphan` | onarım | CRDT'deki kısıt kaydı artık olmayan bir nesneye başvuruyor | Kayıt CRDT'den silinir (yerel belgeler bu kısıtı zaten tutmaz) |
| `group-orphan` | onarım | CRDT grup kaydının üye listesinde silinmiş nesne var | Üye listesi süzülür |
| `dim-assoc` | onarım | İlişkili ölçü bağlı geometriyle tutarsız (`dimassoc.js` `recomputeDim`) | Yeniden hesaplanır. Bağlı nesne silindiyse ölçü yerinde kalır, başvuru kopuk işaretlenir. |
| `hatch-assoc` | onarım | İlişkili tarama sınırıyla tutarsız (`hatchassoc.js` `regenHatch`) | Yeniden kurulur. Sınır kayıpsa ilişki kalkar, tarama yerinde kalır. |
| `constraint-invalid` | uyarı | Kısıt nesne türüne artık uymuyor (ör. eşzamanlı PEDIT çizgiyi polyline'a çevirdi) | Yok. Tek kullanıcıda da çözücü bu kısıtı yok sayar, davranış aynı kalır. |
| `panel-duplicate` | uyarı | Projede aynı adlı iki pano | Yok. Anlamsal birleşim kararı kullanıcınındır. |
| `circuit-duplicate` | uyarı | Panoda aynı numaralı iki devre | Yok |

Kısıt artığı, CRDT başvuruları ve hesap verisi her denetimde bütün olarak denetlenir. İlişkili ölçü ve tarama denetimi yalnız uzak adımın dokunduğu nesnelere (ya da onlara bağlı olanlara) bakar. Nesne dışı uzak adımda (kısıt, grup) bütün çizim denetlenir.

Kısıtlar yalnız model alanındadır. Paftadaki ilişkili ölçüler bu birimde denetlenmez.

## Tek onarım kiracısı

```js
import { createRepairTenant } from './src/collab/repair.js';

const r = createRepairTenant({
  doc, crdtDoc: y, binding: b,                 // bindDocument() sonucu
  peers: () => presence.livePeerIds(),         // canlı eşler (varlık bilgisi)
  project: () => ({ panels: host.project() }), // hesap tutarlılığı uyarıları için
  onWarn: (list) => list.forEach((w) => host.msg(w.msg)),
  onRepair: ({ kinds }) => host.msg(t('Ortak çalışma onarımı')),
});
r.status();     // {repairs, warnings, sig, rank, tenant, pending}
r.repairNow();  // sıra beklemeden denetle ve onar (komut / test)
r.destroy();
```

- **Seçim:** canlı eş listesindeki en küçük kimlik kiracıdır (sıra 0). Kimlikler belirlenimci sıralanır (sayısal kimlikler sayı olarak).
- **Zamanlama:** uzak adımdan sonra `delayMs` (150 ms) beklenir. Art arda gelen güncellemeler tek denetimde toplanır. Bağlama uzak adımı uygularken denetim ertelenir.
- **Devralma:** kiracı olmayan eş bulgu görürse `sıra × graceMs` (2,5 s) bekler. Süre dolduğunda bulgu hâlâ onarılmamışsa üstlenir. Kiracı ayrıldıysa ya da yanıt vermiyorsa böyle davranılır.
- **Tek işlem:** onarımın bütün parçaları tek Yjs işlemindedir. Bunlar kopuk kayıt temizliği, belge commit'i ve onarım günlüğü kaydıdır. Eşler onarımı tek güncelleme olarak alır. İşlem bağlamanın kökeniyle yapılır, bağlama kendi yazımı gibi atlar.
- **Onarım günlüğü:** CRDT'nin `repair` kökünde imza → `{by, seq, ksig, ok, kinds, n}` kaydı tutulur. `by` CRDT istemci kimliğidir (oturum içi sayı, kişisel veri değildir). İmza bulgu kimliklerini ve ilgili durumun özetini içerir. Aynı birleşik durumda bütün eşlerde aynıdır. Günlükte imzası olan bulgu yeniden onarılmaz. En çok 256 kayıt tutulur. `repair` kökü `.vcad` dosyasına ve vcad dönüşümüne girmez.
- **Döngü yok:** onarım bozulmayı gideremediyse kayıt `ok: false` olur. Aynı bulgu kümesi (`ksig`) yeniden denenmez. Kullanıcı düzeltince (yerel adım, yazar çözer) bulgu kalkar. Kiracı o zaman "çözülemedi" kayıtlarını siler, sonraki yarış yine onarılır.
- **Geri al:** onarım commit'i geri al yığınına girmez. Kullanıcının adımı değildir (plan §6 K-C5 "yalnız kendi adımlarım"). Yinele yığını korunur. İşlem günlüğü adımı "Ortak çalışma onarımı" etiketiyle yazar. Commit sıradan bir yerel commit olduğu için eklenti işlem kancaları (ilişkili tarama, ölçü) kiracıda çalışır.

Eş listesi verilmezse yedek olarak CRDT'de yazımı olan bütün istemciler kullanılır (`knownClients`). Bu listede ayrılmış eşler de vardır. Ayrılmış kiracının yerine sıradaki eş `graceMs` sonra geçer. Oturum arayüzü (collab-session-ui, 4D) varlık bilgisinden canlı listeyi vermelidir.

## Eklenti denetçisi

```js
import { registerInvariant } from './src/collab/invariants.js';
const off = registerInvariant({
  key: 'pano-yuk', severity: 'warn',
  check: ({ doc, project, scope, byUid }) => [{ key: 'TP-1', uids: [], msg: t('…') }],
  // severity 'repair' ise: repair: (ctx, bulgu) => [{id, after}]  (yalnız kiracıda çağrılır)
});
```

Denetçi belgeyi değiştirmemelidir. Hatalı denetçi yok sayılır. Bulgunun `key` alanı eşler arasında aynı olmalıdır: yerel oturum kimliği değil, UID kullanılmalıdır.

## Sınırlar

- Eş listeleri tutarsızsa iki eş kendini kiracı sanabilir ve iki onarım oluşabilir. Sonuç yine yakınsar (CRDT), yalnız sayaç ikidir. Varlık bilgisinin zaman aşımı (collab-presence) bu pencereyi daraltır.
- Elektrik hesaplarında anlamsal birleşim (iki kişi aynı panoya yük ekler) yalnız uyarıyla yakalanır. Proje düzeyi alanlar collab-binding'de bütün olarak son yazan kazanır.
- Çözülemeyen kısıt bileşeninde kısmi çözüm commit edilmez. Yazarın bilerek bıraktığı aşırı kısıtlı durum da bozulmaz.
- İlişkili taramanın yeniden kurulması (`regenHatch`) tohum noktasıyla bölge arar. Büyük çizimlerde maliyeti ölçülmeli. Denetim bu yüzden uzak adımın dokunduğu nesnelerle sınırlanır.
- Kiracının yerelde göremediği eklenti verisi (kayıtlı olmayan `f:` alanları) onarılmaz.

## Testler

`node --test tests/collab-invariants.test.js`:

- Uzunluk kısıtı ile uç noktası sürükleme yarışı, yedek çözücü ve PlaneGCS ile, iki istemci kimliği sırasıyla: eşler aynı son duruma varır, kısıt sağlanır. Birleşim bozuksa tam olarak bir onarım commit'i oluşur, yalnız kiracıda. Tutarlıysa onarım olmaz.
- Uzak adım çözücüyü çalıştırmaz (`lastSolveInfo` değişmez). Sonuç veri olarak gelir.
- Eşzamanlı silme ve kısıt ekleme: kısıt iki eşte de, yerel belgede ve CRDT'de kalkar. Grup üyesi için de aynısı geçerlidir.
- PlaneGCS belirlenimcilik ölçümü ve belirlenimci olmayan çözücüyle yakınsama.
- Kiracı yanıt vermezse sıradaki eş üstlenir, yine tek onarım olur.
- Çözülemeyen bulgu bir kez denenir, geometriye dokunulmaz, döngüye girilmez.
- İlişkili ölçü ve tarama onarımı, hesap uyarıları, eklenti denetçisi, geri al / yinele yığınları.
