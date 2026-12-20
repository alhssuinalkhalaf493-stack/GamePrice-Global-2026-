const express = require("express");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

app.get("/api/health", (req, res) => {
  res.json({
    success: true,
    project: "GameScope",
    message: "GameScope server is running"
  });
});

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.get("/api/search", (req, res) => {
  const query = String(req.query.q || "").trim();

  if (!query) {
    return res.status(400).json({
      success: false,
      message: "اكتب اسم اللعبة أولاً"
    });
  }

  res.json({
    success: true,
    query,
    message: "محرك البحث جاهز لربط قاعدة بيانات الألعاب الحقيقية"
  });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`GameScope running on port ${PORT}`);
});
