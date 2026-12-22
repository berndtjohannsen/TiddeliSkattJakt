(function () {
  "use strict";

  const CONFIG = readConfig();
  let APP_VERSION = "";
  const STORAGE_KEY = "santas-ar-hunt-v1";
  const CLUE_ORDER = ["1", "2", "3", "finale"];
  const SCAN_MS = 180;
  const NFC_DEBOUNCE_MS = 3000;
  const QR_DEBOUNCE_MS = 2500;
  const LIGHT_MS = 1200;
  const DEFAULT_CLUES = {
    "1": "Ho ho ho! You found the first clue. The next card is hiding near something warm and cozy, like a sofa or a favorite blanket.",
    "2": "Wonderful work! Santa's second riddle: look where the family keeps cold treats and midnight snacks.",
    "3": "Almost there, little elf! The third clue is waiting near coats, shoes, or the front door.",
    finale: "You did it! Follow the sparkle to the Christmas tree. Your treasure is waiting nearby."
  };
  const REDIRECT_LINES = [
    "Ho ho! Slow down, little elf. Let's find clue {n} first!",
    "Not yet! Santa still needs you to find clue {n}.",
    "That card is a sneaky one. Hunt for clue {n} next!"
  ];
  const START_LINE = "Ho ho ho! Let the hunt begin!";
  const VOICE_CLIPS = {
    start: "audio/start.mp3",
    "1": "audio/clue-1.mp3",
    "2": "audio/clue-2.mp3",
    "3": "audio/clue-3.mp3",
    finale: "audio/finale.mp3",
    yay: "audio/yay.mp3",
    redirect: "audio/redirect.mp3",
    already: "audio/already.mp3"
  };

  const state = {
    started: false,
    found: [],
    clues: { ...DEFAULT_CLUES },
    stars: {},
    stream: null,
    detector: null,
    qrEngine: "jsQR",
    nfcReady: false,
    scanning: false,
    scanLogged: false,
    videoWaitLogged: false,
    lastUnknownQr: "",
    scanStartedAt: 0,
    scanTimer: 0,
    lightTimer: 0,
    lastQrAt: 0,
    lastQrId: "",
    lastNfcAt: 0,
    wakeLock: null,
    santaVisible: false,
    expectedPop: false,
    anchor: { x: 0, y: 0, scale: 1 },
    pan: { x: 0, y: 0 },
    drag: { active: false, x: 0, y: 0, panX: 0, panY: 0 },
    orient: { active: false, beta0: 0, gamma0: 0 },
    brightness: 1,
    currentClue: null,
    lastSpeech: "",
    speechUnlocked: false,
    speechLang: CONFIG.lang,
    speechVoice: CONFIG.voice,
    intro: START_LINE
  };

  let currentUtterance = null;
  let speakTimer = 0;
  let speechWatch = 0;
  let audioCtx = null;
  let voicePlayer = null;
  let cameraHeldForSpeech = false;
  let cameraResumeTimer = 0;

  const els = {};

  function $(id) {
    return document.getElementById(id);
  }

  function cacheDom() {
    [
      "camera", "scan-canvas", "scan-work-canvas", "light-canvas", "kid-progress", "qr-status", "nfc-status",
      "progress-pill", "btn-admin", "admin-panel", "btn-close-admin", "btn-editor", "btn-print",
      "scan-hint", "scan-reticle", "start-version", "admin-version",
      "admin-speech-lang", "admin-speech-voice", "btn-test-voice", "admin-speech-status", "admin-log",
      "camera-banner", "camera-error-text", "btn-retry-camera", "btn-dismiss-banner",
      "start-screen", "btn-start", "ar-layer", "santa-anchor", "santa-glow", "speech-text",
      "speech-bubble", "speech-hint", "santa-voice",
      "stars", "edge-arrow", "btn-center", "finale", "btn-play-again",
      "editor-modal", "btn-close-editor", "clue-form", "edit-intro", "edit-1",
      "edit-2", "edit-3", "edit-finale", "btn-reset-hunt", "print-modal", "btn-close-print",
      "print-cards", "btn-do-print"
    ].forEach((id) => {
      els[id] = $(id);
    });
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (Array.isArray(saved.found)) state.found = saved.found.filter((id) => CLUE_ORDER.includes(id));
      if (saved.clues && typeof saved.clues === "object") {
        CLUE_ORDER.forEach((id) => {
          if (typeof saved.clues[id] === "string" && saved.clues[id].trim()) {
            state.clues[id] = saved.clues[id].trim();
          }
        });
      }
      if (saved.stars && typeof saved.stars === "object") state.stars = saved.stars;
      if (typeof saved.speechLang === "string" && saved.speechLang.trim()) {
        state.speechLang = saved.speechLang.trim();
      }
      if (typeof saved.speechVoice === "string") state.speechVoice = saved.speechVoice;
      if (typeof saved.intro === "string" && saved.intro.trim()) state.intro = saved.intro.trim();
    } catch (err) {
      console.warn("Could not load hunt state", err);
    }
  }

  function saveState() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      found: state.found,
      clues: state.clues,
      stars: state.stars,
      speechLang: state.speechLang,
      speechVoice: state.speechVoice,
      intro: state.intro
    }));
  }

  function nextNeeded() {
    return CLUE_ORDER.find((id) => !state.found.includes(id)) || null;
  }

  function updateProgress() {
    const label = state.found.length + "/4";
    els["progress-pill"].textContent = "Clues " + label;
    els["kid-progress"].textContent = "⭐ " + label;
  }

  function readConfig() {
    const raw = window.SANTA_HUNT_CONFIG && typeof window.SANTA_HUNT_CONFIG === "object"
      ? window.SANTA_HUNT_CONFIG
      : {};
    const lang = typeof raw.lang === "string" && raw.lang.trim() ? raw.lang.trim() : "en-US";
    const voice = typeof raw.voice === "string" ? raw.voice : (langBaseSafe(lang) === "en" ? "recorded" : "");
    return { lang: lang, voice: voice };
  }

  function langBaseSafe(code) {
    return String(code || "").trim().replace(/_/g, "-").toLowerCase().split("-")[0];
  }

  function normalizeLang(code) {
    return String(code || "").trim().replace(/_/g, "-").toLowerCase();
  }

  function langBase(code) {
    return normalizeLang(code).split("-")[0];
  }

  function usesRecordedEnglish() {
    if (langBase(state.speechLang) !== "en") return false;
    if (isAndroid()) return true;
    return state.speechVoice === "recorded";
  }

  function setVersionLabels() {
    const label = APP_VERSION ? "v" + APP_VERSION : "";
    els["start-version"].textContent = label;
    els["admin-version"].textContent = APP_VERSION ? "Version " + APP_VERSION : "";
    document.documentElement.lang = state.speechLang;
  }

  async function loadVersion() {
    try {
      const response = await fetch("version.txt", { cache: "no-store" });
      if (!response.ok) throw new Error("version.txt missing");
      const text = (await response.text()).trim();
      if (text) APP_VERSION = text;
    } catch (err) {
      console.warn("Could not load version.txt", err);
    }
    setVersionLabels();
  }

  function languageLabel(code) {
    try {
      const names = new Intl.DisplayNames(["en"], { type: "language" });
      const label = names.of(code);
      if (label) return label + " (" + code + ")";
    } catch (err) {
      /* DisplayNames is optional */
    }
    return code;
  }

  function voiceKey(voice) {
    if (!voice) return "";
    return voice.voiceURI || (voice.name + "|" + voice.lang);
  }

  function listVoices() {
    if (!("speechSynthesis" in window)) return [];
    return window.speechSynthesis.getVoices() || [];
  }

  function isAndroid() {
    return /Android/i.test(navigator.userAgent || "");
  }

  function speechLangCode(code) {
    return String(code || state.speechLang || "en-US").trim().replace(/_/g, "-");
  }

  function setSpeechStatus(message, kind) {
    if (!els["admin-speech-status"]) return;
    els["admin-speech-status"].textContent = message;
    els["admin-speech-status"].className = "speech-status" + (kind ? " " + kind : "");
  }

  function logEvent(message, kind) {
    if (!els["admin-log"]) return;
    if (els["admin-log"].children.length === 1 && els["admin-log"].children[0].textContent === "Waiting for events…") {
      els["admin-log"].innerHTML = "";
    }
    const item = document.createElement("li");
    item.textContent = new Date().toLocaleTimeString() + "  " + message;
    if (kind) item.className = kind;
    els["admin-log"].insertBefore(item, els["admin-log"].firstChild);
    while (els["admin-log"].children.length > 40) {
      els["admin-log"].removeChild(els["admin-log"].lastChild);
    }
  }

  function refreshSpeechStatus() {
    if (!("speechSynthesis" in window)) {
      setSpeechStatus("This browser has no text-to-speech.", "error");
      return;
    }
    if (usesRecordedEnglish()) {
      setSpeechStatus("Recorded Santa is ready.", "ok");
      return;
    }
    const voices = listVoices();
    if (!voices.length) {
      setSpeechStatus("Phone voices are not loaded yet. Open Admin again in a moment, then tap Test voice.", "");
      return;
    }
    setSpeechStatus("Using the phone's own speech for " + state.speechLang + ".", "ok");
  }

  function fillSelect(select, options, selected) {
    if (!select) return;
    select.innerHTML = "";
    options.forEach((option) => {
      const el = document.createElement("option");
      el.value = option.value;
      el.textContent = option.label;
      if (option.disabled) el.disabled = true;
      select.appendChild(el);
    });
    const hasSelected = options.some((option) => option.value === selected && !option.disabled);
    select.value = hasSelected ? selected : (options[0] ? options[0].value : "");
  }

  function recordedEnglishLang() {
    return langBase(CONFIG.lang) === "en" ? CONFIG.lang : "en-US";
  }

  function availableLangs(voices) {
    const bases = ["en", "sv"];
    (navigator.languages || [navigator.language || ""]).forEach((code) => {
      const base = langBase(code);
      if (base && bases.indexOf(base) === -1) bases.push(base);
    });
    if (!isAndroid()) {
      (voices || []).forEach((voice) => {
        if (voice && voice.localService === false) return;
        const base = langBase(voice && voice.lang);
        if (base && bases.indexOf(base) === -1) bases.push(base);
      });
    }
    return bases.map((base) => {
      if (base === "en") return recordedEnglishLang();
      if (base === "sv") return "sv-SE";
      const match = (voices || []).find((voice) => langBase(voice && voice.lang) === base);
      return (match && match.lang) || base;
    });
  }

  function ensureAvailableSpeechLang(voices) {
    if (!voices.length) return;
    const langs = availableLangs(voices);
    const exact = langs.find((code) => normalizeLang(code) === normalizeLang(state.speechLang));
    if (exact) {
      state.speechLang = exact;
      return;
    }
    const sameBase = langs.find((code) => langBase(code) === langBase(state.speechLang));
    if (sameBase) {
      state.speechLang = sameBase;
      return;
    }
    const fallback = langs.find((code) => normalizeLang(code) === normalizeLang(CONFIG.lang))
      || langs.find((code) => langBase(code) === "en")
      || langs[0]
      || CONFIG.lang;
    state.speechLang = fallback;
    if (langBase(state.speechLang) === "en") {
      if (state.speechVoice !== "recorded") state.speechVoice = "recorded";
    } else if (state.speechVoice === "recorded") {
      state.speechVoice = "";
    }
    saveState();
  }

  function fillSpeechControls() {
    const voices = listVoices();
    ensureAvailableSpeechLang(voices);
    const langs = voices.length ? availableLangs(voices) : [state.speechLang || CONFIG.lang];
    const langOptions = langs.map((code) => ({ value: code, label: languageLabel(code) }));
    if (!voices.length) {
      langOptions.push({ value: "__loading", label: "Loading phone languages…", disabled: true });
    }
    fillSelect(
      els["admin-speech-lang"],
      langOptions,
      state.speechLang
    );

    const voiceOptions = [];
    if (langBase(state.speechLang) === "en") {
      voiceOptions.push({ value: "recorded", label: "Recorded Santa" });
    }
    voiceOptions.push({ value: "", label: "Automatic phone voice" });
    const matching = isAndroid() ? [] : voices.filter((voice) => voiceMatches(voice, state.speechLang, false));
    matching.forEach((voice) => {
      voiceOptions.push({
        value: voiceKey(voice),
        label: voice.name + " (" + voice.lang + ")"
      });
    });
    if (!isAndroid() && !matching.length) {
      voiceOptions.push({ value: "__none", label: "No matching phone voice installed", disabled: true });
    }
    if (state.speechVoice && state.speechVoice !== "recorded" && !voiceOptions.some((option) => option.value === state.speechVoice)) {
      voiceOptions.push({ value: state.speechVoice, label: "Saved voice" });
    }
    fillSelect(els["admin-speech-voice"], voiceOptions, state.speechVoice);
  }

  function applySpeechSettings() {
    document.documentElement.lang = state.speechLang;
    fillSpeechControls();
    if (usesRecordedEnglish()) preloadVoiceClips();
    saveState();
  }

  function onSpeechLangChange() {
    const nextLang = els["admin-speech-lang"].value || CONFIG.lang;
    const previousVoice = state.speechVoice;
    state.speechLang = nextLang;
    const matching = listVoices().some((voice) => voiceKey(voice) === previousVoice && voiceMatches(voice, nextLang, false));
    if (langBase(nextLang) === "en") {
      state.speechVoice = previousVoice === "recorded" || matching ? previousVoice : "recorded";
    } else {
      state.speechVoice = matching ? previousVoice : "";
    }
    applySpeechSettings();
  }

  function onSpeechVoiceChange() {
    state.speechVoice = els["admin-speech-voice"].value;
    applySpeechSettings();
  }

  function testSpeechVoice() {
    unlockAudio();
    if (usesRecordedEnglish()) {
      setSpeechStatus("Playing the recorded Santa clip.", "ok");
      playClip(VOICE_CLIPS.start);
      return;
    }
    setSpeechStatus("Trying phone speech…", "");
    speakNow("Ho ho ho! This is Santa's voice.");
  }

  function openAdmin() {
    fillSpeechControls();
    refreshSpeechStatus();
    els["admin-panel"].hidden = false;
  }

  function closeAdmin() {
    els["admin-panel"].hidden = true;
  }

  function setQrStatus(label) {
    els["qr-status"].textContent = "QR: " + label;
  }

  function setNfcStatus(label) {
    els["nfc-status"].textContent = "NFC: " + label;
  }

  function showBanner(message) {
    els["camera-error-text"].textContent = message;
    els["camera-banner"].hidden = false;
  }

  function hideBanner() {
    els["camera-banner"].hidden = true;
  }

  function voiceMatches(voice, wanted, exact) {
    const voiceLang = normalizeLang(voice && voice.lang);
    const want = normalizeLang(wanted);
    if (!voiceLang || !want) return false;
    if (exact) return voiceLang === want;
    return voiceLang === want || langBase(voiceLang) === langBase(want);
  }

  function pickVoice() {
    if (!("speechSynthesis" in window)) return null;
    let voices = window.speechSynthesis.getVoices() || [];
    if (isAndroid()) {
      const local = voices.filter((voice) => voice.localService);
      if (local.length) voices = local;
    }
    if (state.speechVoice && state.speechVoice !== "recorded") {
      const chosen = voices.find((voice) => voiceKey(voice) === state.speechVoice);
      if (chosen) return chosen;
    }
    const wanted = state.speechLang;
    return voices.find((voice) => voiceMatches(voice, wanted, true) && /google/i.test(voice.name))
      || voices.find((voice) => voiceMatches(voice, wanted, true))
      || voices.find((voice) => voiceMatches(voice, wanted, false) && /google/i.test(voice.name))
      || voices.find((voice) => voiceMatches(voice, wanted, false))
      || voices[0]
      || null;
  }

  function getVoicePlayer() {
    if (voicePlayer) return voicePlayer;
    voicePlayer = els["santa-voice"] || new Audio();
    voicePlayer.preload = "auto";
    voicePlayer.playsInline = true;
    voicePlayer.setAttribute("playsinline", "");
    voicePlayer.setAttribute("webkit-playsinline", "");
    voicePlayer.volume = 1;
    voicePlayer.addEventListener("playing", () => {
      state.speechUnlocked = true;
      if (els["speech-hint"]) els["speech-hint"].hidden = true;
      setSpeechStatus("Recorded clip playing.", "ok");
      logEvent("Recorded clip playing.", "ok");
    });
    voicePlayer.addEventListener("ended", () => {
      logEvent("Recorded clip finished.");
      releaseCameraAfterSpeech();
    });
    voicePlayer.addEventListener("error", () => {
      if (els["speech-hint"]) els["speech-hint"].hidden = false;
      setSpeechStatus("Recorded clip failed to play. Check media volume and reload the page.", "error");
      logEvent("Recorded clip failed to play. Check media volume and reload the page.", "error");
      releaseCameraAfterSpeech();
    });
    return voicePlayer;
  }

  function preloadVoiceClips() {
    if (!usesRecordedEnglish()) return;
    Object.keys(VOICE_CLIPS).forEach((key) => {
      const clip = new Audio();
      clip.preload = "auto";
      clip.src = VOICE_CLIPS[key];
    });
  }

  function knownClip(text) {
    if (!text) return "";
    if (text === START_LINE) return VOICE_CLIPS.start;
    if (text === "Yay!") return VOICE_CLIPS.yay;
    if (text === DEFAULT_CLUES["1"]) return VOICE_CLIPS["1"];
    if (text === DEFAULT_CLUES["2"]) return VOICE_CLIPS["2"];
    if (text === DEFAULT_CLUES["3"]) return VOICE_CLIPS["3"];
    if (text === DEFAULT_CLUES.finale) return VOICE_CLIPS.finale;
    if (text.indexOf("You already found that one!") === 0) return VOICE_CLIPS.already;
    if (
      text.indexOf("Ho ho! Slow down") === 0 ||
      text.indexOf("Not yet!") === 0 ||
      text.indexOf("That card is a sneaky") === 0
    ) {
      return VOICE_CLIPS.redirect;
    }
    return "";
  }

  function playRecordedFallback(text) {
    const clip = knownClip(text);
    if (!clip) return false;
    logEvent("Phone speech failed. Playing the recorded Santa clip instead.", "error");
    playClip(clip);
    return true;
  }

  function clipForText(text) {
    if (!text || !usesRecordedEnglish()) return "";
    return knownClip(text);
  }

  function stopVoice() {
    window.clearTimeout(speakTimer);
    const player = voicePlayer || els["santa-voice"];
    if (player) {
      try {
        player.pause();
      } catch (err) {
        /* pause is best-effort */
      }
    }
    if ("speechSynthesis" in window) {
      try {
        const synth = window.speechSynthesis;
        if (synth.speaking || synth.pending) synth.cancel();
      } catch (err) {
        /* cancel is best-effort on Android */
      }
    }
  }

  function holdCameraForSpeech() {
    if (!isAndroid() || cameraHeldForSpeech) return;
    cameraHeldForSpeech = true;
    if (state.stream || state.scanning) {
      state.scanning = false;
      window.clearTimeout(state.scanTimer);
      stopCamera();
      logEvent("Camera paused so phone speech can play.");
    }
    window.clearTimeout(cameraResumeTimer);
    cameraResumeTimer = window.setTimeout(() => {
      logEvent("Speech wait timed out. Starting the camera again.", "error");
      releaseCameraAfterSpeech();
    }, 12000);
  }

  async function releaseCameraAfterSpeech() {
    window.clearTimeout(cameraResumeTimer);
    if (!cameraHeldForSpeech) return;
    cameraHeldForSpeech = false;
    if (!state.started) return;
    const ok = await startCamera();
    if (ok) {
      beginScanning();
    }
  }

  function playClip(src) {
    if (!src) return false;
    holdCameraForSpeech();
    stopVoice();
    const player = getVoicePlayer();
    const absolute = new URL(src, window.location.href).href;
    if (player.src === absolute) {
      try {
        player.currentTime = 0;
      } catch (err) {
        /* currentTime can fail before metadata is ready */
      }
    } else {
      player.src = src;
    }
    const playPromise = player.play();
    if (playPromise && typeof playPromise.then === "function") {
      playPromise.catch((err) => {
        if (els["speech-hint"]) els["speech-hint"].hidden = false;
        setSpeechStatus("Recorded clip was blocked: " + (err && err.message ? err.message : "play failed") + ". Tap again and turn media volume up.", "error");
        logEvent("Recorded clip was blocked: " + (err && err.message ? err.message : "play failed") + ". Tap again and turn media volume up.", "error");
        releaseCameraAfterSpeech();
      });
    }
    return true;
  }

  function speakNow(text, options) {
    if (!text) return;
    if (!("speechSynthesis" in window)) {
      logEvent("This browser has no text-to-speech.", "error");
      return;
    }
    holdCameraForSpeech();
    const allowVoice = !options || options.allowVoice !== false;
    const synth = window.speechSynthesis;
    try {
      if (synth.paused) synth.resume();
    } catch (err) {
      /* resume is best-effort on Android */
    }
    const utter = new SpeechSynthesisUtterance(text);
    utter.rate = 0.95;
    utter.pitch = 1.05;
    utter.volume = 1;
    const voice = allowVoice && !isAndroid() ? pickVoice() : null;
    utter.lang = speechLangCode(isAndroid() ? state.speechLang : ((voice && voice.lang) || state.speechLang));
    if (voice) utter.voice = voice;
    let started = false;
    utter.onstart = () => {
      started = true;
      window.clearTimeout(speechWatch);
      state.speechUnlocked = true;
      if (els["speech-hint"]) els["speech-hint"].hidden = true;
      setSpeechStatus("Phone speech started with " + (voice ? voice.name : utter.lang) + ".", "ok");
      logEvent("Phone speech started with " + (voice ? voice.name : utter.lang) + ".", "ok");
    };
    utter.onend = () => {
      window.clearTimeout(speechWatch);
      setSpeechStatus("Phone speech finished.", "ok");
      logEvent("Phone speech finished.");
      releaseCameraAfterSpeech();
    };
    utter.onerror = (event) => {
      const code = event && event.error ? event.error : "unknown";
      if (code === "interrupted" || code === "canceled") {
        logEvent("Phone speech was canceled.");
        return;
      }
      window.clearTimeout(speechWatch);
      if (els["speech-hint"]) els["speech-hint"].hidden = false;
      setSpeechStatus("Phone speech failed: " + code + ". Check Text-to-speech settings and media volume.", "error");
      logEvent("Phone speech failed: " + code + ". Check Text-to-speech settings and media volume.", "error");
      if (playRecordedFallback(text)) return;
      releaseCameraAfterSpeech();
    };
    currentUtterance = utter;
    window.clearTimeout(speechWatch);
    logEvent("Trying phone speech" + (voice ? " with " + voice.name : " with language " + utter.lang) + ".");
    synth.speak(utter);
    speechWatch = window.setTimeout(() => {
      if (started) return;
      setSpeechStatus("Phone speech did not start. speaking=" + synth.speaking + ", pending=" + synth.pending + ", paused=" + synth.paused + ".", "error");
      logEvent("Phone speech did not start. speaking=" + synth.speaking + ", pending=" + synth.pending + ", paused=" + synth.paused + ".", "error");
      if (allowVoice && voice) {
        logEvent("Trying again with the language only.");
        speakNow(text, { allowVoice: false });
        return;
      }
      if (els["speech-hint"]) els["speech-hint"].hidden = false;
      logEvent("Phone speech did not start. On the Pixel, open Settings, search Text-to-speech, and turn media volume up.", "error");
      if (playRecordedFallback(text)) return;
      releaseCameraAfterSpeech();
    }, isAndroid() ? 2500 : 1200);
  }

  function speak(text) {
    if (!text) return;
    state.lastSpeech = text;
    const clip = clipForText(text);
    if (clip) {
      playClip(clip);
      return;
    }
    if (usesRecordedEnglish()) {
      logEvent("No recorded clip for this text; using phone speech.");
    }
    if (!("speechSynthesis" in window)) {
      logEvent("This browser has no text-to-speech.", "error");
      return;
    }
    window.clearTimeout(speakTimer);
    const synth = window.speechSynthesis;
    if (synth.speaking || synth.pending) {
      synth.cancel();
      if (isAndroid()) {
        speakNow(text);
      } else {
        speakTimer = window.setTimeout(() => speakNow(text), 120);
      }
      return;
    }
    speakNow(text);
  }

  function unlockAudio() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    try {
      audioCtx = audioCtx || new Ctx();
      if (audioCtx.state === "suspended") audioCtx.resume();
      const buffer = audioCtx.createBuffer(1, 1, 22050);
      const source = audioCtx.createBufferSource();
      source.buffer = buffer;
      source.connect(audioCtx.destination);
      source.start(0);
    } catch (err) {
      console.warn("Audio unlock failed", err);
    }
  }

  function unlockSpeech() {
    unlockAudio();
    getVoicePlayer();
    speak(state.intro);
  }

  function replaySpeech() {
    unlockAudio();
    speak(state.lastSpeech || els["speech-text"].textContent);
  }

  async function requestWakeLock() {
    if (!("wakeLock" in navigator)) return;
    try {
      state.wakeLock = await navigator.wakeLock.request("screen");
      state.wakeLock.addEventListener("release", () => {
        state.wakeLock = null;
      });
    } catch (err) {
      console.warn("Wake lock unavailable", err);
    }
  }

  function isVirtualCamera(label) {
    return /virtual|obs|manycam|snap camera/i.test(label || "");
  }

  function isFrontCamera(label) {
    return /front|user|face|selfie/i.test(label || "");
  }

  function isRearCamera(label) {
    return /back|rear|environment|world/i.test(label || "");
  }

  function openedRearCamera(track, settings, attempt) {
    const facing = (settings && settings.facingMode) || "";
    const label = (track && track.label) || "";
    if (facing === "user" || isFrontCamera(label)) return false;
    if (facing === "environment" || isRearCamera(label)) return true;
    return !!attempt.exactRear;
  }

  function isMobileCamera() {
    return isAndroid() || /iPhone|iPad|iPod/i.test(navigator.userAgent || "");
  }

  async function listVideoDevices() {
    try {
      return (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === "videoinput" && device.deviceId);
    } catch (err) {
      return [];
    }
  }

  async function cameraAttempts() {
    const devices = await listVideoDevices();
    const attempts = [];
    if (isMobileCamera()) {
      attempts.push({
        label: "rear camera",
        requireRear: true,
        exactRear: true,
        constraints: { video: { facingMode: { exact: "environment" } }, audio: false }
      });
      attempts.push({
        label: "rear camera",
        requireRear: true,
        exactRear: false,
        constraints: { video: { facingMode: "environment" }, audio: false }
      });
      const rear = devices.filter((device) => isRearCamera(device.label) && !isVirtualCamera(device.label));
      const unknown = devices.filter((device) => !isRearCamera(device.label) && !isFrontCamera(device.label) && !isVirtualCamera(device.label));
      rear.concat(unknown).forEach((device) => {
        attempts.push({
          label: device.label || "camera",
          requireRear: true,
          constraints: { video: { deviceId: { exact: device.deviceId } }, audio: false }
        });
      });
      devices.filter((device) => isFrontCamera(device.label)).forEach((device) => {
        attempts.push({
          label: device.label || "front camera",
          requireRear: false,
          constraints: { video: { deviceId: { exact: device.deviceId } }, audio: false }
        });
      });
      attempts.push({
        label: "any camera",
        requireRear: false,
        constraints: { video: true, audio: false }
      });
      return attempts;
    }
    const real = devices.filter((device) => !isVirtualCamera(device.label));
    const virtual = devices.filter((device) => isVirtualCamera(device.label));
    real.concat(virtual).forEach((device) => {
      attempts.push({
        label: device.label || "camera",
        requireRear: false,
        constraints: { video: { deviceId: { exact: device.deviceId } }, audio: false }
      });
    });
    attempts.push({
      label: "default camera",
      requireRear: false,
      constraints: { video: true, audio: false }
    });
    return attempts;
  }

  async function attachCameraStream(stream) {
    const video = els.camera;
    video.setAttribute("playsinline", "");
    video.setAttribute("muted", "");
    video.setAttribute("autoplay", "");
    video.playsInline = true;
    video.muted = true;
    video.autoplay = true;
    video.srcObject = stream;
    await video.play();
  }

  async function startCamera() {
    hideBanner();
    stopCamera();
    let attempts = await cameraAttempts();
    let lastError = null;
    const failures = [];
    let refreshedDevices = false;
    for (let index = 0; index < attempts.length; index++) {
      const attempt = attempts[index];
      try {
        state.stream = await navigator.mediaDevices.getUserMedia(attempt.constraints);
        await attachCameraStream(state.stream);
        const track = state.stream.getVideoTracks()[0];
        const settings = track && track.getSettings ? track.getSettings() : {};
        const facing = settings.facingMode || "";
        const label = (track && track.label) || attempt.label;
        if (attempt.requireRear && !openedRearCamera(track, settings, attempt)) {
          failures.push(label + ": front camera");
          stopCamera();
        } else {
          const size = settings.width && settings.height ? " " + settings.width + "x" + settings.height : "";
          logEvent("Camera started: " + label + (facing ? " (" + facing + ")" : "") + size + ".", "ok");
          if (state.stream.getAudioTracks().length) {
            logEvent("Camera opened a microphone track. That can mute phone speech.", "error");
          }
          return true;
        }
      } catch (err) {
        lastError = err;
        failures.push(attempt.label + ": " + (err && err.name ? err.name : "Error"));
        stopCamera();
      }
      if (isMobileCamera() && !refreshedDevices) {
        refreshedDevices = true;
        attempts = await cameraAttempts();
        index = -1;
      }
    }
    const name = lastError && lastError.name ? lastError.name : "Error";
    const busy = name === "NotReadableError";
    const message = busy
      ? "Camera is in use by another app. Close it, then tap Retry."
      : (lastError && lastError.message ? lastError.message : "Camera access failed");
    showBanner(busy ? message : name + " - " + message);
    logEvent("Camera failed. " + failures.join("; "), "error");
    setQrStatus("Camera failed");
    return false;
  }

  function stopCamera() {
    if (state.stream) {
      state.stream.getTracks().forEach((track) => track.stop());
      state.stream = null;
    }
    els.camera.srcObject = null;
  }

  async function setupDetector() {
    state.detector = null;
    if ("BarcodeDetector" in window) {
      try {
        const formats = typeof BarcodeDetector.getSupportedFormats === "function"
          ? await BarcodeDetector.getSupportedFormats()
          : ["qr_code"];
        if (!formats.length || formats.includes("qr_code")) {
          state.detector = new BarcodeDetector({ formats: ["qr_code"] });
        }
      } catch (err) {
        state.detector = null;
      }
    }
    const jsReady = typeof jsQR === "function";
    if (state.detector && jsReady) {
      state.qrEngine = "Native+jsQR";
      setQrStatus("Native+jsQR");
    } else if (state.detector) {
      state.qrEngine = "Native";
      setQrStatus("Native");
    } else {
      state.qrEngine = "jsQR";
      setQrStatus(jsReady ? "jsQR" : "Unavailable");
    }
    logEvent("QR engine: " + state.qrEngine + (jsReady || state.detector ? "" : " (jsQR library missing)"));
  }

  function videoReady() {
    const video = els.camera;
    return video.readyState >= 2 && video.videoWidth > 0;
  }

  function mapVideoPoint(vx, vy) {
    const video = els.camera;
    const rect = video.getBoundingClientRect();
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const scale = Math.max(rect.width / vw, rect.height / vh);
    const dispW = vw * scale;
    const dispH = vh * scale;
    const offX = (rect.width - dispW) / 2;
    const offY = (rect.height - dispH) / 2;
    return {
      x: rect.left + offX + vx * scale,
      y: rect.top + offY + vy * scale,
      scale: scale
    };
  }

  function boxFromNative(code) {
    const box = code.boundingBox;
    const corners = code.cornerPoints || [];
    let cx;
    let cy;
    let size;
    if (corners.length >= 4) {
      cx = corners.reduce((sum, p) => sum + p.x, 0) / corners.length;
      cy = corners.reduce((sum, p) => sum + p.y, 0) / corners.length;
      const w = Math.hypot(corners[1].x - corners[0].x, corners[1].y - corners[0].y);
      const h = Math.hypot(corners[3].x - corners[0].x, corners[3].y - corners[0].y);
      size = Math.max(w, h);
    } else if (box) {
      cx = box.x + box.width / 2;
      cy = box.y + box.height / 2;
      size = Math.max(box.width, box.height);
    } else {
      return null;
    }
    const mapped = mapVideoPoint(cx, cy);
    return { x: mapped.x, y: mapped.y, size: size * mapped.scale };
  }

  function boxFromJsQr(code) {
    const loc = code.location;
    const cx = (loc.topLeftCorner.x + loc.topRightCorner.x + loc.bottomLeftCorner.x + loc.bottomRightCorner.x) / 4;
    const cy = (loc.topLeftCorner.y + loc.topRightCorner.y + loc.bottomLeftCorner.y + loc.bottomRightCorner.y) / 4;
    const w = Math.hypot(loc.topRightCorner.x - loc.topLeftCorner.x, loc.topRightCorner.y - loc.topLeftCorner.y);
    const h = Math.hypot(loc.bottomLeftCorner.x - loc.topLeftCorner.x, loc.bottomLeftCorner.y - loc.topLeftCorner.y);
    const mapped = mapVideoPoint(cx, cy);
    return { x: mapped.x, y: mapped.y, size: Math.max(w, h) * mapped.scale };
  }

  function parseClueId(raw) {
    if (raw == null) return null;
    const text = String(raw).replace(/^\uFEFF/, "").trim();
    if (!text) return null;
    const direct = normalizeClue(text);
    if (direct) return direct;
    const labeled = text.match(/^(?:clue|kort|card)\s*[#:]?\s*(1|2|3|finale)$/i);
    if (labeled) return normalizeClue(labeled[1]);
    try {
      const url = new URL(text, window.location.href);
      const fromQuery = normalizeClue(url.searchParams.get("clue"));
      if (fromQuery) return fromQuery;
      const hash = url.hash.replace(/^#/, "");
      const hashQuery = new URLSearchParams(hash.includes("=") ? hash : "");
      const fromHash = normalizeClue(hashQuery.get("clue") || hash);
      if (fromHash) return fromHash;
    } catch (err) {
      /* plain text that is not a clue id */
    }
    const match = text.match(/(?:[?&#]|^)clue=([^&#\s]+)/i);
    if (match) return normalizeClue(decodeURIComponent(match[1]));
    return null;
  }

  function normalizeClue(value) {
    if (value == null) return null;
    const id = String(value).trim().toLowerCase();
    return CLUE_ORDER.includes(id) ? id : null;
  }

  function grabVideoFrame() {
    if (!videoReady()) return null;
    const video = els.camera;
    const canvas = els["scan-canvas"];
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return { canvas: canvas, ctx: ctx, width: canvas.width, height: canvas.height };
  }

  function scaleJsQrBox(code, scale, offsetX, offsetY) {
    const loc = code.location;
    const map = (point) => ({
      x: offsetX + point.x / scale,
      y: offsetY + point.y / scale
    });
    return {
      data: code.data,
      location: {
        topLeftCorner: map(loc.topLeftCorner),
        topRightCorner: map(loc.topRightCorner),
        bottomLeftCorner: map(loc.bottomLeftCorner),
        bottomRightCorner: map(loc.bottomRightCorner)
      }
    };
  }

  function scanRegionWithJsQr(frame, sx, sy, sw, sh, maxSide) {
    if (typeof jsQR !== "function") return null;
    const work = els["scan-work-canvas"];
    const ctx = work.getContext("2d", { willReadFrequently: true });
    maxSide = maxSide || 640;
    const scale = Math.min(1, maxSide / Math.max(sw, sh));
    const dw = Math.max(1, Math.round(sw * scale));
    const dh = Math.max(1, Math.round(sh * scale));
    if (work.width !== dw || work.height !== dh) {
      work.width = dw;
      work.height = dh;
    }
    ctx.drawImage(frame.canvas, sx, sy, sw, sh, 0, 0, dw, dh);
    const image = ctx.getImageData(0, 0, dw, dh);
    const result = jsQR(image.data, image.width, image.height, { inversionAttempts: "attemptBoth" });
    if (!result) return null;
    return scaleJsQrBox(result, scale, sx, sy);
  }

  function detectWithJsQr(frame) {
    const crops = [
      { w: 0.62, h: 0.62, max: 960 },
      { w: 1, h: 1, max: 640 },
      { w: 0.38, h: 0.38, max: 960 }
    ];
    for (const crop of crops) {
      const sw = Math.max(1, Math.round(frame.width * crop.w));
      const sh = Math.max(1, Math.round(frame.height * crop.h));
      const sx = Math.round((frame.width - sw) / 2);
      const sy = Math.round((frame.height - sh) / 2);
      const hit = scanRegionWithJsQr(frame, sx, sy, sw, sh, crop.max);
      if (hit) return hit;
    }
    return null;
  }

  async function detectQr() {
    const frame = grabVideoFrame();
    if (!frame) return null;
    if (state.detector) {
      try {
        let codes = [];
        try {
          codes = await Promise.race([
            state.detector.detect(els.camera),
            new Promise((_, reject) => {
              window.setTimeout(() => reject(new Error("BarcodeDetector timed out")), 700);
            })
          ]);
        } catch (videoErr) {
          codes = await Promise.race([
            state.detector.detect(frame.canvas),
            new Promise((_, reject) => {
              window.setTimeout(() => reject(new Error("BarcodeDetector timed out")), 700);
            })
          ]);
        }
        if (codes && codes.length) {
          const code = codes[0];
          return { text: code.rawValue || "", box: boxFromNative(code) };
        }
      } catch (err) {
        state.detector = null;
        state.qrEngine = "jsQR";
        setQrStatus(typeof jsQR === "function" ? "jsQR" : "Unavailable");
        logEvent("Native QR reader failed; using jsQR. " + (err && err.message ? err.message : ""), "error");
      }
    }
    const result = detectWithJsQr(frame);
    if (!result) return null;
    return { text: result.data || "", box: boxFromJsQr(result) };
  }

  function beginScanning() {
    state.scanning = true;
    state.scanLogged = false;
    state.videoWaitLogged = false;
    state.scanStartedAt = Date.now();
    scanLoop();
    startLightLoop();
  }

  async function scanLoop() {
    if (!state.scanning) return;
    if (!state.scanLogged) {
      state.scanLogged = true;
      logEvent("QR scanning started with " + state.qrEngine + ".");
    }
    if (!videoReady() && !state.videoWaitLogged && Date.now() - state.scanStartedAt > 2500) {
      state.videoWaitLogged = true;
      logEvent("Camera picture is not ready yet. QR scan is waiting for video frames.", "error");
    }
    try {
      const hit = await detectQr();
      if (hit) {
        const clueId = parseClueId(hit.text);
        if (clueId) {
          const now = Date.now();
          if (!(clueId === state.lastQrId && now - state.lastQrAt < QR_DEBOUNCE_MS)) {
            state.lastQrAt = now;
            state.lastQrId = clueId;
            logEvent("QR read clue " + clueId + ".", "ok");
            handleClue(clueId, hit.box, "qr");
          }
        } else if (hit.text) {
          els["scan-hint"].hidden = false;
          els["scan-hint"].textContent = "QR read, but it is not a hunt clue.";
          if (hit.text !== state.lastUnknownQr) {
            state.lastUnknownQr = hit.text;
            logEvent("QR read, but it is not a hunt clue: " + hit.text, "error");
          }
        }
      }
    } catch (err) {
      console.warn("Scan loop error", err);
      logEvent("QR scan error: " + (err && err.message ? err.message : "unknown"), "error");
    }
    state.scanTimer = window.setTimeout(scanLoop, SCAN_MS);
  }

  function decodeNdefRecord(record) {
    if (!record || !record.data) return "";
    const view = record.data;
    const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    if (record.recordType === "text") {
      const langLen = bytes[0] & 0x3f;
      const encoding = (bytes[0] & 0x80) ? "utf-16" : (record.encoding || "utf-8");
      return new TextDecoder(encoding).decode(bytes.subarray(1 + langLen));
    }
    try {
      return new TextDecoder(record.encoding || "utf-8").decode(bytes);
    } catch (err) {
      return "";
    }
  }

  async function startNfc() {
    if (!("NDEFReader" in window)) {
      state.nfcReady = false;
      setNfcStatus("Unsupported");
      return;
    }
    try {
      const ndef = new NDEFReader();
      await ndef.scan();
      ndef.addEventListener("reading", (event) => {
        const now = Date.now();
        if (now - state.lastNfcAt < NFC_DEBOUNCE_MS) return;
        const records = (event.message && event.message.records) || [];
        for (const record of records) {
          const payload = decodeNdefRecord(record) || event.serialNumber || "";
          const clueId = parseClueId(payload);
          if (clueId) {
            state.lastNfcAt = now;
            handleClue(clueId, defaultAnchor(), "nfc");
            break;
          }
        }
      });
      ndef.addEventListener("readingerror", () => {
        setNfcStatus("Ready");
      });
      state.nfcReady = true;
      setNfcStatus("Ready");
    } catch (err) {
      state.nfcReady = false;
      setNfcStatus("Unsupported");
    }
  }

  function defaultAnchor() {
    return {
      x: window.innerWidth / 2,
      y: window.innerHeight * 0.52,
      size: Math.min(window.innerWidth, window.innerHeight) * 0.28
    };
  }

  function scaleFromBox(box) {
    const size = box && box.size ? box.size : 180;
    return Math.max(0.55, Math.min(1.65, size / 170));
  }

  function handleClue(clueId, box, source) {
    if (!state.started) return;
    const needed = nextNeeded();
    const already = state.found.includes(clueId);
    const inOrder = clueId === needed;
    const preview = source === "simulate";

    if (!inOrder && !preview) {
      const line = already
        ? "You already found that one! Next up is clue " + (needed || "the treasure") + "."
        : REDIRECT_LINES[Math.floor(Math.random() * REDIRECT_LINES.length)].replace("{n}", needed === "finale" ? "the finale" : needed);
      showSanta(box || defaultAnchor(), line, clueId, false);
      return;
    }

    if (!preview && !state.found.includes(clueId)) {
      state.found.push(clueId);
      saveState();
      updateProgress();
    } else if (preview && inOrder && !state.found.includes(clueId)) {
      state.found.push(clueId);
      saveState();
      updateProgress();
    }
    showSanta(box || defaultAnchor(), state.clues[clueId], clueId, true);
    if (clueId === "finale" && state.found.includes("finale")) {
      window.setTimeout(() => {
        els.finale.hidden = false;
      }, 4200);
    }
    if (source === "nfc") {
      els["scan-hint"].textContent = "Tag found! Look around — Santa is in the room with you.";
    }
  }

  function showSanta(box, text, clueId, withStars) {
    state.currentClue = clueId;
    state.anchor = {
      x: box.x,
      y: box.y,
      scale: scaleFromBox(box)
    };
    state.pan = { x: 0, y: 0 };
    state.orient.active = false;
    els["ar-layer"].hidden = false;
    els["santa-anchor"].classList.remove("pop");
    void els["santa-anchor"].offsetWidth;
    els["santa-anchor"].classList.add("pop");
    els["speech-text"].textContent = text;
    renderStars(clueId, withStars);
    state.santaVisible = true;
    updateSantaPose();
    speak(text);
    els["scan-hint"].hidden = true;
    els["scan-reticle"].hidden = true;
  }

  function renderStars(clueId, withStars) {
    els.stars.innerHTML = "";
    if (!withStars) return;
    const collected = state.stars[clueId] || [false, false, false];
    const spots = [
      { left: "-18px", top: "118px" },
      { left: "188px", top: "118px" },
      { left: "86px", top: "248px" }
    ];
    spots.forEach((spot, index) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "star" + (collected[index] ? " got" : "");
      btn.style.left = spot.left;
      btn.style.top = spot.top;
      btn.style.animationDelay = (index * 0.2) + "s";
      btn.textContent = "⭐";
      btn.setAttribute("aria-label", "Collect star " + (index + 1));
      btn.addEventListener("click", (event) => {
        event.stopPropagation();
        collected[index] = true;
        state.stars[clueId] = collected;
        saveState();
        btn.classList.add("got");
        speak("Yay!");
      });
      els.stars.appendChild(btn);
    });
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function updateSantaPose() {
    if (!state.santaVisible) return;
    const desiredX = state.anchor.x + state.pan.x;
    const desiredY = state.anchor.y + state.pan.y;
    const marginX = 120;
    const marginY = 130;
    const minX = marginX;
    const maxX = window.innerWidth - marginX;
    const minY = marginY + 36;
    const maxY = window.innerHeight - marginY;
    const x = clamp(desiredX, minX, maxX);
    const y = clamp(desiredY, minY, maxY);
    const pinned = Math.abs(desiredX - x) > 1 || Math.abs(desiredY - y) > 1;
    const anchor = els["santa-anchor"];
    anchor.style.left = x + "px";
    anchor.style.top = y + "px";
    anchor.style.transform = "translate(-50%, -50%) scale(" + state.anchor.scale + ")";
    anchor.style.filter = "brightness(" + state.brightness.toFixed(2) + ") drop-shadow(0 0 18px rgba(245, 196, 81, " + (0.25 + (1.15 - state.brightness) * 0.35).toFixed(2) + "))";

    const arrow = els["edge-arrow"];
    if (pinned) {
      let symbol = "←";
      let ax = x;
      let ay = y;
      if (desiredX < minX) {
        symbol = "←";
        ax = 28;
      } else if (desiredX > maxX) {
        symbol = "→";
        ax = window.innerWidth - 28;
      } else if (desiredY < minY) {
        symbol = "↑";
        ay = 56;
      } else {
        symbol = "↓";
        ay = window.innerHeight - 56;
      }
      arrow.hidden = false;
      arrow.textContent = symbol;
      arrow.style.left = ax + "px";
      arrow.style.top = ay + "px";
      arrow.style.transform = "translate(-50%, -50%)";
      els["btn-center"].hidden = false;
    } else {
      arrow.hidden = true;
      els["btn-center"].hidden = true;
    }
  }

  function onOrientation(event) {
    if (!state.santaVisible) return;
    if (event.beta == null || event.gamma == null) return;
    if (!state.orient.active) {
      state.orient.active = true;
      state.orient.beta0 = event.beta;
      state.orient.gamma0 = event.gamma;
      return;
    }
    const dx = (event.gamma - state.orient.gamma0) * 7;
    const dy = (event.beta - state.orient.beta0) * 7;
    state.pan.x = dx;
    state.pan.y = dy;
    updateSantaPose();
  }

  function pointerDown(event) {
    if (!state.santaVisible) return;
    if (event.target.closest("button, .speech-bubble, .drawer, .modal, .admin-btn")) return;
    state.drag.active = true;
    state.drag.x = event.clientX;
    state.drag.y = event.clientY;
    state.drag.panX = state.pan.x;
    state.drag.panY = state.pan.y;
  }

  function pointerMove(event) {
    if (!state.drag.active) return;
    state.pan.x = state.drag.panX + (event.clientX - state.drag.x);
    state.pan.y = state.drag.panY + (event.clientY - state.drag.y);
    updateSantaPose();
  }

  function pointerUp() {
    state.drag.active = false;
  }

  function sampleLighting() {
    if (!state.started || !videoReady()) return;
    const video = els.camera;
    const canvas = els["light-canvas"];
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const w = 32;
    const h = 24;
    canvas.width = w;
    canvas.height = h;
    ctx.drawImage(video, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) {
      sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    }
    const avg = sum / (data.length / 4) / 255;
    state.brightness = clamp(0.78 + avg * 0.42, 0.78, 1.18);
    if (state.santaVisible) updateSantaPose();
  }

  function startLightLoop() {
    window.clearInterval(state.lightTimer);
    sampleLighting();
    state.lightTimer = window.setInterval(sampleLighting, LIGHT_MS);
  }

  function fillEditor() {
    els["edit-intro"].value = state.intro;
    els["edit-1"].value = state.clues["1"];
    els["edit-2"].value = state.clues["2"];
    els["edit-3"].value = state.clues["3"];
    els["edit-finale"].value = state.clues.finale;
  }

  function clueUrl(id) {
    const url = new URL(window.location.href);
    url.search = "";
    url.hash = "";
    url.searchParams.set("clue", id);
    return url.toString();
  }

  async function buildPrintCards() {
    const host = els["print-cards"];
    host.innerHTML = "";
    for (const id of CLUE_ORDER) {
      const card = document.createElement("article");
      card.className = "qr-card";
      const title = document.createElement("h3");
      title.textContent = id === "finale" ? "Finale" : "Clue " + id;
      const canvas = document.createElement("canvas");
      const caption = document.createElement("p");
      const payload = clueUrl(id);
      caption.textContent = payload;
      card.appendChild(title);
      card.appendChild(canvas);
      card.appendChild(caption);
      host.appendChild(card);
      if (window.QRCode && typeof QRCode.toCanvas === "function") {
        await new Promise((resolve, reject) => {
          const maybePromise = QRCode.toCanvas(canvas, payload, { width: 320, margin: 4, errorCorrectionLevel: "M" }, (err) => {
            if (err) reject(err);
            else resolve();
          });
          if (maybePromise && typeof maybePromise.then === "function") {
            maybePromise.then(resolve).catch(reject);
          }
        });
        canvas.style.width = "220px";
        canvas.style.height = "220px";
      } else {
        caption.textContent = payload + " (QR library unavailable)";
      }
    }
  }

  function resetHunt() {
    state.found = [];
    state.stars = {};
    state.currentClue = null;
    saveState();
    updateProgress();
    els.finale.hidden = true;
    els["ar-layer"].hidden = true;
    state.santaVisible = false;
    els["scan-hint"].hidden = !state.started;
    els["scan-hint"].textContent = "Find a clue card!";
    els["scan-reticle"].hidden = !state.started;
  }

  async function startHunt() {
    unlockSpeech();
    state.started = true;
    els["start-screen"].hidden = true;
    els["kid-progress"].hidden = false;
    els["scan-hint"].hidden = false;
    els["scan-reticle"].hidden = false;
    await setupDetector();
    if (!("NDEFReader" in window)) setNfcStatus("Unsupported");
    else setNfcStatus("…");
    updateProgress();
    await requestWakeLock();
    const launchClue = parseClueId(window.location.href);
    if (launchClue) handleClue(launchClue, defaultAnchor(), "url");
    if (isAndroid() && cameraHeldForSpeech) {
      logEvent("Camera will start after the introduction finishes.");
    } else {
      const cameraOk = await startCamera();
      if (cameraOk) {
        beginScanning();
      }
    }
    await startNfc();
  }

  function bindEvents() {
    els["btn-start"].addEventListener("click", startHunt);
    els["speech-bubble"].addEventListener("click", (event) => {
      event.stopPropagation();
      replaySpeech();
    });
    els["speech-bubble"].addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        replaySpeech();
      }
    });
    if ("speechSynthesis" in window) {
      window.speechSynthesis.getVoices();
      window.speechSynthesis.addEventListener("voiceschanged", () => {
        window.speechSynthesis.getVoices();
        fillSpeechControls();
        refreshSpeechStatus();
      });
    }
    els["btn-retry-camera"].addEventListener("click", async () => {
      logEvent("Camera retry requested.");
      const ok = await startCamera();
      if (ok && !state.scanning) {
        beginScanning();
      }
    });
    els["btn-dismiss-banner"].addEventListener("click", hideBanner);
    els["btn-admin"].addEventListener("click", openAdmin);
    els["btn-close-admin"].addEventListener("click", closeAdmin);
    els["admin-speech-lang"].addEventListener("change", onSpeechLangChange);
    els["admin-speech-voice"].addEventListener("change", onSpeechVoiceChange);
    els["btn-test-voice"].addEventListener("click", testSpeechVoice);
    document.querySelectorAll(".sim-clue").forEach((btn) => {
      btn.addEventListener("click", () => {
        closeAdmin();
        if (!state.started) startHunt();
        handleClue(btn.getAttribute("data-clue"), defaultAnchor(), "simulate");
      });
    });
    els["btn-editor"].addEventListener("click", () => {
      closeAdmin();
      fillEditor();
      els["editor-modal"].hidden = false;
    });
    els["btn-close-editor"].addEventListener("click", () => {
      els["editor-modal"].hidden = true;
    });
    els["clue-form"].addEventListener("submit", (event) => {
      event.preventDefault();
      state.intro = els["edit-intro"].value.trim() || START_LINE;
      state.clues["1"] = els["edit-1"].value.trim() || DEFAULT_CLUES["1"];
      state.clues["2"] = els["edit-2"].value.trim() || DEFAULT_CLUES["2"];
      state.clues["3"] = els["edit-3"].value.trim() || DEFAULT_CLUES["3"];
      state.clues.finale = els["edit-finale"].value.trim() || DEFAULT_CLUES.finale;
      saveState();
      els["editor-modal"].hidden = true;
    });
    els["btn-reset-hunt"].addEventListener("click", () => {
      resetHunt();
      closeAdmin();
    });
    els["btn-print"].addEventListener("click", async () => {
      closeAdmin();
      els["print-modal"].hidden = false;
      await buildPrintCards();
    });
    els["btn-close-print"].addEventListener("click", () => {
      els["print-modal"].hidden = true;
    });
    els["btn-do-print"].addEventListener("click", () => window.print());
    els["btn-center"].addEventListener("click", () => {
      state.pan = { x: 0, y: 0 };
      state.orient.active = false;
      updateSantaPose();
    });
    els["btn-play-again"].addEventListener("click", () => {
      resetHunt();
    });
    els["ar-layer"].addEventListener("pointerdown", pointerDown);
    window.addEventListener("pointermove", pointerMove);
    window.addEventListener("pointerup", pointerUp);
    window.addEventListener("resize", updateSantaPose);
    window.addEventListener("deviceorientation", onOrientation);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && state.started) requestWakeLock();
    });
  }

  function registerWorker() {
    if (!("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("sw.js").catch((err) => {
      console.warn("Service worker registration failed", err);
    });
  }

  function init() {
    cacheDom();
    loadState();
    bindEvents();
    setVersionLabels();
    loadVersion();
    fillSpeechControls();
    refreshSpeechStatus();
    preloadVoiceClips();
    updateProgress();
    if (!("NDEFReader" in window)) setNfcStatus("Unsupported");
    registerWorker();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
