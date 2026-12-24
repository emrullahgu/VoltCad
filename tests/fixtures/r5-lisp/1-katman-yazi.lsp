;;; VoltCAD uyumluluk rutinleri 1/4 - katman, seçim ve yazı araçları (özgün, bu depo için yazıldı)

;; 1 LAYON - bütün katmanları aç, çöz, kilidini kaldır
(defun c:HEPSIAC (/ lay en ed)
  (while (setq lay (tblnext "LAYER" (null lay)))
    (setq en (tblobjname "LAYER" (cdr (assoc 2 lay)))
          ed (entget en))
    (if (minusp (cdr (assoc 62 ed)))
      (setq ed (subst (cons 62 (abs (cdr (assoc 62 ed)))) (assoc 62 ed) ed)))
    (setq ed (subst (cons 70 (logand (cdr (assoc 70 ed)) (~ 5))) (assoc 70 ed) ed))
    (entmod ed))
  (princ "\nTum katmanlar acildi.")
  (princ))

;; 2 KATIZOLE - seçilen nesnenin katmanı dışındakileri kapat
(defun c:KATIZOLE (/ ent lay l)
  (if (setq ent (car (entsel "\nNesne sec: ")))
    (progn
      (setq lay (cdr (assoc 8 (entget ent))))
      (setvar "CLAYER" lay)
      (command "_.-LAYER" "_OFF" "*" "_N" "")
      (princ (strcat "\nIzole: " lay)))
    (princ "\nSecim yok."))
  (princ))

;; 3 KATSAY - katmandaki nesneleri türe göre say
(defun c:KATSAY (/ ss i typ lst itm)
  (setq ss (ssget "_X" (list (cons 8 (getvar "CLAYER")))) i 0)
  (repeat (if ss (sslength ss) 0)
    (setq typ (cdr (assoc 0 (entget (ssname ss i)))) i (1+ i))
    (if (setq itm (assoc typ lst))
      (setq lst (subst (cons typ (1+ (cdr itm))) itm lst))
      (setq lst (cons (cons typ 1) lst))))
  (foreach x (vl-sort lst '(lambda (a b) (< (car a) (car b))))
    (princ (strcat "\n" (car x) ": " (itoa (cdr x)))))
  (princ))

;; 4 KATYAP - yoksa katman oluştur (entmake)
(defun katyap (ad renk lt)
  (if (not (tblsearch "LAYER" ad))
    (entmake (list '(0 . "LAYER") '(100 . "AcDbSymbolTableRecord") '(100 . "AcDbLayerTableRecord")
                   (cons 2 ad) '(70 . 0) (cons 62 renk) (cons 6 lt))))
  (setvar "CLAYER" ad))
(defun c:KATYAP () (katyap "AYDINLATMA" 2 "Continuous") (katyap "PRIZ" 3 "Continuous") (princ))

;; 5 KATDEG - seçilenleri hedef nesnenin katmanına al
(defun c:KATDEG (/ ss hedef ed n)
  (setq ss (ssget) hedef (entsel "\nHedef nesne: "))
  (if (and ss hedef)
    (repeat (setq n (sslength ss))
      (setq ed (entget (ssname ss (setq n (1- n)))))
      (entmod (subst (assoc 8 (entget (car hedef))) (assoc 8 ed) ed))))
  (princ))

;; 6 SIRANO - yazıları tıklama sırasıyla numaralandır, başındaki sıfırları koru
(defun pad (n w / s) (setq s (itoa n)) (while (< (strlen s) w) (setq s (strcat "0" s))) s)
(defun c:SIRANO (/ n e ed)
  (initget 6)
  (setq n (cond ((getint "\nBaslangic no <1>: ")) (1)))
  (while (setq e (car (entsel "\nYazi sec: ")))
    (setq ed (entget e))
    (if (wcmatch (cdr (assoc 0 ed)) "*TEXT")
      (progn (entmod (subst (cons 1 (strcat "L-" (pad n 3))) (assoc 1 ed) ed)) (setq n (1+ n)))))
  (princ))

;; 7 YAZIART - yazı sonundaki sayıyı artırarak kopyala
(defun sayison (s / i) (setq i (strlen s)) (while (and (> i 0) (wcmatch (substr s i 1) "#")) (setq i (1- i))) i)
(defun c:YAZIART (/ e ed s k p q p2 n)
  (setq e (entsel "\nYazi: ") ed (entget (car e)) s (cdr (assoc 1 ed)) k (sayison s)
        p (cdr (assoc 10 ed)) n (atoi (substr s (1+ k))))
  (while (setq q (getpoint p "\nYeni yer <bitir>: "))
    (setq n (1+ n))
    (entmake (subst (cons 10 q) (assoc 10 ed) (subst (cons 1 (strcat (substr s 1 k) (itoa n))) (assoc 1 ed) ed))))
  (princ))

;; 8 ONEK - önek ve sonek ekle
(defun c:ONEK (/ on son ss i ed)
  (setq on (getstring T "\nOnek: ") son (getstring T "\nSonek: "))
  (if (setq ss (ssget '((0 . "TEXT,MTEXT"))))
    (progn (setq i -1)
      (while (setq e (ssname ss (setq i (1+ i))))
        (setq ed (entget e))
        (entmod (subst (cons 1 (strcat on (cdr (assoc 1 ed)) son)) (assoc 1 ed) ed)))))
  (princ))

;; 9 BUYUK - büyük harf
(defun c:BUYUK (/ ss)
  (if (setq ss (ssget "_:L" '((0 . "*TEXT"))))
    (foreach e (vl-remove-if 'listp (mapcar 'cadr (ssnamex ss)))
      (entmod (mapcar '(lambda (x) (if (= (car x) 1) (cons 1 (strcase (cdr x))) x)) (entget e)))))
  (princ))

;; 10 BUL - bul ve değiştir
(defun degis (yeni eski s / p r) (setq r "")
  (while (setq p (vl-string-search eski s)) (setq r (strcat r (substr s 1 p) yeni) s (substr s (+ p 1 (strlen eski)))))
  (strcat r s))
(defun c:BUL (/ a b ss n i ed)
  (setq a (getstring T "\nAranan: ") b (getstring T "\nYeni: ") n 0)
  (if (setq ss (ssget "_X" (list '(0 . "TEXT") (cons 1 (strcat "*" a "*")))))
    (repeat (setq i (sslength ss))
      (setq ed (entget (ssname ss (setq i (1- i)))) n (1+ n))
      (entmod (subst (cons 1 (degis b a (cdr (assoc 1 ed)))) (assoc 1 ed) ed))))
  (princ (strcat "\n" (itoa n) " yazi degisti.")) (princ))

;; 11 TOPLA - yazılardaki sayıları topla
(defun c:TOPLA (/ ss i v top)
  (setq ss (ssget '((0 . "TEXT"))) i 0 top 0.0)
  (while (< i (sslength ss))
    (if (setq v (distof (cdr (assoc 1 (entget (ssname ss i)))) 2)) (setq top (+ top v)))
    (setq i (1+ i)))
  (princ (strcat "\nToplam = " (rtos top 2 2))) (princ))

;; 12 YAZHIZA - yazıları ilk yazının X hizasına al
(defun c:YAZHIZA (/ ss x i ed p)
  (setq ss (ssget '((0 . "TEXT"))) x (cadr (assoc 10 (entget (ssname ss 0)))) i 1)
  (repeat (1- (sslength ss))
    (setq ed (entget (ssname ss i)) p (cdr (assoc 10 ed)) i (1+ i))
    (entmod (subst (list 10 x (cadr p) (caddr p)) (assoc 10 ed) ed)))
  (princ))
