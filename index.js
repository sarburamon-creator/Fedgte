require("dotenv").config();

const { Client, GatewayIntentBits } = require("discord.js");
const fs = require("fs");
const axios = require("axios");
const pdfParse = require("pdf-parse");
const OpenAI = require("openai");

// ================= CONFIG =================
const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ]
});

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

const CHAT_MODEL = process.env.OPENAI_MODEL || "gpt-5-mini";
const EMB_MODEL = "text-embedding-3-small";

let chatDeschis = false;

if (!fs.existsSync("./memory")) fs.mkdirSync("./memory");
// =========================================


// ================= UTILS =================
function chunkText(text, size = 900) {
  const chunks = [];
  for (let i = 0; i < text.length; i += size) {
    chunks.push(text.slice(i, i + size));
  }
  return chunks;
}

function cosineSimilarity(a, b) {
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
// =========================================


// ================= PDF + INDEX =================
async function processPDF(url) {
  const res = await axios.get(url, { responseType: "arraybuffer" });
  const data = await pdfParse(res.data);

  fs.writeFileSync("./memory/raw.txt", data.text, "utf8");

  const chunks = chunkText(data.text);
  const index = [];

  for (const chunk of chunks) {
    const emb = await openai.embeddings.create({
      model: EMB_MODEL,
      input: chunk
    });

    index.push({
      text: chunk,
      vector: emb.data[0].embedding
    });
  }

  fs.writeFileSync("./memory/index.json", JSON.stringify(index));
}
// =========================================


// ================= OCR RAPID (VISION) =================
async function extractTextFromImage(imageUrl) {
  const response = await openai.responses.create({
    model: "gpt-4.1-mini",
    input: [
      {
        role: "user",
        content: [
          { type: "input_text", text: "Extrage EXACT textul din imagine. Fara explicatii." },
          { type: "input_image", image_url: imageUrl }
        ]
      }
    ]
  });

  return response.output_text;
}
// =========================================


// ================= VECTOR SEARCH =================
async function getRelevantContext(question) {
  const index = JSON.parse(fs.readFileSync("./memory/index.json"));
  const qEmb = await openai.embeddings.create({
    model: EMB_MODEL,
    input: question
  });

  return index
    .map(c => ({
      text: c.text,
      score: cosineSimilarity(qEmb.data[0].embedding, c.vector)
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map(x => x.text)
    .join("\n");
}
// =========================================


// ================= AI RASPUNS =================
async function answerQuestion(question, context) {
  const prompt = `
REGULAMENT (SINGURA SURSA):
${context}

INTREBARE:
${question}

REGULI:
- NU inventa
- NU presupune
- Daca nu exista raspuns clar: "Raspunsul nu exista in regulament"
- Returneaza A/B/C/D + explicatie foarte scurta
`;

  const res = await openai.responses.create({
    model: CHAT_MODEL,
    input: prompt
  });

  return res.output_text;
}
// =========================================


// ================= DISCORD =================
client.on("messageCreate", async (message) => {
  if (message.author.bot) return;

  // /deschidechat
  if (message.content === "/deschidechat") {
    chatDeschis = true;
    return message.reply("✅ Chat deschis. Trimite poze cu intrebari.");
  }

  // /regulament
  if (message.content === "/regulament") {
    if (!message.attachments.first()) {
      return message.reply("❌ Ataseaza PDF-ul regulamentului.");
    }

    try {
      message.reply("📘 Procesez regulamentul (o singura data)...");
      await processPDF(message.attachments.first().url);
      return message.reply("✅ Regulament indexat si memorat.");
    } catch {
      return message.reply("❌ Eroare la procesarea PDF-ului.");
    }
  }

  // ===== AUTOMAT =====
  if (!chatDeschis) return;
  if (!message.attachments.first()) return;
  if (!fs.existsSync("./memory/index.json")) {
    return message.reply("❌ Nu exista regulament incarcat.");
  }

  try {
    message.reply("⚡ Analizez rapid...");

    const questionText = await extractTextFromImage(
      message.attachments.first().url
    );

    const context = await getRelevantContext(questionText);
    const answer = await answerQuestion(questionText, context);

    message.reply(`📌 **Raspuns:**\n${answer}`);
  } catch {
    message.reply("❌ Eroare la analiza.");
  }
});

client.login(process.env.DISCORD_TOKEN);
