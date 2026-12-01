// Hand-checked lists for tools/build-lexicon.ts.
//
// The raw counts come from web pages, so the top of the list holds names,
// places, abbreviations and adult-site vocabulary next to ordinary words.

const list = (text: string): Set<string> => new Set(text.split(/\s+/).filter(Boolean));

/** Good words the Mac dictionary (Webster's 1934) does not know, and the short words worth keeping. */
export const ALLOW = list(`
  a i of to in is on by it or be at as an we us if my do no he up so am me go oh ok hi
  has using held paid heard began became died feet women larger largest lowest earlier greatest newest
  online email info internet website websites homepage download downloads blog blogs database databases
  desktop laptop keyword keywords username offline demo multimedia box boxes mom catalog airline
  international entertainment environmental administration administrative opportunities communication
  communications worldwide accommodation responsibility organizations transportation understanding
  documentation announcements manufacturing manufacturers configuration comprehensive approximately
  recommendations automatically advertisement professionals miscellaneous specification specifications
  relationships representative representatives representation infrastructure healthcare participation
  certification marketplace investigation characteristics circumstances identification lifestyle
  contributions consideration significantly classification cooperation accessibility subscriptions
  implementation
`);

/** Dictionary words to leave out: names, places, months and days, abbreviations, word-parts, adult terms. */
export const DENY = list(`
  york june san mar mon wed tue mac mary las min mike pst tom dev vol lee bob ford sec joe ave fort
  pic pics hong ray con dell ann dan eric don jeff ben tony cam sam ref iso alan jane kim dont char nick
  non anti doc docs gnu jean jordan lewis clark kelly henry harry peter martin james paris wales canada
  yahoo japan boston michigan colorado russia atlantic montana guinea dutch german swiss mens angeles
  cisco brazil costa orleans labour catalogue
  sex sexy sexual nude ass asses anal rape cum cock cocks dick dicks suck sucks babe babes tit tits boob
  boobs orgy orgies deviant pussy incest bondage voyeur interracial dildo
`);
