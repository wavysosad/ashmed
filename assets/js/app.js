(() => {
  const playlist = Array.isArray(window.WAVY_PLAYLIST) ? window.WAVY_PLAYLIST : [];
  const hasAnime = typeof window.anime === "function";

  const state = {
    currentScene: "profile",
    isTransitioning: false,
    currentIndex: 0,
    isNewTrack: true,
    isShuffle: false,
    repeatMode: "off", // off | all | one
    searchQuery: "",
    theme: localStorage.getItem("wavy-theme") || "alpine"
  };

  // DOM Elements
  const body = document.body;
  const curtain = document.getElementById("intro-curtain");
  const bgStage = document.getElementById("bg-stage");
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

  // Mini Player
  const miniPlayer = document.getElementById("mini-player");
  const miniSongName = document.getElementById("mini-song-name");

  // Canvas Visualizer & Ambient Snow/Stars
  const vizCanvas = document.getElementById("visualizer-canvas");
  const vizCtx = vizCanvas ? vizCanvas.getContext("2d") : null;
  const ambientCanvas = document.getElementById("ambient-canvas");
  const ambientCtx = ambientCanvas ? ambientCanvas.getContext("2d") : null;

  let audioCtx = null;
  let analyser = null;
  let freqData = null;
  let isScrubbing = false;
  let scrubRatio = 0;
  let pendingSeekRatio = null;
  let discAngle = 0;
  let discVelocity = 0;
  let lastDiscTime = 0;

  function tickVinylSpin(now) {
    if (!lastDiscTime) lastDiscTime = now;
    const dt = Math.min(0.1, Math.max(0, (now - lastDiscTime) / 1000));
    lastDiscTime = now;

    const targetVel = !audio.paused && !audio.ended ? 28 : 0;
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
    if (immediate || !hasAnime) {
      navIndicator.style.transform = `translateX(${x}px)`;
      navIndicator.style.width = `${w}px`;
      return;
    }
    window.anime({
      targets: navIndicator,
      translateX: x,
      width: w,
      duration: 460,
      easing: "spring(1, 82, 13, 0)"
    });
  }

  function updateMiniPlayerVisibility() {
    if (!miniPlayer) return;
    const show = state.currentScene === "about" || (state.currentScene === "profile" && !audio.paused);
    miniPlayer.classList.toggle("is-visible", show && state.currentScene === "about");
    miniPlayer.setAttribute("aria-hidden", String(!(show && state.currentScene === "about")));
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

    if (!hasAnime) {
      outPanel.hidden = true;
      outPanel.classList.remove("is-active");
      inPanel.hidden = false;
      inPanel.classList.add("is-active");
      finalize();
      return;
    }

    const outItems = outPanel.querySelectorAll("[data-stagger]");
    const inItems = inPanel.querySelectorAll("[data-stagger]");

    const tl = window.anime.timeline({
      complete: finalize
    });

    tl.add({
      targets: outItems.length ? outItems : outPanel,
      opacity: [1, 0],
      translateY: [0, -18],
      scale: [1, 0.97],
      duration: 240,
      delay: window.anime.stagger(25),
      easing: "easeInCubic"
    })
      .add(
        {
          targets: sceneVeil,
          opacity: [0, 0.55, 0],
          duration: 380,
          easing: "easeInOutSine"
        },
        "-=140"
      )
      .add({
        targets: inPanel,
        duration: 1,
        begin: () => {
          outPanel.hidden = true;
          outPanel.classList.remove("is-active");
          inPanel.hidden = false;
          inPanel.classList.add("is-active");
          window.anime.set(inItems, { opacity: 0, translateY: 24, scale: 0.98 });
        }
      })
      .add(
        {
          targets: inItems.length ? inItems : inPanel,
          opacity: [0, 1],
          translateY: [24, 0],
          scale: [0.98, 1],
          duration: 520,
          delay: window.anime.stagger(65),
          easing: "cubicBezier(0.22, 1, 0.36, 1)"
        },
        "-=120"
      );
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
        const dx = ((x / rect.width) - 0.5) * 10;
        const dy = ((y / rect.height) - 0.5) * 8;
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

  // Audio Visualizer setup (safe fallback if Web Audio is blocked)
  function ensureVisualizer() {
    if (analyser || !window.AudioContext && !window.webkitAudioContext) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      audioCtx = new Ctx();
      const source = audioCtx.createMediaElementSource(audio);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      source.connect(analyser);
      analyser.connect(audioCtx.destination);
      freqData = new Uint8Array(analyser.frequencyBinCount);
    } catch {
      analyser = null;
    }
  }

  function renderVisualizer(time) {
    if (vizCtx && vizCanvas) {
      const w = vizCanvas.width;
      const h = vizCanvas.height;
      vizCtx.clearRect(0, 0, w, h);
      const bars = 28;
      const gap = 5;
      const barW = (w - gap * (bars - 1)) / bars;

      if (analyser && freqData && !audio.paused) {
        analyser.getByteFrequencyData(freqData);
      }

      const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#f7c948";
      for (let i = 0; i < bars; i++) {
        let ratio = 0.14;
        if (!audio.paused) {
          if (analyser && freqData) {
            ratio = Math.max(0.14, freqData[i % freqData.length] / 255);
          } else {
            ratio = 0.22 + 0.55 * Math.abs(Math.sin(time * 0.0045 + i * 0.48));
          }
        } else {
          ratio = 0.12 + 0.08 * Math.sin(time * 0.002 + i * 0.4);
        }
        const bh = Math.max(4, ratio * (h - 6));
        const x = i * (barW + gap);
        const y = (h - bh) / 2;
        vizCtx.fillStyle = accent;
        vizCtx.globalAlpha = audio.paused ? 0.35 : 0.85;
        vizCtx.beginPath();
        vizCtx.roundRect(x, y, barW, bh, 3);
        vizCtx.fill();
      }
      vizCtx.globalAlpha = 1;
    }
    requestAnimationFrame(renderVisualizer);
  }

  // Track Metadata & Playlist Rendering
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
      .filter(({ track }) => !q || track.name.toLowerCase().includes(q) || track.artist.toLowerCase().includes(q));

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

  function loadTrack(index, autoplay = false) {
    if (!playlist.length) return;
    state.currentIndex = (index + playlist.length) % playlist.length;
    const track = playlist[state.currentIndex];
    state.isNewTrack = false;
    audio.src = safeAudioSrc(track.src);
    audio.load();
    if (progressFill) progressFill.style.width = "0%";
    if (progressThumb) progressThumb.style.left = "0%";
    if (currentTimeEl) currentTimeEl.textContent = "0:00";
    if (durationEl) durationEl.textContent = "0:00";
    syncTrackUI();

    if (autoplay) {
      playCurrent();
    }
  }

  function playCurrent() {
    ensureVisualizer();
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    if (state.isNewTrack || !audio.src) {
      loadTrack(state.currentIndex, false);
    }
    audio.play().catch(() => {});
  }

  function togglePlay() {
    if (audio.paused) {
      playCurrent();
    } else {
      audio.pause();
    }
  }

  function kickIcon(selector, dx) {
    if (!hasAnime) return;
    window.anime({
      targets: `${selector} svg`,
      translateX: [0, dx, 0],
      duration: 260,
      easing: "easeOutQuad"
    });
  }

  function nextTrack(fromEnded = false) {
    if (fromEnded && state.repeatMode === "one") {
      audio.currentTime = 0;
      playCurrent();
      return;
    }
    let nextIdx = state.currentIndex + 1;
    if (state.isShuffle && playlist.length > 1) {
      do {
        nextIdx = Math.floor(Math.random() * playlist.length);
      } while (nextIdx === state.currentIndex);
    } else if (nextIdx >= playlist.length) {
      if (fromEnded && state.repeatMode === "off") {
        audio.pause();
        audio.currentTime = 0;
        return;
      }
      nextIdx = 0;
    }
    kickIcon(".btn-next", 5);
    loadTrack(nextIdx, true);
  }

  function prevTrack() {
    if (audio.currentTime > 3) {
      audio.currentTime = 0;
      return;
    }
    kickIcon(".btn-prev", -5);
    loadTrack(state.currentIndex - 1, true);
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
  }

  // Audio Events
  audio.volume = 0.85;
  updateVolumeUI();

  audio.addEventListener("play", () => {
    body.classList.add("is-playing");
    if (homeDeckState) homeDeckState.textContent = "Đang Phát";
  });

  audio.addEventListener("pause", () => {
    body.classList.remove("is-playing");
    if (homeDeckState) homeDeckState.textContent = "Tạm Dừng";
  });

  const syncDurationUI = () => {
    if (durationEl && Number.isFinite(audio.duration) && audio.duration > 0) {
      durationEl.textContent = formatTime(audio.duration);
    }
  };

  audio.addEventListener("loadedmetadata", () => {
    syncDurationUI();
    if (pendingSeekRatio !== null && Number.isFinite(audio.duration) && audio.duration > 0) {
      audio.currentTime = pendingSeekRatio * audio.duration;
      pendingSeekRatio = null;
    }
  });
  audio.addEventListener("durationchange", syncDurationUI);
  audio.addEventListener("canplay", syncDurationUI);

  audio.addEventListener("timeupdate", () => {
    if (isScrubbing || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
    const pct = (audio.currentTime / audio.duration) * 100;
    if (progressFill) progressFill.style.width = `${pct}%`;
    if (progressThumb) progressThumb.style.left = `${pct}%`;
    if (progressTrack) progressTrack.setAttribute("aria-valuenow", String(Math.round(pct)));
    if (currentTimeEl) currentTimeEl.textContent = formatTime(audio.currentTime);
  });

  audio.addEventListener("ended", () => nextTrack(true));

  // Progress Bar Scrubbing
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
      if (currentTimeEl && Number.isFinite(audio.duration) && audio.duration > 0) {
        currentTimeEl.textContent = formatTime(ratio * audio.duration);
      }
    };

    const updateTooltip = (ratio) => {
      if (!progressTooltip) return;
      progressTooltip.style.left = `${ratio * 100}%`;
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        progressTooltip.textContent = formatTime(ratio * audio.duration);
      }
    };

    const commitSeek = (ratio) => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        audio.currentTime = ratio * audio.duration;
        pendingSeekRatio = null;
      } else {
        pendingSeekRatio = ratio;
        if (!audio.src) loadTrack(state.currentIndex, false);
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
      if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
      if (e.key === "ArrowRight") {
        e.preventDefault();
        e.stopPropagation();
        audio.currentTime = Math.min(audio.duration, audio.currentTime + 5);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        e.stopPropagation();
        audio.currentTime = Math.max(0, audio.currentTime - 5);
      }
    });
  }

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
    state.theme = theme;
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("wavy-theme", theme);
    document.querySelectorAll("[data-theme-choice]").forEach((btn) => {
      const active = btn.dataset.themeChoice === theme;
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

  // Ambient Snow / Starlight Canvas
  function initAmbientCanvas() {
    if (!ambientCanvas || !ambientCtx) return;
    let width = 0;
    let height = 0;
    const count = 48;
    const particles = [];

    const resize = () => {
      width = ambientCanvas.width = window.innerWidth;
      height = ambientCanvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener("resize", resize);

    for (let i = 0; i < count; i++) {
      particles.push({
        x: Math.random() * width,
        y: Math.random() * height,
        r: 0.8 + Math.random() * 2.1,
        vx: -0.25 + Math.random() * 0.5,
        vy: 0.25 + Math.random() * 0.65,
        alpha: 0.2 + Math.random() * 0.55
      });
    }

    const tick = () => {
      if (!document.hidden) {
        ambientCtx.clearRect(0, 0, width, height);
        const color = state.theme === "aurora" ? "246, 198, 120" : state.theme === "midnight" ? "165, 220, 255" : "255, 255, 255";
        particles.forEach((p) => {
          p.x += p.vx;
          p.y += p.vy;
          if (p.y > height + 8) {
            p.y = -8;
            p.x = Math.random() * width;
          }
          if (p.x > width + 8) p.x = -8;
          if (p.x < -8) p.x = width + 8;
          ambientCtx.fillStyle = `rgba(${color}, ${p.alpha})`;
          ambientCtx.beginPath();
          ambientCtx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
          ambientCtx.fill();
        });
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  // Subtle Backdrop Parallax
  window.addEventListener("pointermove", (e) => {
    if (!bgStage) return;
    const nx = (e.clientX / window.innerWidth - 0.5) * -14;
    const ny = (e.clientY / window.innerHeight - 0.5) * -10;
    bgStage.style.transform = `translate3d(${nx.toFixed(1)}px, ${ny.toFixed(1)}px, 0) scale(1.06)`;
  });

  // Intro Choreography
  function runIntro() {
    const activeTab = sceneTabs.find((t) => t.classList.contains("is-active"));
    updateNavIndicator(activeTab, true);

    if (!hasAnime) {
      if (curtain) curtain.style.display = "none";
      return;
    }

    const profileItems = document.querySelectorAll('[data-scene="profile"] [data-stagger]');
    window.anime.set(profileItems, { opacity: 0, translateY: 22 });

    const tl = window.anime.timeline();
    tl.add({
      targets: ".curtain-line span",
      scaleX: [0, 1],
      duration: 520,
      easing: "easeInOutQuart"
    })
      .add({
        targets: curtain,
        opacity: [1, 0],
        duration: 420,
        easing: "easeOutCubic",
        complete: () => {
          if (curtain) curtain.style.display = "none";
        }
      })
      .add(
        {
          targets: profileItems,
          opacity: [0, 1],
          translateY: [22, 0],
          duration: 620,
          delay: window.anime.stagger(75),
          easing: "cubicBezier(0.22, 1, 0.36, 1)"
        },
        "-=260"
      );
  }

  // Init
  loadTrack(0, false);
  renderPlaylist();
  initAnimatedButtons();
  initAmbientCanvas();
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
