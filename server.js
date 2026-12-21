
const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

let accessToken = null;
let tokenExpiresAt = 0;

// الحصول على رمز الدخول من Twitch
async function getAccessToken() {
  if (accessToken && Date.now() < tokenExpiresAt) {
    return accessToken;
  }

  const clientId = process.env.TWITCH_CLIENT_ID;
  const clientSecret = process.env.TWITCH_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    throw new Error("API credentials are missing");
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

// البحث عن الألعاب في IGDB
app.get("/api/search", async (req, res) => {
  const query = String(req.query.q || "").trim();

  if (!query) {
    return res.status(400).json({
      success: false,
      message: "اكتب اسم اللعبة أولاً"
    });
  }

  try {
    const token = await getAccessToken();
    const safeQuery = query
      .replace(/\\/g, "\\\\")
      .replace(/"/g, '\\"');

    const igdbQuery = `
      search "${safeQuery}";
      fields
        name,
        summary,
        first_release_date,
        rating,
        rating_count,
        aggregated_rating,
        aggregated_rating_count,
        cover.url,
        platforms.name,
        websites.url,
        websites.type;
      limit 20;
    `;

    const response = await fetch(
      "https://api.igdb.com/v4/games",
      {
        method: "POST",
        headers: {
          "Client-ID": process.env.TWITCH_CLIENT_ID,
          "Authorization": `Bearer ${token}`,
          "Content-Type": "text/plain"
        },
        body: igdbQuery
      }
    );

    if (!response.ok) {
      throw new Error("IGDB request failed");
    }

    const games = await response.json();

    const results = games.map(game => ({
      id: game.id,
      name: game.name || "غير معروف",
      summary: game.summary || "",
      releaseDate: game.first_release_date
        ? new Date(game.first_release_date * 1000)
            .toISOString()
            .slice(0, 10)
        : null,
      playerRating: game.rating ?? null,
      playerRatingCount: game.rating_count ?? 0,
      criticRating: game.aggregated_rating ?? null,
      criticRatingCount: game.aggregated_rating_count ?? 0,
      cover: game.cover?.url
        ? "https:" + game.cover.url.replace("t_thumb", "t_cover_big")
        : null,
      platforms: (game.platforms || []).map(p => p.name),
      websites: (game.websites || []).map(w => ({
        url: w.url,
        type: w.type
      }))
    }));

    res.json({
      success: true,
      source: "IGDB",
      attribution: "Game data provided by IGDB.com",
      count: results.length,
      data: results
    });

  } catch (error) {
    console.error("Game search error:", error.message);

    res.status(502).json({
      success: false,
      message: "تعذر جلب الألعاب. تحقق من إعدادات API وحاول مجددًا."
    });
  }
});

app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    project: "GameScope",
    server: "running"
  });
});

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`GameScope running on port ${PORT}`);
});

app.get("/google9808e04e92dfe4e5.html", (req, res) => {
  res.type("text").send(
    "google-site-verification: google9808e04e92dfe4e5.html"
  );
});

app.get("/sitemap.xml", (req, res) => {
  res.type("application/xml").send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://gameprice-global-2026.onrender.com/</loc>
  </url>
</urlset>`);
});
