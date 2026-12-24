;;; VoltCAD uyumluluk rutinleri 4/4 - Visual LISP: ActiveX ve reaktörler (özgün, bu depo için yazıldı)
(vl-load-com)

;; 35 VLAKAT - katman koleksiyonunda dolaş
(defun c:VLAKAT (/ doc)
  (setq doc (vla-get-ActiveDocument (vlax-get-acad-object)))
  (vlax-for l (vla-get-Layers doc)
    (if (and (/= (vla-get-Name l) (getvar "CLAYER")) (= (vla-get-Lock l) :vlax-true))
      (progn (vla-put-Lock l :vlax-false) (vla-put-Color l 30))))
  (princ (vla-get-Count (vla-get-Layers doc))) (princ))

;; 36 VLACIZ - model uzayına ekleme
(defun c:VLACIZ (/ ms ln c pl arr)
  (setq ms (vla-get-ModelSpace (vla-get-ActiveDocument (vlax-get-acad-object)))
        ln (vla-AddLine ms (vlax-3d-point '(0 0 0)) (vlax-3d-point 100 0 0))
        c (vla-AddCircle ms (vlax-3d-point '(50 0 0)) 12.5)
        arr (vlax-make-safearray vlax-vbDouble '(0 . 5)))
  (vlax-safearray-fill arr '(0.0 0.0 40.0 0.0 40.0 30.0))
  (setq pl (vla-AddLightWeightPolyline ms (vlax-make-variant arr)))
  (vla-put-Closed pl :vlax-true) (vla-put-Color c acRed)
  (vla-Move c (vlax-3d-point '(0 0 0)) (vlax-3d-point '(0 10 0)))
  (vlax-invoke ms 'AddText "VLA" '(0.0 0.0 0.0) 3.5)
  (princ (list (vla-get-Length ln) (vla-get-Area pl) (vlax-get c 'Center))) (princ))

;; 37 VLAATT - GetAttributes ile öznitelik
(defun c:VLAATT (/ o)
  (setq o (vlax-ename->vla-object (car (entsel))))
  (foreach a (vlax-invoke o 'GetAttributes)
    (if (= (vla-get-TagString a) "NO") (vla-put-TextString a (strcat (vla-get-TextString a) "-A"))))
  (foreach a (vlax-safearray->list (vlax-variant-value (vla-GetAttributes o))) (princ (strcat (vla-get-TagString a) "=" (vla-get-TextString a) " ")))
  (princ))

;; 38 VLAUNDO - geri alma işareti ve toplu düzenleme
(defun c:VLAUNDO (/ d ss i o)
  (setq d (vla-get-ActiveDocument (vlax-get-acad-object)))
  (vla-StartUndoMark d)
  (if (setq ss (ssget "_X" '((0 . "LINE")))) (repeat (setq i (sslength ss))
    (setq o (vlax-ename->vla-object (ssname ss (setq i (1- i)))))
    (if (vlax-property-available-p o 'Layer T) (vla-put-Color o 5)) (vla-Copy o)))
  (vla-EndUndoMark d) (princ))

;; 39 REAK - nesne reaktörü: daire değişince alanı yaz
(defun alanbildir (own r par) (setq *alan* (vla-get-Area own)) (princ (strcat "\nAlan " (rtos *alan* 2 2))))
(defun c:REAK () (setq *rk* (vlr-object-reactor (list (vlax-ename->vla-object (car (entsel)))) "alan" '((:vlr-modified . alanbildir)))) (princ))

;; 40 KOMREAK - komut reaktörü: ölçü başlarken katman, bitince geri
(defun kombasla (r p) (if (wcmatch (strcase (car p)) "CIRCLE") (progn (setq *eskikat* (getvar "CLAYER")) (setq *olay* (cons (car p) *olay*)))))
(defun kombitti (r p) (setq *bitti* (cons (car p) *bitti*)))
(defun c:KOMREAK () (if (null *kr*) (setq *kr* (vlr-command-reactor nil '((:vlr-commandwillstart . kombasla) (:vlr-commandended . kombitti))))) (princ))
