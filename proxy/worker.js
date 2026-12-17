// Free Cloudflare Worker that lets the web version load problems by URL.
// Browsers block cross-site requests to leetcode.com, so this fetches LeetCode's PUBLIC question data
// (no cookies, no user data) and returns it with CORS headers. It only answers one fixed query.
//
// Deploy (free plan, about 2 minutes):
//   npm i -g wrangler && wrangler login
//   cd proxy && wrangler deploy
// Then paste the printed https://leetcode-mentor-proxy.<you>.workers.dev URL into Settings → Problem proxy URL.

const QUERY = `query q($titleSlug: String!) {
  question(titleSlug: $titleSlug) {
    questionFrontendId title titleSlug content difficulty isPaidOnly
    topicTags { name slug } hints exampleTestcases
    codeSnippets { lang langSlug code }
  }
}`;

const ALLOWED_ORIGINS = [/^https:\/\/[a-z0-9-]+\.github\.io$/i, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];

function cors(origin) {
  const ok = ALLOWED_ORIGINS.some((re) => re.test(origin || ""));
  return {
    "Access-Control-Allow-Origin": ok ? origin : "null",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    Vary: "Origin",
  };
}

const reply = (body, status, origin, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...cors(origin), ...extra } });

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get("Origin");
    if (request.method === "OPTIONS") return new Response(null, { headers: cors(origin) });
    if (request.method !== "GET") return reply({ error: "Use GET ?slug=two-sum" }, 405, origin);

    const slug = new URL(request.url).searchParams.get("slug") || "";
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length > 120) return reply({ error: "Invalid problem slug." }, 400, origin);

    // Cache each problem for a day at the edge.
    const cache = caches.default;
    const key = new Request(`https://cache.local/q/${slug}`);
    const hit = await cache.match(key);
    if (hit) return reply(await hit.json(), 200, origin, { "X-Cache": "HIT" });

    const res = await fetch("https://leetcode.com/graphql/", {
      method: "POST",
      headers: { "Content-Type": "application/json", Referer: `https://leetcode.com/problems/${slug}/`, "User-Agent": "Mozilla/5.0 leetcode-mentor-proxy" },
      body: JSON.stringify({ query: QUERY, variables: { titleSlug: slug } }),
    });
    if (!res.ok) return reply({ error: `LeetCode returned HTTP ${res.status}.` }, 502, origin);
    const data = await res.json().catch(() => null);
    const question = data && data.data && data.data.question;
    if (!question) return reply({ error: "No problem with that slug." }, 404, origin);

    const body = { question };
    ctx.waitUntil(cache.put(key, new Response(JSON.stringify(body), { headers: { "Cache-Control": "max-age=86400" } })));
    return reply(body, 200, origin);
  },
};
