const recordBtn = document.getElementById("recordBtn");
const recordText = document.getElementById("recordText");
const recordIcon = document.getElementById("recordIcon");
const statusEl = document.getElementById("status");
const logEl = document.getElementById("log");
const deviceSelect = document.getElementById("deviceSelect");
const liveTranscriptEl = document.getElementById("liveTranscript");

let mediaRecorder = null;
let chunks = [];
let isProcessing = false;
let audioContext = null;
let analyser = null;
let micSource = null;
let speaking = false;
let silenceStart = null;

const SILENCE_THRESHOLD = 0.01;
const SILENCE_MS_TO_AUTO_STOP = 4000;
const MIN_RECORDING_MS = 800;
const STREAM_INTERVAL_MS = 800;
const RESPONSE_DEBOUNCE_MS = 4000;

let streamIntervalId = null;
let pendingStreamChunks = [];
let isStreamingRequestInFlight = false;
let projectRunning = false;
let isRespondingRequestInFlight = false;
let accumulatedTranscript = "";
let lastSentForResponse = "";
let lastResponseAt = 0;

function setStatus(text) {
  statusEl.textContent = text;
}

function appendLog({ transcript, reply, error }) {
  // Remove initial placeholder on first real log
  if (logEl.children.length === 1) {
    const only = logEl.children[0];
    if (only && only.classList.contains("value")) {
      logEl.innerHTML = "";
    }
  }

  const wrapper = document.createElement("div");
  wrapper.className = "interaction";

  if (error) {
    const errP = document.createElement("p");
    errP.innerHTML = `<span class="label">Error:</span> <span class="value">${error}</span>`;
    wrapper.appendChild(errP);
    logEl.appendChild(wrapper);
    return;
  }

  const userP = document.createElement("p");
  userP.innerHTML = `<span class="label">You:</span> <span class="value">${transcript ||
    "(no transcription)"}</span>`;

  const aiP = document.createElement("p");
  const safeReply = reply || "(no reply)";
  aiP.innerHTML = `<span class="label">AI:</span> <span class="value">${safeReply}</span>`;

  const copyBtn = document.createElement("button");
  copyBtn.type = "button";
  copyBtn.className = "copy-btn";
  copyBtn.textContent = "Copy";
  copyBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(safeReply);
      copyBtn.textContent = "Copied";
      setTimeout(() => {
        copyBtn.textContent = "Copy";
      }, 1200);
    } catch (err) {
      console.error("Clipboard error:", err);
    }
  });

  aiP.appendChild(copyBtn);

  wrapper.appendChild(userP);
  wrapper.appendChild(aiP);
  logEl.appendChild(wrapper);
}

async function ensureMicPermission() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    appendLog({
      error:
        "This browser does not support microphone access. Please use a modern browser like Chrome or Edge.",
    });
    return false;
  }

  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((t) => t.stop());
    return true;
  } catch (err) {
    console.error("Mic permission error:", err);
    appendLog({
      error: "Microphone permission is required to use AI Voice Caller.",
    });
    alert("Please allow microphone access in your browser.");
    return false;
  }
}

async function populateDevices() {
  if (
    !navigator.mediaDevices ||
    !navigator.mediaDevices.enumerateDevices ||
    !deviceSelect
  ) {
    return;
  }

  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const audioInputs = devices.filter(
      (d) => d.kind === "audioinput" && (d.deviceId || d.label)
    );

    deviceSelect.innerHTML = "";
    const defaultOption = document.createElement("option");
    defaultOption.value = "";
    defaultOption.textContent = "Default microphone";
    deviceSelect.appendChild(defaultOption);

    audioInputs.forEach((d) => {
      const option = document.createElement("option");
      option.value = d.deviceId;
      option.textContent = d.label || `Microphone ${audioInputs.length}`;
      deviceSelect.appendChild(option);
    });
  } catch (err) {
    console.warn("Could not enumerate devices:", err);
  }
}

function setupSpeakingDetection(stream) {
  audioContext = new (window.AudioContext || window.webkitAudioContext)();
  analyser = audioContext.createAnalyser();
  analyser.fftSize = 1024;

  micSource = audioContext.createMediaStreamSource(stream);
  micSource.connect(analyser);

  const dataArray = new Uint8Array(analyser.frequencyBinCount);

  const loop = () => {
    if (!analyser) return;

    analyser.getByteTimeDomainData(dataArray);
    let sumSquares = 0;
    for (let i = 0; i < dataArray.length; i += 1) {
      const value = (dataArray[i] - 128) / 128;
      sumSquares += value * value;
    }
    const rms = Math.sqrt(sumSquares / dataArray.length);

    const now = performance.now();
    const isCurrentlySpeaking = rms > SILENCE_THRESHOLD;

    if (isCurrentlySpeaking) {
      speaking = true;
      silenceStart = null;
      if (projectRunning) {
        setStatus("Running. We detect you are speaking.");
      }
    } else {
      if (speaking && !silenceStart) {
        silenceStart = now;
      }
      if (
        speaking &&
        silenceStart &&
        now - silenceStart > SILENCE_MS_TO_AUTO_STOP
      ) {
        speaking = false;
        silenceStart = null;
        if (projectRunning) {
          setStatus("Running. Silence detected, waiting for your voice.");
        }
      } else if (!speaking && projectRunning) {
        setStatus("Running. Waiting for your voice.");
      }
    }

    requestAnimationFrame(loop);
  };

  requestAnimationFrame(loop);
}

function cleanupAudioGraph() {
  try {
    if (micSource) {
      micSource.disconnect();
      micSource = null;
    }
    if (analyser) {
      analyser.disconnect();
      analyser = null;
    }
    if (audioContext) {
      audioContext.close();
      audioContext = null;
    }
  } catch (err) {
    console.warn("Error cleaning audio graph:", err);
  }
}

let recordingStartTime = null;

async function startRecording() {
  if (projectRunning) return;

  const ok = await ensureMicPermission();
  if (!ok) return;

  try {
    projectRunning = true;
    isProcessing = false;
    accumulatedTranscript = "";
    lastSentForResponse = "";
    await populateDevices();

    const selectedDeviceId = deviceSelect ? deviceSelect.value : "";
    const constraints = selectedDeviceId
      ? { audio: { deviceId: { exact: selectedDeviceId } } }
      : { audio: true };

    const stream = await navigator.mediaDevices.getUserMedia(constraints);

    if (!window.MediaRecorder) {
      appendLog({
        error:
          "MediaRecorder is not supported in this browser. Try Chrome or Edge.",
      });
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    mediaRecorder = new MediaRecorder(stream, { mimeType: "audio/webm" });

    chunks = [];
    pendingStreamChunks = [];
    speaking = false;
    silenceStart = null;
    recordingStartTime = performance.now();

    setupSpeakingDetection(stream);

    mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        chunks.push(e.data);
        pendingStreamChunks.push(e.data);
      }
    };

    mediaRecorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      cleanupAudioGraph();

      if (streamIntervalId) {
        clearInterval(streamIntervalId);
        streamIntervalId = null;
      }

      projectRunning = false;
      isProcessing = false;
      pendingStreamChunks = [];

      resetUI();
    };

    mediaRecorder.start(250);
    setStatus("Running. Streaming transcription and AI responses…");
    recordText.textContent = "Stop & respond";
    recordIcon.textContent = "⏹️";

    if (liveTranscriptEl) {
      liveTranscriptEl.textContent = "Listening…";
    }

    streamIntervalId = window.setInterval(() => {
      streamPartialAudio();
    }, STREAM_INTERVAL_MS);
  } catch (err) {
    console.error("Error starting recording:", err);
    appendLog({
      error:
        "Could not start recording. Check microphone permissions and try again.",
    });
    resetUI();
  }
}

function stopRecording(auto = false) {
  if (!mediaRecorder || mediaRecorder.state === "inactive") return;

  try {
    mediaRecorder.stop();
  } catch (err) {
    console.warn("Error stopping recorder:", err);
  }
  if (streamIntervalId) {
    clearInterval(streamIntervalId);
    streamIntervalId = null;
  }
  projectRunning = false;
  isProcessing = false;
  recordBtn.disabled = false;
  recordText.textContent = "Start talking";
  setStatus(
    auto ? "Stopped because of silence. Project is idle." : "Stopped. Project is idle."
  );
}

async function streamPartialAudio() {
  if (
    !projectRunning ||
    !pendingStreamChunks.length ||
    isStreamingRequestInFlight ||
    !mediaRecorder ||
    mediaRecorder.state === "inactive"
  ) {
    return;
  }

  try {
    isStreamingRequestInFlight = true;
    const toSend = pendingStreamChunks;
    pendingStreamChunks = [];

    const blob = new Blob(toSend, { type: "audio/webm" });
    const formData = new FormData();
    formData.append("audio", blob, "partial.webm");

    const response = await fetch("/api/transcribe", {
      method: "POST",
      body: formData,
    });

    if (!response.ok) {
      isStreamingRequestInFlight = false;
      return;
    }

    const json = await response.json();
    const text = json && json.transcript ? String(json.transcript).trim() : "";
    if (text) {
      accumulatedTranscript = accumulatedTranscript
        ? `${accumulatedTranscript} ${text}`
        : text;
      if (liveTranscriptEl) {
        liveTranscriptEl.textContent = accumulatedTranscript;
      }
      const now = Date.now();
      if (
        !isRespondingRequestInFlight &&
        accumulatedTranscript !== lastSentForResponse &&
        now - lastResponseAt > RESPONSE_DEBOUNCE_MS
      ) {
        respondToTranscript(accumulatedTranscript, now);
      }
    }
  } catch (err) {
    console.warn("Streaming transcription error:", err);
  } finally {
    isStreamingRequestInFlight = false;
  }
}

async function respondToTranscript(text, nowTs) {
  if (!text || !projectRunning) return;

  try {
    isRespondingRequestInFlight = true;
    const response = await fetch("/api/respond", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ text }),
    });

    if (!response.ok) {
      let message = "Server error while generating AI response.";
      try {
        const json = await response.json();
        if (json && json.error) {
          message = json.error;
        }
      } catch {
        const errText = await response.text();
        console.error("Server error (respond):", errText);
      }
      appendLog({ error: message });
      return;
    }

    const json = await response.json();
    const reply = json && json.reply ? String(json.reply) : "";
    lastSentForResponse = text;
    lastResponseAt = typeof nowTs === "number" ? nowTs : Date.now();
    appendLog({ transcript: text, reply });
    setStatus("Running. Latest AI response ready.");
  } catch (err) {
    console.error("Error getting AI response:", err);
    appendLog({
      error:
        "Failed to get AI response. Check your network connection and try again.",
    });
  } finally {
    isRespondingRequestInFlight = false;
  }
}

function resetUI() {
  recordBtn.disabled = false;
  recordText.textContent = "Start talking";
  recordIcon.textContent = "🎙️";
  isProcessing = false;
  speaking = false;
  silenceStart = null;
  setStatus("Idle. Microphone not recording.");
  if (liveTranscriptEl) {
    liveTranscriptEl.textContent = "Start talking to see live text here.";
  }
}

recordBtn.addEventListener("click", () => {
  if (isProcessing) {
    return;
  }

  if (!mediaRecorder || mediaRecorder.state === "inactive") {
    startRecording();
  } else {
    stopRecording(false);
  }
});

if (navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
  populateDevices();
}

