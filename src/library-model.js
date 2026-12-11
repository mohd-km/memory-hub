const normalize = text => text.normalize('NFKC').trim().toLowerCase();
const slug = text => normalize(text).replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

export function resolveDocument(rows, query) {
  const value = normalize(query);
  if (!value) return null;
  const byId = rows.find(row => row.id === value);
  if (byId) return byId;
  const exact = rows.filter(row => normalize(row.title) === value);
  const hits = exact.length ? exact : rows.filter(row => slug(row.title) === value);
  if (hits.length > 1) throw Object.assign(new Error('Several documents match. Choose one by ID.'), { status: 409 });
  return hits[0] ?? null;
}

export function askDocument(markdown, question) {
  const words = new Set(normalize(question).match(/[\p{L}\p{N}]{3,}/gu) || []);
  const ignored = ['the', 'and', 'can', 'about', 'what', 'how', 'does', 'document', 'where', 'which', 'this'];
  for (const word of ignored) words.delete(word);
  return markdown.split(/\n\s*\n/).map((text, index) => {
    const terms = new Set(normalize(text).match(/[\p{L}\p{N}]+/gu) || []);
    return { text, index, matches: [...words].filter(word => terms.has(word)).length };
  }).filter(item => item.matches).sort((a, b) => b.matches - a.matches || a.index - b.index)
    .slice(0, 3).map(item => item.text);
}
