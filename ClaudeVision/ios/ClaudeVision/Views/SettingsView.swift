import SwiftUI

struct SettingsView: View {
    @Binding var config: ClaudeConfig
    @Binding var activeFrameSource: FrameSourceType
    let isConnected: Bool
    let frameSourceStatus: FrameSourceStatus
    let rayBanManager: RayBanManager
    @ObservedObject var modeManager: ModeManager
    let onConnect: () -> Void
    let onConnectGlasses: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var testResult: String?
    @State private var isTesting = false
    @State private var showRayBanInstructions = false
    @State private var showAddCustomMode = false
    @State private var haToken: String = HomeAssistantToken.load()
    @State private var haTestResult: String?
    @State private var haVoices: [(id: String, name: String)] = []

    // Anthropic brand accent
    private let accentColor = Color(red: 232/255, green: 123/255, blue: 53/255)

    private var appVersionText: String {
        let info = Bundle.main.infoDictionary
        let version = info?["CFBundleShortVersionString"] as? String ?? "?"
        let build = info?["CFBundleVersion"] as? String ?? "?"
        return "\(version) (build \(build))"
    }

    var body: some View {
        NavigationStack {
            List {
                // -- Connection Status --
                connectionStatusSection

                // -- Server Settings --
                serverSection
                homeAssistantSection

                // -- Voice & Speech --
                voiceSection

                // -- Meta Ray-Ban Glasses --
                rayBanSection

                // -- App version (build = GitHub Actions run number) --
                Section {
                    HStack {
                        Text("Versão do app")
                        Spacer()
                        Text(appVersionText)
                            .foregroundStyle(.secondary)
                    }
                }
            }
            .listStyle(.insetGrouped)
            .navigationTitle("Configurações")
            .navigationBarTitleDisplayMode(.large)
            .tint(accentColor)
            .sheet(isPresented: $showRayBanInstructions) {
                RayBanInstructionsView()
            }
            .sheet(isPresented: $showAddCustomMode) {
                AddCustomModeView(modeManager: modeManager)
            }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Concluir") {
                        dismiss()
                    }
                    .fontWeight(.semibold)
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                        onConnect()
                        dismiss()
                    } label: {
                        Text("Conectar")
                            .fontWeight(.semibold)
                    }
                }
            }
        }
    }

    // MARK: - Connection Status

    private var connectionStatusSection: some View {
        Section {
            HStack(spacing: 14) {
                ZStack {
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .fill(isConnected ? .green.opacity(0.15) : .red.opacity(0.15))
                        .frame(width: 36, height: 36)
                    Image(systemName: isConnected ? "checkmark.circle.fill" : "xmark.circle.fill")
                        .font(.system(size: 20))
                        .foregroundStyle(isConnected ? .green : .red)
                }

                VStack(alignment: .leading, spacing: 2) {
                    Text(isConnected ? "Conectado" : "Desconectado")
                        .font(.headline)
                    Text(isConnected ? "O servidor do PC está alcançável" : "Toque em Conectar para iniciar a sessão")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }

                Spacer()

                Circle()
                    .fill(isConnected ? .green : .red)
                    .frame(width: 10, height: 10)
                    .shadow(color: isConnected ? .green.opacity(0.5) : .clear, radius: 4)
            }
            .padding(.vertical, 4)
        }
    }

    // MARK: - Server Settings

    private var serverSection: some View {
        Section {
            HStack(spacing: 14) {
                settingIcon("server.rack", color: .blue)
                Text("Servidor")
                Spacer()
                TextField("Endereço Tailscale do PC", text: $config.gatewayHost)
                    .multilineTextAlignment(.trailing)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .foregroundStyle(.secondary)
            }

            HStack(spacing: 14) {
                settingIcon("globe", color: .blue)
                Text("Servidor fora de casa")
                Spacer()
                TextField("Opcional", text: $config.awayHost)
                    .multilineTextAlignment(.trailing)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .foregroundStyle(.secondary)
            }

            HStack(spacing: 14) {
                settingIcon("number", color: .blue)
                Text("Porta")
                Spacer()
                TextField("18790", text: Binding(
                    get: { String(config.gatewayPort) },
                    set: { config.gatewayPort = Int($0) ?? 18790 }
                ))
                    .multilineTextAlignment(.trailing)
                    .keyboardType(.numberPad)
                    .foregroundStyle(.secondary)
            }

            HStack(spacing: 14) {
                settingIcon("key.fill", color: .blue)
                Text("Chave do canal")
                Spacer()
                SecureField("cole a chave", text: $config.channelToken)
                    .multilineTextAlignment(.trailing)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            }

            // Test Connection Button
            Button {
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                testConnection()
            } label: {
                HStack(spacing: 14) {
                    settingIcon("bolt.horizontal.circle.fill", color: accentColor)

                    Text("Testar conexão")
                        .foregroundStyle(.primary)

                    Spacer()

                    if isTesting {
                        ProgressView()
                            .tint(accentColor)
                    } else if let result = testResult {
                        HStack(spacing: 4) {
                            Image(systemName: result.contains("OK") ? "checkmark.circle.fill" : "xmark.circle.fill")
                                .foregroundStyle(result.contains("OK") ? .green : .red)
                            Text(result)
                                .font(.caption)
                                .foregroundStyle(result.contains("OK") ? .green : .red)
                        }
                    } else {
                        Image(systemName: "chevron.right")
                            .font(.caption2.weight(.semibold))
                            .foregroundStyle(.tertiary)
                    }
                }
            }
        } header: {
            Label("Conexão com o PC", systemImage: "network")
                .textCase(nil)
                .font(.subheadline.weight(.semibold))
        }
    }

    // MARK: - Home Assistant

    private var homeAssistantSection: some View {
        Section {
            HStack(spacing: 14) {
                settingIcon("house.fill", color: .orange)
                Text("Endereço")
                Spacer()
                TextField("servidor.tailnet.ts.net:8123", text: $config.homeAssistantURL)
                    .multilineTextAlignment(.trailing)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                    .foregroundStyle(.secondary)
            }

            HStack(spacing: 14) {
                settingIcon("key.fill", color: .orange)
                Text("Chave de acesso")
                Spacer()
                SecureField("chave de longa duração", text: $haToken)
                    .multilineTextAlignment(.trailing)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .onChange(of: haToken) { _, newValue in HomeAssistantToken.save(newValue) }
            }

            HStack(spacing: 14) {
                settingIcon("waveform", color: .orange)
                Picker("Voz", selection: $config.homeAssistantVoice) {
                    Text("iPhone / ElevenLabs").tag("")
                    ForEach(haVoices, id: \.id) { v in Text(v.name).tag(v.id) }
                    if !config.homeAssistantVoice.isEmpty && !haVoices.contains(where: { $0.id == config.homeAssistantVoice }) {
                        Text(config.homeAssistantVoice).tag(config.homeAssistantVoice)
                    }
                }
            }
            .task(id: config.homeAssistantURL + haToken) { await loadHAVoices() }

            Toggle(isOn: $config.homeAssistantFirst) {
                HStack(spacing: 14) {
                    settingIcon("bolt.fill", color: .orange)
                    Text("Tentar o Home Assistant primeiro")
                }
            }

            Button {
                testHomeAssistant()
            } label: {
                HStack(spacing: 14) {
                    settingIcon("checkmark.seal.fill", color: .orange)
                    Text("Testar o Home Assistant").foregroundStyle(.primary)
                    Spacer()
                    if let r = haTestResult {
                        Text(r).font(.caption).foregroundStyle(r.hasPrefix("OK") ? .green : .red)
                    }
                }
            }
        } header: {
            Label("Home Assistant", systemImage: "house")
                .textCase(nil)
                .font(.subheadline.weight(.semibold))
        }
    }

    /// Lists Home Assistant's speech engines (tts.* entities) for the Voice picker.
    private func loadHAVoices() async {
        guard let base = config.homeAssistantBaseURL, !haToken.isEmpty else { haVoices = []; return }
        var req = URLRequest(url: base.appendingPathComponent("api/states"))
        req.timeoutInterval = 5
        req.setValue("Bearer \(haToken.trimmingCharacters(in: .whitespacesAndNewlines))", forHTTPHeaderField: "Authorization")
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              (resp as? HTTPURLResponse)?.statusCode == 200,
              let states = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return }
        haVoices = states.compactMap { st in
            guard let id = st["entity_id"] as? String, id.hasPrefix("tts.") else { return nil }
            let name = (st["attributes"] as? [String: Any])?["friendly_name"] as? String ?? id
            return (id, name)
        }.sorted { $0.name < $1.name }
    }

    private func testHomeAssistant() {
        haTestResult = "…"
        Task {
            guard let base = config.homeAssistantBaseURL, !haToken.isEmpty else {
                haTestResult = "Preencha endereço e chave"
                return
            }
            var req = URLRequest(url: base.appendingPathComponent("api/"))
            req.timeoutInterval = 5
            req.setValue("Bearer \(haToken.trimmingCharacters(in: .whitespacesAndNewlines))", forHTTPHeaderField: "Authorization")
            do {
                let (_, resp) = try await URLSession.shared.data(for: req)
                let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
                haTestResult = code == 200 ? "OK" : (code == 401 ? "Chave recusada" : "HTTP \(code)")
            } catch {
                haTestResult = "Não consegui alcançar"
            }
        }
    }

    // MARK: - Modes Section

    private var modesSection: some View {
        Section {
            // Active mode display
            HStack(spacing: 14) {
                ZStack {
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .fill(modeManager.activeMode.swiftColor.opacity(0.15))
                        .frame(width: 36, height: 36)
                    Image(systemName: modeManager.activeMode.icon)
                        .font(.system(size: 18))
                        .foregroundStyle(modeManager.activeMode.swiftColor)
                }
                VStack(alignment: .leading, spacing: 2) {
                    Text("Ativo: \(modeManager.activeMode.name)")
                        .font(.headline)
                    Text(modeManager.activeMode.systemPrompt.prefix(60) + "...")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .lineLimit(1)
                }
                Spacer()
            }
            .padding(.vertical, 2)

            // Built-in modes with visibility toggles
            ForEach(VisionMode.builtInModes) { mode in
                HStack(spacing: 14) {
                    ZStack {
                        RoundedRectangle(cornerRadius: 6, style: .continuous)
                            .fill(mode.swiftColor.opacity(0.15))
                            .frame(width: 30, height: 30)
                        Image(systemName: mode.icon)
                            .font(.system(size: 14, weight: .medium))
                            .foregroundStyle(mode.swiftColor)
                    }
                    Text(mode.name)
                    Spacer()
                    Toggle("", isOn: Binding(
                        get: { modeManager.isBuiltInModeVisible(mode.id) },
                        set: { _ in modeManager.toggleBuiltInModeVisibility(id: mode.id) }
                    ))
                    .labelsHidden()
                }
            }

            // Custom modes (swipe to delete)
            let customModes = modeManager.allModes.filter { !$0.isBuiltIn }
            if !customModes.isEmpty {
                ForEach(customModes) { mode in
                    HStack(spacing: 14) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 6, style: .continuous)
                                .fill(mode.swiftColor.opacity(0.15))
                                .frame(width: 30, height: 30)
                            Image(systemName: mode.icon)
                                .font(.system(size: 14, weight: .medium))
                                .foregroundStyle(mode.swiftColor)
                        }
                        VStack(alignment: .leading, spacing: 1) {
                            Text(mode.name)
                                .font(.body)
                            Text("Personalizado")
                                .font(.caption2)
                                .foregroundStyle(.secondary)
                        }
                        Spacer()
                        Image(systemName: "star.fill")
                            .font(.system(size: 10))
                            .foregroundStyle(mode.swiftColor.opacity(0.6))
                    }
                }
                .onDelete { indexSet in
                    for index in indexSet {
                        let mode = customModes[index]
                        modeManager.deleteCustomMode(id: mode.id)
                    }
                }
            }

            // Add Custom Mode button
            Button {
                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                showAddCustomMode = true
            } label: {
                HStack(spacing: 14) {
                    settingIcon("plus.circle.fill", color: accentColor)
                    Text("Adicionar modo personalizado")
                        .foregroundStyle(.primary)
                    Spacer()
                    Image(systemName: "chevron.right")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.tertiary)
                }
            }
        } header: {
            Label("Modos de visão", systemImage: "eye.circle")
                .textCase(nil)
                .font(.subheadline.weight(.semibold))
        }
    }

    // MARK: - Camera Source

    private var cameraSection: some View {
        Section {
            Picker("Fonte", selection: $activeFrameSource) {
                ForEach(FrameSourceType.allCases) { source in
                    Label(source.rawValue, systemImage: source.icon)
                        .tag(source)
                }
            }
            .pickerStyle(.segmented)
            .listRowBackground(Color.clear)
            .listRowInsets(EdgeInsets(top: 8, leading: 16, bottom: 8, trailing: 16))

            HStack(spacing: 14) {
                settingIcon("camera.badge.ellipsis", color: .purple)
                Text("Situação")
                Spacer()
                HStack(spacing: 6) {
                    Circle()
                        .fill(frameStatusDotColor)
                        .frame(width: 8, height: 8)
                    Text(frameSourceStatus.label)
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
            }

            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 14) {
                    settingIcon("timer", color: .purple)
                    Text("Intervalo entre quadros")
                    Spacer()
                    Text("\(config.videoFrameInterval, specifier: "%.1f")s")
                        .font(.subheadline.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
                Slider(value: $config.videoFrameInterval, in: 0.5...5.0, step: 0.5)
                    .tint(accentColor)
            }

            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 14) {
                    settingIcon("photo.badge.checkmark", color: .purple)
                    Text("Qualidade da imagem (JPEG)")
                    Spacer()
                    Text("\(Int(config.videoJPEGQuality * 100))%")
                        .font(.subheadline.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
                Slider(value: $config.videoJPEGQuality, in: 0.1...1.0, step: 0.1)
                    .tint(accentColor)
            }
        } header: {
            Label("Fonte da câmera", systemImage: "camera")
                .textCase(nil)
                .font(.subheadline.weight(.semibold))
        }
    }

    // MARK: - Ray-Ban Section

    private var rayBanSection: some View {
        Section {
            Toggle(isOn: $config.filmingMode) {
                HStack(spacing: 14) {
                    settingIcon("video.fill", color: .red)
                    Text("Modo de gravação")
                }
            }

            // Device row
            HStack(spacing: 14) {
                ZStack {
                    RoundedRectangle(cornerRadius: 8, style: .continuous)
                        .fill(accentColor.opacity(0.15))
                        .frame(width: 36, height: 36)
                    Image(systemName: "eyeglasses")
                        .font(.system(size: 18))
                        .foregroundStyle(accentColor)
                }

                VStack(alignment: .leading, spacing: 2) {
                    Text(rayBanManager.glassesName)
                        .font(.body)
                    if activeFrameSource == .rayBan {
                        Text("Vídeo: \(frameSourceStatus.label)")
                            .font(.caption)
                            .foregroundStyle(frameSourceStatus.isConnected ? .green : accentColor)
                    }
                }

                Spacer()

                if rayBanManager.hasActiveDevice {
                    HStack(spacing: 4) {
                        Image(systemName: "checkmark.circle.fill")
                            .foregroundStyle(.green)
                        Text("Pareado")
                            .font(.caption)
                            .foregroundStyle(.green)
                    }
                }
            }
            .padding(.vertical, 2)

            // Registration status
            HStack(spacing: 14) {
                settingIcon("person.badge.key", color: .mint)
                Text("Registro")
                Spacer()
                Text(rayBanManager.isRegistered ? "Registrado" : "Não registrado")
                    .font(.subheadline)
                    .foregroundStyle(rayBanManager.isRegistered ? .green : accentColor)
            }

            // Connect button
            if !rayBanManager.isRegistered {
                Button {
                    UIImpactFeedbackGenerator(style: .medium).impactOccurred()
                    onConnectGlasses()
                } label: {
                    HStack(spacing: 14) {
                        settingIcon("link.circle.fill", color: accentColor)
                        Text("Conectar os óculos pelo app Meta AI")
                            .foregroundStyle(.primary)
                        Spacer()
                        Image(systemName: "arrow.up.right.square")
                            .font(.subheadline)
                            .foregroundStyle(.tertiary)
                    }
                }
            }

            // Setup instructions
            Button {
                showRayBanInstructions = true
            } label: {
                HStack(spacing: 14) {
                    settingIcon("book.closed.fill", color: .indigo)
                    Text("Instruções de configuração")
                        .foregroundStyle(.primary)
                    Spacer()
                    Image(systemName: "chevron.right")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(.tertiary)
                }
            }
        } header: {
            Label("Óculos Meta Ray-Ban", systemImage: "eyeglasses")
                .textCase(nil)
                .font(.subheadline.weight(.semibold))
        }
    }

    // MARK: - Voice Section

    private var voiceSection: some View {
        Section {
            HStack(spacing: 14) {
                settingIcon("ear", color: .green)
                Picker("Escuta", selection: $config.listenMode) {
                    Text("Sempre (envia tudo o que ouvir)").tag("always")
                    Text("Só com \"Hey \(config.wakeWord)\"").tag("wake")
                }
            }

            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 14) {
                    settingIcon("speaker.wave.2", color: .green)
                    Toggle("Voz do PC (VoiceStudio)", isOn: $config.usePCVoice)
                }
                Text("Ligado: se o servidor no PC tiver a voz local, ela fala a resposta. A voz vem frase por frase; uma frase que falhar ou demorar mais de 8 segundos sai com a voz do iPhone.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            if config.listenMode == "wake" {
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 14) {
                        settingIcon("bubble.left.and.bubble.right", color: .green)
                        Stepper(value: $config.idlePauseSeconds, in: 0...120, step: 5) {
                            Text("Pausar sozinho após \(config.idlePauseSeconds <= 0 ? "nunca" : "\(Int(config.idlePauseSeconds)) s") sem fala")
                        }
                    }
                    Text("Dois estados: ATIVO (depois de \"Hey \(config.wakeWord)\", tudo o que você falar vai ao Claude sem dizer o nome) e PAUSADO (microfone dos óculos livre, música normal; só o iPhone escuta o nome). Pausa com \"Encerrar \(config.wakeWord)\", um toque no touchpad ou quando passa esse tempo sem fala depois da última resposta (0 = sem limite). Um som curto avisa quando pausa.")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
            }

            HStack(spacing: 14) {
                settingIcon("globe", color: .green)
                Picker("Idioma", selection: $config.speechLanguage) {
                    Text("Português (Brasil)").tag("pt-BR")
                    Text("Inglês (EUA)").tag("en-US")
                }
            }

            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 14) {
                    settingIcon("hand.tap", color: .green)
                    Toggle("Botão de captura fala com o Claude", isOn: $config.glassesButtons)
                }
                Text("Desligado: o touchpad e o botão de captura ficam só com a Meta (música, foto e vídeo). Fale dizendo \"Hey \(config.wakeWord)\". Diga \"Encerrar \(config.wakeWord)\" ou toque uma vez no touchpad para pausar (a música volta à qualidade normal); \"Hey \(config.wakeWord)\" retoma. Reconecte os óculos depois de mudar.")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }

            if config.listenMode == "wake" {
                HStack(spacing: 14) {
                    settingIcon("text.bubble", color: .green)
                    Text("Palavra de ativação")
                    Spacer()
                    TextField("Jarvis", text: $config.wakeWord)
                        .multilineTextAlignment(.trailing)
                        .autocorrectionDisabled()
                        .foregroundStyle(.secondary)
                }
            }

            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 14) {
                    settingIcon("waveform", color: .green)
                    Text("Pausa para encerrar a frase")
                    Spacer()
                    Text("\(config.speechPauseThreshold, specifier: "%.1f")s")
                        .font(.subheadline.monospacedDigit())
                        .foregroundStyle(.secondary)
                }
                Slider(value: $config.speechPauseThreshold, in: 0.5...3.0, step: 0.5)
                    .tint(accentColor)
            }

            HStack(spacing: 14) {
                settingIcon("speaker.wave.3.fill", color: .green)
                Text("Voz das respostas")
                Spacer()
                Text(config.homeAssistantVoice.isEmpty ? "iPhone" : "Home Assistant")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)
                    .padding(.horizontal, 10)
                    .padding(.vertical, 4)
                    .background(.fill.tertiary, in: Capsule())
            }
        } header: {
            Label("Voz e fala", systemImage: "mic.circle")
                .textCase(nil)
                .font(.subheadline.weight(.semibold))
        }
    }

    // MARK: - ElevenLabs Section

    private var elevenLabsSection: some View {
        Section {
            HStack(spacing: 14) {
                settingIcon("key.fill", color: .cyan)
                Text("Chave da API")
                Spacer()
                SecureField("chave da ElevenLabs", text: $config.elevenLabsAPIKey)
                    .multilineTextAlignment(.trailing)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            }

            if !config.elevenLabsAPIKey.isEmpty {
                let selectedVoice = ElevenLabsVoice.voice(for: config.elevenLabsVoiceId)

                // Voice picker (Navigation-style for better UX)
                Picker(selection: $config.elevenLabsVoiceId) {
                    ForEach(ElevenLabsVoice.allVoices) { voice in
                        HStack {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(voice.name)
                                    .font(.body)
                                Text(voice.description)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                            }
                        }
                        .tag(voice.id)
                    }
                } label: {
                    HStack(spacing: 14) {
                        settingIcon("person.wave.2.fill", color: .cyan)
                        Text("Voz")
                        Spacer()
                        Text(selectedVoice.name)
                            .foregroundStyle(.secondary)
                    }
                }
                .onChange(of: config.elevenLabsVoiceId) { _, newValue in
                    let voice = ElevenLabsVoice.voice(for: newValue)
                    UIImpactFeedbackGenerator(style: .light).impactOccurred()
                    print("[Settings] Voice changed to: \(voice.name)")
                }
            }
        } header: {
            Label("Voz ElevenLabs", systemImage: "waveform.circle")
                .textCase(nil)
                .font(.subheadline.weight(.semibold))
        }
    }

    // MARK: - Helpers

    private func settingIcon(_ name: String, color: Color) -> some View {
        ZStack {
            RoundedRectangle(cornerRadius: 6, style: .continuous)
                .fill(color.opacity(0.15))
                .frame(width: 30, height: 30)
            Image(systemName: name)
                .font(.system(size: 14, weight: .medium))
                .foregroundStyle(color)
        }
    }

    private var frameStatusDotColor: Color {
        switch frameSourceStatus {
        case .connected: return .green
        case .connecting: return .yellow
        case .error: return .red
        default: return .gray
        }
    }

    private func testConnection() {
        isTesting = true
        testResult = nil

        Task {
            do {
                let bridge = ClaudeBridge(config: config)
                let health = try await bridge.checkHealth()
                testResult = "OK (\(health.status), \(bridge.activeRoute))"
                UINotificationFeedbackGenerator().notificationOccurred(.success)
            } catch {
                testResult = "Falhou"
                UINotificationFeedbackGenerator().notificationOccurred(.error)
            }
            isTesting = false
        }
    }
}

// MARK: - Add Custom Mode Sheet

struct AddCustomModeView: View {
    @ObservedObject var modeManager: ModeManager
    @Environment(\.dismiss) private var dismiss

    @State private var name = ""
    @State private var selectedIcon = "star.fill"
    @State private var selectedColor = "#E87B35"
    @State private var systemPrompt = ""
    @State private var quickActionsText = ""

    private let accentColor = Color(red: 232/255, green: 123/255, blue: 53/255)

    // Grid of common SF Symbols for the icon picker
    private let iconOptions: [String] = [
        "star.fill", "heart.fill", "flame.fill", "leaf.fill",
        "hammer.fill", "paintbrush.fill", "wrench.fill", "scissors",
        "cart.fill", "bag.fill", "creditcard.fill", "house.fill",
        "building.2.fill", "car.fill", "airplane", "bus.fill",
        "cross.case.fill", "stethoscope", "pill.fill", "syringe.fill",
        "book.fill", "graduationcap.fill", "pencil", "ruler.fill",
        "music.note", "film.fill", "camera.fill", "photo.fill",
        "gamecontroller.fill", "sportscourt.fill", "figure.walk", "dumbbell.fill",
        "cup.and.saucer.fill", "fork.knife", "wineglass.fill", "birthday.cake.fill",
        "pawprint.fill", "globe", "map.fill", "location.fill",
        "magnifyingglass", "lightbulb.fill", "antenna.radiowaves.left.and.right", "wifi",
        "lock.fill", "key.fill", "shield.fill", "checkmark.seal.fill",
        "chart.bar.fill", "chart.pie.fill", "function", "number"
    ]

    // Preset colors for the color picker
    private let colorOptions: [String] = [
        "#E87B35", "#EF4444", "#F59E0B", "#EAB308",
        "#22C55E", "#06B6D4", "#3B82F6", "#6366F1",
        "#A855F7", "#EC4899", "#F43F5E", "#84CC16"
    ]

    var body: some View {
        NavigationStack {
            Form {
                // Name
                Section("Nome do modo") {
                    TextField("ex.: Cozinheiro, Jardineiro, Professor", text: $name)
                }

                // Icon
                Section("Ícone") {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 8), spacing: 8) {
                        ForEach(iconOptions, id: \.self) { icon in
                            Button {
                                selectedIcon = icon
                                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                            } label: {
                                Image(systemName: icon)
                                    .font(.system(size: 16, weight: .medium))
                                    .foregroundStyle(selectedIcon == icon ? .white : .primary)
                                    .frame(width: 36, height: 36)
                                    .background(
                                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                                            .fill(selectedIcon == icon ? previewColor : Color(.systemGray5))
                                    )
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }

                // Color
                Section("Cor") {
                    LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 8), count: 6), spacing: 8) {
                        ForEach(colorOptions, id: \.self) { hex in
                            let color = hexToColor(hex)
                            Button {
                                selectedColor = hex
                                UIImpactFeedbackGenerator(style: .light).impactOccurred()
                            } label: {
                                ZStack {
                                    Circle()
                                        .fill(color)
                                        .frame(width: 36, height: 36)
                                    if selectedColor == hex {
                                        Circle()
                                            .strokeBorder(.white, lineWidth: 2.5)
                                            .frame(width: 36, height: 36)
                                        Image(systemName: "checkmark")
                                            .font(.system(size: 12, weight: .bold))
                                            .foregroundStyle(.white)
                                    }
                                }
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }

                // System Prompt
                Section {
                    TextEditor(text: $systemPrompt)
                        .frame(minHeight: 100)
                        .font(.body)
                } header: {
                    Text("Instrução do modo")
                }

                // Quick Actions
                Section {
                    TextField("O que é isto?, Verifique o estado, Leia o rótulo", text: $quickActionsText)
                } header: {
                    Text("Ações rápidas (separadas por vírgula)")
                }

                // Preview
                Section("Prévia") {
                    HStack(spacing: 12) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 8, style: .continuous)
                                .fill(previewColor.opacity(0.15))
                                .frame(width: 40, height: 40)
                            Image(systemName: selectedIcon)
                                .font(.system(size: 20, weight: .medium))
                                .foregroundStyle(previewColor)
                        }
                        VStack(alignment: .leading, spacing: 2) {
                            Text(name.isEmpty ? "Modo sem nome" : name)
                                .font(.headline)
                            Text(systemPrompt.isEmpty ? "Sem instrução" : String(systemPrompt.prefix(50)) + "...")
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                    }
                }
            }
            .navigationTitle("Novo modo personalizado")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("Cancelar") { dismiss() }
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Salvar") {
                        saveMode()
                    }
                    .fontWeight(.semibold)
                    .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty || systemPrompt.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
        }
    }

    private var previewColor: Color {
        hexToColor(selectedColor)
    }

    private func hexToColor(_ hex: String) -> Color {
        let cleaned = hex.trimmingCharacters(in: CharacterSet(charactersIn: "#"))
        guard cleaned.count == 6, let value = UInt64(cleaned, radix: 16) else { return .orange }
        let r = Double((value >> 16) & 0xFF) / 255.0
        let g = Double((value >> 8) & 0xFF) / 255.0
        let b = Double(value & 0xFF) / 255.0
        return Color(red: r, green: g, blue: b)
    }

    private func saveMode() {
        let actions = quickActionsText
            .split(separator: ",")
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }

        modeManager.addCustomMode(
            name: name.trimmingCharacters(in: .whitespaces),
            icon: selectedIcon,
            color: selectedColor,
            prompt: systemPrompt.trimmingCharacters(in: .whitespaces),
            quickActions: actions
        )

        UINotificationFeedbackGenerator().notificationOccurred(.success)
        dismiss()
    }
}

// MARK: - Ray-Ban Setup Instructions Sheet

struct RayBanInstructionsView: View {
    @Environment(\.dismiss) private var dismiss
    private let accentColor = Color(red: 232/255, green: 123/255, blue: 53/255)

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 24) {
                    // Header
                    HStack(spacing: 16) {
                        ZStack {
                            RoundedRectangle(cornerRadius: 16, style: .continuous)
                                .fill(accentColor.opacity(0.15))
                                .frame(width: 56, height: 56)
                            Image(systemName: "eyeglasses")
                                .font(.system(size: 28))
                                .foregroundStyle(accentColor)
                        }
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Configurar os Meta Ray-Ban")
                                .font(.title2.bold())
                            Text("Modo de Desenvolvedor")
                                .font(.subheadline)
                                .foregroundStyle(.secondary)
                        }
                    }
                    .padding(.bottom, 4)

                    Divider()

                    // Prerequisites
                    sectionHeader("Antes de começar", icon: "checkmark.circle")
                    bulletPoint("Óculos Meta Ray-Ban")
                    bulletPoint("App Meta AI instalado neste iPhone")
                    bulletPoint("Óculos pareados e conectados pelo app Meta AI")
                    linkButton("Baixar o app Meta AI", url: "https://apps.apple.com/app/meta-ai/id1662457680")

                    Divider()

                    // Step-by-step
                    sectionHeader("Passo 1: parear os óculos", icon: "wave.3.right")
                    stepView(1, "Abra o app Meta AI no iPhone")
                    stepView(2, "Entre com a sua conta Meta")
                    stepView(3, "Siga o pareamento do app para conectar os óculos por Bluetooth")
                    stepView(4, "Deixe os óculos totalmente atualizados (o Meta AI avisa se precisar)")

                    Divider()

                    sectionHeader("Passo 2: ligar o Modo de Desenvolvedor", icon: "wrench.and.screwdriver")
                    stepView(5, "No app Meta AI, vá em:\nConfigurações → Informações do app, e toque 5 vezes no número da versão")
                    stepView(6, "Ligue o Modo de Desenvolvedor para os seus óculos (ele pode desligar depois de atualizações do Meta AI ou dos óculos)")
                    stepView(7, "Reinicie os óculos pela chave de energia: desligue, espere 5 segundos e ligue")

                    Divider()

                    sectionHeader("Passo 3: conectar no VisionClaude", icon: "eyeglasses")
                    stepView(8, "Volte ao VisionClaude")
                    stepView(9, "Toque em \"Conectar os óculos pelo app Meta AI\" e aprove o VisionClaude no app Meta AI")
                    stepView(10, "De volta ao VisionClaude, escolha a fonte da câmera Meta Ray-Ban")
                    stepView(11, "Na primeira vez o Meta AI pede permissão da câmera: toque em Permitir. Use os óculos com as hastes abertas")
                    stepView(12, "Conectado, o vídeo dos óculos aparece no VisionClaude")

                    Divider()

                    sectionHeader("Se der problema", icon: "questionmark.circle")
                    bulletPoint("\"Dispositivo indisponível\" ou \"sessão não para de cair\": desligue e ligue os óculos pela chave de energia e escolha Meta Ray-Ban de novo")
                    bulletPoint("Registro falha: confira se o Modo de Desenvolvedor continua ligado no Meta AI (atualizações podem desligar). O Meta AI aceita um app em Modo de Desenvolvedor por vez")
                    bulletPoint("Nenhum dispositivo encontrado: óculos ligados, hastes abertas e conectados a este iPhone no Meta AI")
                    bulletPoint("Óculos precisam de atualização: abra o Meta AI e instale a atualização (o SDK da Meta precisa do firmware V130 ou mais novo)")
                    bulletPoint("O app não abre depois de uma semana: o Apple ID gratuito vale 7 dias. Abra o Sideloadly com o iPhone no cabo e instale o .ipa de novo")
                    linkButton("Documentação da Meta (DAT)", url: "https://wearables.developer.meta.com/docs/develop/")
                    linkButton("SDK da Meta no GitHub", url: "https://github.com/meta/meta-wearables-dat-ios")

                    Spacer(minLength: 40)
                }
                .padding(20)
            }
            .navigationTitle("Configurar Ray-Ban")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("Concluir") { dismiss() }
                        .fontWeight(.semibold)
                }
            }
        }
    }

    private func sectionHeader(_ title: String, icon: String) -> some View {
        Label(title, systemImage: icon)
            .font(.headline)
            .foregroundStyle(accentColor)
    }

    private func bulletPoint(_ text: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "circle.fill")
                .font(.system(size: 5))
                .foregroundStyle(accentColor)
                .padding(.top, 7)
            Text(text)
                .font(.body)
        }
        .padding(.leading, 4)
    }

    private func stepView(_ number: Int, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 14) {
            ZStack {
                Circle()
                    .fill(accentColor)
                    .frame(width: 28, height: 28)
                Text("\(number)")
                    .font(.caption.bold())
                    .foregroundStyle(.white)
            }
            Text(text)
                .font(.body)
        }
        .padding(.leading, 4)
    }

    private func linkButton(_ title: String, url: String) -> some View {
        Link(destination: URL(string: url)!) {
            HStack(spacing: 6) {
                Image(systemName: "arrow.up.right.square")
                Text(title)
            }
            .font(.subheadline)
            .foregroundStyle(accentColor)
        }
        .padding(.leading, 18)
    }
}
