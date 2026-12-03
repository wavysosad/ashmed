(() => {
  const DEFAULT_ALBUM_ART = "images/anhalbum.webp";
  const SC_PLAYLIST_URL = "https://soundcloud.com/z-o-661545671/sets/waurkgttrtxi";
  const localTracks = Array.isArray(window.WAVY_PLAYLIST) ? window.WAVY_PLAYLIST : [];
  const preloadedScTracks = Array.isArray(window.WAVY_SC_TRACKS)
    ? window.WAVY_SC_TRACKS.map((t) => ({
        name: t.name,
        artist: t.artist,
        art: DEFAULT_ALBUM_ART,
        source: "sc",
        scIndex: t.scIndex,
        durationSec: 0,
        permalink: t.permalink || SC_PLAYLIST_URL,
        category: t.category || "vn"
      }))
    : [];
  const playlist = [...localTracks, ...preloadedScTracks];

  const savedTheme = localStorage.getItem("wavy-theme");
  const validThemes = ["sakura", "midnight", "amber"];
  const state = {
    currentScene: "profile",
    isTransitioning: false,
    currentIndex: 0,
    isNewTrack: true,
    isPlaying: false,
    isShuffle: false,
    repeatMode: "off",
    activeCategory: "all",
    searchQuery: "",
    scReady: false,
    scDurationSec: 0,
    scCurrentSec: 0,
    pendingScIndex: null,
    pendingScAutoplay: false,
    theme: validThemes.includes(savedTheme) ? savedTheme : "sakura"
  };

  // DOM Elements
  const body = document.body;
  const curtain = document.getElementById("intro-curtain");
  const bgStage = document.getElementById("bg-stage");
  const bgVideo = document.getElementById("bg-video");
  const sceneVeil = document.getElementById("scene-veil");
  const navIndicator = document.getElementById("nav-indicator");
  const sceneTabs = Array.from(document.querySelectorAll(".scene-tab"));
  const scenePanels = Array.from(document.querySelectorAll(".scene-panel"));
  const audio = document.getElementById("background-music");

  // Home Deck
  const previewDeck = document.getElementById("preview-deck");
  const homeDeckState = document.getElementById("home-deck-state");
  const homeTrackIndex = document.getElementById("home-track-index");
  const homeAlbumArt = document.getElementById("home-album-art");
  const homeSongName = document.getElementById("home-song-name");
  const homeArtistName = document.getElementById("home-artist-name");
  const homeVinylDisc = document.getElementById("home-vinyl-disc");

  // Studio Player
  const studioTrackIndex = document.getElementById("studio-track-index");
  const studioAlbumArt = document.getElementById("studio-album-art");
  const studioSongName = document.getElementById("studio-song-name");
  const studioArtistName = document.getElementById("studio-artist-name");
  const studioVinylDisc = document.getElementById("studio-vinyl-disc");
  const progressTrack = document.getElementById("progress-track");
  const progressFill = document.getElementById("progress-fill");
  const progressThumb = document.getElementById("progress-thumb");
  const progressTooltip = document.getElementById("progress-tooltip");
  const currentTimeEl = document.getElementById("current-time");
  const durationEl = document.getElementById("duration");
  const shuffleBtn = document.getElementById("shuffle-btn");
  const repeatBtn = document.getElementById("repeat-btn");
  const volumeBtn = document.getElementById("volume-btn");
  const volumeSlider = document.getElementById("volume-slider");
  const trackListEl = document.getElementById("track-list");
  const playlistCountEl = document.getElementById("playlist-count");
  const searchInput = document.getElementById("playlist-search");
  const scFrame = document.getElementById("sc-widget-frame");
  const playlistTabs = Array.from(document.querySelectorAll(".playlist-tab"));
  const countAllEl = document.getElementById("count-all");
  const countVnEl = document.getElementById("count-vn");
  const countEnEl = document.getElementById("count-en");
  let scWidget = null;

  // Mini Player & Sakura Neko Mascot
  const miniPlayer = document.getElementById("mini-player");
  const miniSongName = document.getElementById("mini-song-name");
  const autoplayPrompt = document.getElementById("autoplay-prompt");
  const sakuraNeko = document.getElementById("sakura-neko");
  const nekoFlower = document.getElementById("neko-flower");
  const nekoBurstCanvas = document.getElementById("neko-burst-canvas");
  const nekoBurstCtx = nekoBurstCanvas ? nekoBurstCanvas.getContext("2d") : null;

  // Canvas Visualizer & Ambient Petals
  const vizCanvas = document.getElementById("visualizer-canvas");
  const vizCtx = vizCanvas ? vizCanvas.getContext("2d") : null;
  const ambientCanvas = document.getElementById("ambient-canvas");
  const ambientCtx = ambientCanvas ? ambientCanvas.getContext("2d") : null;

  let isScrubbing = false;
  let scrubRatio = 0;
  let pendingSeekRatio = null;
  let discAngle = 0;
  let discVelocity = 0;
  let lastDiscTime = 0;

  // Rust WASM Engine state (with seamless JS fallback)
  const PETAL_COUNT = 42;
  const PETAL_STRIDE = 8;
  const BAR_COUNT = 28;
  let wasmEngine = null;
  let petalsView = new Float32Array(PETAL_COUNT * PETAL_STRIDE);
  let barsView = new Float32Array(BAR_COUNT).fill(0.14);
  let barTargetsView = new Float32Array(BAR_COUNT).fill(0.14);

  function seedPetals(view, width, height) {
    for (let i = 0; i < PETAL_COUNT; i++) {
      const b = i * PETAL_STRIDE;
      view[b] = Math.random() * width;
      view[b + 1] = Math.random() * height;
      view[b + 2] = -10 + Math.random() * 20;
      view[b + 3] = 22 + Math.random() * 34;
      view[b + 4] = 4.2 + Math.random() * 5.2;
      view[b + 5] = Math.random() * Math.PI * 2;
      view[b + 6] = -1.4 + Math.random() * 2.8;
      view[b + 7] = 0.28 + Math.random() * 0.52;
    }
  }

  async function initWasmEngine(width, height) {
    try {
      const resp = await fetch("assets/wasm/sakura_engine.wasm");
      if (!resp.ok) return;
      const bytes = await resp.arrayBuffer();
      const { instance } = await WebAssembly.instantiate(bytes, {});
      const ex = instance.exports;
      const mem = ex.memory.buffer;
      const wasmPetals = new Float32Array(mem, ex.get_petals_ptr(), PETAL_COUNT * PETAL_STRIDE);
      wasmPetals.set(petalsView);
      petalsView = wasmPetals;
      barsView = new Float32Array(mem, ex.get_bars_ptr(), BAR_COUNT);
      barTargetsView = new Float32Array(mem, ex.get_bar_targets_ptr(), BAR_COUNT);
      wasmEngine = ex;
    } catch {
      wasmEngine = null;
    }
  }

  function stepPetalsJS(width, height, dt, time) {
    const cdt = Math.min(0.08, Math.max(0, dt));
    for (let i = 0; i < PETAL_COUNT; i++) {
      const b = i * PETAL_STRIDE;
      const sway = Math.sin(time * 1.15 + i * 0.73) * 14;
      petalsView[b] += (petalsView[b + 2] + sway) * cdt;
      petalsView[b + 1] += petalsView[b + 3] * cdt;
      petalsView[b + 5] += petalsView[b + 6] * cdt;
      if (petalsView[b + 1] > height + 14) {
        petalsView[b + 1] = -14;
        petalsView[b] = Math.random() * width;
      }
      if (petalsView[b] > width + 14) petalsView[b] = -14;
      else if (petalsView[b] < -14) petalsView[b] = width + 14;
    }
  }

  function smoothBarsJS(isPlaying, time) {
    for (let i = 0; i < BAR_COUNT; i++) {
      const target = isPlaying
        ? (barTargetsView[i] > 0 ? barTargetsView[i] : 0.24 + 0.52 * Math.abs(Math.sin(time * 4.2 + i * 0.52)))
        : 0.12 + 0.07 * Math.sin(time * 2.0 + i * 0.4);
      const cur = barsView[i];
      barsView[i] = cur + (target - cur) * (target > cur ? 0.36 : 0.16);
    }
  }

  // Vinyl Disc Rotation Loop (Turntable Inertia)
  function tickVinylSpin(now) {
    if (!lastDiscTime) lastDiscTime = now;
    const dt = Math.min(0.1, Math.max(0, (now - lastDiscTime) / 1000));
    lastDiscTime = now;

    const targetVel = state.isPlaying ? 28 : 0;
    discVelocity += (targetVel - discVelocity) * Math.min(1, dt * 5);

    if (discVelocity > 0.05) {
      discAngle = (discAngle + discVelocity * dt) % 360;
      const rot = `rotate(${discAngle.toFixed(2)}deg)`;
      if (homeVinylDisc) homeVinylDisc.style.transform = rot;
      if (studioVinylDisc) studioVinylDisc.style.transform = rot;
    }
    requestAnimationFrame(tickVinylSpin);
  }
  requestAnimationFrame(tickVinylSpin);

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const mins = Math.floor(sec / 60);
    const secs = Math.floor(sec % 60);
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  }

  function safeAudioSrc(src) {
    return encodeURI(src);
  }

  function updateNavIndicator(targetTab, immediate = false) {
    if (!targetTab || !navIndicator) return;
    const x = targetTab.offsetLeft - 5;
    const w = targetTab.offsetWidth;
    if (immediate) {
      navIndicator.style.transform = `translateX(${x}px)`;
      navIndicator.style.width = `${w}px`;
      return;
    }
    navIndicator.animate(
      [
        { transform: navIndicator.style.transform || `translateX(${x}px)`, width: navIndicator.style.width || `${w}px` },
        { transform: `translateX(${x}px)`, width: `${w}px` }
      ],
      { duration: 360, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" }
    );
    navIndicator.style.transform = `translateX(${x}px)`;
    navIndicator.style.width = `${w}px`;
  }

  function updateMiniPlayerVisibility() {
    if (!miniPlayer) return;
    const show = state.currentScene === "about";
    miniPlayer.classList.toggle("is-visible", show);
    miniPlayer.setAttribute("aria-hidden", String(!show));
    if (sakuraNeko) {
      sakuraNeko.classList.toggle("is-perched", show);
      sakuraNeko.classList.toggle("is-music", state.currentScene === "music");
    }
  }

  function animateStaggerIn(elements) {
    elements.forEach((el, idx) => {
      el.style.opacity = "0";
      el.style.transform = "translateY(20px) scale(0.985)";
      const anim = el.animate(
        [
          { opacity: 0, transform: "translateY(20px) scale(0.985)" },
          { opacity: 1, transform: "translateY(0) scale(1)" }
        ],
        {
          duration: 460,
          delay: idx * 55,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          fill: "forwards"
        }
      );
      anim.onfinish = () => {
        el.style.opacity = "1";
        el.style.transform = "";
      };
    });
  }

  function switchScene(targetScene, skipHash = false) {
    if (state.isTransitioning || targetScene === state.currentScene) return;
    const outPanel = scenePanels.find((p) => p.dataset.scene === state.currentScene);
    const inPanel = scenePanels.find((p) => p.dataset.scene === targetScene);
    const targetTab = sceneTabs.find((t) => t.dataset.sceneTarget === targetScene);
    if (!outPanel || !inPanel || !targetTab) return;

    state.isTransitioning = true;
    sceneTabs.forEach((t) => {
      const active = t === targetTab;
      t.classList.toggle("is-active", active);
      if (active) t.setAttribute("aria-current", "page");
      else t.removeAttribute("aria-current");
    });
    updateNavIndicator(targetTab);

    if (!skipHash) {
      history.replaceState(null, "", `#${targetScene}`);
    }

    const finalize = () => {
      state.currentScene = targetScene;
      state.isTransitioning = false;
      updateMiniPlayerVisibility();
    };

    if (!outPanel.animate) {
      outPanel.hidden = true;
      outPanel.classList.remove("is-active");
      inPanel.hidden = false;
      inPanel.classList.add("is-active");
      finalize();
      return;
    }

    if (sceneVeil && sceneVeil.animate) {
      sceneVeil.animate([{ opacity: 0 }, { opacity: 0.45 }, { opacity: 0 }], {
        duration: 360,
        easing: "ease-in-out"
      });
    }

    const outAnim = outPanel.animate(
      [
        { opacity: 1, transform: "translateY(0) scale(1)" },
        { opacity: 0, transform: "translateY(-14px) scale(0.98)" }
      ],
      { duration: 200, easing: "ease-in" }
    );

    outAnim.onfinish = () => {
      outPanel.hidden = true;
      outPanel.classList.remove("is-active");
      inPanel.hidden = false;
      inPanel.classList.add("is-active");
      const inItems = Array.from(inPanel.querySelectorAll("[data-stagger]"));
      animateStaggerIn(inItems);
      setTimeout(finalize, 220);
    };
  }

  // Animated Button Physics: Magnetic Tracking + Click Ripple
  function initAnimatedButtons() {
    const magneticEls = document.querySelectorAll(".btn-magnetic, .btn-shimmer");
    magneticEls.forEach((el) => {
      el.addEventListener("pointermove", (e) => {
        const rect = el.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        el.style.setProperty("--mx", `${x}px`);
        el.style.setProperty("--my", `${y}px`);
        const dx = (x / rect.width - 0.5) * 10;
        const dy = (y / rect.height - 0.5) * 8;
        el.style.transform = `translate3d(${dx.toFixed(2)}px, ${dy.toFixed(2)}px, 0)`;
      });

      el.addEventListener("pointerleave", () => {
        el.style.transform = "translate3d(0, 0, 0)";
      });

      el.addEventListener("pointerdown", (e) => {
        const rect = el.getBoundingClientRect();
        const ripple = document.createElement("span");
        ripple.className = "btn-ripple";
        const size = Math.max(rect.width, rect.height);
        ripple.style.width = `${size}px`;
        ripple.style.height = `${size}px`;
        ripple.style.left = `${e.clientX - rect.left}px`;
        ripple.style.top = `${e.clientY - rect.top}px`;
        el.appendChild(ripple);
        ripple.addEventListener("animationend", () => ripple.remove());
      });
    });

    if (previewDeck) {
      previewDeck.addEventListener("pointermove", (e) => {
        const rect = previewDeck.getBoundingClientRect();
        const px = (e.clientX - rect.left) / rect.width;
        const py = (e.clientY - rect.top) / rect.height;
        const rx = (0.5 - py) * 10;
        const ry = (px - 0.5) * 12;
        previewDeck.style.transform = `rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
        previewDeck.style.setProperty("--gx", `${(px * 100).toFixed(1)}%`);
        previewDeck.style.setProperty("--gy", `${(py * 100).toFixed(1)}%`);
      });

      previewDeck.addEventListener("pointerleave", () => {
        previewDeck.style.transform = "rotateX(0deg) rotateY(0deg)";
      });
    }
  }

  // Native <audio> visualizer (avoids AudioContext capture so mobile background/lock-screen audio never suspends)
  function renderVisualizer(time) {
    if (vizCtx && vizCanvas && !document.hidden) {
      const tSec = time * 0.001;
      const w = vizCanvas.width;
      const h = vizCanvas.height;
      vizCtx.clearRect(0, 0, w, h);
      const gap = 5;
      const barW = (w - gap * (BAR_COUNT - 1)) / BAR_COUNT;

      for (let i = 0; i < BAR_COUNT; i++) {
        barTargetsView[i] = 0;
      }

      if (wasmEngine) {
        wasmEngine.smooth_bars(BAR_COUNT, state.isPlaying ? 1 : 0, tSec);
      } else {
        smoothBarsJS(state.isPlaying, tSec);
      }

      const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#f4a7c5";
      vizCtx.fillStyle = accent;
      vizCtx.globalAlpha = state.isPlaying ? 0.88 : 0.35;
      for (let i = 0; i < BAR_COUNT; i++) {
        const bh = Math.max(4, barsView[i] * (h - 6));
        const x = i * (barW + gap);
        const y = (h - bh) / 2;
        vizCtx.beginPath();
        vizCtx.roundRect(x, y, barW, bh, 3);
        vizCtx.fill();
      }
      vizCtx.globalAlpha = 1;
    }
    requestAnimationFrame(renderVisualizer);
  }

  // MediaSession API for Mobile Lock-Screen & Background Playback Controls
  let lastMediaPosSync = 0;
  function updateMediaPositionState() {
    if (!("mediaSession" in navigator) || typeof navigator.mediaSession.setPositionState !== "function") return;
    if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
    try {
      navigator.mediaSession.setPositionState({
        duration: audio.duration,
        playbackRate: audio.playbackRate || 1,
        position: Math.min(audio.duration, Math.max(0, audio.currentTime || 0))
      });
    } catch {}
  }

  function syncMediaSession() {
    if (!("mediaSession" in navigator) || typeof MediaMetadata !== "function") return;
    const track = playlist[state.currentIndex];
    if (!track) return;
    try {
      const base = window.location.href;
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.name,
        artist: track.artist,
        album: "wavysosadfromsouthside",
        artwork: [
          { src: new URL("images/anhalbum.jpg", base).href, sizes: "512x512", type: "image/jpeg" },
          { src: new URL("web-app-manifest-192x192.png", base).href, sizes: "192x192", type: "image/png" },
          { src: new URL("web-app-manifest-512x512.png", base).href, sizes: "512x512", type: "image/png" }
        ]
      });
    } catch {}
    updateMediaPositionState();
  }

  function initMediaSessionHandlers() {
    if (!("mediaSession" in navigator)) return;
    const handlers = {
      play: () => playCurrent(),
      pause: () => audio.pause(),
      previoustrack: () => prevTrack(),
      nexttrack: () => nextTrack(false),
      seekbackward: (details) => {
        const offset = (details && details.seekOffset) || 10;
        if (Number.isFinite(audio.duration)) {
          audio.currentTime = Math.max(0, audio.currentTime - offset);
          updateMediaPositionState();
        }
      },
      seekforward: (details) => {
        const offset = (details && details.seekOffset) || 10;
        if (Number.isFinite(audio.duration)) {
          audio.currentTime = Math.min(audio.duration, audio.currentTime + offset);
          updateMediaPositionState();
        }
      },
      seekto: (details) => {
        if (!details || !Number.isFinite(details.seekTime) || !Number.isFinite(audio.duration)) return;
        audio.currentTime = Math.min(audio.duration, Math.max(0, details.seekTime));
        updateMediaPositionState();
      },
      stop: () => {
        audio.pause();
        audio.currentTime = 0;
      }
    };
    Object.entries(handlers).forEach(([action, fn]) => {
      try {
        navigator.mediaSession.setActionHandler(action, fn);
      } catch {}
    });
  }

  // Track Metadata, Category Filtering & Dual-Engine Playback
  function isCurrentSc() {
    const track = playlist[state.currentIndex];
    return Boolean(track && track.source === "sc");
  }

  function getActiveDuration() {
    return isCurrentSc() ? state.scDurationSec : (Number.isFinite(audio.duration) ? audio.duration : 0);
  }

  function getActiveCurrentTime() {
    return isCurrentSc() ? state.scCurrentSec : (Number.isFinite(audio.currentTime) ? audio.currentTime : 0);
  }

  function classifyCategory(title, artist) {
    const text = `${title || ""} ${artist || ""}`.toLowerCase();
    if (/[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/.test(text)) {
      return "vn";
    }
    const vnKeywords = [
      "hexkios", "thienan", "godchaos", "kiddi", "southly", "bluebby", "feetz", "uzi", "hoo", "wavy",
      "bry", "spicydakid", "x2lee", "cupid", "diego", "dewie", "sikifu", "notchaos", "ashchoii", "kieixi",
      "loki", "3ht", "hor6", "zaros", "youngzaki", "obito", "low g", "mck", "tlinh", "wxrdie", "vsoul",
      "bray", "andree", "khói", "dat g", "domic", "younghao", "minh", "anh", "em", "yeu", "buon", "dem",
      "mua", "gio", "tinh", "suy nghi", "sai lam", "trang giay", "ben kia", "ket noi", "tan vo", "het"
    ];
    if (vnKeywords.some((kw) => text.includes(kw))) return "vn";
    if (/\b(slowed|sped up|remix|ver|feat|ft\.|w\/)\b/i.test(text) && /^[a-z0-9\s\-_.,'"()!&*#/+:]+$/i.test(text)) {
      return "en";
    }
    return /^[a-z0-9\s\-_.,'"()!&*#/+:]+$/i.test(text) && text.split(/\s+/).length >= 2 ? "en" : "vn";
  }

  function getCategoryIndices(category = state.activeCategory) {
    const indices = [];
    playlist.forEach((track, idx) => {
      if (category === "all" || track.category === category) indices.push(idx);
    });
    return indices;
  }

  function updateCategoryCounts() {
    const vnCount = playlist.filter((t) => t.category === "vn").length;
    const enCount = playlist.filter((t) => t.category === "en").length;
    if (countAllEl) countAllEl.textContent = String(playlist.length);
    if (countVnEl) countVnEl.textContent = String(vnCount);
    if (countEnEl) countEnEl.textContent = String(enCount);
    const ctaFront = document.querySelector('.btn-shimmer[data-scene-target="music"] .label-front');
    if (ctaFront) ctaFront.textContent = `Nghe list nhạc · ${playlist.length} bài`;
  }

  function syncTrackUI() {
    const track = playlist[state.currentIndex];
    if (!track) return;
    const idxLabel = `${String(state.currentIndex + 1).padStart(2, "0")} / ${playlist.length}`;
    if (homeTrackIndex) homeTrackIndex.textContent = idxLabel;
    if (studioTrackIndex) studioTrackIndex.textContent = idxLabel;
    if (homeSongName) homeSongName.textContent = track.name;
    if (studioSongName) studioSongName.textContent = track.name;
    if (miniSongName) miniSongName.textContent = track.name;
    if (homeArtistName) homeArtistName.textContent = track.artist;
    if (studioArtistName) studioArtistName.textContent = track.artist;
    if (homeAlbumArt) homeAlbumArt.src = track.art;
    if (studioAlbumArt) studioAlbumArt.src = track.art;

    document.querySelectorAll(".track-item").forEach((btn) => {
      const isCurr = Number(btn.dataset.index) === state.currentIndex;
      btn.classList.toggle("is-current", isCurr);
      btn.setAttribute("aria-selected", String(isCurr));
    });
  }

  function renderPlaylist() {
    if (!trackListEl) return;
    const q = state.searchQuery.trim().toLowerCase();
    const filtered = playlist
      .map((track, index) => ({ track, index }))
      .filter(({ track }) => {
        const matchCat = state.activeCategory === "all" || track.category === state.activeCategory;
        const matchQuery = !q || track.name.toLowerCase().includes(q) || track.artist.toLowerCase().includes(q);
        return matchCat && matchQuery;
      });

    if (playlistCountEl) playlistCountEl.textContent = String(filtered.length);
    trackListEl.innerHTML = "";

    if (!filtered.length) {
      const empty = document.createElement("li");
      empty.className = "track-empty";
      empty.textContent = "Không tìm thấy bài hát phù hợp.";
      trackListEl.appendChild(empty);
      return;
    }

    const frag = document.createDocumentFragment();
    filtered.forEach(({ track, index }) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "track-item" + (index === state.currentIndex ? " is-current" : "");
      btn.dataset.index = String(index);
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(index === state.currentIndex));
      btn.innerHTML = `
        <span class="track-num">${String(index + 1).padStart(2, "0")}</span>
        <span class="track-text">
          <span class="track-name"></span>
          <span class="track-artist"></span>
        </span>
        <span class="eq-bars" aria-hidden="true"><span></span><span></span><span></span></span>
      `;
      btn.querySelector(".track-name").textContent = track.name;
      btn.querySelector(".track-artist").textContent = track.artist;
      btn.addEventListener("click", () => {
        loadTrack(index, true);
      });
      li.appendChild(btn);
      frag.appendChild(li);
    });
    trackListEl.appendChild(frag);
  }

  function setPlayingUI(playing) {
    state.isPlaying = playing;
    body.classList.toggle("is-playing", playing);
    if (homeDeckState) homeDeckState.textContent = playing ? "Đang Phát" : "Tạm Dừng";
    if (playing && autoplayPrompt) autoplayPrompt.hidden = true;
    if ("mediaSession" in navigator) {
      navigator.mediaSession.playbackState = playing ? "playing" : "paused";
    }
  }

  function loadTrack(index, autoplay = false) {
    if (!playlist.length) return;
    state.currentIndex = (index + playlist.length) % playlist.length;
    const track = playlist[state.currentIndex];
    state.isNewTrack = false;
    state.scCurrentSec = 0;
    state.scDurationSec = track.durationSec || 0;

    if (progressFill) progressFill.style.width = "0%";
    if (progressThumb) progressThumb.style.left = "0%";
    if (currentTimeEl) currentTimeEl.textContent = "0:00";
    if (durationEl) durationEl.textContent = state.scDurationSec > 0 ? formatTime(state.scDurationSec) : "0:00";

    if (track.source === "sc") {
      if (!audio.paused) audio.pause();
      if (scWidget && state.scReady) {
        state.pendingScIndex = null;
        state.pendingScAutoplay = false;
        scWidget.skip(track.scIndex);
        scWidget.setVolume(audio.muted ? 0 : Math.round(audio.volume * 100));
        if (autoplay) scWidget.play();
      } else {
        state.pendingScIndex = track.scIndex;
        state.pendingScAutoplay = autoplay;
      }
    } else {
      state.pendingScIndex = null;
      state.pendingScAutoplay = false;
      if (scWidget && state.scReady) scWidget.pause();
      audio.src = safeAudioSrc(track.src);
      audio.load();
      if (autoplay) playCurrent();
    }

    syncTrackUI();
    syncMediaSession();
  }

  function playCurrent() {
    const track = playlist[state.currentIndex];
    if (!track) return Promise.resolve();
    if (track.source === "sc") {
      if (!audio.paused) audio.pause();
      if (scWidget && state.scReady) {
        scWidget.setVolume(audio.muted ? 0 : Math.round(audio.volume * 100));
        scWidget.play();
      }
      syncMediaSession();
      return Promise.resolve();
    }
    if (scWidget && state.scReady) scWidget.pause();
    if (state.isNewTrack || !audio.src) {
      loadTrack(state.currentIndex, false);
    }
    syncMediaSession();
    return audio.play().catch(() => {});
  }

  function togglePlay() {
    if (state.isPlaying) {
      if (isCurrentSc()) {
        if (scWidget && state.scReady) scWidget.pause();
      } else {
        audio.pause();
      }
    } else {
      playCurrent();
    }
  }

  function kickIcon(selector, dx) {
    document.querySelectorAll(`${selector} svg`).forEach((svg) => {
      svg.animate(
        [{ transform: "translateX(0)" }, { transform: `translateX(${dx}px)` }, { transform: "translateX(0)" }],
        { duration: 240, easing: "ease-out" }
      );
    });
  }

  function nextTrack(fromEnded = false) {
    if (fromEnded && state.repeatMode === "one") {
      if (isCurrentSc() && scWidget && state.scReady) {
        scWidget.seekTo(0);
        scWidget.play();
      } else {
        audio.currentTime = 0;
        playCurrent();
      }
      return;
    }
    const pool = getCategoryIndices();
    const list = pool.length ? pool : playlist.map((_, i) => i);
    const pos = list.indexOf(state.currentIndex);
    let nextIdx;

    if (state.isShuffle && list.length > 1) {
      do {
        nextIdx = list[Math.floor(Math.random() * list.length)];
      } while (nextIdx === state.currentIndex);
    } else if (pos === -1) {
      nextIdx = list[0];
    } else if (pos + 1 >= list.length) {
      if (fromEnded && state.repeatMode === "off") {
        setPlayingUI(false);
        return;
      }
      nextIdx = list[0];
    } else {
      nextIdx = list[pos + 1];
    }
    kickIcon(".btn-next", 5);
    loadTrack(nextIdx, true);
  }

  function prevTrack() {
    if (getActiveCurrentTime() > 3) {
      if (isCurrentSc() && scWidget && state.scReady) scWidget.seekTo(0);
      else audio.currentTime = 0;
      return;
    }
    const pool = getCategoryIndices();
    const list = pool.length ? pool : playlist.map((_, i) => i);
    const pos = list.indexOf(state.currentIndex);
    const prevIdx = pos <= 0 ? list[list.length - 1] : list[pos - 1];
    kickIcon(".btn-prev", -5);
    loadTrack(prevIdx, true);
  }

  function updateVolumeUI() {
    const vol = audio.muted ? 0 : audio.volume;
    if (volumeBtn) {
      const level = vol === 0 ? "mute" : vol < 0.5 ? "low" : "high";
      volumeBtn.dataset.vol = level;
    }
    if (volumeSlider) {
      volumeSlider.value = String(vol);
      const pct = Math.round(vol * 100);
      volumeSlider.style.background = `linear-gradient(to right, var(--accent) ${pct}%, rgba(255, 255, 255, 0.2) ${pct}%)`;
    }
    if (scWidget && state.scReady) {
      scWidget.setVolume(Math.round(vol * 100));
    }
  }

  // Audio Events
  audio.volume = 0.85;
  updateVolumeUI();

  audio.addEventListener("play", () => {
    if (isCurrentSc()) return;
    setPlayingUI(true);
    syncMediaSession();
  });

  audio.addEventListener("pause", () => {
    if (isCurrentSc()) return;
    setPlayingUI(false);
  });

  const syncDurationUI = () => {
    if (isCurrentSc()) return;
    if (durationEl && Number.isFinite(audio.duration) && audio.duration > 0) {
      durationEl.textContent = formatTime(audio.duration);
      updateMediaPositionState();
    }
  };

  audio.addEventListener("seeked", updateMediaPositionState);

  audio.addEventListener("loadedmetadata", () => {
    if (isCurrentSc()) return;
    syncDurationUI();
    if (pendingSeekRatio !== null && Number.isFinite(audio.duration) && audio.duration > 0) {
      audio.currentTime = pendingSeekRatio * audio.duration;
      pendingSeekRatio = null;
    }
  });
  audio.addEventListener("durationchange", syncDurationUI);
  audio.addEventListener("canplay", syncDurationUI);

  audio.addEventListener("timeupdate", () => {
    if (isCurrentSc() || isScrubbing || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
    const pct = (audio.currentTime / audio.duration) * 100;
    if (progressFill) progressFill.style.width = `${pct}%`;
    if (progressThumb) progressThumb.style.left = `${pct}%`;
    if (progressTrack) progressTrack.setAttribute("aria-valuenow", String(Math.round(pct)));
    if (currentTimeEl) currentTimeEl.textContent = formatTime(audio.currentTime);
    const now = performance.now();
    if (now - lastMediaPosSync > 4000) {
      lastMediaPosSync = now;
      updateMediaPositionState();
    }
  });

  audio.addEventListener("ended", () => {
    if (!isCurrentSc()) nextTrack(true);
  });

  // Progress Bar Scrubbing (supports both Local & SoundCloud)
  if (progressTrack) {
    const getRatio = (clientX) => {
      const rect = progressTrack.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    };

    const applyVisualProgress = (ratio) => {
      const pct = ratio * 100;
      if (progressFill) progressFill.style.width = `${pct}%`;
      if (progressThumb) progressThumb.style.left = `${pct}%`;
      progressTrack.setAttribute("aria-valuenow", String(Math.round(pct)));
      const dur = getActiveDuration();
      if (currentTimeEl && dur > 0) {
        currentTimeEl.textContent = formatTime(ratio * dur);
      }
    };

    const updateTooltip = (ratio) => {
      if (!progressTooltip) return;
      progressTooltip.style.left = `${ratio * 100}%`;
      const dur = getActiveDuration();
      if (dur > 0) {
        progressTooltip.textContent = formatTime(ratio * dur);
      }
    };

    const commitSeek = (ratio) => {
      if (isCurrentSc()) {
        if (scWidget && state.scReady && state.scDurationSec > 0) {
          scWidget.seekTo(ratio * state.scDurationSec * 1000);
        }
        return;
      }
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        audio.currentTime = ratio * audio.duration;
        pendingSeekRatio = null;
      } else {
        pendingSeekRatio = ratio;
        if (state.isNewTrack || !audio.src) loadTrack(state.currentIndex, false);
      }
    };

    progressTrack.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      isScrubbing = true;
      progressTrack.classList.add("is-scrubbing");
      progressTrack.setPointerCapture(e.pointerId);
      scrubRatio = getRatio(e.clientX);
      applyVisualProgress(scrubRatio);
      updateTooltip(scrubRatio);
    });

    progressTrack.addEventListener("pointermove", (e) => {
      const ratio = getRatio(e.clientX);
      updateTooltip(ratio);
      if (isScrubbing) {
        scrubRatio = ratio;
        applyVisualProgress(scrubRatio);
      }
    });

    const endScrub = (e) => {
      if (!isScrubbing) return;
      isScrubbing = false;
      progressTrack.classList.remove("is-scrubbing");
      if (e && progressTrack.hasPointerCapture && progressTrack.hasPointerCapture(e.pointerId)) {
        progressTrack.releasePointerCapture(e.pointerId);
      }
      commitSeek(scrubRatio);
    };

    progressTrack.addEventListener("pointerup", endScrub);
    progressTrack.addEventListener("pointercancel", () => {
      isScrubbing = false;
      progressTrack.classList.remove("is-scrubbing");
    });
    progressTrack.addEventListener("lostpointercapture", () => {
      isScrubbing = false;
      progressTrack.classList.remove("is-scrubbing");
    });

    progressTrack.addEventListener("keydown", (e) => {
      const dur = getActiveDuration();
      if (dur <= 0) return;
      const cur = getActiveCurrentTime();
      if (e.key === "ArrowRight") {
        e.preventDefault();
        e.stopPropagation();
        const nextT = Math.min(dur, cur + 5);
        if (isCurrentSc() && scWidget && state.scReady) scWidget.seekTo(nextT * 1000);
        else audio.currentTime = nextT;
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        e.stopPropagation();
        const prevT = Math.max(0, cur - 5);
        if (isCurrentSc() && scWidget && state.scReady) scWidget.seekTo(prevT * 1000);
        else audio.currentTime = prevT;
      }
    });
  }

  // SoundCloud Widget Engine Initialization
  function hydrateCurrentScSound() {
    if (!scWidget || !state.scReady || !isCurrentSc()) return;
    scWidget.getCurrentSound((sound) => {
      if (!sound || !sound.title) return;
      const track = playlist[state.currentIndex];
      if (!track || track.source !== "sc") return;
      track.name = sound.title;
      track.artist = (sound.user && sound.user.username) || track.artist;
      track.art = DEFAULT_ALBUM_ART;
      track.permalink = sound.permalink_url || track.permalink;
      track.durationSec = sound.duration ? sound.duration / 1000 : track.durationSec;
      if (!track.category) track.category = classifyCategory(track.name, track.artist);
      if (track.durationSec > 0) {
        state.scDurationSec = track.durationSec;
        if (durationEl) durationEl.textContent = formatTime(state.scDurationSec);
      }
      updateCategoryCounts();
      syncTrackUI();
      renderPlaylist();
      syncMediaSession();
    });
  }

  function initSoundCloudEngine(retry = 0) {
    if (!scFrame) return;
    if (!window.SC || typeof window.SC.Widget !== "function") {
      if (retry < 15) setTimeout(() => initSoundCloudEngine(retry + 1), 350);
      return;
    }

    scWidget = window.SC.Widget(scFrame);
    const E = window.SC.Widget.Events;

    scWidget.bind(E.READY, () => {
      state.scReady = true;
      updateVolumeUI();
      if (state.pendingScIndex !== null) {
        const targetIdx = state.pendingScIndex;
        const shouldPlay = state.pendingScAutoplay;
        state.pendingScIndex = null;
        state.pendingScAutoplay = false;
        scWidget.skip(targetIdx);
        scWidget.setVolume(audio.muted ? 0 : Math.round(audio.volume * 100));
        if (shouldPlay) scWidget.play();
      }
      scWidget.getSounds((sounds) => {
        if (!Array.isArray(sounds) || !sounds.length) return;
        const scMap = new Map();
        playlist.forEach((t) => {
          if (t.source === "sc" && typeof t.scIndex === "number") scMap.set(t.scIndex, t);
        });
        sounds.forEach((s, scIdx) => {
          const existing = scMap.get(scIdx);
          if (existing) {
            if (s && s.title) existing.name = s.title;
            if (s && s.user && s.user.username) existing.artist = s.user.username;
            if (s && s.duration) existing.durationSec = s.duration / 1000;
            if (s && s.permalink_url) existing.permalink = s.permalink_url;
            existing.art = DEFAULT_ALBUM_ART;
            return;
          }
          const title = (s && s.title) ? s.title : `Track #${scIdx + 1}`;
          const artist = (s && s.user && s.user.username) ? s.user.username : "wAvy";
          playlist.push({
            name: title,
            artist,
            art: DEFAULT_ALBUM_ART,
            source: "sc",
            scIndex: scIdx,
            durationSec: s && s.duration ? s.duration / 1000 : 0,
            permalink: (s && s.permalink_url) || SC_PLAYLIST_URL,
            category: classifyCategory(title, artist)
          });
        });
        updateCategoryCounts();
        syncTrackUI();
        renderPlaylist();
      });
    });

    scWidget.bind(E.PLAY, () => {
      if (!isCurrentSc()) return;
      setPlayingUI(true);
      hydrateCurrentScSound();
      scWidget.getDuration((ms) => {
        if (ms > 0) {
          state.scDurationSec = ms / 1000;
          if (durationEl) durationEl.textContent = formatTime(state.scDurationSec);
        }
      });
    });

    scWidget.bind(E.PAUSE, () => {
      if (!isCurrentSc()) return;
      setPlayingUI(false);
    });

    scWidget.bind(E.PLAY_PROGRESS, (ev) => {
      if (!isCurrentSc() || isScrubbing || !ev) return;
      state.scCurrentSec = (ev.currentPosition || 0) / 1000;
      if (ev.relativePosition > 0 && ev.currentPosition > 0 && state.scDurationSec <= 0) {
        state.scDurationSec = state.scCurrentSec / ev.relativePosition;
      }
      const pct = state.scDurationSec > 0
        ? Math.min(100, (state.scCurrentSec / state.scDurationSec) * 100)
        : (ev.relativePosition || 0) * 100;
      if (progressFill) progressFill.style.width = `${pct}%`;
      if (progressThumb) progressThumb.style.left = `${pct}%`;
      if (progressTrack) progressTrack.setAttribute("aria-valuenow", String(Math.round(pct)));
      if (currentTimeEl) currentTimeEl.textContent = formatTime(state.scCurrentSec);
      if (durationEl && state.scDurationSec > 0) durationEl.textContent = formatTime(state.scDurationSec);
    });

    scWidget.bind(E.FINISH, () => {
      if (isCurrentSc()) nextTrack(true);
    });
  }

  // Category Filter Tab Wiring
  playlistTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const cat = tab.dataset.category || "all";
      state.activeCategory = cat;
      playlistTabs.forEach((t) => {
        const active = t === tab;
        t.classList.toggle("is-active", active);
        t.setAttribute("aria-selected", String(active));
      });
      renderPlaylist();
      if (trackListEl) trackListEl.scrollTop = 0;
    });
  });

  // Controls Wiring
  document.addEventListener("click", (e) => {
    const sceneBtn = e.target.closest("[data-scene-target]");
    if (sceneBtn) {
      switchScene(sceneBtn.dataset.sceneTarget);
      return;
    }

    const actionBtn = e.target.closest("[data-action]");
    if (!actionBtn) return;
    const action = actionBtn.dataset.action;
    if (action === "toggle-play") togglePlay();
    else if (action === "next") nextTrack(false);
    else if (action === "prev") prevTrack();
    else if (action === "shuffle") {
      state.isShuffle = !state.isShuffle;
      shuffleBtn.classList.toggle("is-on", state.isShuffle);
      shuffleBtn.setAttribute("aria-pressed", String(state.isShuffle));
    } else if (action === "repeat") {
      const order = ["off", "all", "one"];
      state.repeatMode = order[(order.indexOf(state.repeatMode) + 1) % order.length];
      repeatBtn.dataset.repeat = state.repeatMode;
      repeatBtn.classList.toggle("is-on", state.repeatMode !== "off");
      repeatBtn.setAttribute("aria-pressed", String(state.repeatMode !== "off"));
    } else if (action === "mute") {
      audio.muted = !audio.muted;
      updateVolumeUI();
    }
  });

  if (volumeSlider) {
    volumeSlider.addEventListener("input", () => {
      audio.muted = false;
      audio.volume = Number(volumeSlider.value);
      updateVolumeUI();
    });
  }

  if (searchInput) {
    searchInput.addEventListener("input", () => {
      state.searchQuery = searchInput.value;
      renderPlaylist();
    });
  }

  // Theme / Atmosphere Switcher
  function applyTheme(theme) {
    state.theme = validThemes.includes(theme) ? theme : "sakura";
    document.documentElement.dataset.theme = state.theme;
    localStorage.setItem("wavy-theme", state.theme);
    document.querySelectorAll("[data-theme-choice]").forEach((btn) => {
      const active = btn.dataset.themeChoice === state.theme;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-checked", String(active));
    });
  }

  document.querySelectorAll("[data-theme-choice]").forEach((btn) => {
    btn.addEventListener("click", () => applyTheme(btn.dataset.themeChoice));
  });
  applyTheme(state.theme);

  // Keyboard Shortcuts
  document.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
    if (e.code === "Space") {
      e.preventDefault();
      togglePlay();
    } else if (e.code === "ArrowRight") {
      nextTrack(false);
    } else if (e.code === "ArrowLeft") {
      prevTrack();
    } else if (e.key === "m" || e.key === "M") {
      audio.muted = !audio.muted;
      updateVolumeUI();
    } else if (e.key === "1") {
      switchScene("profile");
    } else if (e.key === "2") {
      switchScene("music");
    } else if (e.key === "3") {
      switchScene("about");
    }
  });

  // Ambient Sakura Petals & Starlight Canvas (Rust WASM accelerated)
  function initAmbientCanvas() {
    if (!ambientCanvas || !ambientCtx) return;
    let width = 0;
    let height = 0;
    let lastTime = 0;

    const resize = () => {
      width = ambientCanvas.width = window.innerWidth;
      height = ambientCanvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener("resize", resize);

    seedPetals(petalsView, width, height);
    initWasmEngine(width, height);

    const tick = (now) => {
      if (!lastTime) lastTime = now;
      const dt = Math.min(0.08, Math.max(0, (now - lastTime) / 1000));
      lastTime = now;

      if (!document.hidden) {
        const tSec = now * 0.001;
        if (wasmEngine) {
          wasmEngine.step_petals(PETAL_COUNT, width, height, dt, tSec);
        } else {
          stepPetalsJS(width, height, dt, tSec);
        }

        ambientCtx.clearRect(0, 0, width, height);
        const isSakura = state.theme === "sakura";
        const rgb = state.theme === "amber" ? "246, 185, 122" : state.theme === "midnight" ? "165, 210, 255" : "244, 182, 208";

        for (let i = 0; i < PETAL_COUNT; i++) {
          const b = i * PETAL_STRIDE;
          const x = petalsView[b];
          const y = petalsView[b + 1];
          const size = petalsView[b + 4];
          const angle = petalsView[b + 5];
          const alpha = petalsView[b + 7];

          ambientCtx.fillStyle = `rgba(${rgb}, ${alpha})`;
          if (isSakura) {
            ambientCtx.save();
            ambientCtx.translate(x, y);
            ambientCtx.rotate(angle);
            ambientCtx.beginPath();
            ambientCtx.ellipse(0, 0, size, size * 0.52, 0, 0, Math.PI * 2);
            ambientCtx.fill();
            ambientCtx.restore();
          } else {
            ambientCtx.beginPath();
            ambientCtx.arc(x, y, size * 0.38, 0, Math.PI * 2);
            ambientCtx.fill();
          }
        }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  // Background Video Autoplay
  function initBackgroundVideo() {
    if (!bgVideo) return;
    bgVideo.muted = true;
    bgVideo.defaultMuted = true;
    bgVideo.loop = true;
    bgVideo.playsInline = true;

    const tryPlay = () => {
      bgVideo.play().catch(() => {});
    };

    tryPlay();
    bgVideo.addEventListener("loadeddata", tryPlay, { once: true });
    bgVideo.addEventListener("canplay", tryPlay, { once: true });
    window.addEventListener("pointerdown", tryPlay, { once: true });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) bgVideo.pause();
      else tryPlay();
    });
  }

  // Subtle Backdrop Parallax
  window.addEventListener("pointermove", (e) => {
    if (!bgStage) return;
    const nx = (e.clientX / window.innerWidth - 0.5) * -14;
    const ny = (e.clientY / window.innerHeight - 0.5) * -10;
    bgStage.style.transform = `translate3d(${nx.toFixed(1)}px, ${ny.toFixed(1)}px, 0) scale(1.06)`;
  });

  // Fast Native Intro Choreography
  function runIntro() {
    const activeTab = sceneTabs.find((t) => t.classList.contains("is-active"));
    updateNavIndicator(activeTab, true);

    if (!curtain || !curtain.animate) {
      if (curtain) curtain.style.display = "none";
      return;
    }

    const lineSpan = curtain.querySelector(".curtain-line span");
    if (lineSpan && lineSpan.animate) {
      lineSpan.animate([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], {
        duration: 360,
        easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        fill: "forwards"
      });
    }

    const fade = curtain.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 320,
      delay: 300,
      easing: "ease-out",
      fill: "forwards"
    });
    fade.onfinish = () => {
      curtain.style.display = "none";
    };

    const profileItems = Array.from(document.querySelectorAll('[data-scene="profile"] [data-stagger]'));
    animateStaggerIn(profileItems);
  }

  // Sakura Neko Interactive Flower Wave & Petal Burst
  function initSakuraNeko() {
    if (!sakuraNeko || !nekoFlower) return;

    const petalTones = ["251, 207, 232", "249, 168, 212", "255, 228, 238", "244, 143, 177"];
    const leafTones = ["190, 242, 100", "134, 239, 172", "163, 230, 53", "110, 231, 183"];
    const burstPetals = [];
    let burstRafId = 0;

    const resizeBurstCanvas = () => {
      if (!nekoBurstCanvas || !nekoBurstCtx) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      nekoBurstCanvas.width = Math.max(1, Math.floor(window.innerWidth * dpr));
      nekoBurstCanvas.height = Math.max(1, Math.floor(window.innerHeight * dpr));
      nekoBurstCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resizeBurstCanvas();
    window.addEventListener("resize", resizeBurstCanvas);

    const drawNotchedPetal = (ctx, x, y, sz, rot, tilt, rgb, alpha) => {
      const flip = 0.36 + 0.64 * Math.abs(Math.cos(tilt));
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.scale(1, flip);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = `rgba(${rgb}, 0.92)`;
      ctx.beginPath();
      ctx.moveTo(0, sz * 0.52);
      ctx.bezierCurveTo(-sz * 0.56, sz * 0.28, -sz * 0.54, -sz * 0.42, -sz * 0.14, -sz * 0.56);
      ctx.lineTo(0, -sz * 0.34);
      ctx.lineTo(sz * 0.14, -sz * 0.56);
      ctx.bezierCurveTo(sz * 0.54, -sz * 0.42, sz * 0.56, sz * 0.28, 0, sz * 0.52);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };

    const drawVeinedLeaf = (ctx, x, y, sz, rot, tilt, rgb, alpha) => {
      const flip = 0.38 + 0.62 * Math.abs(Math.cos(tilt));
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.scale(1, flip);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = `rgba(${rgb}, 0.88)`;
      ctx.beginPath();
      ctx.moveTo(-sz * 0.68, 0);
      ctx.quadraticCurveTo(-sz * 0.12, -sz * 0.44, sz * 0.68, 0);
      ctx.quadraticCurveTo(-sz * 0.12, sz * 0.44, -sz * 0.68, 0);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.42)";
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(-sz * 0.54, 0);
      ctx.lineTo(sz * 0.52, 0);
      ctx.stroke();
      ctx.restore();
    };

    const tickBurst = () => {
      if (!nekoBurstCtx || document.hidden) {
        burstRafId = 0;
        return;
      }
      nekoBurstCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      for (let i = burstPetals.length - 1; i >= 0; i--) {
        const bp = burstPetals[i];
        bp.vx *= 0.985;
        bp.vy += 0.045;
        bp.x += bp.vx + Math.sin(bp.tilt) * 0.45;
        bp.y += bp.vy;
        bp.rot += bp.rotSpeed;
        bp.tilt += bp.tiltSpeed;
        bp.life -= 0.015;
        if (bp.life <= 0) {
          burstPetals.splice(i, 1);
          continue;
        }
        if (bp.isLeaf) drawVeinedLeaf(nekoBurstCtx, bp.x, bp.y, bp.size, bp.rot, bp.tilt, bp.rgb, bp.life * 0.94);
        else drawNotchedPetal(nekoBurstCtx, bp.x, bp.y, bp.size, bp.rot, bp.tilt, bp.rgb, bp.life * 0.94);
      }
      if (burstPetals.length > 0) {
        burstRafId = requestAnimationFrame(tickBurst);
      } else {
        nekoBurstCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
        burstRafId = 0;
      }
    };

    const spawnFlowerBurst = (bx, by) => {
      if (!nekoBurstCtx || document.hidden) return;
      for (let i = 0; i < 11; i++) {
        if (burstPetals.length >= 42) burstPetals.shift();
        const ang = -Math.PI * 0.92 + Math.random() * Math.PI * 1.15;
        const spd = 1.4 + Math.random() * 2.4;
        const isLeaf = i % 4 === 3;
        burstPetals.push({
          x: bx + (Math.random() - 0.5) * 18,
          y: by + (Math.random() - 0.5) * 14,
          vx: Math.cos(ang) * spd + 0.35,
          vy: Math.sin(ang) * spd - 0.6,
          size: (isLeaf ? 9.5 : 7.5) + Math.random() * 5.5,
          rot: Math.random() * Math.PI * 2,
          rotSpeed: (Math.random() - 0.5) * 0.11,
          tilt: Math.random() * Math.PI * 2,
          tiltSpeed: 0.08 + Math.random() * 0.09,
          life: 1,
          isLeaf,
          rgb: isLeaf ? leafTones[i % leafTones.length] : petalTones[i % petalTones.length]
        });
      }
      if (!burstRafId) burstRafId = requestAnimationFrame(tickBurst);
    };

    let nekoAnim = null;
    let flowerAnim = null;
    let swayDir = 1;

    const triggerFlowerWave = (withBurst = true) => {
      const d = swayDir;
      swayDir = -swayDir;

      if (typeof sakuraNeko.animate === "function" && typeof nekoFlower.animate === "function") {
        try { nekoAnim?.cancel(); } catch {}
        try { flowerAnim?.cancel(); } catch {}

        sakuraNeko.classList.add("is-waving");
        sakuraNeko.style.transformOrigin = "50% 94%";
        nekoFlower.style.transformOrigin = "54.15% 64.23%";

        nekoAnim = sakuraNeko.animate(
          [
            { offset: 0.0, transform: "translate3d(0px, 0px, 0) rotate(0deg) scale(1, 1)" },
            { offset: 0.09, transform: `translate3d(0px, 3px, 0) rotate(${d * -3}deg) scale(1.10, 0.87)` },
            { offset: 0.22, transform: `translate3d(${d * -10}px, -6px, 0) rotate(${d * -9.5}deg) scale(0.95, 1.08)` },
            { offset: 0.39, transform: `translate3d(${d * 11}px, -5px, 0) rotate(${d * 9}deg) scale(1.05, 0.95)` },
            { offset: 0.55, transform: `translate3d(${d * -7.5}px, -3px, 0) rotate(${d * -6.5}deg) scale(0.98, 1.04)` },
            { offset: 0.7, transform: `translate3d(${d * 5.5}px, -1.5px, 0) rotate(${d * 4.5}deg) scale(1.02, 0.98)` },
            { offset: 0.84, transform: `translate3d(${d * -2.5}px, 0.5px, 0) rotate(${d * -2}deg) scale(1.01, 0.99)` },
            { offset: 1.0, transform: "translate3d(0px, 0px, 0) rotate(0deg) scale(1, 1)" }
          ],
          { duration: 1220, easing: "cubic-bezier(0.28, 0.84, 0.42, 1)", fill: "none" }
        );

        flowerAnim = nekoFlower.animate(
          [
            { offset: 0.0, transform: "rotate(0deg) scale(1, 1)" },
            { offset: 0.11, transform: `rotate(${d * -12}deg) scale(1.05, 0.96)` },
            { offset: 0.26, transform: `rotate(${d * -26}deg) scale(1.07, 1.04)` },
            { offset: 0.43, transform: `rotate(${d * 25}deg) scale(1.06, 1.04)` },
            { offset: 0.59, transform: `rotate(${d * -19}deg) scale(1.04, 1.02)` },
            { offset: 0.74, transform: `rotate(${d * 13}deg) scale(1.02, 1.01)` },
            { offset: 0.87, transform: `rotate(${d * -6}deg) scale(1.01, 1)` },
            { offset: 0.94, transform: `rotate(${d * 2.5}deg) scale(1, 1)` },
            { offset: 1.0, transform: "rotate(0deg) scale(1, 1)" }
          ],
          { duration: 1280, easing: "cubic-bezier(0.28, 0.84, 0.42, 1)", fill: "none" }
        );

        flowerAnim.onfinish = () => sakuraNeko.classList.remove("is-waving");
      }

      if (withBurst) {
        const pr = sakuraNeko.getBoundingClientRect();
        if (pr.width > 0 && pr.height > 0) {
          spawnFlowerBurst(pr.left + pr.width * 0.72, pr.top + pr.height * 0.34);
        }
      }
    };

    sakuraNeko.addEventListener("click", () => triggerFlowerWave(true));
    setTimeout(() => triggerFlowerWave(false), 950);
  }

  // Auto-play Track #1 on entry (with clean first-gesture unlock fallback)
  function initAutoPlay() {
    if (!playlist.length) return;
    state.isNewTrack = false;
    syncTrackUI();
    syncMediaSession();

    const cleanupUnlock = () => {
      window.removeEventListener("pointerdown", onFirstGesture, true);
      window.removeEventListener("touchstart", onFirstGesture, true);
      window.removeEventListener("keydown", onFirstGesture, true);
    };

    const onFirstGesture = (e) => {
      if (e.target && e.target.closest && e.target.closest('[data-action="toggle-play"]')) {
        cleanupUnlock();
        return;
      }
      if (audio.paused) {
        playCurrent();
      }
      cleanupUnlock();
    };

    audio.addEventListener(
      "play",
      () => {
        if (autoplayPrompt) autoplayPrompt.hidden = true;
        cleanupUnlock();
      },
      { once: true }
    );

    if (autoplayPrompt) {
      autoplayPrompt.addEventListener("click", (e) => {
        e.stopPropagation();
        playCurrent();
      });
    }

    const p = audio.play();
    if (p && typeof p.then === "function") {
      p.catch(() => {
        if (autoplayPrompt) autoplayPrompt.hidden = false;
        window.addEventListener("pointerdown", onFirstGesture, { capture: true, passive: true });
        window.addEventListener("touchstart", onFirstGesture, { capture: true, passive: true });
        window.addEventListener("keydown", onFirstGesture, { capture: true });
      });
    }
  }

  // Init
  initMediaSessionHandlers();
  updateCategoryCounts();
  renderPlaylist();
  initAnimatedButtons();
  initAmbientCanvas();
  initBackgroundVideo();
  initSakuraNeko();
  initSoundCloudEngine();
  initAutoPlay();
  requestAnimationFrame(renderVisualizer);
  window.addEventListener("resize", () => {
    const activeTab = sceneTabs.find((t) => t.classList.contains("is-active"));
    updateNavIndicator(activeTab, true);
  });

  const initialHash = window.location.hash.replace("#", "");
  if (["profile", "music", "about"].includes(initialHash) && initialHash !== "profile") {
    switchScene(initialHash, true);
  }
  runIntro();
})();
