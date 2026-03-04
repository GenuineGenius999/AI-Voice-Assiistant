const express = require("express");
const cors = require("cors");
const multer = require("multer");
const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");
const OpenAI = require("openai");

dotenv.config();

const app = express();
const port = process.env.PORT || 4000;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, "uploads/");
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || ".webm";
    const base = `audio-${Date.now()}-${Math.random()
      .toString(16)
      .slice(2)}`;
    cb(null, `${base}${ext}`);
  },
});

const upload = multer({ storage });

if (!process.env.OPENAI_API_KEY) {
  console.warn("WARNING: OPENAI_API_KEY is not set. Set it in a .env file.");
}

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY,
});

async function transcribeAudio(filePath) {
  try {
    const audioStream = fs.createReadStream(filePath);
    const transcription = await openai.audio.translations.create({
      file: audioStream,
      model: "whisper-1",
      response_format: "json",
    });
    if (!transcription || typeof transcription.text !== "string") {
      throw new Error("Transcription response missing text.");
    }
    return transcription.text.trim();
  } catch (err) {
    console.error("Transcription error:", err);
    throw new Error("Failed to transcribe audio.");
  }
}

async function generateResponse(transcript) {
  if (!transcript || !transcript.trim()) {
    return "I did not catch anything. Please try speaking again.";
  }

  try {
    const completion = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      messages: [
        {
          role: "system",
          content:
            "You are an AI voice meeting assistant. Always respond in clear, natural English, even if the user speaks another language. Reply concisely and speak as if you are in a live conversation.",
        },
        {
          role: "user",
          content: transcript,
        },
      ],
    });

    const reply =
      completion.choices[0]?.message?.content?.trim() ||
      "I'm here, but I couldn't generate a helpful response.";

    return reply;
  } catch (err) {
    console.error("Completion error:", err);
    throw new Error("Failed to generate AI response.");
  }
}

app.post("/api/transcribe", upload.single("audio"), async (req, res) => {
  if (!process.env.OPENAI_API_KEY) {
    return res
      .status(500)
      .json({ error: "Server misconfigured: missing OpenAI API key." });
  }

  if (!req.file) {
    return res.status(400).json({ error: "No audio file provided." });
  }

  const filePath = req.file.path;

  try {
    const transcript = await transcribeAudio(filePath);
    res.json({ transcript });
  } catch (err) {
    console.error("Error handling /api/transcribe:", err);
    const message =
      err && typeof err.message === "string"
        ? err.message
        : "Unexpected server error.";
    res.status(500).json({ error: message });
  } finally {
    fs.unlink(filePath, () => {});
  }
});

app.post("/api/respond", async (req, res) => {
  if (!process.env.OPENAI_API_KEY) {
    return res
      .status(500)
      .json({ error: "Server misconfigured: missing OpenAI API key." });
  }

  const text = (req.body && req.body.text) || "";

  try {
    const replyText = await generateResponse(text);
    res.json({ reply: replyText || "" });
  } catch (err) {
    console.error("Error handling /api/respond:", err);
    const message =
      err && typeof err.message === "string"
        ? err.message
        : "Unexpected server error.";
    res.status(500).json({ error: message });
  }
});

app.post("/api/voice", upload.single("audio"), async (req, res) => {
  if (!process.env.OPENAI_API_KEY) {
    return res
      .status(500)
      .json({ error: "Server misconfigured: missing OpenAI API key." });
  }

  if (!req.file) {
    return res.status(400).json({ error: "No audio file provided." });
  }

  const filePath = req.file.path;

  try {
    const transcript = await transcribeAudio(filePath);
    const replyText = await generateResponse(transcript);

    res.json({
      transcript: transcript || "",
      reply: replyText || "",
    });
  } catch (err) {
    console.error("Error handling /api/voice:", err);
    const message =
      err && typeof err.message === "string"
        ? err.message
        : "Unexpected server error.";
    res.status(500).json({ error: message });
  } finally {
    fs.unlink(filePath, () => {});
  }
});

app.listen(port, () => {
  console.log(`AI-Voice-Caller server listening on http://localhost:${port}`);
});

