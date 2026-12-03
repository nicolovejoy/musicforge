// Which Cores may go on the public soak and book spike pages, checked on the Core text itself
// (soak-jobs.mjs). The catalog's `public` flag decides first; this is the second check, because the
// catalog can be older than the Cores. It reads a Core as tools/select_public_domain_songs.py does
// (parse_headers, classify_copyright: the same comment stripping, header line, number and year
// rules, and a cutoff of the current year minus 96) and is stricter in one place: the copyright line
// must hold exactly one year, where the catalog's rule lets several old years through. So a song the
// catalog holds by name with no year (PUBLIC_DOMAIN_EXCEPTIONS in build_catalog.py) is left out too.
const COMMENT_OR_STRING = /("(?:\\.|[^"\\])*")|%\{.*?%\}|%[^\n]*/gs
const COPYRIGHT_LINE = /^[ \t]*headerCopyright[ \t]*=[ \t]*"((?:\\.|[^"\\])*)"/gm
const NUMBER = /(?<![0-9])[0-9]{4}(?![0-9])/g
const EARLIEST_PLAUSIBLE_YEAR = 1700
const YEARS_PROTECTED = 96

/** A Core's top-level headerCopyright as written, or null: comments are not read, and the last one wins. */
export function headerCopyright(coreText) {
  const live = coreText.replace(COMMENT_OR_STRING, (match, string) => string ?? '\n'.repeat(match.split('\n').length - 1))
  return [...live.matchAll(COPYRIGHT_LINE)].at(-1)?.[1] ?? null
}

/** The distinct years a copyright line holds; a number outside 1700 to this year is not one. */
export function copyrightYears(copyright, year) {
  const numbers = (copyright ?? '').match(NUMBER) ?? []
  return [...new Set(numbers.map(Number))].filter((value) => value >= EARLIEST_PLAUSIBLE_YEAR && value <= year)
}

/** True when the Core's copyright line holds exactly one year, at or before `year` minus 96. */
export function isPublicDomainCore(coreText, year) {
  const years = copyrightYears(headerCopyright(coreText), year)
  return years.length === 1 && years[0] <= year - YEARS_PROTECTED
}

/** The calendar year in Pacific time, the clock the catalog build uses for the cutoff. */
export function currentPacificYear(now = new Date()) {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric' }).format(now))
}

const evenly = (list, count) => Array.from({ length: count }, (_, i) => list[Math.floor((i * list.length) / count)])

/**
 * `count` jobs out of the catalog's public `rows`, in the order given: first the songs already in the
 * checked-in list (`keptIds`, chart ids), then the rest evenly spaced. A row whose Core fails the
 * check above is dropped; a kept one stops the run, since it is on the page now and needs a decision.
 */
export function pickJobs({ rows, keptIds, count, year }) {
  const eligible = rows.filter((row) => isPublicDomainCore(row.coreText, year))
  const dropped = rows.filter((row) => !eligible.includes(row))
  const failing = dropped.filter((row) => keptIds.has(row.chartId))
  if (failing.length > 0) {
    const named = failing.map((row) => `${row.title} (headerCopyright: ${headerCopyright(row.coreText) ?? 'none'})`)
    throw new Error(`songs of the checked-in list whose Core is not public domain by its copyright line: ${named.join('; ')}`)
  }
  if (eligible.length < count) throw new Error(`only ${eligible.length} eligible public-domain rows; asked for ${count}`)
  const stillEligible = eligible.filter((row) => keptIds.has(row.chartId))
  const kept = evenly(stillEligible, Math.min(count, stillEligible.length))
  const others = eligible.filter((row) => !keptIds.has(row.chartId))
  const jobs = new Set([...kept, ...evenly(others, count - kept.length)])
  return { jobs: eligible.filter((row) => jobs.has(row)), eligible, dropped }
}
