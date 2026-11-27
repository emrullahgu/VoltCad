// VoltCAD ile gelen örnek LISP araçları (standart AutoLISP; AutoCAD'de de çalışır)
export const SAMPLE_LISP_NAME = 'voltcad-elektrik.lsp';
export const SAMPLE_LISP = `;;; voltcad-elektrik.lsp — elektrik projesi yardımcı komutları
;;; KABLOBOY : seçili çizgi/polyline/yay uzunluk toplamı (m) + pay, sonucu yazı olarak ekler
;;; NUMARALA : tıklanan yerlere artan numara yazar (önek + başlangıç no)
;;; BLOKSAY  : seçimdeki blokları ada göre sayar
;;; GUCTOPLA : seçili yazılardaki sayıları toplar (ör. "1,5 kW" -> 1.5)
;;; KATMANA  : seçili nesneleri tıklanan nesnenin katmanına taşır

(defun vc:birim->m ( / u)
  (setq u (getvar "INSUNITS"))
  (cond ((= u 4) 0.001) ((= u 5) 0.01) ((= u 6) 1.0) ((= u 1) 0.0254) ((= u 2) 0.3048) (t 0.001)))

(defun vc:uzunluk (ed / typ pts L i p q b)
  (setq typ (cdr (assoc 0 ed)) L 0.0)
  (cond
    ((= typ "LINE") (setq L (distance (cdr (assoc 10 ed)) (cdr (assoc 11 ed)))))
    ((= typ "ARC") (setq b (- (cdr (assoc 51 ed)) (cdr (assoc 50 ed))))
                   (if (< b 0) (setq b (+ b (* 2 pi))))
                   (setq L (* b (cdr (assoc 40 ed)))))
    ((= typ "CIRCLE") (setq L (* 2 pi (cdr (assoc 40 ed)))))
    ((= typ "LWPOLYLINE")
      (setq pts '())
      (foreach x ed (if (= (car x) 10) (setq pts (append pts (list (cdr x))))))
      (if (= 1 (logand 1 (cdr (assoc 70 ed)))) (setq pts (append pts (list (car pts)))))
      (setq i 0)
      (while (< i (1- (length pts)))
        (setq L (+ L (distance (nth i pts) (nth (1+ i) pts))) i (1+ i)))))
  L)

(defun c:KABLOBOY ( / ss i top pay m pt)
  (princ "\\nKablo güzergâhını seçin: ")
  (if (setq ss (ssget (list (cons 0 "LINE,LWPOLYLINE,ARC"))))
    (progn
      (setq i 0 top 0.0)
      (repeat (sslength ss)
        (setq top (+ top (vc:uzunluk (entget (ssname ss i)))) i (1+ i)))
      (setq m (* top (vc:birim->m)))
      (initget 4)
      (setq pay (getreal "\\nPay yüzdesi <10>: "))
      (if (null pay) (setq pay 10.0))
      (princ (strcat "\\nNet: " (rtos m 2 2) " m, pay ile: " (rtos (* m (+ 1 (/ pay 100.0))) 2 2) " m"))
      (if (setq pt (getpoint "\\nSonucun yazılacağı nokta (Enter: yazma): "))
        (command "_.TEXT" pt (getvar "TEXTSIZE") 0 (strcat "L=" (rtos (* m (+ 1 (/ pay 100.0))) 2 1) " m")))))
  (princ))

(defun c:NUMARALA ( / on no pt)
  (setq on (getstring "\\nÖnek <L>: "))
  (if (= on "") (setq on "L"))
  (initget 4)
  (setq no (getint "\\nBaşlangıç numarası <1>: "))
  (if (null no) (setq no 1))
  (while (setq pt (getpoint (strcat "\\n" on (itoa no) " için nokta (Enter: bitir): ")))
    (command "_.TEXT" pt (getvar "TEXTSIZE") 0 (strcat on (itoa no)))
    (setq no (1+ no)))
  (princ))

(defun c:BLOKSAY ( / ss i ad lst kay)
  (if (setq ss (ssget (list (cons 0 "INSERT"))))
    (progn
      (setq i 0 lst '())
      (repeat (sslength ss)
        (setq ad (cdr (assoc 2 (entget (ssname ss i)))) i (1+ i))
        (if (setq kay (assoc ad lst))
          (setq lst (subst (cons ad (1+ (cdr kay))) kay lst))
          (setq lst (cons (cons ad 1) lst))))
      (foreach x (vl-sort lst '(lambda (a b) (> (cdr a) (cdr b))))
        (princ (strcat "\\n" (car x) " : " (itoa (cdr x)))))))
  (princ))

(defun vc:sayi (s / i c out)
  ;; dizedeki ilk sayıyı ondalık virgül desteğiyle okur
  (setq i 1 out "")
  (while (<= i (strlen s))
    (setq c (substr s i 1))
    (cond ((wcmatch c "#") (setq out (strcat out c)))
          ((and (member c (list "." ",")) (/= out "")) (setq out (strcat out ".")))
          ((/= out "") (setq i (strlen s))))
    (setq i (1+ i)))
  (if (= out "") nil (atof out)))

(defun c:GUCTOPLA ( / ss i v top n)
  (if (setq ss (ssget (list (cons 0 "TEXT,MTEXT"))))
    (progn
      (setq i 0 top 0.0 n 0)
      (repeat (sslength ss)
        (if (setq v (vc:sayi (cdr (assoc 1 (entget (ssname ss i))))))
          (setq top (+ top v) n (1+ n)))
        (setq i (1+ i)))
      (princ (strcat "\\n" (itoa n) " değer, toplam = " (rtos top 2 3)))))
  (princ))

(defun c:KATMANA ( / ss hedef ly)
  (princ "\\nTaşınacak nesneleri seçin: ")
  (if (and (setq ss (ssget)) (setq hedef (entsel "\\nHedef katmandaki nesneyi seçin: ")))
    (progn
      (setq ly (cdr (assoc 8 (entget (car hedef)))))
      (command "_.CHPROP" ss "" "_LA" ly "")
      (princ (strcat "\\n" (itoa (sslength ss)) " nesne -> " ly))))
  (princ))

(princ "\\nvoltcad-elektrik.lsp yüklendi: KABLOBOY, NUMARALA, BLOKSAY, GUCTOPLA, KATMANA")
(princ)
`;
