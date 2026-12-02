// Shared outbound-email copy rules:
// - Subject lines are title case.
// - The brand name "Spark" is written "Spark/Co" in subjects and HTML.
// Applied in sendEmail so every message goes out the same way.

const SMALL_WORDS = new Set([
  "a",
  "an",
  "the",
  "and",
  "but",
  "or",
  "nor",
  "for",
  "yet",
  "so",
  "as",
  "at",
  "by",
  "in",
  "of",
  "on",
  "to",
  "up",
  "via",
  "per",
  "vs",
]);

// Longer forms first so "SparkCo" and "Spark & Co" don't become "Spark/CoCo"
// or "Spark/Co & Co". "Spark/Co" itself is left alone.
export function brandSpark(text: string): string {
  return text
    .replaceAll("Spark &amp; Co", "Spark/Co")
    .replaceAll("Spark & Co", "Spark/Co")
    .replaceAll("SparkCo", "Spark/Co")
    .replaceAll(/Spark(?!\/Co)/g, "Spark/Co");
}

export function titleCaseSubject(subject: string): string {
  const tokens = subject.split(/(\s+)/);
  const wordIndexes = tokens.flatMap((token, index) => (/[A-Za-z]/.test(token) ? [index] : []));
  const first = wordIndexes[0];
  const last = wordIndexes[wordIndexes.length - 1];

  return tokens
    .map((token, index) => {
      if (!wordIndexes.includes(index)) return token;
      // An address in the subject stays as typed. Title case would turn
      // "ada@x.com" into "Ada@X.Com".
      if (token.includes("@")) return token;
      const force = index === first || index === last;
      return token.replace(/[A-Za-z]+(?:['’][A-Za-z]+)*/g, (word) => {
        if (word.length > 1 && word === word.toUpperCase()) return word;
        const lower = word.toLowerCase();
        if (!force && SMALL_WORDS.has(lower)) return lower;
        return lower.charAt(0).toUpperCase() + lower.slice(1);
      });
    })
    .join("");
}

export function prepareOutboundEmail(subject: string, html: string): { subject: string; html: string } {
  return {
    subject: titleCaseSubject(brandSpark(subject)),
    html: brandSpark(html),
  };
}
