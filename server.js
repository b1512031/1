require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const path = require("path");

const app = express();
const PORT = process.env.PORT || 3000;
const API_KEY = process.env.OPENROUTER_API_KEY;
const MODEL = process.env.OPENROUTER_MODEL || "openrouter/free";

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'", "https://cdn.jsdelivr.net"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:"],
      connectSrc: ["'self'", "https://cdn.jsdelivr.net", "https://storage.googleapis.com"],
      mediaSrc: ["'self'", "blob:"],
      workerSrc: ["'self'", "blob:"]
    }
  }
}));
app.use(express.json({ limit: "20kb" }));
app.use(express.static(path.join(__dirname, "public")));

const limiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: { error: "請求過於頻繁，請稍後再試。" }
});
app.use("/api/", limiter);

function cleanText(value, max) {
  if (typeof value !== "string") return "";
  return value.slice(0, max).trim();
}

app.post("/api/analyze", async (req, res) => {
  if (!API_KEY) {
    return res.status(500).json({ error: "伺服器尚未設定 OpenRouter API Key。" });
  }

  const body = req.body || {};
  const nutrition = body.nutrition || {};
  const protection = body.protection || {};
  const pose = Array.isArray(body.pose) ? body.pose.slice(0, 17) : [];

  const safeData = {
    pose: pose.map(p => ({
      id: Number(p.id),
      name: cleanText(p.name, 30),
      confidence: Math.max(0, Math.min(1, Number(p.confidence) || 0)),
      confidenceLevel: cleanText(p.confidenceLevel, 30)
    })),
    nutrition: {
      food: cleanText(nutrition.food, 1500),
      weightChange: cleanText(nutrition.weightChange, 300),
      skinObservation: cleanText(nutrition.skinObservation, 800)
    },
    protection: {
      observations: cleanText(protection.observations, 1500),
      olderAdultStatement: cleanText(protection.olderAdultStatement, 1200)
    }
  };

  const systemPrompt = `
你是「社工訪視紀錄整理助理」，不是醫師、營養師、鑑定人或老人保護調查員。
請使用繁體中文，根據輸入資料整理：
1. 客觀資料摘要（區分觀察、當事人陳述及未確認資訊）
2. 營養相關待確認問題
3. 老人安全與保護相關待確認問題
4. 建議的後續專業評估或資源連結方向
5. 資料限制與不確定性

重要限制：
- 不得根據皮膚外觀或姿態關鍵點診斷營養不良、脫水、虐待、毆打、跌倒或疾病。
- 不得把瘀青或傷痕直接判定為暴力證據。
- 姿態關鍵點的 visibility 是可見度參考，不是健康或受傷機率。
- 若資料顯示可能有立即危險，提醒使用者優先確保長者安全並依當地正式保護流程求助，不要等待 AI。
- 不要要求補充姓名、地址、身分證字號或其他可識別資訊。
- 對缺少的資料明確寫「目前資料不足，無法判斷」，不要自行推測。
- 只提供支持專業人員核對的摘要，不要做自動風險分級或最終判定。
`;

  try {
    const upstream = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${API_KEY}`,
        "Content-Type": "application/json",
        "X-OpenRouter-Title": "銀齡守護社工訪視輔助"
      },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0.2,
        max_tokens: 900,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: "請整理以下去識別化的示範訪視資料：\n" + JSON.stringify(safeData) }
        ]
      })
    });

    const data = await upstream.json();
    if (!upstream.ok) {
      const message = data?.error?.message || `OpenRouter 回應錯誤（HTTP ${upstream.status}）`;
      return res.status(502).json({ error: message });
    }
    const analysis = data?.choices?.[0]?.message?.content;
    if (!analysis) return res.status(502).json({ error: "模型沒有回傳可讀取的文字。" });

    res.json({ analysis });
  } catch (error) {
    console.error("LLM request failed:", error.message);
    res.status(502).json({ error: "連線至語言模型失敗，請稍後再試。" });
  }
});

app.listen(PORT, () => {
  console.log(`銀齡守護已啟動：http://localhost:${PORT}`);
});
