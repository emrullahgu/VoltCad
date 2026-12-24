;;; VoltCAD uyumluluk rutinleri 2/4 - ölçüm, tablo ve dosya (özgün, bu depo için yazıldı)

;; 13 ALANYAZ - kapalı çoklu çizginin alanını ortasına yaz
(defun c:ALANYAZ (/ e a ll ur m)
  (setq e (car (entsel "\nMahal: ")))
  (command "_.AREA" "_O" e)
  (setq a (getvar "AREA"))
  (vla-getboundingbox (vlax-ename->vla-object e) 'll 'ur)
  (setq ll (vlax-safearray->list ll) ur (vlax-safearray->list ur)
        m (mapcar '(lambda (p q) (/ (+ p q) 2.0)) ll ur))
  (entmake (list '(0 . "TEXT") '(100 . "AcDbEntity") '(100 . "AcDbText") (cons 10 m) (cons 11 m) '(40 . 25.0)
    (cons 1 (strcat (rtos (/ a 10000.0) 2 2) " m2")) '(72 . 1) '(73 . 2)))
  (princ))

;; 14 PLUZ - çoklu çizgi, çizgi ve yayların toplam uzunluğu
(defun c:PLUZ (/ ss n e top)
  (setq ss (ssget '((0 . "LINE,ARC,CIRCLE,*POLYLINE,ELLIPSE,SPLINE"))) top 0.0)
  (repeat (setq n (sslength ss))
    (setq e (ssname ss (setq n (1- n)))
          top (+ top (vlax-curve-getDistAtParam e (vlax-curve-getEndParam e)))))
  (princ (strcat "\nToplam uzunluk: " (rtos top 2 3)))
  (princ))

;; 15 BLKSAY - blokları ada göre say
(defun c:BLKSAY (/ ss i ad lst r)
  (if (setq ss (ssget "_X" '((0 . "INSERT") (410 . "Model"))))
    (progn
      (repeat (setq i (sslength ss))
        (setq ad (cdr (assoc 2 (entget (ssname ss (setq i (1- i)))))))
        (if (setq r (assoc ad lst)) (setq lst (subst (cons ad (1+ (cdr r))) r lst)) (setq lst (cons (cons ad 1) lst))))
      (foreach x (vl-sort lst (function (lambda (a b) (< (car a) (car b)))))
        (princ (strcat "\n" (car x) (substr "......................" 1 (- 20 (strlen (car x)))) (itoa (cdr x)))))))
  (princ))

;; 16 OZNCSV - öznitelikleri CSV'ye yaz
(defun oznler (e / l d)
  (while (and (setq e (entnext e)) (= "ATTRIB" (cdr (assoc 0 (setq d (entget e))))))
    (setq l (cons (cons (cdr (assoc 2 d)) (cdr (assoc 1 d))) l)))
  (reverse l))
(defun c:OZNCSV (/ ss i f e d)
  (setq ss (ssget "_X" '((0 . "INSERT") (66 . 1))) f (open "oznitelik.csv" "w") i 0)
  (write-line "TUTAMAC;BLOK;ETIKET;DEGER" f)
  (while (setq e (ssname ss i))
    (setq d (entget e))
    (foreach a (oznler e)
      (write-line (strcat "'" (cdr (assoc 5 d)) ";" (cdr (assoc 2 d)) ";" (car a) ";" (cdr a)) f))
    (setq i (1+ i)))
  (close f)
  (princ (strcat "\n" (itoa i) " blok yazildi.")) (princ))

;; 17 KOORTAB - köşe koordinat tablosu
(defun c:KOORTAB (/ e pts p n y)
  (setq e (entget (car (entsel "\nCoklu cizgi: ")))
        pts (mapcar 'cdr (vl-remove-if-not '(lambda (x) (= 10 (car x))) e))
        p (getpoint "\nTablo yeri: ") n 0)
  (foreach q (cons '("X" "Y") pts)
    (setq y (- (cadr p) (* n 10.0)))
    (foreach c (list (cons 0.0 (if (= n 0) "No" (itoa n)))
                     (cons 20.0 (if (= n 0) "X" (rtos (car q) 2 2)))
                     (cons 60.0 (if (= n 0) "Y" (rtos (cadr q) 2 2))))
      (entmake (list '(0 . "TEXT") (cons 10 (list (+ (car p) (car c)) y 0.0)) '(40 . 5.0) (cons 1 (cdr c)))))
    (setq n (1+ n)))
  (entmake (list '(0 . "LINE") (cons 10 (list (car p) (+ (cadr p) 8) 0.0)) (cons 11 (list (+ (car p) 90) (+ (cadr p) 8) 0.0))))
  (princ))

;; 18 DOSYAOKU - nokta listesinden çoklu çizgi
(defun bol (s a / p l)
  (while (setq p (vl-string-search a s)) (setq l (cons (substr s 1 p) l) s (substr s (+ p 1 (strlen a)))))
  (reverse (cons s l)))
(defun c:DOSYAOKU (/ f s pts)
  (if (setq f (open "noktalar.txt" "r"))
    (progn
      (while (setq s (read-line f))
        (if (and (/= "" (setq s (vl-string-trim " \t" s))) (/= ";" (substr s 1 1)))
          (setq pts (cons (mapcar 'atof (bol s ",")) pts))))
      (close f)
      (entmakex (append (list '(0 . "LWPOLYLINE") '(100 . "AcDbEntity") '(100 . "AcDbPolyline") (cons 90 (length pts)) '(70 . 1))
                        (mapcar '(lambda (p) (list 10 (car p) (cadr p))) (reverse pts)))))
    (alert "Dosya bulunamadi"))
  (princ))

;; 19 RADSEC - yarıçapı verilenden büyük ya da eşit daireler
(defun c:RADSEC (/ r ss)
  (initget 7) (setq r (getdist "\nEn kucuk yaricap: "))
  (if (setq ss (ssget "_X" (list '(0 . "CIRCLE") '(-4 . ">=") (cons 40 r))))
    (progn (sssetfirst nil ss) (princ (strcat "\n" (itoa (sslength ss)) " daire")))
    (princ "\nYok"))
  (princ))

;; 20 SECRENK - renge göre OR/AND/NOT süzgeci
(defun c:SECRENK (/ ss)
  (setq ss (ssget "_X" '((-4 . "<OR") (-4 . "<AND") (0 . "CIRCLE") (62 . 1) (-4 . "AND>") (-4 . "<AND") (0 . "LINE") (-4 . "<NOT") (8 . "0") (-4 . "NOT>") (-4 . "AND>") (-4 . "OR>"))))
  (princ (if ss (sslength ss) 0)) (princ))

;; 21 BIRIMTEST - sayı biçimleme
(defun c:BIRIM (/)
  (princ (strcat "\n" (rtos 1234.5678 2 2) "|" (rtos 15.5 4 2) "|" (rtos 15.5 3 2) "|" (rtos 0.000123 1 3) "|" (angtos (/ pi 6) 1 4) "|" (angtos (/ pi 4) 0 2)))
  (princ))

;; 22 TBLLIST - blok tanımı ve yazı stili listesi
(defun c:TBLLIST (/ b l e n)
  (while (setq b (tblnext "BLOCK" (not b)))
    (setq e (cdr (assoc -2 b)) n 0)
    (while e (setq n (1+ n) e (entnext e)))
    (setq l (cons (cons (cdr (assoc 2 b)) n) l)))
  (print (reverse l)) (princ))
