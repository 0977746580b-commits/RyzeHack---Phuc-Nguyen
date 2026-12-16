// A rejection heuristic for English-only glossary fields, not a language classifier.
// Use grammatical words rather than disciplinary vocabulary, borrowed terms, or accents alone.
const words = list => new Set(list.split(' '));
const signals = [
  // French
  ['à est sont dans avec pour dont lorsque par pas sans aux cet cette ces une des être peut peuvent donc elle elles même sous selon du puis ça', 'le la les un de en et il au ce que sur se entre'],
  // German
  ['der die das dem den des eine einen einem einer ist sind wird werden wurde wurden nicht wenn weil dass daß sich dadurch zum zur durch ohne oder auch und für mit vom beim im als auf aus nach zwischen damit über sowie kann können besten', 'ein es von er sie bei um an'],
  // Spanish
  ['el los las una del con por para sin es son está están como pero cuando donde más menos cuál puede pueden mediante según al este esta estos estas aunque cuya', 'de la un en y a se que su sus lo entre'],
  // Vietnamese (preserve tone marks; unaccented text is often ambiguous)
  ['của là được những này đó không khi trong với và các một nếu thì bởi từ theo để cho trên dưới hoặc như vì nên đến bằng giữa bị nhất sẽ đã đang', 'sau trước về qua ra vào lại'],
].map(([anchors, support]) => ({anchors: words(anchors), support: words(support)}));

const englishAnchors = words('the and of which this these those without because whether refers means explains');
const englishSupport = words('is are was were will would can cannot could should that with from into between when where while for before after each both by not than through how have has had using must therefore');
// These verbs are evidence only when introducing a quote from an unquoted phrase.
const quoteVerbs = words('reflects denotes describes names labels indicates identifies illustrates represents defines distinguishes');
const pairedQuotes = /«[^«»\r\n]+»|“[^“”\r\n]+”|„[^„“\r\n]+“|"[^"\r\n]+"|「[^「」\r\n]+」|『[^『』\r\n]+』|(?<![\p{L}\p{M}\p{N}])(?:‘[^‘\r\n]+?’|'[^\r\n]+?')(?![\p{L}\p{M}\p{N}])/gu;
const vietnameseLetter = /[ĂăĐđĨĩŨũƠơƯưẠ-ỹ]/u;
const vietnameseSignals = signals[3];
export const tokenizeProse = value => value.match(/\p{L}[\p{L}\p{M}]*/gu) ?? [];

export function hasEnglishFraming(tokens) {
  return tokens.some(token => englishAnchors.has(token)) || new Set(tokens.filter(token => englishSupport.has(token))).size >= 2;
}

function hasForeignSignals(tokens) {
  if (signals.some(({anchors, support}) => {
    const matches = tokens.filter(token => anchors.has(token) || support.has(token));
    const unique = new Set(matches);
    const anchorCount = [...unique].filter(token => anchors.has(token)).length;
    // At least three different grammatical signals, including two anchors (or
    // four signals including one anchor), occupying at least a fifth of the text.
    return unique.size >= 3 && anchorCount >= 1 && (anchorCount >= 2 || unique.size >= 4) && matches.length * 5 >= tokens.length;
  })) return true;
  const vnDiacritics = tokens.filter(token => vietnameseLetter.test(token));
  const vnGrammar = tokens.filter(token => vietnameseSignals.anchors.has(token) || vietnameseSignals.support.has(token));
  return vnDiacritics.length >= 2 && (vnGrammar.length >= 1 || (tokens.length >= 6 && vnDiacritics.length >= 4)) && (vnDiacritics.length + vnGrammar.length) * 3 >= tokens.length;
}

export function clearlyNonEnglishProse(value) {
  const normalized = value.normalize('NFKC').toLowerCase();
  const tokens = tokenizeProse(normalized);
  if (tokens.length < 4) return false;
  if (tokens.length < 6) {
    const vnDiacritics = tokens.filter(token => vietnameseLetter.test(token));
    const vnGrammar = tokens.filter(token => vietnameseSignals.anchors.has(token) || vietnameseSignals.support.has(token));
    return !hasEnglishFraming(tokens) && vnDiacritics.length >= 2 && vnGrammar.length >= 1;
  }
  const outside = normalized.split(pairedQuotes);
  const frame = outside.flatMap(tokenizeProse);
  // No paired quotes, or the field is itself a quotation: assess the full text.
  if (outside.length === 1 || !frame.length) return !hasEnglishFraming(tokens) && hasForeignSignals(tokens);
  if (frame.length >= 3) {
    if (hasEnglishFraming(frame)) return false;
    if (hasForeignSignals(frame)) return true;
    const introducesQuote = outside.slice(0, -1).some(piece => {
      const wordsBefore = tokenizeProse(piece);
      return wordsBefore.length >= 3 && /[\p{L}\p{M}]\s*$/u.test(piece) && quoteVerbs.has(wordsBefore.at(-1));
    });
    if (introducesQuote) return false;
  }
  // A label or an ambiguous frame is not enough to ignore quoted foreign markers.
  return hasForeignSignals(tokens);
}
