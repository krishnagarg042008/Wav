// Fast phonetic Devanagari (Hindi/Bhojpuri) + Gurmukhi (Punjabi) -> Hinglish engine

const DEV_VOWELS: Record<string, string> = {
  "अ": "a", "आ": "aa", "इ": "i", "ई": "ee", "उ": "u", "ऊ": "oo",
  "ऋ": "ri", "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "ऑ": "o",
};

const DEV_MATRAS: Record<string, string> = {
  "ा": "aa", "ि": "i", "ी": "ee", "ु": "u", "ू": "oo",
  "ृ": "ri", "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ॉ": "o",
};

const DEV_CONSONANTS: Record<string, string> = {
  "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "ङ": "ng",
  "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ञ": "ny",
  "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "ण": "n",
  "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n",
  "प": "p", "फ": "ph", "ब": "b", "भ": "bh", "म": "m",
  "य": "y", "र": "r", "ल": "l", "व": "v", "श": "sh",
  "ष": "sh", "स": "s", "ह": "h",
  "क़": "q", "ख़": "kh", "ग़": "gh", "ज़": "z", "ड़": "r", "ढ़": "rh", "फ़": "f",
};

const GUR_VOWELS: Record<string, string> = {
  "ਅ": "a", "ਆ": "aa", "ਇ": "i", "ਈ": "ee", "ਉ": "u", "ਊ": "oo",
  "ਏ": "e", "ਐ": "ai", "ਓ": "o", "ਔ": "au",
};

const GUR_MATRAS: Record<string, string> = {
  "ਾ": "aa", "ਿ": "i", "ੀ": "ee", "ੁ": "u", "ੂ": "oo",
  "ੇ": "e", "ੈ": "ai", "ੋ": "o", "ੌ": "au",
};

const GUR_CONSONANTS: Record<string, string> = {
  "ਕ": "k", "ਖ": "kh", "ਗ": "g", "ਘ": "gh", "ਙ": "ng",
  "ਚ": "ch", "ਛ": "chh", "ਜ": "j", "ਝ": "jh", "ਞ": "ny",
  "ਟ": "t", "ਠ": "th", "ਡ": "d", "ਢ": "dh", "ਣ": "n",
  "ਤ": "t", "ਥ": "th", "ਦ": "d", "ਧ": "dh", "ਨ": "n",
  "ਪ": "p", "ਫ": "ph", "ਬ": "b", "ਭ": "bh", "ਮ": "m",
  "ਯ": "y", "ਰ": "r", "ਲ": "l", "ਵ": "v", "ਸ਼": "sh",
  "ਸ": "s", "ਹ": "h", "ੜ": "r", "ਜ਼": "z", "ਫ਼": "f", "ਖ਼": "kh", "ਗ਼": "gh",
};

export function hasDevanagari(text: string): boolean {
  return /[\u0900-\u097F]/.test(text);
}

export function hasGurmukhi(text: string): boolean {
  return /[\u0A00-\u0A7F]/.test(text);
}

function transliterateWord(
  word: string,
  vowels: Record<string, string>,
  matras: Record<string, string>,
  consonants: Record<string, string>,
  halant: string,
  nukta: string,
  nasals: string[]
): string {
  const chars = [...word];
  const tokens: { raw: string; type: "v" | "c" | "m" | "h" | "n" | "o" }[] = [];

  for (let i = 0; i < chars.length; i++) {
    let ch = chars[i];
    if (i + 1 < chars.length && chars[i + 1] === nukta && consonants[ch + nukta]) {
      ch = ch + nukta;
      i++;
    }
    if (vowels[ch]) tokens.push({ raw: ch, type: "v" });
    else if (consonants[ch]) tokens.push({ raw: ch, type: "c" });
    else if (matras[ch]) tokens.push({ raw: ch, type: "m" });
    else if (ch === halant) tokens.push({ raw: ch, type: "h" });
    else if (nasals.includes(ch)) tokens.push({ raw: ch, type: "n" });
    else tokens.push({ raw: ch, type: "o" });
  }

  let out = "";
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const next = tokens[i + 1];
    const next2 = tokens[i + 2];

    if (t.type === "v") {
      out += vowels[t.raw];
    } else if (t.type === "c") {
      out += consonants[t.raw];
      if (next?.type === "h") {
        // Explicit virama: skip inherent 'a'
      } else if (next?.type === "m") {
        // Matra follows: skip inherent 'a'
      } else if (!next || next.type === "o") {
        // Word-final consonant: natural Hindi schwa deletion
      } else if (
        i > 0 &&
        next.type === "c" &&
        next2 &&
        (next2.type === "m" || next2.type === "n")
      ) {
        // Medial schwa deletion (e.g., इतने -> itne, कहते -> kahte)
      } else {
        out += "a";
      }
    } else if (t.type === "m") {
      out += matras[t.raw];
    } else if (t.type === "n") {
      out += "n";
    } else if (t.type === "o") {
      out += t.raw;
    }
  }

  return out;
}

export function indicToHinglish(line: string): string {
  if (!hasDevanagari(line) && !hasGurmukhi(line)) return line;

  const converted = line
    .split(/(\s+)/)
    .map((part) => {
      if (!part.trim()) return part;
      if (hasDevanagari(part)) {
        return transliterateWord(
          part,
          DEV_VOWELS,
          DEV_MATRAS,
          DEV_CONSONANTS,
          "्",
          "़",
          ["ं", "ँ"]
        );
      }
      if (hasGurmukhi(part)) {
        return transliterateWord(
          part,
          GUR_VOWELS,
          GUR_MATRAS,
          GUR_CONSONANTS,
          "੍",
          "਼",
          ["ਂ", "ੰ"]
        );
      }
      return part;
    })
    .join("")
    .replace(/।/g, ".")
    .replace(/\s+/g, " ")
    .trim();

  if (!converted) return line;
  return converted.charAt(0).toUpperCase() + converted.slice(1);
}
