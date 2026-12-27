# What the search companies say

Checked on 2026-12-27. Open the page again if the answer matters.

## Google

Source: https://developers.google.com/search/docs/fundamentals/ai-optimization-guide

- AI Overviews and AI Mode use the normal Search index and ranking. Work for AI search is still SEO.
- A page must be indexed and allowed to show a snippet, or it cannot appear in AI answers. The site must also be included in the setting for generative AI features in Search Console.
- Most useful in the long run: helpful content that is different from what others already have.
- Not needed for Google Search: llms.txt, special markup, small "chunks" of text, text rewritten for AI, or paid mentions.
- Structured data is not required for AI answers. It can still help a page get rich results.
- Google can run JavaScript, but such sites are harder to get right.
- Measure results in Search Console, not with a guess.

`Google-Extended` in robots.txt is a separate control for Google's AI products. It is not a crawler, and it does not remove a page from Search.
Source: https://developers.google.com/search/docs/crawling-indexing/google-common-crawlers

## AI search and AI training are different crawlers

| Company | Search | Training | Opened by a user |
| --- | --- | --- | --- |
| OpenAI | OAI-SearchBot | GPTBot | ChatGPT-User |
| Anthropic | Claude-SearchBot | ClaudeBot | Claude-User |
| Perplexity | PerplexityBot | none | Perplexity-User |

Sources:
- https://developers.openai.com/api/docs/bots
- https://support.claude.com/en/articles/8896518
- https://docs.perplexity.ai/guides/bots

A site can allow search and block training. A firewall can block a crawler that robots.txt allows. The script reads only robots.txt, so look at the firewall settings too.
