/** A transparent lexical warning, not a claim that a source is authoritative. */
export function assessResearchResults(query, results) {
  const words = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])];
  const tokens = words.length >= 2 ? words : words.flatMap(word => /\p{Script=Han}/u.test(word)
    ? [...word].slice(0, -1).map((_, index) => [...word].slice(index, index + 2).join("")) : [word]);
  const minimum = tokens.length >= 3 ? 2 : 1;
  const assessed = results.map(result => {
    const text = `${result.title} ${result.summary}`.toLowerCase();
    const matched = tokens.filter(token => text.includes(token));
    return { ...result, relevance: { method: "query-term-overlap-v1", matchedTerms: matched,
      status: matched.length >= minimum ? "possible-match" : "unverified" } };
  });
  const relevant = assessed.filter(result => result.relevance.status === "possible-match");
  return { results: relevant, relevance: { method: "query-term-overlap-v1", queryTerms: tokens,
    returned: results.length, retained: relevant.length, rejected: assessed.filter(result => result.relevance.status === "unverified"),
    notice: relevant.length ? "词面匹配不等于适用或可信，仍须核对来源、语义和日期。"
      : "结果与查询主题的词面关联不足，不能作为有效查证；可改用更明确的主题、引号短语或其他来源。不据此否定模型的创作判断。" } };
}
