/**
 * Language of a query, guessed from its script. Search engines return far
 * better results when asked in the query's own language, and nothing here
 * needs a model: the script is enough to tell the languages apart.
 */
export interface QueryLanguage {
	/** BCP-47 tag sent to engines, e.g. `zh-CN`. */
	tag: string;
	/** True when the query is written in CJK characters. */
	cjk: boolean;
}

const KANA = /[\u3040-\u30ff\u31f0-\u31ff]/;
const HANGUL = /[\uac00-\ud7af\u1100-\u11ff]/;
const HAN = /\p{Script=Han}/u;
const CYRILLIC = /\p{Script=Cyrillic}/u;
const ARABIC = /\p{Script=Arabic}/u;

export function queryLanguage(query: string): QueryLanguage {
	if (KANA.test(query)) return { tag: "ja", cjk: true };
	if (HANGUL.test(query)) return { tag: "ko", cjk: true };
	if (HAN.test(query)) return { tag: "zh-CN", cjk: true };
	if (CYRILLIC.test(query)) return { tag: "ru", cjk: false };
	if (ARABIC.test(query)) return { tag: "ar", cjk: false };
	// Anything in Latin letters is searched in English: it is the lingua franca
	// of the web and every engine here handles it best.
	return { tag: "en", cjk: false };
}
