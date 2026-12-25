;;; VoltCAD uyumluluk rutinleri 3/4 - blok, komut çağrıları, hata yakalama (özgün, bu depo için yazıldı)

;; 23 KUTU - *error* ve sistem değişkeni geri yükleme
(defun c:KUTU (/ *error* eo oc p1 p2)
  (defun *error* (msg)
    (if oc (setvar "OSMODE" oc)) (if eo (setvar "CMDECHO" eo))
    (if (not (member msg '("Function cancelled" "quit / exit abort"))) (princ (strcat "\nHata: " msg)))
    (princ))
  (setq eo (getvar "CMDECHO") oc (getvar "OSMODE"))
  (setvar "CMDECHO" 0)
  (setq p1 (getpoint "\nIlk kose: ") p2 (getcorner p1 "\nKarsi kose: "))
  (setvar "OSMODE" 0)
  (command "_.PLINE" p1 (list (car p2) (cadr p1)) p2 (list (car p1) (cadr p2)) "_C")
  (setvar "OSMODE" oc) (setvar "CMDECHO" eo) (princ))

;; 24 BLKYAP - öznitelikli blok tanımı entmake ile
(defun c:BLKYAP (/)
  (if (not (tblsearch "BLOCK" "PRIZ1"))
    (progn
      (entmake '((0 . "BLOCK") (2 . "PRIZ1") (70 . 2) (10 0.0 0.0 0.0)))
      (entmake '((0 . "CIRCLE") (8 . "0") (10 0.0 0.0 0.0) (40 . 5.0)))
      (entmake '((0 . "LINE") (8 . "0") (10 -5.0 0.0 0.0) (11 5.0 0.0 0.0)))
      (entmake '((0 . "ATTDEF") (8 . "0") (10 6.0 0.0 0.0) (40 . 2.5) (1 . "P1") (3 . "Priz no") (2 . "NO") (70 . 0)))
      (entmake '((0 . "ENDBLK")))))
  (entmake '((0 . "INSERT") (66 . 1) (2 . "PRIZ1") (10 100.0 50.0 0.0)))
  (entmake '((0 . "ATTRIB") (10 106.0 50.0 0.0) (40 . 2.5) (1 . "P7") (2 . "NO") (70 . 0)))
  (entmake '((0 . "SEQEND")))
  (princ))

;; 25 CIZPAUSE - PAUSE ile çizim ve son nesne
(defun c:CIZPAUSE (/ e)
  (command "_.CIRCLE" pause "_D" pause)
  (setq e (entlast))
  (command "_.CHPROP" e "" "_C" "1" "")
  (princ (cdr (assoc 40 (entget e)))) (princ))

;; 26 PLCMD - CMDACTIVE döngüsü
(defun c:PLCMD ()
  (command "_.PLINE")
  (while (= 1 (logand 1 (getvar "CMDACTIVE"))) (command pause))
  (princ (strcat "\nKose: " (itoa (cdr (assoc 90 (entget (entlast))))))) (princ))

;; 27 OFSBOTH - iki yana öteleme
(defun c:OFSBOTH (/ e d p)
  (setq d (getdist "\nMesafe: ") e (car (entsel)) p (cdr (assoc 10 (entget e))))
  (command "_.OFFSET" d e (list (car p) (+ (cadr p) 1000)) "")
  (command "_.OFFSET" d e (list (car p) (- (cadr p) 1000)) "")
  (princ))

;; 28 SIFIRLA - Z değerlerini sıfırla
(defun c:SIFIRLA (/ ss n ed)
  (setq ss (ssget "_X" '((0 . "LINE"))))
  (repeat (setq n (sslength ss))
    (setq ed (entget (ssname ss (setq n (1- n)))))
    (foreach k '(10 11) (setq ed (subst (cons k (list (cadr (assoc k ed)) (caddr (assoc k ed)) 0.0)) (assoc k ed) ed)))
    (entmod ed))
  (princ))

;; 29 CIZTIP - hata yakalama
(defun c:CIZTIP (/ r)
  (setq r (vl-catch-all-apply '(lambda (x) (/ x 0)) (list 5)))
  (princ (if (vl-catch-all-error-p r) (strcat "yakalandi: " (vl-catch-all-error-message r)) r))
  (setq r (vl-catch-all-apply 'strcat (list "a" "b")))
  (princ (strcat " / " r)) (princ))

;; 30 BLKDEG - blok başvurusunu değiştir
(defun c:BLKDEG (/ ss yeni i ed)
  (setq yeni (getstring "\nYeni blok: "))
  (if (tblsearch "BLOCK" yeni)
    (progn (setq ss (ssget "_X" '((0 . "INSERT") (2 . "ESKI*"))))
      (repeat (setq i (sslength ss))
        (setq ed (entget (ssname ss (setq i (1- i)))))
        (entmod (subst (cons 2 yeni) (assoc 2 ed) ed))))
    (princ "\nBlok yok"))
  (princ))

;; 31 OZNDEG - öznitelik değerini değiştir
(defun c:OZNDEG (/ e d tag val)
  (setq e (car (entsel "\nBlok: ")) tag (strcase (getstring "\nEtiket: ")) val (getstring T "\nDeger: "))
  (while (and (setq e (entnext e)) (/= "SEQEND" (cdr (assoc 0 (setq d (entget e))))))
    (if (= tag (cdr (assoc 2 d))) (progn (entmod (subst (cons 1 val) (assoc 1 d) d)) (entupd e))))
  (princ))

;; 32 SONMESAFE - genel değişkende varsayılan saklama
(defun c:SONMESAFE (/ v)
  (if (null *sonmes*) (setq *sonmes* 50.0))
  (if (setq v (getdist (strcat "\nMesafe <" (rtos *sonmes* 2 1) ">: "))) (setq *sonmes* v))
  (command "_.LINE" '(0 0) (polar '(0 0) 0 *sonmes*) "") (princ))

;; 33 XVERI - uygulama verisi yaz ve oku
(defun c:XVERI (/ e x)
  (regapp "VC_ORNEK")
  (setq e (car (entsel)))
  (entmod (append (entget e) (list (list -3 (list "VC_ORNEK" (cons 1000 "Devre L1") (cons 1040 16.0) (cons 1070 3))))))
  (setq x (cdadr (assoc -3 (entget e '("VC_ORNEK")))))
  (princ (strcat "\n" (cdr (assoc 1000 x)) " " (rtos (cdr (assoc 1040 x)) 2 1) " A " (itoa (cdr (assoc 1070 x))) " faz")) (princ))

;; 34 ANAHTAR - anahtar sözcüklü istem ve UNDO grubu
(defun c:ANAHTAR (/ k p)
  (initget "Daire Kare") (setq k (getkword "\nSekil [Daire/Kare] <Daire>: ")) (if (null k) (setq k "Daire"))
  (setq p (getpoint "\nMerkez: "))
  (command "_.UNDO" "_BE")
  (if (= k "Daire") (command "_.CIRCLE" p 10) (command "_.POLYGON" 4 p "_C" 10))
  (command "_.MOVE" (entlast) "" '(0 0) '(5 0))
  (command "_.UNDO" "_E") (princ))
