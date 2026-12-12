import Foundation
import Combine
import AVFoundation
import UIKit

enum SessionState: String {
    case disconnected = "Desconectado"
    case idle = "Pronto"
    case standby = "Esperando a palavra de ativação"
    case listening = "Ouvindo"
    case thinking = "Pensando"
    case speaking = "Falando"
}

@MainActor
class SessionViewModel: ObservableObject {
    @Published var state: SessionState = .disconnected
    @Published var transcript: [TranscriptMessage] = []
    @Published var currentTranscription: String = ""
    @Published var isConnected: Bool = false
    @Published var errorMessage: String?
    @Published var isProcessing: Bool = false
    @Published var connectionMode: ClaudeBridge.ConnectionMode = .channel

    @Published var config: ClaudeConfig {
        didSet {
            bridge.updateConfig(config)
            speechManager.configureElevenLabs(
                apiKey: config.elevenLabsAPIKey,
                voiceId: config.elevenLabsVoiceId
            )
            speechManager.setVoice(config.elevenLabsVoiceId)
            speechManager.setLanguage(config.speechLanguage)
            speechManager.configureHomeAssistantVoice(baseURL: config.homeAssistantBaseURL, engineId: config.homeAssistantVoice)
            applyFilmingMode()
            rayBanManager.buttonsEnabled = config.glassesButtons
            config.save()
        }
    }

    // Frame sources
    // Remembered between launches so you don't have to reselect Meta Ray-Ban.
    // Glasses only: the iPhone-camera source was removed from the UI.
    @Published var activeFrameSource: FrameSourceType = .rayBan {
        didSet {
            UserDefaults.standard.set(activeFrameSource.rawValue, forKey: "activeFrameSource")
            switchFrameSource()
        }
    }
    @Published var frameSourceStatus: FrameSourceStatus = .disconnected
    @Published var glassesCameraOn = false
    /// The next request was started with a double press, so it should include what the glasses see.
    private var lookRequested = false
    @Published var rayBanFrame: UIImage?
    @Published var glassesBattery: Int?
    @Published var glassesCharging = false

    // Mode system
    @Published var modeManager = ModeManager()

    // QR/Barcode toast
    @Published var codeToastMessage: String?
    @Published var codeToastDetectedCode: DetectedCode?

    let bridge: ClaudeBridge
    let speechManager = SpeechManager()
    let cameraManager = CameraManager()
    let rayBanManager = RayBanManager()
    private var cancellables = Set<AnyCancellable>()

    init(config: ClaudeConfig = ClaudeConfig.load()) {
        self.config = config
        self.bridge = ClaudeBridge(config: config)
        rayBanManager.buttonsEnabled = config.glassesButtons
        setupBindings()
        setupBridgeCallbacks()
        setupCodeDetection()
        rayBanManager.startMonitoringRegistration()
        speechManager.setLanguage(config.speechLanguage)
        speechManager.configureElevenLabs(
            apiKey: config.elevenLabsAPIKey,
            voiceId: config.elevenLabsVoiceId
        )
        speechManager.configureHomeAssistantVoice(baseURL: config.homeAssistantBaseURL, engineId: config.homeAssistantVoice)

        // Forward Ray-Ban frames for SwiftUI reactivity
        rayBanManager.$latestImage
            .receive(on: RunLoop.main)
            .assign(to: &$rayBanFrame)

        rayBanManager.$batteryLevel.receive(on: RunLoop.main).assign(to: &$glassesBattery)
        rayBanManager.$isCharging.receive(on: RunLoop.main).assign(to: &$glassesCharging)
        rayBanManager.$cameraOn.receive(on: RunLoop.main).assign(to: &$glassesCameraOn)

        // Forward Ray-Ban connection status
        rayBanManager.$connectionStatus
            .receive(on: RunLoop.main)
            .sink { [weak self] status in
                guard let self, self.activeFrameSource == .rayBan else { return }
                self.frameSourceStatus = status
                if status.isConnected { self.autoStartListening() }
            }
            .store(in: &cancellables)

        // Forward bridge connection state
        bridge.$isConnected
            .receive(on: RunLoop.main)
            .assign(to: &$isConnected)

        bridge.$mode
            .receive(on: RunLoop.main)
            .assign(to: &$connectionMode)
    }

    // MARK: - Bridge Callbacks

    private func setupBridgeCallbacks() {
        // When Claude replies via the channel
        bridge.onReply = { [weak self] text, audioUrl in
            Task { @MainActor [weak self] in
                guard let self else { return }

                self.transcript.append(TranscriptMessage(role: .assistant, text: text))
                self.lastReplyAsked = text.trimmingCharacters(in: .whitespacesAndNewlines).hasSuffix("?")
                self.isProcessing = false

                if self.config.usePCVoice, let audioUrl, let url = URL(string: audioUrl), url.path == "/tts" {
                    // PC voice (VoiceStudio), sentence by sentence; a failed sentence uses the iPhone voice.
                    self.state = .speaking
                    self.speechManager.speakViaPC(text: text, endpoint: url) { [weak self] in
                        Task { @MainActor in
                            guard let self, self.isConnected, self.state == .speaking else { return }
                            self.startListening(followUp: true)
                        }
                    }
                } else if self.config.usePCVoice, let audioUrl, let url = URL(string: audioUrl) {
                    // Play TTS audio from the channel server (ElevenLabs file); iPhone voice if it fails.
                    self.state = .speaking
                    self.speechManager.playRemoteAudio(url: url, onFailure: { [weak self] in
                        guard let self else { return }
                        print("[Session] PC voice failed; using the iPhone voice")
                        self.speechManager.speak(text)
                        self.observeSpeechCompletion()
                    }) { [weak self] in
                        Task { @MainActor in
                            guard let self, self.isConnected, self.state == .speaking else { return }
                            self.startListening(followUp: true)
                        }
                    }
                } else {
                    // Fallback to local TTS
                    self.state = .speaking
                    self.speechManager.speak(text)
                    self.observeSpeechCompletion()
                }
            }
        }

        bridge.onStatus = { [weak self] status in
            Task { @MainActor [weak self] in
                guard let self else { return }
                if status == "connected" {
                    self.state = .idle
                    self.errorMessage = nil
                    try? AudioSessionManager.shared.configureForVoiceChat()
                    self.startActiveFrameSource()
                    self.autoStartListening()
                }
            }
        }

        bridge.onDisconnect = { [weak self] in
            Task { @MainActor in
                self?.state = .disconnected
            }
        }
    }

    // MARK: - QR/Barcode Detection

    private func setupCodeDetection() {
        cameraManager.$lastDetectedCode
            .compactMap { $0 }
            .receive(on: RunLoop.main)
            .sink { [weak self] code in
                guard let self else { return }
                self.handleDetectedCode(code)
            }
            .store(in: &cancellables)
    }

    private func handleDetectedCode(_ code: DetectedCode) {
        if modeManager.activeMode.id == "qr_scanner" {
            // In QR Scanner mode: automatically send to Claude
            let message = "I scanned a \(code.type) code: \(code.value). What is this?"
            Task { await self.sendText(message) }
        } else {
            // In other modes: show a toast notification
            codeToastDetectedCode = code
            codeToastMessage = "\(code.type): \(code.value)"
            // Auto-dismiss toast after 5 seconds
            DispatchQueue.main.asyncAfter(deadline: .now() + 5.0) { [weak self] in
                if self?.codeToastDetectedCode?.timestamp == code.timestamp {
                    self?.codeToastMessage = nil
                    self?.codeToastDetectedCode = nil
                }
            }
        }
    }

    func sendCodeToChat(_ code: DetectedCode) {
        codeToastMessage = nil
        codeToastDetectedCode = nil
        let message = "I scanned a \(code.type) code: \(code.value). What is this?"
        Task { await self.sendText(message) }
    }

    func copyCodeToClipboard(_ code: DetectedCode) {
        UIPasteboard.general.string = code.value
        codeToastMessage = "Copied!"
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
            self?.codeToastMessage = nil
            self?.codeToastDetectedCode = nil
        }
    }

    // MARK: - Connection

    func connect() async {
        errorMessage = nil
        guard config.anyHostIsUsable else {
            errorMessage = config.hostProblem
            return
        }

        // Try channel mode first (WebSocket -> Claude Code session)
        bridge.mode = .channel
        bridge.connectWebSocket()

        // Also check health endpoint for status
        do {
            let health = try await bridge.checkHealth()
            if health.status == "ok" {
                print("[Session] Channel server health OK")
            }
        } catch {
            print("[Session] Health check failed (channel may still connect via WS): \(error.localizedDescription)")
        }
    }

    func disconnect() {
        speechManager.shutdownMic()
        speechManager.stopSpeaking()
        cameraManager.stop()
        rayBanManager.stop()
        bridge.disconnect()
        frameSourceStatus = .disconnected
        state = .disconnected
    }

    func connectGlasses() async {
        await rayBanManager.register()
    }

    // MARK: - Frame Source

    private func switchFrameSource() {
        cameraManager.stop()
        rayBanManager.stop()

        if activeFrameSource == .rayBan {
            // Reconfigure audio session for Bluetooth, then route mic
            try? AudioSessionManager.shared.configureForVoiceChat()
            // Retry mic routing after DAT SDK has had time to set up streaming
            // The SDK may reset the audio route when it starts
            // No timed re-routing here: changing the audio route while the DAT session starts makes the glasses report "Device unavailable".
            if isConnected && !speechManager.isListening {
                DispatchQueue.main.asyncAfter(deadline: .now() + 2.0) { [weak self] in
                    self?.startListening()
                }
            }
        }
        startActiveFrameSource()
    }

    private func startActiveFrameSource() {
        do {
            switch activeFrameSource {
            case .iPhone:
                cameraManager.configure(frameInterval: config.videoFrameInterval, jpegQuality: config.videoJPEGQuality)
                try cameraManager.start()
                frameSourceStatus = .connected
            case .rayBan:
                rayBanManager.configure(frameInterval: config.videoFrameInterval, jpegQuality: config.videoJPEGQuality)
                try rayBanManager.start()
            }
            errorMessage = nil
        } catch {
            frameSourceStatus = .error(error.localizedDescription)
            errorMessage = error.localizedDescription
        }
    }

    // MARK: - Interrupt

    func interruptSpeaking() {
        speechManager.stopSpeaking()
        print("[Session] Speaking interrupted by user — resuming listening")
        // Brief delay for audio session to settle after stopping playback
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in
            self?.startListening()
        }
    }

    // MARK: - Voice

    func toggleListening() {
        if state == .standby {
            talkPressed("screen")
            return
        }
        if speechManager.isListening {
            speechManager.stopListening()
            state = .idle
        } else {
            startListening()
        }
    }

    /// Wake-word mode: true while ACTIVE (everything said is sent without the wake word)
    /// until paused: "Encerrar <nome>", touchpad tap, or the idle timer.
    private var armed = false
    private var micRetryPending = false
    private var micFailures = 0
    private var currentRequestId: UUID?
    private var armTimer: Timer?
    /// The app must come back PAUSED (start, reconnect): pause as soon as the glasses session is started.
    private var needsInitialPause = false
    /// The last reply ended with a question, so a follow-up is expected.
    private var lastReplyAsked = false

    private var wakeMode: Bool { config.listenMode == "wake" }

    /// Start the mic by itself once both Claude and the glasses video are up,
    /// so the wake word works without pressing anything first. Waits a moment so
    /// the glasses' audio route isn't changed while their session is starting.
    func autoStartListening() {
        guard isConnected, frameSourceStatus.isConnected else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { [weak self] in
            guard let self, self.isConnected, !self.speechManager.isListening,
                  !self.speechManager.isSpeaking, !self.isProcessing else { return }
            print("[Session] Auto-starting listening")
            // Two states only: in wake mode the app starts PAUSED (glasses mic free, music normal);
            // only the iPhone mic listens for the wake word until it is heard. Pause first, then the
            // mic. If the glasses session is not started yet, the pause is retried when it starts.
            if self.wakeMode, !self.armed, !self.rayBanManager.isPaused {
                self.needsInitialPause = true
                self.rayBanManager.pauseSession()
            }
            self.startListening()
        }
    }

    func startListening(followUp: Bool) {
        // Two states only. While ACTIVE the session stays open after each reply (no time limit);
        // the idle timer restarts from the end of the reply. PAUSED is entered by
        // "Encerrar <nome>", a touchpad tap, or the idle safety timer.
        if followUp, armed { scheduleIdlePause() }
        startListening()
    }

    /// Becomes ACTIVE: everything said is sent without the wake word, until paused.
    private func activate() {
        armed = true
        if state == .standby { state = .listening }
        scheduleIdlePause()
    }

    /// Safety: pauses the session after `idlePauseSeconds` without speech (0 = never).
    /// Restarted on every speech, request and reply.
    private func scheduleIdlePause() {
        armTimer?.invalidate()
        armTimer = nil
        let seconds = config.idlePauseSeconds
        guard armed, wakeMode, seconds > 0 else { return }
        armTimer = Timer.scheduledTimer(withTimeInterval: seconds, repeats: false) { [weak self] _ in
            Task { @MainActor in
                guard let self, self.armed else { return }
                // Waiting for a reply or hearing one: not idle yet (both end by themselves).
                // Speech restarts the timer through the transcription sink, so old text never blocks the pause.
                if self.isProcessing || self.speechManager.isSpeaking {
                    self.scheduleIdlePause()
                    return
                }
                print("[Session] Idle for \(Int(seconds)) s: pausing")
                self.endClaude()
            }
        }
    }

    private func disarm(tone: Bool) {
        armTimer?.invalidate()
        armTimer = nil
        guard armed else { return }
        armed = false
        if wakeMode && state == .listening {
            state = .standby
            if tone { speechManager.playEarcon(up: false) }
        }
    }

    /// Glasses button / touchpad / on-screen mic in standby: start listening now,
    /// fresh, and send whatever is said next (until a pause), no wake word needed.
    func talkPressed(_ source: String) {
        guard isConnected else { return }
        print("[Session] Talk pressed (\(source))")
        if speechManager.isSpeaking { speechManager.stopSpeaking() }
        speechManager.playEarcon(up: true)
        activate()
        startListening()
    }

    /// Returns the text to send, or nil to ignore it and keep listening.
    /// Double press: turn the camera on and listen. The camera warms up while you talk.
    func lookPressed(_ source: String) {
        guard isConnected else { return }
        print("[Session] Look pressed (\(source))")
        lookRequested = true
        Task { await rayBanManager.startCamera() }
        // A double press may arrive right after its first press already started listening.
        if armed && speechManager.isListening {
            scheduleIdlePause()
        } else {
            talkPressed(source)
        }
    }

    /// "End Claude" / "Stop Claude" / "Encerrar Claude" (with or without "Hey").
    /// "Encerrar Jarvis" / "Pare Jarvis" also work: the configured wake word counts as the name.
    static func isEndCommand(_ text: String, wakeWord: String = "Claude") -> Bool {
        let t = text.lowercased()
            .components(separatedBy: CharacterSet.letters.inverted)
            .filter { !$0.isEmpty }
            .joined(separator: " ")
        var names = ["claude", "claud"]
        let w = wakeWord.lowercased()
            .components(separatedBy: CharacterSet.letters.inverted)
            .filter { !$0.isEmpty }
            .joined(separator: " ")
        if !w.isEmpty, !w.contains(" ") { names.append(w) }
        // Same spellings that wake the app (see stripWakeWord), so "Encerrar Jarbis" also pauses.
        if w == "jarvis" { names += ["jarves", "jarvez", "jarbis"] }
        let verbs = ["end", "stop", "encerrar", "encerra", "encerre", "parar", "pare"]
        let words = t.split(separator: " ").map(String.init)
        guard words.count <= 4, let first = words.first(where: { !["hey", "ok", "okay", "ei", "oi"].contains($0) }),
              verbs.contains(first), let last = words.last else { return false }
        return names.contains(last)
    }

    /// Same as a single touchpad tap: pause the glasses session. The glasses leave HFP and go
    /// back to A2DP (music in normal quality); the app keeps its engine running on the iPhone mic.
    /// Touch the touchpad once again to resume.
    func endClaude() {
        print("[Session] End Claude command: pausing the glasses session")
        // Enter PAUSED now (closing chime if it was ACTIVE).
        disarm(tone: true)
        speechManager.stopSpeaking()
        rayBanManager.pauseSession()
        // Keep listening (wake word) on the iPhone mic: the recognizer was not stopped.
        if !speechManager.isListening { startListening() }
    }

    private func gate(_ text: String) -> String? {
        let stripped = Self.stripWakeWord(text, word: config.wakeWord)
        if !wakeMode { return stripped ?? text }
        if let rest = stripped {
            // Heard the wake word while the glasses session is paused: resume it
            // (the glasses mic comes back when the session reports started).
            if rayBanManager.isPaused { rayBanManager.resumeSession() }
            if rest.isEmpty {
                // Just the wake word: become ACTIVE and listen.
                speechManager.playEarcon(up: true)
                activate()
                return nil
            }
            activate()
            return rest
        }
        return armed ? text : nil
    }

    /// "Hey Claude, turn off the lamp" -> "turn off the lamp"; "Hey Claude" -> "";
    /// no wake word at the start -> nil. Accepts common mishearings of some names.
    static func stripWakeWord(_ text: String, word: String) -> String? {
        let w = word.lowercased().trimmingCharacters(in: .whitespaces)
        guard !w.isEmpty else { return nil }
        var variants = [String]()
        // Longest first, so "Mark's" isn't cut short at "Mark".
        if w == "mars" { variants += ["mars's", "mark's", "mar's", "mars'", "marks", "mark"] }
        if w == "claude" { variants += ["claude's", "claud"] }
        if w == "jarvis" { variants += ["jarvis's", "jarves", "jarvez", "jarbis"] }
        variants.append(NSRegularExpression.escapedPattern(for: w))
        let pattern = "^\\W*(?:(?:hey|hi|hay|okay|ok|yo|ei|eai|e aí|oi|olá|ola|fala)[\\s,]+)?(?:" + variants.joined(separator: "|") + ")\\b[\\s,.!?:;-]*"
        guard let re = try? NSRegularExpression(pattern: pattern, options: [.caseInsensitive]) else { return nil }
        let ns = text as NSString
        guard let m = re.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)) else { return nil }
        var rest = ns.substring(from: m.range.upperBound).trimmingCharacters(in: .whitespacesAndNewlines)
        if let first = rest.first { rest = first.uppercased() + rest.dropFirst() }
        return rest
    }

    func startListening() {
        if speechManager.isSpeaking {
            speechManager.stopSpeaking()
        }
        do {
            speechManager.contextualStrings = ["Hey \(config.wakeWord)", config.wakeWord]
            try speechManager.startListening()
            if micFailures > 0 { print("[Session] Mic back after \(micFailures) failed starts") }
            micFailures = 0
            state = (wakeMode && !armed) ? .standby : .listening
            errorMessage = nil
        } catch {
            micFailures += 1
            errorMessage = "Microfone: \(error.localizedDescription)"
            if micFailures == 1 || micFailures % 10 == 0 {
                print("[Session] Mic start failed (\(micFailures)x): \(error.localizedDescription); retrying")
            }
            // A stale engine keeps failing after the audio route changes while locked: rebuild it.
            if micFailures >= 3 { speechManager.rebuildAudioEngine() }
            if !micRetryPending {
                micRetryPending = true
                let delay = micFailures < 3 ? 1.0 : 2.5
                DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
                    guard let self else { return }
                    self.micRetryPending = false
                    if self.isConnected && !self.speechManager.isListening && !self.speechManager.isSpeaking && !self.isProcessing {
                        self.startListening()
                    }
                }
            }
        }
    }

    /// Filming mode keeps the glasses camera on and sends after ~1 s of quiet instead of the usual pause.
    func applyFilmingMode() {
        speechManager.setPauseThreshold(config.filmingMode ? min(config.speechPauseThreshold, 1.0) : config.speechPauseThreshold)
        rayBanManager.keepCameraOn = config.filmingMode
    }

    private func setupBindings() {
        // Two states: a touchpad tap (or any pause of the glasses session) = PAUSED, with the chime.
        rayBanManager.$isPaused
            .removeDuplicates()
            .filter { $0 }
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in
                guard let self else { return }
                self.needsInitialPause = false
                if self.wakeMode { self.disarm(tone: true) }
            }
            .store(in: &cancellables)
        // Back to ACTIVE only on a real resume (paused -> started, touchpad or wake word), never on
        // stopped / disconnect / reconnect.
        rayBanManager.onResumedFromPause = { [weak self] in
            Task { @MainActor in
                guard let self, self.wakeMode, self.isConnected else { return }
                self.activate()
            }
        }
        // Session ended (glasses off, disconnected): PAUSED, and PAUSED again after reconnecting.
        rayBanManager.onSessionStopped = { [weak self] in
            Task { @MainActor in
                guard let self, self.wakeMode else { return }
                self.disarm(tone: false)
                self.needsInitialPause = true
            }
        }
        rayBanManager.onSessionStarted = { [weak self] in
            Task { @MainActor in
                guard let self, self.wakeMode, self.needsInitialPause, !self.armed,
                      !self.rayBanManager.isPaused else { return }
                print("[Session] Glasses session started: pausing (initial state)")
                self.rayBanManager.pauseSession()
            }
        }
        // Any speech while ACTIVE restarts the idle timer.
        speechManager.$transcribedText
            .receive(on: RunLoop.main)
            .filter { !$0.isEmpty }
            .sink { [weak self] _ in
                guard let self, self.armed else { return }
                self.scheduleIdlePause()
            }
            .store(in: &cancellables)

        // When the glasses' audio link comes back, get the mic going again right away.
        NotificationCenter.default.publisher(for: AVAudioSession.routeChangeNotification)
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in
                guard let self, self.micFailures > 0, self.isConnected,
                      !self.speechManager.isListening, !self.speechManager.isSpeaking, !self.isProcessing else { return }
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
                    guard let self, !self.speechManager.isListening else { return }
                    print("[Session] Audio route changed; retrying mic")
                    self.speechManager.rebuildAudioEngine()
                    self.startListening()
                }
            }
            .store(in: &cancellables)

        // Warm the camera up mid-sentence when you point at something ("this", "that lamp"),
        // instead of waiting for you to finish talking.
        speechManager.$transcribedText
            .receive(on: RunLoop.main)
            .sink { [weak self] partial in
                guard let self, !self.rayBanManager.cameraOn, !partial.isEmpty,
                      HomeAssistantClient.pointsAtSomething(partial) else { return }
                let addressed = !self.wakeMode || self.armed
                    || Self.stripWakeWord(partial, word: self.config.wakeWord) != nil
                guard addressed else { return }
                print("[Session] Pointing words heard, warming camera")
                Task { await self.rayBanManager.startCamera() }
            }
            .store(in: &cancellables)

        speechManager.$transcribedText
            .receive(on: RunLoop.main)
            .assign(to: &$currentTranscription)

        speechManager.onSpeechPause = { [weak self] text in
            Task { @MainActor in
                guard let self else { return }
                if Self.isEndCommand(text, wakeWord: self.config.wakeWord) {
                    self.endClaude()
                    return
                }
                if let send = self.gate(text) {
                    // Stays ACTIVE; the idle timer restarts.
                    self.scheduleIdlePause()
                    await self.handleUserSpeech(send)
                } else {
                    print("[Session] Heard, not sent (no wake word): \"\(text.prefix(60))\"")
                    self.startListening()
                }
            }
        }

        speechManager.onRecognitionEnded = { [weak self] in
            Task { @MainActor in
                guard let self, self.isConnected, !self.isProcessing,
                      !self.speechManager.isSpeaking,
                      self.state == .standby || self.state == .listening else { return }
                try? await Task.sleep(nanoseconds: 300_000_000)
                guard !self.speechManager.isListening, !self.speechManager.isSpeaking else { return }
                self.startListening()
            }
        }

        rayBanManager.onLookPressed = { [weak self] source in
            Task { @MainActor in self?.lookPressed(source) }
        }
        rayBanManager.onTalkPressed = { [weak self] source in
            Task { @MainActor in self?.talkPressed(source) }
        }

        applyFilmingMode()

        NotificationCenter.default.publisher(for: .audioInterruptionBegan)
            .sink { [weak self] _ in
                self?.speechManager.shutdownMic()
                self?.speechManager.stopSpeaking()
                self?.state = .idle
            }
            .store(in: &cancellables)
    }

    // MARK: - Send Message

    func sendText(_ text: String) async {
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        await handleUserSpeech(text.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    private func handleUserSpeech(_ text: String) async {
        guard !isProcessing else {
            print("[Session] Busy with the last request; dropped: \"\(text)\"")
            return
        }
        isProcessing = true
        speechManager.playSentEarcon()
        // Safety net: never stay stuck "thinking" (lost reply, hung camera) and ignore the user.
        let requestId = UUID()
        currentRequestId = requestId
        DispatchQueue.main.asyncAfter(deadline: .now() + 45) { [weak self] in
            guard let self, self.currentRequestId == requestId, self.isProcessing else { return }
            print("[Session] No reply after 45 s; unsticking")
            self.isProcessing = false
            self.state = .idle
            self.startListening()
        }

        transcript.append(TranscriptMessage(role: .user, text: text))
        currentTranscription = ""
        state = .thinking
        errorMessage = nil

        let wantsLook = lookRequested || HomeAssistantClient.pointsAtSomething(text)
        lookRequested = false

        // Fast path: plain home commands go straight to Home Assistant.
        if !wantsLook, !HomeAssistantClient.needsVision(text), !HomeAssistantClient.isPersonalQuestion(text),
           config.homeAssistantFirst, let haURL = config.homeAssistantBaseURL,
           !HomeAssistantClient.needsVision(text) {
            let token = HomeAssistantToken.load()
            if !token.isEmpty,
               let result = await HomeAssistantClient(baseURL: haURL, token: token).handle(text) {
                transcript.append(TranscriptMessage(role: .assistant, text: result.speech))
                bridge.logLocalExchange(heard: text, said: result.speech)
                lastReplyAsked = result.speech.trimmingCharacters(in: .whitespacesAndNewlines).hasSuffix("?")
                state = .speaking
                speechManager.speak(result.speech)
                observeSpeechCompletion()
                isProcessing = false
                return
            }
        }

        // Vision modes were removed; the session's own instructions cover behavior.
        let fullText = text

        // Grab latest frame
        var image: Data?
        let source: String
        switch activeFrameSource {
        case .iPhone:
            image = cameraManager.consumeFrame()
            source = "iphone"
        case .rayBan:
            // Camera runs only on demand: a double press, or words like "this"/"that".
            image = wantsLook ? await rayBanManager.captureFrame() : nil
            source = "rayban"
        }

        if bridge.mode == .channel {
            // Channel mode: send via WebSocket or HTTP upload
            if let imageData = image, imageData.count > 100_000 {
                // Large images: use HTTP multipart (avoids base64 bloat)
                do {
                    try await bridge.uploadImage(text: fullText, image: imageData, source: source)
                } catch {
                    print("[Session] Upload error, falling back to WS: \(error)")
                    bridge.sendMessage(text: fullText, image: imageData, source: source)
                }
            } else {
                // Small images or text-only: send via WebSocket
                bridge.sendMessage(text: fullText, image: image, source: source)
            }
            print("[Session] Sent to channel: \"\(text)\" with \(image != nil ? "image" : "no image")")
            // Reply comes back via onReply callback — don't set isProcessing = false here

        } else {
            // Gateway mode: REST fallback
            do {
                let response = try await bridge.chatREST(text: fullText, images: image.map { [$0] } ?? [])
                transcript.append(TranscriptMessage(
                    role: .assistant,
                    text: response.text,
                    toolCalls: response.tool_calls
                ))
                state = .speaking
                speechManager.speak(response.text)
                observeSpeechCompletion()
            } catch {
                errorMessage = error.localizedDescription
                state = .idle
            }
            isProcessing = false
        }
    }

    private func observeSpeechCompletion() {
        speechManager.$isSpeaking
            .dropFirst()
            .filter { !$0 }
            .first()
            .receive(on: RunLoop.main)
            .sink { [weak self] _ in
                guard let self, self.isConnected, self.state == .speaking else { return }
                self.startListening(followUp: true)
            }
            .store(in: &cancellables)
    }

    func resetConversation() async {
        transcript.removeAll()
        bridge.resetConversation()
        errorMessage = nil
    }
}
