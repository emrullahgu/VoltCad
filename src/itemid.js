// Belge öğelerinin oturum kimlikleri: tek, artan sayaç (oluşturma sırası). Bütün modüller kimliği buradan alır; böylece en büyük
// kimlik en yeni nesnedir (seçimde "Son", entlast → src/selectobj.js lastId). İçe aktarma döngüsü olmasın diye bağımsız modüldür.
let nextId = 1;
export const newItemId = () => nextId++;
