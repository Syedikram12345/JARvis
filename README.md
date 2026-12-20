# JARVIS · desktop companion

A small, transparent, jelly-like presence on your Windows desktop. No dashboard, no API key, no subscription. Built with Electron, React, and Windows’ built-in speech APIs. It is still software running as a process; the difference is that it lives as a floating overlay and tray icon, not a conventional application window.

## Run it on Windows

**Portable executable:** download `JARVIS-Windows-x64` from a successful **Build Windows companion** workflow run on this repository’s Actions page, extract it, and run `JARVIS-Portable-0.2.0.exe`. No installation is required. Builds are unsigned; verify the source and follow your device’s security policy. An installer is also included for users who prefer it.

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

Only a small animated jelly stays on your desktop—no permanent toolbar or dashboard. Click it to listen, drag the jelly itself to move it (it stretches and settles as you drag), and right-click it for settings, typed commands, owner controls, hide, or quit. The tray menu provides the same controls.

The installer asks what JARVIS should call you. On its first launch it says “Welcome, [name].” The portable version asks on first launch instead; “Boss” is the default. Change the name later in Settings. Your microphone stays off until requested.

Keyboard shortcuts: **Ctrl+Shift+J** shows/hides JARVIS, **Ctrl+Shift+L** starts/stops listening, **Ctrl+Shift+S** opens settings, and **Ctrl+Shift+T** opens typed commands. **Escape** returns to just the jelly. Shortcuts work globally on Windows unless another application has claimed them; the tray and right-click menus remain available.

## Free, local voice

Windows speech recognition and speech synthesis use `System.Speech` through a small bundled .NET Framework helper. The helper is compiled from the source in this repository using the Windows .NET Framework compiler; it does not change PowerShell execution policy. There is no cloud transcription, no key, and no per-request charge. JARVIS uses installed Windows SAPI voices; quality and available languages depend on your computer. It does not promise a paid neural-voice service’s sound quality. Recognition prefers your Windows culture, then another installed dialect of the same language, then an installed English recognizer. For example, an en-IN computer with only en-US speech installed uses en-US without changing Windows settings.

1. In **Windows Settings → System → Sound**, select your default microphone and check its input level.
2. In **Privacy & security → Microphone**, allow desktop applications to access the microphone.
3. Install a speech-capable language under **Time & language → Language & region**. An installed display language alone may not include a SAPI recognizer. Restart JARVIS after changing speech components.
4. Open JARVIS settings and choose **Test microphone**. This measures live input locally and stops automatically; it never sends audio anywhere.
5. Choose an installed voice and **Test voice**. Click the jelly to listen.

If no recognizer is installed, the program shows a setup error instead of pretending it is listening. Recognition pauses during replies to avoid hearing itself. Say **stop listening** or click the microphone button to stop. Voice is not speaker authentication; turn it off around untrusted audio.

The browser preview is different: it cannot access Windows speech APIs or operate your PC. It uses the browser’s speech-recognition service where supported; that service may require internet or be disabled. Embedded previews may also block microphone permission. Open the preview in its own browser tab or use the Windows companion. The microphone meter can distinguish blocked/no audio input from a failing browser speech service.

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

Opening an app/site or changing the clipboard requires short-lived, single-use approval. Disabling a capability cancels pending approvals and prevents the underlying native action, not just its UI. Notes are appended immediately when explicitly requested and allowed; existing files are not overwritten.

## Optional local AI

Basic commands work without a model. For general questions, independently install [Ollama](https://ollama.com/) and a model your PC can run, then enter that **already-installed model’s name** in Owner controls. JARVIS connects only to `http://127.0.0.1:11434`. It does not download models or install services for you. Model licenses and hardware requirements differ; you use your own RAM, compute, and electricity rather than a paid API. Model replies do not gain access to desktop tools.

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

- Microphone starts only when requested. The diagnostic stops after six seconds or when its panel closes.
- Windows audio stays local. The optional Ollama connection is loopback-only. Web searches open the system browser only after confirmation.
- Preferences and plaintext notes are in Electron’s per-user application-data directory. No cloud account is required.
- Renderer sandboxing, context isolation, validated IPC, fixed executable paths, HTTPS validation, and single-use approvals remain enforced.
- No arbitrary shell, purchases, deletion, hidden remote management, full mouse/keyboard automation, background wake word, or unrestricted computer control.
- This early Windows-first version is not a movie-level AI. Local model quality, speech support, and hardware vary.

MIT licensed. Independent project, not affiliated with Marvel or Microsoft.
