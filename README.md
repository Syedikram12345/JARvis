# JARVIS · desktop companion

A small, transparent, jelly-like presence on your Windows desktop. No dashboard, no API key, no subscription. Built with Electron, React, and Windows’ built-in speech APIs. It is still software running as a process; the difference is that it lives as a floating overlay and tray icon, not a conventional application window.

## Run it on Windows

**Portable executable:** download `JARVIS-Windows-x64` from a successful **Build Windows companion** workflow run on this repository’s Actions page, extract it, and run `JARVIS-Portable-0.9.0.exe`. No installation is required. Builds are unsigned; verify the source and follow your device’s security policy. An installer is also included for users who prefer it.

**From source:** install Node.js 22 or newer, download/clone this repository, and double-click `Start-JARVIS.cmd`. On first run it installs the locked npm dependencies, builds the interface, and launches the companion. This requires internet access for the initial dependency installation, but normal voice and basic commands do not.

**Developer commands:**

```powershell
npm ci
npm run desktop
# or build and run the packaged UI from source:
npm run build:speech
npm run build
npx electron .
```

Only a small animated jelly stays on your desktop—no permanent toolbar or dashboard. Click it to mute or unmute the mic, drag the jelly itself to move it (it stretches and settles as you drag), and right-click it for settings, typed commands, owner controls, hide, or quit. The tray menu provides the same controls.

The installer can prefill a name. Both builds show the first-launch setup so you can choose local AI and the natural voice before the first spoken greeting. “Boss” is the default name. Change the name later in Settings. After setup, the local microphone starts with JARVIS by default. Right-click the jelly or use the tray menu to mute it; that choice survives restarts. You can also opt out at first launch of the portable version.

Keyboard shortcuts: **Ctrl+Shift+J** shows/hides JARVIS, **Ctrl+Shift+L** starts/stops listening, **Ctrl+Shift+S** opens settings, and **Ctrl+Shift+T** opens typed commands. **Escape** returns to just the jelly. Shortcuts work globally on Windows unless another application has claimed them; the tray and right-click menus remain available.

## Free, local voice

Windows speech recognition and speech synthesis use `System.Speech` through a small bundled .NET Framework helper. The helper is compiled from the source in this repository using the Windows .NET Framework compiler; it does not change PowerShell execution policy. Normal Windows listening has no cloud transcription, key or per-request charge. JARVIS uses installed Windows SAPI voices; quality and available languages depend on your computer. It does not promise a paid neural-voice service’s sound quality. Recognition prefers your Windows culture, then another installed dialect of the same language, then an installed English recognizer. For example, an en-IN computer with only en-US speech installed uses en-US without changing Windows settings.

1. In **Windows Settings → System → Sound**, select your default microphone and check its input level.
2. In **Privacy & security → Microphone**, allow desktop applications to access the microphone.
3. Install a speech-capable language under **Time & language → Language & region**. An installed display language alone may not include a SAPI recognizer. Restart JARVIS after changing speech components.
4. Open JARVIS settings and choose **Test microphone**. This measures live input locally and stops automatically; it never sends audio anywhere.
5. Choose an installed voice and **Test voice**. Unmute the microphone from the jelly menu if it is muted.

If no recognizer is installed, the program shows a setup error instead of pretending it is listening. Full dictation pauses during replies. With voice interruption enabled, only the local “Jarvis, stop” grammar is active while it speaks. Say **stop listening** or click the microphone button to stop. Voice is not speaker authentication; turn it off around untrusted audio.

The browser preview is different: it cannot access Windows speech APIs or operate your PC. It uses the browser’s speech-recognition service where supported; that service may require internet or be disabled. Embedded previews may also block microphone permission. Open the preview in its own browser tab or use the Windows companion. The microphone meter can distinguish blocked/no audio input from a failing browser speech service.

The Windows app plays a short system sound when its window first opens (subject to Windows sound/volume settings). Say “Hey Jarvis” or “Hi Jarvis” while its microphone is enabled for a quick local greeting. This is an active mic session, not a separate wake-word service. Muting or quitting stops it; the app pauses recognition while speaking and in settings.

## Settings

**User settings:** jelly color, installed voice, speaking pace, volume, always-on-top preference, microphone diagnostics, and setup help. Preferences persist on this computer. Appearance preferences also work in the browser preview.

**Owner controls (local admin panel):** allow or disable app opening, websites/search, clipboard writes, and note saving; optionally select an installed local Ollama model. Open it from User settings or the tray menu.

These are local preference controls, **not an authentication boundary and not a remote fleet-management panel**. Anyone using the same Windows account can change them. The software does not give the repository owner secret access to other people’s devices, microphone, or settings.

## Commands

```text
What time is it?
What can you do?
Open calculator
Open notepad
Open browser
Open https://www.wikipedia.org
Search the web for space exploration
Take a note remember to take a break
Copy hello world
System info
Open settings
Confirm
Cancel
Stop listening
```

Exact known ordinary app and public homepage commands open immediately if enabled. Arbitrary websites, private or sensitive actions, clipboard changes, and model-proposed actions still require short-lived, single-use approval. Disabling a capability cancels pending approvals and prevents the underlying native action, not just its UI. Notes also require confirmation and are appended locally; existing files are not overwritten.

## Launcher and message drafts

Try “Open YouTube,” “Search YouTube for Kashmiri cooking,” “Open Chrome,” or “Open GitHub.” Other common sites include Gmail, WhatsApp Web, Wikipedia, and Reddit. Supported Windows apps include Chrome, Edge, Notepad, Calculator, Paint, File Explorer, and Task Manager. JARVIS uses standard install paths and asks before launching; it never runs arbitrary shell commands.

For a reviewable draft, use the text box: “Draft email to alex@example.com subject Friday message Are we still on for Friday?” or “Draft WhatsApp to +911234567890 message See you Friday.” Confirm opening the draft. Your browser opens Gmail or WhatsApp with the text filled in. Sign in to your account, review the recipient and content, and press Send yourself. The draft text is passed to the selected service when you open it; JARVIS does not send the message.

## Study mode, private file search, and voice controls

- **Study:** say “Start study mode” for a 25-minute focus timer and, if you have saved notes, an option to open them. Say “Open study notes” to open the notes saved by JARVIS (after confirmation), or “Start quiz” for a Computer Fundamentals question. Say “Show answer,” “Next question,” or “Stop study mode” as needed. The quiz uses preset questions; it does not read your files or require AI.
- **Find a file:** in **Settings → Private file search**, choose specific local folders. Say “Find my syllabus,” then “Open result one” and confirm. JARVIS searches PDF, text, and Markdown filenames only, skips links and hidden folders, and does not read document contents. Removing a folder revokes that access.
- **Interrupt:** while listening is enabled, say “Jarvis, stop” during a reply. An English Windows recognizer listens for that phrase only during speech. Speaker echo can cause misses or false stops; Ctrl+Shift+Space is the keyboard fallback. Turn the spoken interruption off in **Settings → Startup and voice controls** if needed.
- **Talk once:** press **Ctrl+Shift+Space** or choose **Talk once** in the tray. When muted it opens the mic for one request (or up to 12 seconds), then returns to muted. It does not change your saved mic setting.
- **Optional startup:** in the Windows package, turn on **Launch at Windows sign-in** in Settings if you want it. It’s off by default. Keep the portable executable in the same location once enabled, or use the installer for a stable path.

## Local reminders

Use the Windows app’s voice or text box:

- “Remind me in ten minutes to stretch.”
- “Remind me tomorrow at seven PM to revise Computer Fundamentals.”
- “List reminders.”
- “Cancel reminder 1.”

Use AM/PM or a full 24-hour time like 19:00. If you omit the day, JARVIS chooses the next occurrence and says the date and time back. Reminders do not require Ollama, Kokoro, or internet. They are saved locally in `reminders.json` in JARVIS’s app-data folder. Keep JARVIS running in the tray for on-time notifications. It checks for missed reminders after the computer wakes or the app is reopened; the app does not wake the computer or run while fully closed. Allow JARVIS notifications in Windows to see alerts.

## First-minute voice check

On first launch or in **Settings → Voice check**, press **Listen for this phrase**, then speak when you see **Listening**. Practice does not run any command or send audio online. JARVIS shows the Windows transcript. When a misheard phrase is safe to save, **Save this correction** associates that exact phrase with the practice command on this PC. Remove corrections in the same panel. This is not voice-model retraining and never grants new permissions or bypasses any confirmation required by the normal action policy. Use **Test speaker** to check output separately.

Say **“Start exam prep”** to start a 25-minute focus timer and hear the first offline Computer Fundamentals question. If JARVIS notes exist, it asks before opening them. **“Who made you?”** is answered directly: “I’m JARVIS, a Windows assistant created by Syed.”

## Choose web or offline answers

Say **“Look up [question]”** for source excerpts and links, or **“Answer offline: [question]”** to use the local model without a web request. **“Use the web this time”** and **“Stay offline”** choose the route for the next question only. Web lookup is off unless you add a [Tavily Free Plan key](https://docs.tavily.com/sdk/javascript/quick-start) and opt in. Search sends the query text to Tavily, not audio; free usage limits apply. You can explicitly save a default for typed questions in Settings. Voice does not automatically inherit the typed web preference.

**Why this answer?** explains whether the app used an offline command, an unchecked model answer, or web results. JARVIS shows source cards and does not treat search results or a model opinion as a certainty score. Mark a reply helpful, wrong or misheard, and edit and retry if necessary; feedback doesn't train or persist anything by itself.

## Speech recognition and online conversation

Windows speech works locally with no account. JARVIS has a dedicated grammar for its name and frequent commands, plus normal dictation. If recognition is uncertain, it asks for a repeat instead of guessing. **Last request** shows the words it heard and which ones it interpreted. The compact jelly is 140×158; listening and speaking remain visible without a Thinking label. In **Settings → Speech recognition**, choose an installed language such as **en-IN** if available. This is separate from the Windows voice used to read replies.

As an optional fallback, **Settings → Speech recognition → Optional online transcription** can send **Talk once** audio to [Groq Whisper](https://console.groq.com/docs/speech-to-text). Use a manually created [Groq Free Plan account](https://console.groq.com/docs/rate-limits) key only; free limits apply and keys from paid accounts can incur charges. JARVIS has no checkout and does not upgrade your plan. Enable **Allow online speech when I start it** only if you want this. Then press **Ctrl+Shift+Space** or choose **Talk once** from the right-click/tray menu. At most one short clip is uploaded per deliberate activation. For hands-free recognition, choose **Start online conversation** in the jelly/right-click menu or chat, or ask for it by voice, and approve the session notice. Speak successive requests without pressing another button. The microphone records short clips between replies; silence is skipped, but nearby speech may be captured. Say **stop listening** to mute or **stop conversation** to end the online session and return to the existing local mic preference. While a session is active, important actions ask for the explicit phrase **JARVIS confirm** or **JARVIS cancel** (buttons also work). Mute, hide, close, quit, lock or suspend ends the grant; it is also bounded to 10 minutes, 90 seconds without an upload, or 24 clips. No upload resumes after restart or automatic retry after an error. Normal listening never uploads audio. The key is stored with Windows secure storage; the recording is not saved by JARVIS. Remove the key or switch the option off at any time. Open-ended answers still use your configured local Ollama model.

## Faster, clearer replies

Common greetings, time and date, approved app/site commands, and local notes and reminders run without Ollama. Open-ended questions stream text from the local model as it arrives. JARVIS keeps spoken answers shorter and reads typed replies silently by default; Settings can turn typed speech back on. The jelly’s eyes and mouth follow listening, speaking, and mute. Open **Last request** in chat to inspect the heard or typed request, whether it used the local model or a built-in command, and the time to prepare the answer. This receipt is held in the current window only.

### Private memory

“Remember my editor is VS Code,” “Recall my editor,” “What do you remember?” and “Forget my editor.” JARVIS saves only facts you explicitly tell it to remember. It rejects obvious credentials and never sends the memory file to the model. Saved facts are local and not encrypted; do not store secrets.

## One-step local AI and natural voice setup

On 64-bit Windows, choose **Set up local AI and voice** on first launch or in Settings. JARVIS checks running services and known installations before it adds anything. After you approve, it uses Windows Package Manager where needed, downloads the light local Qwen 2.5 1.5B model only if it is missing, and prepares the CPU build of Kokoro. A clean setup can take several GB and needs internet during installation. No paid API or cloud account is required. Basic commands still work without this setup.

When setup succeeds, JARVIS selects an available U.S. English Kokoro voice, preferring Michael, without changing the speech engine you chose. Built-in Windows voice is the default for a fresh setup. JARVIS only starts the prepared Kokoro service on later launches if your selected engine can use it. Owned services bind to loopback and are stopped when JARVIS quits; already running services are reused and not stopped. Switch off **Start configured local services with JARVIS** in Settings to disable future automatic launches. JARVIS does not download new dependencies on routine startup. It checks trusted standard locations and cannot reuse every custom install.

## Optional local AI

Basic commands and greetings such as “Hi, Jarvis” work without a model. General AI answers still need Ollama running with an installed model; the app reports connection, missing-model, and timeout problems separately. For contextual conversation:

1. Install [Ollama for Windows](https://ollama.com/download/windows) and start it.
2. Install a model your PC can run, for example `ollama pull qwen2.5:3b`. This initial download requires internet and disk space; performance depends on your RAM and CPU/GPU.
3. In JARVIS **User settings → Conversation model**, select **Check connection**, then select the installed model. Automatic selection uses the first installed model.
4. Click the jelly once to start listening. Voice replies stay on the jelly; chat does not pop open. Say “Jarvis, open chat” or choose **Open chat** from the right-click menu when you want text. You can approve a proposed action by saying “confirm” or reject it with “cancel.” Ask a question, then a follow-up such as “make that shorter.” **New conversation** clears the session memory; changing the model or name also resets it. Escape cancels a pending reply.

JARVIS connects only to `http://127.0.0.1:11434`. Recent conversation stays in memory, not on disk, and is bounded rather than permanent memory. It does not install services or download models for you. Model licenses and hardware requirements differ; you use your own RAM, compute, and electricity rather than a paid API. Quality depends on the selected model and is not guaranteed to match ChatGPT. Local cold starts can exceed the reply timeout; warm the model in Ollama and retry if necessary.

The model can propose opening an approved app or public HTTPS site, copying text, or saving a note. JARVIS validates the proposal, checks your permissions, and asks for confirmation before executing it. It cannot perform arbitrary “all tasks,” read your files, run generated code, or control other apps freely. Web searches open a browser; they do not give the model live browsing or page-reading capabilities.

## Optional natural voice

Built-in Windows speech remains available without extra services. For a more natural neural voice, separately install and run [Kokoro-FastAPI](https://github.com/remsky/Kokoro-FastAPI#readme) locally. Follow that project's current Windows CPU setup instructions (Python, Git, and `uv`; model download; `start-cpu.ps1`), then leave it running on `http://127.0.0.1:8880`.

In JARVIS **User settings**, choose **Check connection**, select a **Neural voice**, and use **Test voice**. The default **Auto · neural when available, otherwise Windows** mode falls back to built-in Windows speech when the local service is unavailable or takes more than about three seconds; **Natural · local Kokoro** reports an error rather than silently falling back. **Built-in Windows voice** bypasses Kokoro. Volume, pace, and stop controls apply to neural playback too. Kokoro receives reply text only; generated WAV audio stays in memory. The initial service/model setup needs internet, but synthesis afterwards is local and requires no paid API key. Neither Ollama nor Kokoro is bundled in the Windows installer.

## Build and verify

```powershell
npm ci
npm test
npm run build
npx playwright install chromium
npm run test:ui
npm run dist:win
```

`dist:win` produces portable and NSIS executables in `release/`. Run the Windows workflow to build on Windows rather than requiring Wine on Linux. Browser tests use explicit isolated native/voice test doubles. Passing them does not prove a physical microphone, installed SAPI recognizer, voice quality, or native Windows actions work on your machine. Windows CI validates the build and speech-worker protocol; real-device voice testing remains necessary.

## Privacy & boundaries

- Windows microphone audio is processed locally, not recorded or uploaded. Mute from the jelly or tray menu; the choice is saved. The diagnostic stops after six seconds or when its panel closes.
- Windows recognition and default speech output stay local. Optional Groq transcription uploads only deliberately authorized short audio clips. The optional Ollama and Kokoro connections are loopback-only. Web searches open the system browser only after confirmation.
- Preferences and plaintext notes are in Electron’s per-user application-data directory. No cloud account is required.
- Renderer sandboxing, context isolation, validated IPC, fixed executable paths, HTTPS validation, and single-use approvals remain enforced.
- No arbitrary shell, purchases, deletion, hidden remote management, full mouse/keyboard automation, background wake word, or unrestricted computer control.
- This early Windows-first version is not a movie-level AI. Local model quality, speech support, and hardware vary.

MIT licensed. Independent project, not affiliated with Marvel or Microsoft.
