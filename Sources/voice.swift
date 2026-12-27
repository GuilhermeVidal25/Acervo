// Ditado: ouve o microfone e transcreve no próprio Mac, com o reconhecimento de fala da Apple.
import AVFoundation
import Speech

#if compiler(>=6.2)

struct DictationError: LocalizedError {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
}

@available(macOS 26, *)
@MainActor final class Dictation {
    /// Tipo do aviso ("baixando", "ouvindo", "parcial", "final", "nivel", "erro") e o texto.
    typealias Event = @MainActor (String, String) -> Void

    private let engine = AVAudioEngine()
    private var analyzer: SpeechAnalyzer?
    private var input: AsyncStream<AnalyzerInput>.Continuation?
    private var results: Task<Void, Never>?
    private var stopped = false

    /// `file` substitui o microfone nos testes.
    func start(language: String, file: URL? = nil, event: @escaping Event) async throws {
        if file == nil, !(await AVCaptureDevice.requestAccess(for: .audio)) {
            throw DictationError("Permita o microfone em Ajustes do Sistema → Privacidade e Segurança → Microfone.")
        }
        guard SpeechTranscriber.isAvailable,
              let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: language))
        else { throw DictationError("Este Mac não oferece transcrição nesse idioma.") }

        let transcriber = SpeechTranscriber(locale: locale, preset: .progressiveTranscription)
        // Na primeira vez em cada idioma, o macOS baixa o modelo de voz da Apple.
        if await AssetInventory.status(forModules: [transcriber]) != .installed {
            event("baixando", "")
            try await AssetInventory.assetInstallationRequest(supporting: [transcriber])?.downloadAndInstall()
        }
        guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber])
        else { throw DictationError("Não foi possível preparar o áudio.") }
        if stopped { return }

        let analyzer = SpeechAnalyzer(modules: [transcriber])
        let (stream, input) = AsyncStream.makeStream(of: AnalyzerInput.self)
        self.analyzer = analyzer
        self.input = input
        results = Task {
            do {
                for try await result in transcriber.results {
                    event(result.isFinal ? "final" : "parcial", String(result.text.characters))
                }
            } catch {
                event("erro", error.localizedDescription)
            }
        }
        try await analyzer.start(inputSequence: stream)
        if stopped { return }

        if let file {
            try Self.feed(file, format: format, into: input)
        } else {
            try Self.listen(engine, format: format, into: input) { level in
                Task { @MainActor in event("nivel", String(level)) }
            }
        }
        event("ouvindo", "")
    }

    /// Encerra a gravação e espera o texto que ainda está sendo transcrito.
    func stop() async {
        stopped = true
        if engine.isRunning {
            engine.inputNode.removeTap(onBus: 0)
            engine.stop()
        }
        input?.finish()
        try? await analyzer?.finalizeAndFinishThroughEndOfInput()
        await results?.value
        analyzer = nil
    }

    // Fora do ator principal: o bloco de áudio roda na thread do microfone.
    private nonisolated static func listen(_ engine: AVAudioEngine, format: AVAudioFormat,
                                           into input: AsyncStream<AnalyzerInput>.Continuation,
                                           level: @escaping @Sendable (Float) -> Void) throws {
        let source = engine.inputNode.outputFormat(forBus: 0)
        guard source.sampleRate > 0, source.channelCount > 0, let converter = AVAudioConverter(from: source, to: format)
        else { throw DictationError("Nenhum microfone encontrado.") }
        converter.primeMethod = .none
        engine.inputNode.installTap(onBus: 0, bufferSize: 4096, format: source) { buffer, _ in
            if let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 {
                let count = Int(buffer.frameLength)
                let sum = (0..<count).reduce(Float(0)) { $0 + samples[$1] * samples[$1] }
                level((sum / Float(count)).squareRoot())
            }
            if let converted = convert(buffer, converter, format) { input.yield(AnalyzerInput(buffer: converted)) }
        }
        engine.prepare()
        try engine.start()
    }

    private nonisolated static func feed(_ url: URL, format: AVAudioFormat, into input: AsyncStream<AnalyzerInput>.Continuation) throws {
        let file = try AVAudioFile(forReading: url)
        guard let converter = AVAudioConverter(from: file.processingFormat, to: format) else { return }
        converter.primeMethod = .none
        while file.framePosition < file.length {
            guard let buffer = AVAudioPCMBuffer(pcmFormat: file.processingFormat, frameCapacity: 4096) else { return }
            try file.read(into: buffer)
            if buffer.frameLength == 0 { break }
            if let converted = convert(buffer, converter, format) { input.yield(AnalyzerInput(buffer: converted)) }
        }
    }

    private nonisolated static func convert(_ buffer: AVAudioPCMBuffer, _ converter: AVAudioConverter, _ format: AVAudioFormat) -> AVAudioPCMBuffer? {
        let capacity = AVAudioFrameCount(Double(buffer.frameLength) * format.sampleRate / buffer.format.sampleRate) + 64
        guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: capacity) else { return nil }
        var used = false
        var error: NSError?
        converter.convert(to: out, error: &error) { _, status in
            if used { status.pointee = .noDataNow; return nil }
            used = true
            status.pointee = .haveData
            return buffer
        }
        return error == nil && out.frameLength > 0 ? out : nil
    }
}
#endif
