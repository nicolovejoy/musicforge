%% -*- Mode: LilyPond -*-
%%
%% page-start-clef-key.ily -- clef + key signature at the top of every page.
%%
%% Owned by MusicForge (backend), NOT part of lilypond-data/Include/ (Eric's
%% catalog tarball overwrites that directory).  Charts and wrappers are never
%% edited: the backend loads this file per compile through LilyPond's
%%
%%     lilypond -dinclude-settings=<abs path to NAME.pagestart-settings.ly> ...
%%
%% option.  init.ly includes every -dinclude-settings file at top level,
%% before \maininput, so the \paper and \layout blocks below become the
%% defaults that the chart's own \paper / \layout / \book / \bookpart blocks
%% build on (they add to these defaults; they do not replace them).
%%
%% The settings file (written by the backend) looks like:
%%
%%     #(define page-start-report-file "/abs/outdir/NAME.pagestarts")
%%     #(define page-start-locations '((BAR NUM . DEN) ...))  ; '() on pass one
%%     \include "/abs/path/lilypond/page-start-clef-key.ily"
%%
%% Both variables are optional: with no report file nothing is written, and
%% with no (or an empty) location list the engraver changes nothing.
%%
%% 1. REPORT (every pass).  \paper page-post-process (LilyPond 2.26.0:
%%    scm/lily/define-paper-variables.scm; called after page breaking with
%%    the paper output-def and the list of page probs) writes
%%    page-start-report-file:
%%
%%        pages N
%%        BAR NUM DEN      one line per page 2..N, in page order, or
%%        none             for a page with no music system, so a complete
%%                         report always has exactly N-1 of these lines and
%%                         the backend rejects a shorter one (#650 item 4,
%%                         ruled 2026-10-22)
%%        end              always last; the file is written to NAME.tmp and
%%                         renamed into place, so a cut-short write is never
%%                         visible under the final name (#650)
%%
%%    BAR NUM DEN is the rhythmic-location of the page's first music column:
%%    page 'lines -> first paper system that has a 'system-grob -> the
%%    System's LEFT bound (a PaperColumn) -> 'rhythmic-location
%%    (bar-number . moment); NUM/DEN is the moment's main part.  A page that
%%    carries no music system (only markup, e.g. afterText) writes `none`.
%%    On the catalog's charts (one \book holding one \bookpart) LilyPond
%%    calls it once, with every page.  Each call replaces the file, so if a
%%    source ever triggers several calls, the last one is what is reported.
%%
%% 2. ENGRAVER (pass two and three).  A Score-level engraver acknowledges
%%    every Clef and KeySignature grob -- LilyPond creates one at every bar
%%    line (key signatures only when the key has accidentals) and hides them
%%    per break-visibility -- and wraps its break-visibility in a callback:
%%    if the grob's paper column's rhythmic-location is one of
%%    page-start-locations, the begin-of-line flag is forced on (Eric's
%%    manual `\once \override Score.Clef.break-visibility =
%%    #begin-of-line-visible` recipe, applied from data; the chart's
%%    end-of-line and unbroken flags are kept, so an end-of-line cautionary
%%    the chart already shows is not lost), otherwise the grob's own value
%%    as the chart set it.  With an empty list the engraver does nothing.

%% The settings file defines these two before including this file, so they
%% are read once, here, into ily-local bindings; nothing below looks them up
%% again at call time.
#(define page-start-clef-key:report-file
   (and (defined? 'page-start-report-file)
        (string? page-start-report-file)
        page-start-report-file))

#(define page-start-clef-key:wanted
   (if (and (defined? 'page-start-locations) (list? page-start-locations))
       page-start-locations
       '()))

#(define (page-start-clef-key:location-key loc)
   ;; (bar . moment) -> (bar num . den), main part only.
   (and (pair? loc)
        (integer? (car loc))
        (ly:moment? (cdr loc))
        (cons (car loc)
              (cons (ly:moment-main-numerator (cdr loc))
                    (ly:moment-main-denominator (cdr loc))))))

#(define (page-start-clef-key:page-first-location page)
   (let loop ((lines (ly:prob-property page 'lines '())))
     (if (null? lines)
         #f
         (let ((sys (ly:prob-property (car lines) 'system-grob #f)))
           (if (ly:grob? sys)
               (page-start-clef-key:location-key
                (ly:grob-property (ly:spanner-bound sys LEFT)
                                  'rhythmic-location #f))
               (loop (cdr lines)))))))

#(define (page-start-clef-key:write-report layout pages)
   ;; A failed write (unwritable directory, disk full, an unexpected page
   ;; shape) must never abort the compile: the backend treats a missing or
   ;; unparseable sidecar as "ship this pass's PDF and stop".
   ;;
   ;; The report is written to REPORT-FILE.tmp, closed, then renamed onto
   ;; REPORT-FILE (#650), and its last line is `end`: an error part-way
   ;; through leaves no file under the final name (the backend reads that as
   ;; missing), and a file that somehow lacks `end` is rejected as truncated.
   (if page-start-clef-key:report-file
       (catch #t
         (lambda ()
           (let ((tmp (string-append page-start-clef-key:report-file ".tmp")))
             (call-with-output-file tmp
               (lambda (port)
                 (format port "pages ~a\n" (length pages))
                 (if (pair? pages)
                     (for-each
                      (lambda (page)
                        (let ((key (page-start-clef-key:page-first-location page)))
                          (if key
                              (format port "~a ~a ~a\n"
                                      (car key) (cadr key) (cddr key))
                              (format port "none\n"))))
                      (cdr pages)))
                 (format port "end\n")))
             (rename-file tmp page-start-clef-key:report-file)))
         (lambda args
           (ly:warning "page-start-clef-key: could not write ~a: ~a"
                       page-start-clef-key:report-file args)))))

#(define (page-start-clef-key:with-begin-of-line vis)
   ;; break-visibility is #(end-of-line unbroken begin-of-line).  Force only
   ;; begin-of-line on and keep the chart's other two flags, so an
   ;; end-of-line cautionary (e.g. a key change at the page turn) that the
   ;; chart shows stays shown.  all-invisible -> begin-of-line-visible.
   (if (and (vector? vis) (= (vector-length vis) 3))
       (vector (vector-ref vis 0) (vector-ref vis 1) #t)
       begin-of-line-visible))

#(define (page-start-clef-key:show-at-page-start grob)
   (let ((own (ly:grob-property grob 'break-visibility))
         (wanted page-start-clef-key:wanted))
     (ly:grob-set-property!
      grob 'break-visibility
      (lambda (g)
        (let* ((col (ly:item-get-column g))
               (key (and (ly:grob? col)
                         (page-start-clef-key:location-key
                          (ly:grob-property col 'rhythmic-location #f)))))
          (if (and key (member key wanted))
              (page-start-clef-key:with-begin-of-line own)
              own))))))

#(define (page-start-clef-key:engraver context)
   (if (null? page-start-clef-key:wanted)
       '()
       (make-engraver
        (acknowledgers
         ((clef-interface engraver grob source-engraver)
          (page-start-clef-key:show-at-page-start grob))
         ((key-signature-interface engraver grob source-engraver)
          ;; KeyCancellation also carries key-signature-interface; its
          ;; naturals belong at the end of the line before a key change,
          ;; not at a line start (LilyPond's default is beginning-invisible,
          ;; and Eric's manual recipe touches KeySignature only).
          (if (not (grob::has-interface grob 'key-cancellation-interface))
              (page-start-clef-key:show-at-page-start grob)))))))

\paper {
  page-post-process = #page-start-clef-key:write-report
}

\layout {
  \context {
    \Score
    \consists #page-start-clef-key:engraver
  }
}
