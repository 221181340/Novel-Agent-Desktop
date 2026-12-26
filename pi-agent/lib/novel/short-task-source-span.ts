export interface LocatedShortSourceSpan {
  start: number;
  end: number;
  quote: string;
}

function ignoredForMatching(character: string): boolean {
  return /[\p{P}\p{S}\s]/u.test(character);
}

export function locateExactOrPunctuationNormalizedSpan(source: string, requestedQuote: string): LocatedShortSourceSpan | null {
  const quote = requestedQuote.trim();
  if (!quote) return null;
  const sourceCharacters = [...source];
  const exactCodeUnitOffset = source.indexOf(quote);
  if (exactCodeUnitOffset >= 0) {
    const start = [...source.slice(0, exactCodeUnitOffset)].length;
    return { start, end: start + [...quote].length, quote };
  }

  const requestedCharacters = [...quote].filter((character) => !ignoredForMatching(character));
  if (requestedCharacters.length < 4) return null;
  const normalizedSource: string[] = [];
  const sourceOffsets: number[] = [];
  for (let index = 0; index < sourceCharacters.length; index += 1) {
    const character = sourceCharacters[index]!;
    if (ignoredForMatching(character)) continue;
    normalizedSource.push(character);
    sourceOffsets.push(index);
  }
  const haystack = normalizedSource.join("");
  const needle = requestedCharacters.join("");
  const normalizedOffset = haystack.indexOf(needle);
  if (normalizedOffset < 0 || haystack.lastIndexOf(needle) !== normalizedOffset) return null;
  const start = sourceOffsets[normalizedOffset];
  const finalOffset = sourceOffsets[normalizedOffset + requestedCharacters.length - 1];
  if (start === undefined || finalOffset === undefined) return null;
  const end = finalOffset + 1;
  return { start, end, quote: sourceCharacters.slice(start, end).join("") };
}
