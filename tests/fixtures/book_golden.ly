\version "2.26.0"
\include "english.ly"
\paper {
  two-sided = ##t
  ragged-bottom = ##t
  ragged-last-bottom = ##t
}
\bookpart { \markup \null }
\bookpart {
  \paper { page-count = 1 }
  \markup \null
}

% ===== song entry 0 (page 2) =====
subtitle = "Standard Key"
refrainMelody = \relative c' { c4 d e f }
\include "refrain_book.ily"
\bookpart {
  \header { title = "A Song" composer = "A Composer" }
  \songScore
  \markup \column { \line { "Solo on form A1 A2 B C" } }
}
