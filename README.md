## AI Voice Caller

AI-Voice-Caller is a minimal end-to-end prototype of your real-time meeting assistant:

- **Capture**: Records microphone audio from your client.
- **Transcribe**: Sends audio to OpenAI for speech-to-text.
- **Reason**: Uses an OpenAI chat model to generate a response.
- **Speak**: Converts the response back to speech with TTS and plays it to the user.

This version focuses on microphone input (works in any browser + desktop via Electron later). System/meeting audio capture can be layered on top using desktop-specific APIs or virtual audio devices.

### 1. Prerequisites

- Node.js 18+ installed.
- An OpenAI API key with access to:
  - `gpt-4o-mini-transcribe` (or another speech-to-text model)
  - `gpt-4.1-mini` (chat model)
  - `gpt-4o-mini-tts` (or another TTS model)

### 2. Setup

1. Clone this repo (already done in your case).
2. Go to the project directory:

   ```bash
   cd AI-Voice-Assiistant
   ```

3. Install dependencies:

   ```bash
   npm install
   ```

4. Create your `.env` file:

   ```bash
   cp .env.example .env
   ```

5. Edit `.env` and set:

   ```bash
   OPENAI_API_KEY=sk-...
   PORT=4000
   ```

   **Never commit your real API key** or paste it into screenshots/messages.

### 3. Run the app

```bash
npm run dev
```

Then open `http://localhost:4000` in your browser.

### 4. How it works (high level)

- Frontend (`public/index.html` + `public/script.js`):
  - Uses `getUserMedia` + `MediaRecorder` to capture microphone audio.
  - When you stop recording, it sends a WebM blob to `/api/voice`.
  - Displays the latest transcription + AI reply.
  - Plays back the MP3 audio returned by the server.

- Backend (`server.js`):
  - Receives the audio file via `multer`.
  - Calls **OpenAI speech-to-text** to get the transcript.
  - Calls **OpenAI chat** to get a reply.
  - Calls **OpenAI TTS** to synthesize an MP3.
  - Streams the MP3 back and attaches the transcript and reply as headers.

### 5. Next steps / Extensions

- **More real-time**:
  - Instead of one recording, you can send short segments every 1–2 seconds and keep a running conversation context on the server.
- **Desktop & system audio**:
  - Wrap this app in Electron and capture a virtual audio device that mirrors meeting audio.
- **Multi-platform**:
  - Add integrations with specific meeting platforms (Zoom SDK, Teams, Meet) for richer context, timestamps, and UI.

# AI-Voice-Assiistant