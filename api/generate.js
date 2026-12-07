// Vercel Serverless Function. Needs env var GEMINI_API_KEY (free from aistudio.google.com/apikey).
const STYLES = {
  full: ["Full app", "a complete full-stack application: frontend, backend/API, database schema, user accounts and authentication, deployment notes"],
  web: ["Website", "a responsive website: page-by-page structure, content sections, SEO basics, accessibility, performance, contact or conversion flows"],
  mobile: ["Mobile app", "a mobile app for iOS and Android: touch-first navigation, screen flows, permissions, offline behaviour, notifications, small-screen layout"],
  simple: ["Simple", "a minimal single-page prototype: one main screen, only the essential features, no accounts or backend, quick to build"],
};

const hits = new Map(); // best-effort per-instance rate limit
function limited(ip) {
  const now = Date.now(), w = 60 * 60 * 1000, max = 30;
  const arr = (hits.get(ip) || []).filter((t) => now - t < w);
  arr.push(now); hits.set(ip, arr);
  return arr.length > max;
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  if (!process.env.GEMINI_API_KEY) return res.status(500).json({ error: "Server is missing GEMINI_API_KEY" });
  const ip = String(req.headers["x-forwarded-for"] || "x").split(",")[0].trim();
  if (limited(ip)) return res.status(429).json({ error: "Too many requests" });

  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  const idea = String(body.idea || "").trim().slice(0, 500);
  const st = STYLES[body.style];
  if (idea.length < 3 || !st) return res.status(400).json({ error: "Bad input" });

  const prompt = `You are an expert product manager and prompt engineer. A beginner gave you a rough idea. Write ONE detailed, ready-to-paste prompt that they can give to an AI coding or app-building tool so it builds exactly the right thing.

Rough idea: "${idea}"
Build style: ${st[0]} (${st[1]})

Write the prompt in the first person, addressed to the AI builder ("Build me..."). Use these markdown sections, in this order:
## Goal
(2 to 3 sentences: what it is, who it is for, the problem it solves)
## Core features
(6 to 10 concrete, specific features, most important first, plus 2 to 3 optional "nice to have" items)
## Screens / pages
(each screen or page with a one-line description of what the user sees and does)
## Design & UX
(visual style, colours, typography, layout, tone, empty and loading states, accessibility)
## Tech suggestions
(sensible default stack for this style, kept beginner-friendly)
## Edge cases to handle
(6 to 8 realistic failure or unusual situations and how the app should respond)
## Out of scope
(what NOT to build in version 1)

Rules: be specific to this idea, never generic. If the idea is vague, make smart assumptions and mark them in [square brackets] so the user can edit them. Match depth to the style: "Simple" stays short and focused, "Full app" is thorough. Output only the prompt, with no preamble and no closing remarks.`;

  const models = [...new Set([process.env.GEMINI_MODEL, "gemini-3.5-flash-lite", "gemini-3.8-flash"].filter(Boolean))];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let lastErr = "AI request failed", lastStatus = 502;
  try {
    for (const model of models) {
      for (let attempt = 0; attempt < 2; attempt++) {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
          body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 8000 } }),
        });
        const data = await r.json().catch(() => ({}));
        if (r.ok) {
          const text = (data.candidates?.[0]?.content?.parts || []).map((x) => x.text || "").join("").trim();
          if (text) return res.status(200).json({ text });
          lastErr = "Empty AI response";
          break;
        }
        lastErr = data?.error?.message || "AI error";
        lastStatus = r.status === 429 ? 429 : 502;
        if (![429, 500, 503].includes(r.status)) break; // not a busy error: try the next model
        await sleep(900);
      }
    }
    return res.status(lastStatus).json({ error: lastErr });
  } catch (e) {
    return res.status(502).json({ error: "AI request failed" });
  }
};
