%% core-form.ily: records the form of a Core as a tab-separated log.
%%
%% Include it after the key/clef variables and before the Core. It adds three
%% engravers (Score, ChordNames, Lyrics) through a top-level \layout block and
%% writes one line per event to <output>.form.tsv.
%%
%% Columns: score \t kind \t moment \t contextId \t field...
%%   score    Score contexts counted from 1
%%   moment   num/den from the start of the score (whole note = 1/1)
%% Kinds and their fields:
%%   bar            barNumber, measurePosition, measureLength, timing
%%                  (at the first timestep and whenever measurePosition is 0;
%%                  a pickup's first bar line has a negative measurePosition;
%%                  timing is the Timing property, not used)
%%   repeat-start   repeatCount
%%   repeat-end     alternativeNumber, returnCount, repeatCount
%%   alternative    dir (-1 start, 0 next, 1 end), alternativeNumber, voltaNumbers
%%   text-mark      horizontalDirection (-1: the mark sits at the end of the bar
%%                  before), flattened text
%%   chord-text     flattened text of the chord name as printed
%%   chord          length, pitches (octave.notename.alteration, space-separated),
%%                  flags, one per note, each one of: "-" (plain note), "b" (added
%%                  bass), "i-" (inversion, no added bass), "ib" (inversion and
%%                  added bass); "i" alone is never written;
%%                  octavations, one integer per note in the same order: the
%%                  note's octavation event property, 0 when absent. LilyPond
%%                  moves an inversion's note, and every chord tone above it that
%%                  still lands below the root, down by that many octaves; the
%%                  pitch as written is octave minus octavation (same notename and
%%                  alteration), and the lowest such pitch of the notes not
%%                  flagged "b" is the root
%%   chord-rest
%%   lyric          verse, text      hyphen: verse      extender: verse
%%   end
%%   coda-mark, segno-mark, fine, dal-segno, section, rehearsal-mark,
%%   adhoc-mark, tempo, key
%%
%% Known behaviours:
%%   - Volta events arrive twice (the consumer drops exact duplicates).
%%   - Nothing is recorded in a \midi-only compile.
%%   - The lyric verse counter is global across scores, not per score.
%%   - The flattened chord-text loses accidentals; use the pitches of chord.

#(define core-form-port (open-output-file (string-append (ly:parser-output-name) ".form.tsv")))
#(set-port-encoding! core-form-port "UTF-8") % the log is UTF-8 whatever the locale
#(define core-form-score-counter 0)
#(define (core-form-mom->str m) (if (ly:moment? m) (format #f "~a/~a" (ly:moment-main-numerator m) (ly:moment-main-denominator m)) (format #f "~a/~a" (numerator m) (denominator m))))
#(define (core-form-zero? m) (if (ly:moment? m) (zero? (ly:moment-main-numerator m)) (zero? m)))
#(define (core-form-flat x)
  (cond ((string? x) x)
        ((pair? x) (string-concatenate (map core-form-flat (if (list? x) x (list (car x) (cdr x))))))
        (else "")))
#(define (core-form-clean s) (string-map (lambda (c) (if (memv c '(#\tab #\newline)) #\space c)) s))
#(define (core-form-emit ctx kind . fields)
  (format core-form-port "~a\t~a\t~a\t~a\t~a\n" core-form-score-counter kind
    (core-form-mom->str (ly:context-current-moment ctx))
    (ly:context-id ctx)
    (string-join (map (lambda (f) (core-form-clean (if (string? f) f (format #f "~a" f)))) fields) "\t")) (force-output core-form-port))

#(define (core-form-score-engraver ctx)
  (let ((first #t) (lastbar -999))
   (set! core-form-score-counter (1+ core-form-score-counter))
   (make-engraver
    (listeners
     ((volta-repeat-start-event eng ev) (core-form-emit ctx "repeat-start" (ly:event-property ev 'repeat-count '?)))
     ((volta-repeat-end-event eng ev) (core-form-emit ctx "repeat-end" (ly:event-property ev 'alternative-number '?) (ly:event-property ev 'return-count '?) (ly:event-property ev 'repeat-count '?)))
     ((alternative-event eng ev) (core-form-emit ctx "alternative" (ly:event-property ev 'alternative-dir '?) (ly:event-property ev 'alternative-number '?) (ly:event-property ev 'volta-numbers '?)))
     ((text-mark-event eng ev) (core-form-emit ctx "text-mark" (ly:event-property ev 'horizontal-direction '?) (core-form-flat (ly:event-property ev 'text ""))))
     ((ad-hoc-mark-event eng ev) (core-form-emit ctx "adhoc-mark" (core-form-flat (ly:event-property ev 'text ""))))
     ((rehearsal-mark-event eng ev) (core-form-emit ctx "rehearsal-mark" (ly:event-property ev 'label '?)))
     ((coda-mark-event eng ev) (core-form-emit ctx "coda-mark"))
     ((segno-mark-event eng ev) (core-form-emit ctx "segno-mark"))
     ((section-event eng ev) (core-form-emit ctx "section"))
     ((fine-event eng ev) (core-form-emit ctx "fine"))
     ((dal-segno-event eng ev) (core-form-emit ctx "dal-segno"))
     ((tempo-change-event eng ev) (core-form-emit ctx "tempo" (ly:event-property ev 'metronome-count '?) (core-form-flat (ly:event-property ev 'text ""))))
     ((key-change-event eng ev) (core-form-emit ctx "key" (ly:event-property ev 'tonic '?))))
    ((process-music eng)
       (let* ((mp (ly:context-property ctx 'measurePosition 0))
              (bn (ly:context-property ctx 'currentBarNumber 0))
              (ml (ly:context-property ctx 'measureLength 1)))
        (if (or first (and (core-form-zero? mp) ))
            (core-form-emit ctx "bar" bn (core-form-mom->str mp) (core-form-mom->str ml) (ly:context-property ctx 'timing #t)))
        (set! first #f)))
    ((finalize eng) (core-form-emit ctx "end") (force-output core-form-port)))))

#(define (core-form-chord-engraver ctx)
  (let ((notes '()) (rest #f))
   (make-engraver
    (listeners
     ((note-event eng ev) (set! notes (cons ev notes)))
     ((rest-event eng ev) (set! rest #t)))
    (acknowledgers
     ((chord-name-interface eng grob src)
        (core-form-emit ctx "chord-text" (core-form-flat (ly:grob-property grob 'text "")))))
    ((stop-translation-timestep eng)
      (if (pair? notes)
        (let* ((ns (reverse notes))
               (dur (ly:event-property (car ns) 'length))
               (p->s (lambda (p) (format #f "~a.~a.~a" (ly:pitch-octave p) (ly:pitch-notename p) (ly:pitch-alteration p)))))
          (core-form-emit ctx "chord"
            (if (ly:moment? dur) (core-form-mom->str dur) "?")
            (string-join (map (lambda (n) (p->s (ly:event-property n 'pitch))) ns) " ")
            (string-join (map (lambda (n) (format #f "~a~a" (if (ly:event-property n 'inversion #f) "i" "") (if (ly:event-property n 'bass #f) "b" "-"))) ns) " ")
            (string-join (map (lambda (n) (format #f "~a" (ly:event-property n 'octavation 0))) ns) " "))))
      (if rest (core-form-emit ctx "chord-rest"))
      (set! notes '()) (set! rest #f)))))

#(define core-form-lyric-counter 0)
#(define (core-form-lyric-engraver ctx)
  (set! core-form-lyric-counter (1+ core-form-lyric-counter))
  (let ((vn core-form-lyric-counter))
  (make-engraver
   (listeners
    ((lyric-event eng ev) (core-form-emit ctx "lyric" vn (core-form-flat (ly:event-property ev 'text ""))))
    ((hyphen-event eng ev) (core-form-emit ctx "hyphen" vn))
    ((extender-event eng ev) (core-form-emit ctx "extender" vn))))))

\layout {
  \context { \Score \consists #core-form-score-engraver }
  \context { \ChordNames \consists #core-form-chord-engraver }
  \context { \Lyrics \consists #core-form-lyric-engraver }
}
