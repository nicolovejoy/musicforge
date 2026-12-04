import { describe, it, expect } from 'vitest';
import { stripDiacritics, foldQuotes, foldForMatch, normalizeForSearch, sortLetter, stripLeadingArticle, stripLeadingParenthetical } from './textNormalize';

describe('stripDiacritics', () => {
  it('removes accents from vowels', () => {
    expect(stripDiacritics('Água')).toBe('Agua');
    expect(stripDiacritics('café')).toBe('cafe');
    expect(stripDiacritics('naïve')).toBe('naive');
    expect(stripDiacritics('résumé')).toBe('resume');
  });

  it('removes tildes', () => {
    expect(stripDiacritics('São Paulo')).toBe('Sao Paulo');
    expect(stripDiacritics('señor')).toBe('senor');
  });

  it('preserves plain ASCII', () => {
    expect(stripDiacritics('Autumn Leaves')).toBe('Autumn Leaves');
    expect(stripDiacritics('Blue Bossa')).toBe('Blue Bossa');
  });

  it('preserves numbers and punctuation', () => {
    expect(stripDiacritics('500 Miles High')).toBe('500 Miles High');
    expect(stripDiacritics("It's a Test!")).toBe("It's a Test!");
  });

  it('handles empty string', () => {
    expect(stripDiacritics('')).toBe('');
  });

  it('handles combined accented characters', () => {
    // ñ can be single char or n + combining tilde
    expect(stripDiacritics('\u00f1')).toBe('n'); // ñ as single
    expect(stripDiacritics('n\u0303')).toBe('n'); // n + combining tilde
  });
});

describe('normalizeForSearch', () => {
  it('strips diacritics and lowercases', () => {
    expect(normalizeForSearch('Água de Beber')).toBe('agua de beber');
    expect(normalizeForSearch('CAFÉ')).toBe('cafe');
  });

  it('plain text just lowercases', () => {
    expect(normalizeForSearch('Autumn Leaves')).toBe('autumn leaves');
  });

  it('handles empty string', () => {
    expect(normalizeForSearch('')).toBe('');
  });

  // #251: iPad smart-quote substitution turns a typed ' into a curly quote,
  // and catalog titles store a straight apostrophe. Query and title must
  // normalize identically regardless of which quote character was used.
  it('folds right single quote to straight apostrophe', () => {
    expect(normalizeForSearch('’Deed I Do')).toBe(normalizeForSearch("'Deed I Do"));
  });

  it('folds left single quote at word start', () => {
    expect(normalizeForSearch('‘Round Midnight')).toBe(normalizeForSearch("'Round Midnight"));
  });

  it('folds backtick', () => {
    expect(normalizeForSearch('`S Wonderful')).toBe(normalizeForSearch("'S Wonderful"));
  });

  it('straight-quote query still matches straight-quote title', () => {
    expect(normalizeForSearch("Ain't Misbehavin'")).toBe("ain't misbehavin'");
  });
});

describe('foldQuotes', () => {
  it('folds curly quotes, backtick, and prime to a straight apostrophe', () => {
    expect(foldQuotes('‘')).toBe("'");
    expect(foldQuotes('’')).toBe("'");
    expect(foldQuotes('`')).toBe("'");
    expect(foldQuotes('′')).toBe("'");
  });

  it('leaves the straight apostrophe and plain text alone', () => {
    expect(foldQuotes("'Deed I Do")).toBe("'Deed I Do");
    expect(foldQuotes('Blue Bossa')).toBe('Blue Bossa');
  });
});

describe('stripLeadingArticle', () => {
  it('strips leading "The "', () => {
    expect(stripLeadingArticle('The Sun Rises Every Day')).toBe('Sun Rises Every Day');
    expect(stripLeadingArticle('THE GIRL FROM IPANEMA')).toBe('GIRL FROM IPANEMA');
  });

  it('strips leading "A "', () => {
    expect(stripLeadingArticle('A Day in the Life')).toBe('Day in the Life');
  });

  it('strips leading "An "', () => {
    expect(stripLeadingArticle('An American in Paris')).toBe('American in Paris');
  });

  it('leaves words that merely start with the same letters alone', () => {
    expect(stripLeadingArticle('Anna')).toBe('Anna');
    expect(stripLeadingArticle('Theme from Shaft')).toBe('Theme from Shaft');
    expect(stripLeadingArticle('Apple')).toBe('Apple');
  });

  it('handles empty string', () => {
    expect(stripLeadingArticle('')).toBe('');
  });
});

describe('stripLeadingParenthetical', () => {
  it('strips a leading parenthesized prefix', () => {
    expect(stripLeadingParenthetical('(Je Suis) Seul ce Soir')).toBe('Seul ce Soir');
    expect(stripLeadingParenthetical('(I Love You) For Sentimental Reasons')).toBe('For Sentimental Reasons');
  });

  it('leaves titles without a leading paren alone', () => {
    expect(stripLeadingParenthetical('Blue Bossa')).toBe('Blue Bossa');
    expect(stripLeadingParenthetical('Autumn Leaves (live)')).toBe('Autumn Leaves (live)');
  });

  it('leaves unbalanced leading paren alone', () => {
    expect(stripLeadingParenthetical('(unclosed leading paren')).toBe('(unclosed leading paren');
  });

  it('handles empty string', () => {
    expect(stripLeadingParenthetical('')).toBe('');
  });
});

describe('sortLetter', () => {
  it('returns base letter for accented titles', () => {
    expect(sortLetter('Água de Beber')).toBe('A');
    expect(sortLetter('Étoile')).toBe('E');
  });

  it('returns letter for plain titles', () => {
    expect(sortLetter('Blue Bossa')).toBe('B');
    expect(sortLetter('autumn leaves')).toBe('A');
  });

  it('strips leading articles before picking the letter', () => {
    expect(sortLetter('The Sun Rises Every Day')).toBe('S');
    expect(sortLetter('A Day in the Life')).toBe('D');
    expect(sortLetter('An American in Paris')).toBe('A');
  });

  it('strips leading parenthesized prefix before picking the letter', () => {
    expect(sortLetter('(Je Suis) Seul ce Soir')).toBe('S');
    expect(sortLetter('(I Love You) For Sentimental Reasons')).toBe('F');
  });

  it('returns null for numeric titles', () => {
    expect(sortLetter('500 Miles High')).toBeNull();
  });

  it('returns null for empty string', () => {
    expect(sortLetter('')).toBeNull();
  });
});

describe('foldForMatch', () => {
  const finds = (query: string, title: string) => foldForMatch(title).includes(foldForMatch(query));

  it('lets a full stop go untyped', () => {
    expect(finds('st louis', 'St. Louis Blues')).toBe(true);
    expect(finds('st. louis', 'St. Louis Blues')).toBe(true);
  });

  it('lets an apostrophe go untyped, straight or curly', () => {
    expect(finds('cant help lovin', "Can't Help Lovin' Dat Man")).toBe(true);
    expect(finds('well you neednt', "Well You Needn't")).toBe(true);
    expect(finds('can’t help', "Can't Help Lovin' Dat Man")).toBe(true);
    expect(finds('deed i do', "'Deed I Do")).toBe(true);
  });

  it('reads a hyphen and other marks as a space', () => {
    expect(finds('a tisket a tasket', 'A-Tisket, A-Tasket')).toBe(true);
    expect(finds('a-tisket', 'A-Tisket, A-Tasket')).toBe(true);
    expect(finds('je suis seul', '(Je Suis) Seul ce Soir')).toBe(true);
  });

  it('reads an ampersand as "and", both ways', () => {
    expect(finds('black and blue', 'Black & Blue')).toBe(true);
    expect(finds('black & blue', 'Black and Blue')).toBe(true);
  });

  it('still strips accents', () => {
    expect(finds('moulin a cafe', 'Moulin à Café')).toBe(true);
  });

  it('keeps digits', () => {
    expect(foldForMatch('500 Miles High')).toBe('500 miles high');
  });

  it('does not fold a query of punctuation alone to the empty string', () => {
    expect(foldForMatch("'")).toBe("'");
    expect(finds('...', 'Autumn Leaves')).toBe(false);
  });

  it('still misses what is not there', () => {
    expect(finds('st louis', 'Stella by Starlight')).toBe(false);
  });
});
