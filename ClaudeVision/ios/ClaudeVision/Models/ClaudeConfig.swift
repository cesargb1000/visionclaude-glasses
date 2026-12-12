import Foundation

struct ClaudeConfig: Codable {
    var gatewayHost: String = ""  // your Mac's LAN IP, shown on the dashboard
    var gatewayPort: Int = 18790
    var videoFrameInterval: TimeInterval = 1.0
    var videoJPEGQuality: Double = 0.85
    var speechPauseThreshold: TimeInterval = 2.0
    var elevenLabsAPIKey: String = ""
    var elevenLabsVoiceId: String = "21m00Tcm4TlvDq8ikWAM" // Rachel (default)
    var channelToken: String = ""
    /// Optional second address for the same Mac, used when the home host can't be
    /// reached, e.g. the Mac's Tailscale name (my-mac.tailnet.ts.net) for use away from home.
    var awayHost: String = ""
    /// Home Assistant address, e.g. http://homeassistant.local:8123 or your
    /// server's Tailscale name. Blank = off. The token is in the Keychain.
    var homeAssistantURL: String = ""
    /// Try Home Assistant's own command matching before Claude.
    var homeAssistantFirst: Bool = true
    /// Filming a demo: camera stays on and requests send after a shorter pause.
    var filmingMode: Bool = false
    /// Home Assistant speech engine to speak replies with (e.g. a Fish Audio
    /// voice, "tts.my_voice"). Blank = ElevenLabs if set, else the iPhone voice.
    var homeAssistantVoice: String = ""
    /// "always": every sentence is sent. "wake": only sentences starting with
    /// "Hey Claude" (or the wake word), right after a glasses button press, or as
    /// a quick follow-up to a reply.
    var listenMode: String = "wake"
    var wakeWord: String = "Jarvis"
    /// Use the glasses' capture button / touchpad / action button to talk to Claude.
    /// Off by default: the capture button then stays only with Meta (photo/video).
    /// Takes effect the next time the glasses session starts.
    var glassesButtons: Bool = false
    /// Language for speech recognition and the spoken reply (iOS locale id): "pt-BR" or "en-US".
    var speechLanguage: String = "pt-BR"
    /// Play the reply with the voice generated on the PC (VoiceStudio) when the server offers it.
    /// Falls back to the iPhone voice if the PC voice fails or is slow.
    var usePCVoice: Bool = true
    /// Two states only. ACTIVE (after the wake word): everything said is sent, no time limit.
    /// PAUSED: glasses session paused, only the iPhone mic listens for the wake word.
    /// Safety: after this many seconds without speech (counted from the end of the last reply) the session pauses by itself. 0 = never.
    var idlePauseSeconds: Double = 15

    /// Host with whitespace, any scheme, path, or ":port" stripped, so a pasted
    /// "http://192.168.1.20:18790/" can't crash URL building.
    var cleanHost: String { Self.clean(gatewayHost) }
    var cleanAwayHost: String { Self.clean(awayHost) }

    static func clean(_ raw: String) -> String {
        var h = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if let r = h.range(of: "://") { h = String(h[r.upperBound...]) }
        if let slash = h.firstIndex(of: "/") { h = String(h[..<slash]) }
        if h.filter({ $0 == ":" }).count == 1, let colon = h.firstIndex(of: ":") { h = String(h[..<colon]) }
        return h
    }

    /// False when the host is blank or points at the phone itself (localhost),
    /// which can never reach the Mac.
    static func isUsable(_ cleaned: String) -> Bool {
        let loopback: Set<String> = ["", "localhost", "127.0.0.1", "::1", "0.0.0.0"]
        return !loopback.contains(cleaned.lowercased())
    }

    var hostIsUsable: Bool { Self.isUsable(cleanHost) }
    var awayHostIsUsable: Bool { Self.isUsable(cleanAwayHost) }
    /// At least one of the two hosts can be tried.
    var anyHostIsUsable: Bool { hostIsUsable || awayHostIsUsable }

    /// Same settings, pointed at a different host.
    func using(host: String) -> ClaudeConfig {
        var c = self
        c.gatewayHost = host
        return c
    }

    var hostProblem: String {
        cleanHost.isEmpty
            ? "Digite o endereço Tailscale do PC em Configurações → Servidor (aparece no painel do PC)."
            : "\"\(cleanHost)\" é este iPhone, não o PC. Digite o endereço Tailscale do PC em Configurações → Servidor (aparece no painel do PC)."
    }

    /// Normalized Home Assistant base URL (adds http:// and :8123 when missing).
    var homeAssistantBaseURL: URL? {
        var raw = homeAssistantURL.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !raw.isEmpty else { return nil }
        if !raw.contains("://") { raw = "http://" + raw }
        while raw.hasSuffix("/") { raw.removeLast() }
        guard var comps = URLComponents(string: raw), let host = comps.host, !host.isEmpty else { return nil }
        if comps.port == nil && comps.scheme == "http" { comps.port = 8123 }
        comps.path = ""
        return comps.url
    }

    var trimmedToken: String { channelToken.trimmingCharacters(in: .whitespacesAndNewlines) }

    var safePort: Int { (1...65535).contains(gatewayPort) ? gatewayPort : 18790 }

    var baseURL: URL {
        URL(string: "http://\(cleanHost.isEmpty ? "127.0.0.1" : cleanHost):\(safePort)") ?? URL(string: "http://127.0.0.1:18790")!
    }

    var wsURL: URL {
        var comps = URLComponents()
        comps.scheme = "ws"
        comps.host = cleanHost.isEmpty ? "127.0.0.1" : cleanHost
        comps.port = safePort
        comps.path = "/ws"
        // The token goes in the Authorization header (ClaudeBridge), not the URL,
        // because iOS includes the URL in error messages and logs.
        return comps.url ?? URL(string: "ws://127.0.0.1:18790/ws")!
    }

    var chatURL: URL { baseURL.appendingPathComponent("chat") }
    var healthURL: URL { baseURL.appendingPathComponent("health") }
    var toolsURL: URL { baseURL.appendingPathComponent("tools") }

    // MARK: - Persistence

    private static let storageKey = "ClaudeConfig"

    func save() {
        if let data = try? JSONEncoder().encode(self) {
            UserDefaults.standard.set(data, forKey: Self.storageKey)
        }
    }

    static func load() -> ClaudeConfig {
        guard let data = UserDefaults.standard.data(forKey: storageKey),
              let config = try? JSONDecoder().decode(ClaudeConfig.self, from: data) else {
            return ClaudeConfig()
        }
        return config
    }
}

// Decoding in an extension keeps the memberwise/default initializers, and
// decodeIfPresent lets settings saved by an older build (without newer keys) still load.
extension ClaudeConfig {
    init(from decoder: Decoder) throws {
        self.init()
        let c = try decoder.container(keyedBy: CodingKeys.self)
        gatewayHost = try c.decodeIfPresent(String.self, forKey: .gatewayHost) ?? gatewayHost
        gatewayPort = try c.decodeIfPresent(Int.self, forKey: .gatewayPort) ?? gatewayPort
        videoFrameInterval = try c.decodeIfPresent(TimeInterval.self, forKey: .videoFrameInterval) ?? videoFrameInterval
        videoJPEGQuality = try c.decodeIfPresent(Double.self, forKey: .videoJPEGQuality) ?? videoJPEGQuality
        speechPauseThreshold = try c.decodeIfPresent(TimeInterval.self, forKey: .speechPauseThreshold) ?? speechPauseThreshold
        // 1.5 s (the old default) cut people off mid-thought; move it to the new default.
        if speechPauseThreshold == 1.5 { speechPauseThreshold = 2.0 }
        elevenLabsAPIKey = try c.decodeIfPresent(String.self, forKey: .elevenLabsAPIKey) ?? elevenLabsAPIKey
        elevenLabsVoiceId = try c.decodeIfPresent(String.self, forKey: .elevenLabsVoiceId) ?? elevenLabsVoiceId
        channelToken = try c.decodeIfPresent(String.self, forKey: .channelToken) ?? channelToken
        awayHost = try c.decodeIfPresent(String.self, forKey: .awayHost) ?? awayHost
        homeAssistantURL = try c.decodeIfPresent(String.self, forKey: .homeAssistantURL) ?? homeAssistantURL
        homeAssistantFirst = try c.decodeIfPresent(Bool.self, forKey: .homeAssistantFirst) ?? homeAssistantFirst
        filmingMode = try c.decodeIfPresent(Bool.self, forKey: .filmingMode) ?? filmingMode
        homeAssistantVoice = try c.decodeIfPresent(String.self, forKey: .homeAssistantVoice) ?? homeAssistantVoice
        listenMode = try c.decodeIfPresent(String.self, forKey: .listenMode) ?? listenMode
        wakeWord = try c.decodeIfPresent(String.self, forKey: .wakeWord) ?? wakeWord
        glassesButtons = try c.decodeIfPresent(Bool.self, forKey: .glassesButtons) ?? glassesButtons
        speechLanguage = try c.decodeIfPresent(String.self, forKey: .speechLanguage) ?? speechLanguage
        usePCVoice = try c.decodeIfPresent(Bool.self, forKey: .usePCVoice) ?? usePCVoice
        idlePauseSeconds = try c.decodeIfPresent(Double.self, forKey: .idlePauseSeconds) ?? idlePauseSeconds
    }
}
