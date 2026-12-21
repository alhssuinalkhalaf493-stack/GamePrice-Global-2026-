
const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

let accessToken = null;
let tokenExpiresAt = 0;

const OPENAI_API_KEY = process.env.OPENAI_API_KEY;
const moderationCache = new Map();

// فحص سلامة أغلفة الألعاب
async function isCoverSafe(imageUrl) {
  if (!imageUrl || !OPENAI_API_KEY) return false;

  if (moderationCache.has(imageUrl)) {
    return moderationCache.get(imageUrl);
  }

  try {
    const response = await fetch(
      "https://api.openai.com/v1/moderations",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${OPENAI_API_KEY}`
        },
        body: JSON.stringify({
          model: "omni-moderation-latest",
          input: [{
            type: "image_url",
            image_url: { url: imageUrl }
          }]
        })
      }
    );

    if (!response.ok) {
      throw new Error("OpenAI moderation failed");
    }

    const result = await response.json();
    const categories = result.results?.[0]?.categories || {};

    const safe = categories.sexual !== true;

    moderationCache.set(imageUrl, safe);

    return safe;

  } catch (error) {
    console.error("Moderation error:", error.message);
    return false;
  }
}

// فحص جميع الأغلفة قبل إرسال الألعاب
async function filterGameCovers(games) {
  let index = 0;

  const workers = Array.from(
    { length: Math.min(4, games.length) },
    async () => {
      while (index < games.length) {
        const current = index++;

        if (!games[current].cover) continue;

        const safe = await isCoverSafe(games[current].cover);

        games[current].coverBlocked = !safe;

        if (!safe) {
          games[current].cover = null;
        }
      }
    }
  );

  await Promise.all(workers);

  return games;
}

// الحصول على رمز Twitch
async function getAccessToken() {
  if (accessToken && Date.now() < tokenExpiresAt) {
    return accessToken;
  }

  const clientId = process.env.TWITCH_CLIENT_ID;
  const clientSecret = process.env.TWITCH_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    throw new Error("Twitch credentials are missing");
  }

  const params = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: "client_credentials"
  });

  const response = await fetch(
    "https://id.twitch.tv/oauth2/token",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: params
    }
  );

  if (!response.ok) {
    throw new Error("Twitch authentication failed");
  }

  const data = await response.json();

  accessToken = data.access_token;
  tokenExpiresAt = Date.now() + (data.expires_in - 60) * 1000;

  return accessToken;
}

// تنسيق بيانات الألعاب
function formatGames(games) {
  return games.map(game => ({
    id: game.id,
    name: game.name || "غير معروف",
    summary: game.summary || "",

    releaseDate: game.first_release_date
      ? new Date(game.first_release_date * 1000)
          .toISOString().slice(0, 10)
      : null,

    playerRating: game.rating ?? null,
    playerRatingCount: game.rating_count ?? 0,

    criticRating: game.aggregated_rating ?? null,
    criticRatingCount: game.aggregated_rating_count ?? 0,

    cover: game.cover?.url
      ? "https:" + game.cover.url.replace(
          "t_thumb",
          "t_cover_big"
        )
      : null,

    coverBlocked: false,

    platforms: (game.platforms || []).map(p => p.name),

    websites: (game.websites || []).map(w => ({
      url: w.url,
      type: w.type
    }))
  }));
}

// جلب الألعاب من IGDB وفحص صورها
async function getGames(query) {
  const token = await getAccessToken();

  const response = await fetch(
    "https://api.igdb.com/v4/games",
    {
      method: "POST",
      headers: {
        "Client-ID": process.env.TWITCH_CLIENT_ID,
        "Authorization": `Bearer ${token}`,
        "Content-Type": "text/plain"
      },
      body: query
    }
  );

  if (!response.ok) {
    throw new Error("IGDB request failed");
  }

  const rawGames = await response.json();
  const games = formatGames(rawGames);

  return await filterGameCovers(games);
}

// البحث عن الألعاب
app.get("/api/search", async (req, res) => {
  const query = String(req.query.q || "").trim();

  if (!query) {
    return res.status(400).json({
      success: false,
      message: "اكتب اسم اللعبة أولاً"
    });
  }

  try {
    const safeQuery = query
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"');

    const games = await getGames(`
      search "${safeQuery}";
      fields
        name, summary, first_release_date,
        rating, rating_count,
        aggregated_rating, aggregated_rating_count,
        cover.url, platforms.name,
        websites.url, websites.type;
      limit 20;
    `);

    res.json({
      success: true,
      source: "IGDB",
      count: games.length,
      data: games
    });

  } catch (error) {
    console.error("Search error:", error.message);

    res.status(502).json({
      success: false,
      message: "تعذر جلب الألعاب."
    });
  }
});

// اكتشاف الألعاب الأعلى تقييمًا
app.get("/api/discover", async (req, res) => {
  try {
    const offset = Math.max(
      0,
      Math.min(1000, parseInt(req.query.offset, 10) || 0)
    );

    const games = await getGames(`
      fields
        name, summary, first_release_date,
        rating, rating_count,
        aggregated_rating, aggregated_rating_count,
        cover.url, platforms.name,
        websites.url, websites.type;
      where cover != null & rating != null;
      sort rating desc;
      limit 20;
      offset ${offset};
    `);

    res.json({
      success: true,
      source: "IGDB",
      count: games.length,
      offset,
      data: games
    });

  } catch (error) {
    console.error("Discover error:", error.message);

    res.status(502).json({
      success: false,
      message: "تعذر اكتشاف الألعاب حاليًا."
    });
  }
});

// اختبار حالة الموقع ومفتاح الفحص
app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    project: "GameScope",
    server: "running",
    imageModeration: OPENAI_API_KEY
      ? "enabled"
      : "disabled"
  });
});

// الصفحة الرئيسية
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

// Sitemap
app.get("/sitemap.xml", (req, res) => {
  res.type("application/xml").send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://gameprice-global-2026.onrender.com/</loc>
  </url>
</urlset>`);
});

// Google verification
app.get("/google9808e04e92dfe4e5.html", (req, res) => {
  res.type("text").send(
    "google-site-verification: google9808e04e92dfe4e5.html"
  );
});

// تشغيل الموقع
app.listen(PORT, "0.0.0.0", () => {
  console.log(`GameScope running on port ${PORT}`);
});
