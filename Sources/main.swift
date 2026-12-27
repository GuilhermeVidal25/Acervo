import AppKit
import WebKit
import UniformTypeIdentifiers

let fm = FileManager.default

/// Pasta onde as notas criadas no app são guardadas.
var libraryURL: URL = {
    #if TESTING
    if let p = ProcessInfo.processInfo.environment["ACERVO_LIBRARY"] { return URL(fileURLWithPath: p, isDirectory: true) }
    #endif
    let documents = fm.urls(for: .documentDirectory, in: .userDomainMask)[0]
    let current = documents.appendingPathComponent("Acervo", isDirectory: true)
    let legacy = documents.appendingPathComponent("Folha", isDirectory: true)  // nome anterior do app
    return !fm.fileExists(atPath: current.path) && fm.fileExists(atPath: legacy.path) ? legacy : current
}()

let supportURL = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Acervo", isDirectory: true)

final class Recents {
    static let key = "recentes"
    static var paths: [String] {
        #if TESTING
        return memory
        #else
        return UserDefaults.standard.stringArray(forKey: key) ?? []
        #endif
    }
    #if TESTING
    static var memory: [String] = []
    #endif
    static func set(_ list: [String]) {
        #if TESTING
        memory = list
        #else
        UserDefaults.standard.set(list, forKey: key)
        #endif
    }
    static func add(_ path: String, replacing old: String? = nil) {
        var list = paths.filter { $0 != path && $0 != old }
        list.insert(path, at: 0)
        set(Array(list.prefix(30)))
    }
}

let imageExtensions = ["png", "jpg", "jpeg", "gif", "webp", "heic", "tif", "tiff", "bmp", "svg"]

/// Entrega ao editor as imagens guardadas no disco. Só arquivos de imagem são servidos.
final class ImageHandler: NSObject, WKURLSchemeHandler {
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, imageExtensions.contains(url.pathExtension.lowercased()),
              let data = try? Data(contentsOf: URL(fileURLWithPath: url.path)) else {
            return task.didFailWithError(URLError(.fileDoesNotExist))
        }
        let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "image/png"
        task.didReceive(URLResponse(url: url, mimeType: mime, expectedContentLength: data.count, textEncodingName: nil))
        task.didReceive(data)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

/// Grava uma imagem na pasta "imagens" ao lado da nota e devolve o caminho relativo.
func storeImage(_ data: Data, ext: String, note: String) throws -> String {
    var data = data, ext = ext.lowercased()
    // HEIC e TIFF são convertidos para formatos que qualquer programa abre.
    if !["png", "jpg", "jpeg", "gif", "webp", "svg"].contains(ext) {
        let type: NSBitmapImageRep.FileType = ext == "heic" ? .jpeg : .png
        guard let image = NSImage(data: data), let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
              let out = rep.representation(using: type, properties: [:]) else { throw CocoaError(.fileReadCorruptFile) }
        data = out
        ext = type == .jpeg ? "jpg" : "png"
    }
    let dir = URL(fileURLWithPath: note).deletingLastPathComponent().appendingPathComponent("imagens", isDirectory: true)
    try fm.createDirectory(at: dir, withIntermediateDirectories: true)
    let name = "img-\(Int(Date().timeIntervalSince1970))-\(UUID().uuidString.prefix(6).lowercased()).\(ext)"
    try data.write(to: dir.appendingPathComponent(name))
    return "imagens/" + name
}

func storeFiles(_ urls: [URL], note: String) throws -> [String] {
    try urls.filter { imageExtensions.contains($0.pathExtension.lowercased()) }
        .map { try storeImage(Data(contentsOf: $0), ext: $0.pathExtension, note: note) }
}

var pasteboard: NSPasteboard = {
    #if TESTING
    return NSPasteboard(name: NSPasteboard.Name("acervo-teste"))
    #else
    return .general
    #endif
}()

/// Copia junto com o .md exportado as imagens que ele usa.
func copyImages(of text: String, from note: String, to target: URL) throws {
    let source = URL(fileURLWithPath: note).deletingLastPathComponent()
    let dest = target.deletingLastPathComponent()
    if source.standardizedFileURL.path == dest.standardizedFileURL.path { return }
    let regex = try NSRegularExpression(pattern: "!\\[[^\\]]*\\]\\(([^)\\s]+)\\)")
    let ns = text as NSString
    for match in regex.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
        let raw = ns.substring(with: match.range(at: 1))
        let rel = raw.removingPercentEncoding ?? raw
        // Só caminhos relativos, dentro da pasta da nota.
        if rel.contains(":") || rel.hasPrefix("/") || rel.split(separator: "/").contains("..") { continue }
        if !imageExtensions.contains((rel as NSString).pathExtension.lowercased()) { continue }
        let from = source.appendingPathComponent(rel), to = dest.appendingPathComponent(rel)
        if !fm.fileExists(atPath: from.path) || fm.fileExists(atPath: to.path) { continue }
        try fm.createDirectory(at: to.deletingLastPathComponent(), withIntermediateDirectories: true)
        try fm.copyItem(at: from, to: to)
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKUIDelegate {
    var window: NSWindow!
    var web: WKWebView!
    var ready = false
    var pendingOpen: URL?
    var backedUp = Set<String>()
    /// Data de modificação de cada arquivo como o app o viu pela última vez.
    var seen: [String: Date] = [:]
    var printDone: ((Bool) -> Void)?
    var dictation: Any?  // Dictation, que só existe no macOS 26 ou mais novo

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        let config = WKWebViewConfiguration()
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "app")
        config.setURLSchemeHandler(ImageHandler(), forURLScheme: "acervo-img")
        web = WKWebView(frame: NSRect(x: 0, y: 0, width: 1100, height: 780), configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self

        window = NSWindow(contentRect: web.frame, styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Acervo"
        window.appearance = NSAppearance(named: .aqua)
        window.minSize = NSSize(width: 640, height: 480)
        window.contentView = web
        window.delegate = self
        window.isReleasedWhenClosed = false
        window.center()
        window.setFrameAutosaveName("principal")
        window.makeFirstResponder(web)
        #if TESTING
        window.orderBack(nil)
        #else
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        #endif

        let index = Bundle.main.url(forResource: "index", withExtension: "html")!
        web.loadFileURL(index, allowingReadAccessTo: index.deletingLastPathComponent())
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        ready = true
        if let url = pendingOpen { pendingOpen = nil; open(url) }
        #if TESTING
        runTests()
        #endif
    }

    // Links abrem no navegador; o app nunca navega para fora do editor.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = action.request.url, url.isFileURL, url.lastPathComponent == "index.html" { return decisionHandler(.allow) }
        if let url = action.request.url, ["http", "https", "mailto"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let alert = NSAlert()
        alert.messageText = prompt
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 320, height: 24))
        field.stringValue = defaultText ?? ""
        alert.accessoryView = field
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancelar")
        alert.window.initialFirstResponder = field
        completionHandler(alert.runModal() == .alertFirstButtonReturn ? field.stringValue : nil)
    }

    // MARK: - Ponte com o editor

    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard let body = message.body as? [String: Any], let op = body["op"] as? String else { return replyHandler(nil, "pedido inválido") }
        let str = { (k: String) -> String in body[k] as? String ?? "" }
        do {
            switch op {
            case "recents": replyHandler(recentList(project: body["project"] as? String), nil)
            case "projects": replyHandler(projects(), nil)
            case "newProject":
                let name = fileName(str("name"))
                if name == "imagens" { return replyHandler(nil, "Esse nome é reservado.") }
                try fm.createDirectory(at: libraryURL.appendingPathComponent(name), withIntermediateDirectories: true)
                replyHandler(name, nil)
            case "search": replyHandler(search(str("query")), nil)
            case "notes": replyHandler(allNotes(), nil)
            case "dictate": startDictation(str("lang"), id: body["id"] as? Int ?? 0, reply: replyHandler)
            case "dictateStop": stopDictation { replyHandler(true, nil) }
            case "move": replyHandler(try move(str("path"), to: str("project"), text: str("text")), nil)
            case "changed":
                let path = str("path")
                replyHandler(seen[path] != nil && modified(path) != nil && seen[path] != modified(path), nil)
            case "open":
                let panel = NSOpenPanel()
                panel.allowedContentTypes = ["md", "markdown", "txt", "csv"].compactMap { UTType(filenameExtension: $0) }
                panel.beginSheetModal(for: window) { r in
                    guard r == .OK, let url = panel.url else { return replyHandler(nil, nil) }
                    do { replyHandler(try self.read(url), nil) } catch { replyHandler(nil, error.localizedDescription) }
                }
            case "read": replyHandler(try read(URL(fileURLWithPath: str("path"))), nil)
            case "save": replyHandler(try save(path: body["path"] as? String, title: str("title"), text: str("text"), ext: str("ext") == "csv" ? "csv" : "md", project: str("project")), nil)
            case "exportMD": export(name: str("title"), ext: str("ext") == "csv" ? "csv" : "md", reply: replyHandler) { url, done in
                    do {
                        try str("text").write(to: url, atomically: true, encoding: .utf8)
                        if let note = body["path"] as? String { try copyImages(of: str("text"), from: note, to: url) }
                        done(true)
                    } catch { done(false) }
                }
            case "exportPDF": export(name: str("title"), ext: "pdf", reply: replyHandler) { url, done in self.writePDF(to: url, done: done) }
            case "image":
                guard let data = Data(base64Encoded: str("data")) else { return replyHandler(nil, "imagem inválida") }
                replyHandler([try storeImage(data, ext: str("ext"), note: str("note"))], nil)
            case "pickImages":
                let panel = NSOpenPanel()
                panel.allowedContentTypes = [.image]
                panel.allowsMultipleSelection = true
                panel.beginSheetModal(for: window) { r in
                    guard r == .OK else { return replyHandler([String](), nil) }
                    do { replyHandler(try storeFiles(panel.urls, note: str("note")), nil) } catch { replyHandler(nil, error.localizedDescription) }
                }
            case "pasteImages":
                let files = pasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
                if !files.isEmpty { return replyHandler(try storeFiles(files, note: str("note")), nil) }
                for (type, ext) in [(NSPasteboard.PasteboardType.png, "png"), (.tiff, "tiff")] {
                    if let data = pasteboard.data(forType: type) { return replyHandler([try storeImage(data, ext: ext, note: str("note"))], nil) }
                }
                replyHandler([String](), nil)
            case "copy":
                NSPasteboard.general.clearContents()
                NSPasteboard.general.setString(str("text"), forType: .string)
                replyHandler(true, nil)
            case "reveal":
                NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: str("path"))])
                replyHandler(true, nil)
            case "title":
                window.title = str("title").isEmpty ? "Acervo" : str("title")
                replyHandler(true, nil)
            #if TESTING
            case "testAppend":
                let url = URL(fileURLWithPath: str("path"))
                try (String(contentsOf: url, encoding: .utf8) + "\n" + str("text") + "\n").write(to: url, atomically: true, encoding: .utf8)
                replyHandler(true, nil)
            case "testCopy":
                try copyImages(of: str("text"), from: str("note"), to: URL(fileURLWithPath: str("to")))
                replyHandler(true, nil)
            #endif
            default: replyHandler(nil, "operação desconhecida")
            }
        } catch {
            replyHandler(nil, error.localizedDescription)
        }
    }

    func modified(_ path: String) -> Date? { (try? fm.attributesOfItem(atPath: path))?[.modificationDate] as? Date }

    func projects() -> [String] {
        let items = (try? fm.contentsOfDirectory(at: libraryURL, includingPropertiesForKeys: [.isDirectoryKey], options: .skipsHiddenFiles)) ?? []
        return items.filter { (try? $0.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true && $0.lastPathComponent != "imagens" }
            .map { $0.lastPathComponent }.sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
    }

    /// Projeto de um arquivo: o nome da subpasta da biblioteca em que ele está.
    func project(of url: URL) -> String {
        let dir = url.deletingLastPathComponent()
        return dir.deletingLastPathComponent().path == libraryURL.standardizedFileURL.path && dir.lastPathComponent != "imagens" ? dir.lastPathComponent : ""
    }

    func inLibrary(_ url: URL) -> Bool {
        url.deletingLastPathComponent().path == libraryURL.standardizedFileURL.path || !project(of: url).isEmpty
    }

    func files(in project: String) -> [String] {
        let dir = project.isEmpty ? libraryURL : libraryURL.appendingPathComponent(project)
        let items = (try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil, options: .skipsHiddenFiles)) ?? []
        return items.filter { ["md", "csv"].contains($0.pathExtension.lowercased()) }.map { $0.path }
    }

    func entry(_ path: String) -> (Date, [String: Any])? {
        let url = URL(fileURLWithPath: path).standardizedFileURL
        guard let date = modified(url.path) else { return nil }
        let name = project(of: url)
        return (date, ["path": url.path, "name": url.deletingPathExtension().lastPathComponent,
                       "date": date.timeIntervalSince1970 * 1000, "sheet": url.pathExtension.lowercased() == "csv",
                       "folder": !name.isEmpty ? name : inLibrary(url) ? "" : (url.deletingLastPathComponent().path as NSString).abbreviatingWithTildeInPath])
    }

    /// Todos os arquivos conhecidos, ou só os de um projeto.
    func entries(project: String?) -> [(Date, [String: Any])] {
        var all: [String]
        if let project = project { all = files(in: project) }
        else { all = Recents.paths + ([""] + projects()).flatMap { files(in: $0) } }
        var seenPaths = Set<String>()
        return all.map { URL(fileURLWithPath: $0).standardizedFileURL.path }.filter { seenPaths.insert($0).inserted }
            .compactMap { entry($0) }.sorted { $0.0 > $1.0 }
    }

    func recentList(project: String?) -> [[String: Any]] {
        entries(project: project).prefix(project == nil ? 20 : 200).map { $0.1 }
    }

    func search(_ query: String) -> [[String: Any]] {
        let options: String.CompareOptions = [.caseInsensitive, .diacriticInsensitive]
        var found: [[String: Any]] = []
        for (_, var item) in entries(project: nil) {
            let text = (try? String(contentsOfFile: item["path"] as! String, encoding: .utf8)) ?? ""
            if let range = text.range(of: query, options: options) {
                let start = text.index(range.lowerBound, offsetBy: -30, limitedBy: text.startIndex) ?? text.startIndex
                let end = text.index(range.upperBound, offsetBy: 70, limitedBy: text.endIndex) ?? text.endIndex
                item["snippet"] = text[start..<end].replacingOccurrences(of: "\n", with: " ")
            } else if (item["name"] as! String).range(of: query, options: options) == nil {
                continue
            }
            found.append(item)
            if found.count == 40 { break }
        }
        return found
    }

    /// Conteúdo de todas as notas, para montar os links e o grafo.
    func allNotes() -> [[String: Any]] {
        entries(project: nil).map { _, item in
            let url = URL(fileURLWithPath: item["path"] as! String)
            return ["path": url.path, "name": item["name"]!, "project": project(of: url), "sheet": item["sheet"]!,
                    "text": (try? String(contentsOf: url, encoding: .utf8)) ?? ""]
        }
    }

    /// Quando uma nota muda de nome, os [[links]] para ela acompanham.
    func relink(from old: String, to new: String) {
        let files = ([""] + projects()).flatMap { files(in: $0) }
        // Se ainda existe outra nota com o nome antigo, os links continuam apontando para ela.
        if files.contains(where: { URL(fileURLWithPath: $0).deletingPathExtension().lastPathComponent.caseInsensitiveCompare(old) == .orderedSame }) { return }
        let pattern = "\\[\\[\\s*" + NSRegularExpression.escapedPattern(for: old) + "\\s*(?=\\]\\]|\\||\\\\\\||#)"
        guard let regex = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive) else { return }
        for path in files where path.hasSuffix(".md") {
            guard let text = try? String(contentsOfFile: path, encoding: .utf8) else { continue }
            let updated = regex.stringByReplacingMatches(in: text, range: NSRange(location: 0, length: (text as NSString).length),
                                                         withTemplate: NSRegularExpression.escapedTemplate(for: "[[" + new))
            if updated != text {
                try? updated.write(toFile: path, atomically: true, encoding: .utf8)
                if seen[path] != nil { seen[path] = modified(path) }
            }
        }
    }

    /// Move uma nota da biblioteca para outro projeto, levando cópia das imagens que ela usa.
    func move(_ path: String, to project: String, text: String) throws -> String {
        let url = URL(fileURLWithPath: path).standardizedFileURL
        guard inLibrary(url) else { throw CocoaError(.fileWriteNoPermission) }
        let dir = project.isEmpty ? libraryURL : libraryURL.appendingPathComponent(fileName(project), isDirectory: true)
        if dir.standardizedFileURL.path == url.deletingLastPathComponent().path { return url.path }
        try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        let target = freeURL(url.deletingPathExtension().lastPathComponent, ext: url.pathExtension, in: dir, current: nil)
        try copyImages(of: text, from: url.path, to: target)
        try fm.moveItem(at: url, to: target)
        Recents.add(target.path, replacing: url.path)
        seen[target.path] = modified(target.path)
        return target.path
    }

    func read(_ url: URL) throws -> [String: Any] {
        let sheet = url.pathExtension.lowercased() == "csv"
        // CSVs antigos do Excel costumam vir em Windows-1252. A marca BOM é mantida.
        let data = try Data(contentsOf: url)
        guard var text = String(data: data, encoding: .utf8) ?? (sheet ? String(data: data, encoding: .windowsCP1252) : nil) else {
            throw CocoaError(.fileReadInapplicableStringEncoding)
        }
        if sheet && data.starts(with: [0xEF, 0xBB, 0xBF]) && !text.hasPrefix("\u{FEFF}") { text = "\u{FEFF}" + text }
        // Um .txt é importado como nota nova, para o original não receber marcação Markdown.
        if url.pathExtension.lowercased() == "txt" {
            return ["path": NSNull(), "text": text, "plain": true, "name": url.deletingPathExtension().lastPathComponent]
        }
        Recents.add(url.standardizedFileURL.path)
        seen[url.standardizedFileURL.path] = modified(url.path)
        return ["path": url.standardizedFileURL.path, "text": text, "sheet": sheet, "name": url.deletingPathExtension().lastPathComponent]
    }

    func fileName(_ title: String) -> String {
        let bad = CharacterSet(charactersIn: "/:\\").union(.newlines).union(.controlCharacters)
        var name = title.components(separatedBy: bad).joined(separator: " ").trimmingCharacters(in: .whitespaces)
        while name.hasPrefix(".") { name.removeFirst() }
        return name.isEmpty ? "Sem título" : String(name.prefix(80))
    }

    func freeURL(_ name: String, ext: String, in dir: URL, current: URL?) -> URL {
        var url = dir.appendingPathComponent(name + "." + ext)
        var n = 2
        while fm.fileExists(atPath: url.path) && url.path.lowercased() != current?.path.lowercased() {
            url = dir.appendingPathComponent("\(name) \(n).\(ext)")
            n += 1
        }
        return url
    }

    func save(path: String?, title: String, text: String, ext: String, project: String) throws -> String {
        var url: URL
        if let path = path {
            url = URL(fileURLWithPath: path).standardizedFileURL
            // Se outro programa (ou o Claude) mudou o arquivo, guarda aquela versão antes de gravar por cima.
            if let known = seen[url.path], let now = modified(url.path), known != now {
                let other = freeURL(url.deletingPathExtension().lastPathComponent + " (outra versão)", ext: url.pathExtension, in: url.deletingLastPathComponent(), current: nil)
                try fm.copyItem(at: url, to: other)
            }
            if inLibrary(url) {
                // Notas da biblioteca acompanham o título no nome do arquivo.
                let target = freeURL(fileName(title), ext: url.pathExtension, in: url.deletingLastPathComponent(), current: url)
                let base = url.deletingPathExtension().lastPathComponent
                let sameName = base == fileName(title) || base.range(of: "^\(NSRegularExpression.escapedPattern(for: fileName(title))) \\d+$", options: .regularExpression) != nil
                if !sameName && fm.fileExists(atPath: url.path) {
                    try fm.moveItem(at: url, to: target)
                    Recents.add(target.path, replacing: url.path)
                    relink(from: base, to: target.deletingPathExtension().lastPathComponent)
                    url = target
                }
            } else if !backedUp.contains(url.path) && fm.fileExists(atPath: url.path) {
                // Cópia de segurança antes de alterar pela primeira vez um arquivo de fora.
                let dir = supportURL.appendingPathComponent("Backups", isDirectory: true)
                try fm.createDirectory(at: dir, withIntermediateDirectories: true)
                let stamp = Int(Date().timeIntervalSince1970)
                try fm.copyItem(at: url, to: dir.appendingPathComponent("\(stamp)-\(url.lastPathComponent)"))
                backedUp.insert(url.path)
            }
        } else {
            let dir = project.isEmpty ? libraryURL : libraryURL.appendingPathComponent(fileName(project), isDirectory: true)
            try fm.createDirectory(at: dir, withIntermediateDirectories: true)
            url = freeURL(fileName(title), ext: ext, in: dir, current: nil)
        }
        try text.write(to: url, atomically: true, encoding: .utf8)
        url = url.standardizedFileURL
        seen[url.path] = modified(url.path)
        Recents.add(url.path)
        return url.path
    }

    // MARK: - Exportação

    func export(name: String, ext: String, reply: @escaping (Any?, String?) -> Void, write: @escaping (URL, @escaping (Bool) -> Void) -> Void) {
        let panel = NSSavePanel()
        panel.nameFieldStringValue = fileName(name) + "." + ext
        if let type = UTType(filenameExtension: ext) { panel.allowedContentTypes = [type] }
        panel.beginSheetModal(for: window) { r in
            guard r == .OK, let url = panel.url else { return reply(nil, nil) }
            DispatchQueue.main.async {
                write(url) { ok in ok ? reply(url.path, nil) : reply(nil, "Não foi possível exportar o arquivo.") }
            }
        }
    }

    func writePDF(to url: URL, done: @escaping (Bool) -> Void) {
        let info = NSPrintInfo()
        info.paperSize = NSSize(width: 595, height: 842) // A4
        info.topMargin = 56; info.bottomMargin = 56; info.leftMargin = 56; info.rightMargin = 56
        info.horizontalPagination = .fit
        info.verticalPagination = .automatic
        info.isHorizontallyCentered = false
        info.isVerticallyCentered = false
        info.jobDisposition = .save
        info.dictionary()[NSPrintInfo.AttributeKey.jobSavingURL] = url
        let op = web.printOperation(with: info)
        op.showsPrintPanel = false
        op.showsProgressPanel = false
        op.view?.frame = NSRect(x: 0, y: 0, width: 483, height: 730)
        printDone = done
        op.runModal(for: window, delegate: self, didRun: #selector(printed(_:success:context:)), contextInfo: nil)
    }

    @objc func printed(_ op: NSPrintOperation, success: Bool, context: UnsafeMutableRawPointer?) {
        printDone?(success)
        printDone = nil
    }

    // MARK: - Abrir pelo Finder, fechar e sair

    func open(_ url: URL) {
        guard ready else { pendingOpen = url; return }
        window.makeKeyAndOrderFront(nil)
        web.callAsyncJavaScript("await openPath(path)", arguments: ["path": url.path], in: nil, in: .page)
    }

    func application(_ application: NSApplication, open urls: [URL]) {
        if let url = urls.first { open(url) }
    }

    func flush(_ done: @escaping (Bool) -> Void) {
        guard ready else { return done(true) }
        web.callAsyncJavaScript("return await flush()", arguments: [:], in: nil, in: .page) { result in
            if case .success(let value) = result, (value as? Bool) == true { done(true) } else { done(false) }
        }
    }

    func confirmDiscard() -> Bool {
        let alert = NSAlert()
        alert.messageText = "Não foi possível salvar a nota."
        alert.informativeText = "Se sair agora, as últimas alterações serão perdidas."
        alert.addButton(withTitle: "Cancelar")
        alert.addButton(withTitle: "Sair sem salvar")
        return alert.runModal() == .alertSecondButtonReturn
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        flush { ok in NSApp.reply(toApplicationShouldTerminate: ok || self.confirmDiscard()) }
        return .terminateLater
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        // Janela fechada não continua ouvindo.
        web.callAsyncJavaScript("Voice.cancel()", arguments: [:], in: nil, in: .page)
        flush { ok in if ok { sender.orderOut(nil) } else if self.confirmDiscard() { sender.orderOut(nil) } }
        return false
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        window.makeKeyAndOrderFront(nil)
        return true
    }

    // Ao voltar para o app, recarrega o que foi alterado por fora.
    func applicationDidBecomeActive(_ notification: Notification) {
        if ready { web.callAsyncJavaScript("await refresh()", arguments: [:], in: nil, in: .page) }
    }

    // MARK: - Ditado

    func startDictation(_ language: String, id: Int, reply: @escaping (Any?, String?) -> Void) {
        #if compiler(>=6.2)
        if #available(macOS 26, *) {
            stopDictation {}
            let session = Dictation()
            dictation = session
            var file: URL?
            #if TESTING
            file = ProcessInfo.processInfo.environment["ACERVO_AUDIO"].map { URL(fileURLWithPath: $0) }
            #endif
            Task { @MainActor in
                do {
                    try await session.start(language: language, file: file) { kind, text in
                        self.web.callAsyncJavaScript("Voice.event(id, kind, text)", arguments: ["id": id, "kind": kind, "text": text], in: nil, in: .page)
                    }
                    reply(true, nil)
                } catch {
                    await session.stop()
                    reply(nil, error.localizedDescription)
                }
            }
            return
        }
        #endif
        reply(nil, "O ditado precisa do macOS 26 ou mais novo.")
    }

    func stopDictation(done: @escaping () -> Void) {
        #if compiler(>=6.2)
        if #available(macOS 26, *), let session = dictation as? Dictation {
            dictation = nil
            Task { @MainActor in
                await session.stop()
                done()
            }
            return
        }
        #endif
        done()
    }

    // MARK: - Menus

    @objc func command(_ item: NSMenuItem) {
        window.makeKeyAndOrderFront(nil)
        web.callAsyncJavaScript("await command(name)", arguments: ["name": item.representedObject as? String ?? ""], in: nil, in: .page)
    }

    func buildMenu() {
        let main = NSMenu()
        func menu(_ title: String) -> NSMenu {
            let item = NSMenuItem()
            let sub = NSMenu(title: title)
            item.submenu = sub
            main.addItem(item)
            return sub
        }
        func cmd(_ m: NSMenu, _ title: String, _ name: String, _ key: String, _ mods: NSEvent.ModifierFlags = .command) {
            let item = NSMenuItem(title: title, action: #selector(command(_:)), keyEquivalent: key)
            item.keyEquivalentModifierMask = mods
            item.representedObject = name
            item.target = self
            m.addItem(item)
        }
        func std(_ m: NSMenu, _ title: String, _ action: Selector, _ key: String, _ mods: NSEvent.ModifierFlags = .command) {
            let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
            item.keyEquivalentModifierMask = mods
            m.addItem(item)
        }
        let app = menu("Acervo")
        std(app, "Ocultar Acervo", #selector(NSApplication.hide(_:)), "h")
        app.addItem(.separator())
        std(app, "Encerrar Acervo", #selector(NSApplication.terminate(_:)), "q")

        let file = menu("Arquivo")
        cmd(file, "Nova nota", "new", "n")
        cmd(file, "Nova planilha", "newSheet", "n", [.command, .shift])
        cmd(file, "Abrir…", "open", "o")
        cmd(file, "Início", "home", "h", [.command, .shift])
        cmd(file, "Buscar nas notas", "search", "f", [.command, .shift])
        cmd(file, "Grafo das notas", "graph", "g", [.command, .shift])
        cmd(file, "Grafo local", "localGraph", "l", [.command, .shift])
        file.addItem(.separator())
        cmd(file, "Salvar", "save", "s")
        cmd(file, "Exportar como PDF…", "pdf", "e", [.command, .shift])
        cmd(file, "Exportar como Markdown…", "md", "m", [.command, .shift])
        file.addItem(.separator())
        std(file, "Fechar janela", #selector(NSWindow.performClose(_:)), "w")

        let edit = menu("Editar")
        std(edit, "Desfazer", Selector(("undo:")), "z")
        std(edit, "Refazer", Selector(("redo:")), "z", [.command, .shift])
        edit.addItem(.separator())
        std(edit, "Recortar", #selector(NSText.cut(_:)), "x")
        std(edit, "Copiar", #selector(NSText.copy(_:)), "c")
        std(edit, "Colar", #selector(NSText.paste(_:)), "v")
        std(edit, "Selecionar tudo", #selector(NSText.selectAll(_:)), "a")

        let insert = menu("Inserir")
        cmd(insert, "Imagem…", "image", "i", [.command, .shift])
        cmd(insert, "Ditar…", "dictate", "d", [.command, .shift])

        let format = menu("Formatar")
        cmd(format, "Negrito", "bold", "b")
        cmd(format, "Itálico", "italic", "i")
        cmd(format, "Sublinhado", "underline", "u")
        cmd(format, "Tachado", "strikeThrough", "x", [.command, .shift])
        cmd(format, "Link…", "link", "k")
        format.addItem(.separator())
        cmd(format, "Texto", "p", "0", [.command, .option])
        cmd(format, "Título 1", "h1", "1", [.command, .option])
        cmd(format, "Título 2", "h2", "2", [.command, .option])
        cmd(format, "Título 3", "h3", "3", [.command, .option])
        NSApp.mainMenu = main
    }

    #if TESTING
    func runTests() {
        let env = ProcessInfo.processInfo.environment
        guard let script = env["ACERVO_TEST"], let js = try? String(contentsOfFile: script, encoding: .utf8) else { return }
        let out = URL(fileURLWithPath: env["ACERVO_OUT"]!, isDirectory: true)
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
            self.web.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { result in
                print("RESULTADO:", result)
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
                    self.web.takeSnapshot(with: nil) { image, _ in
                        if let tiff = image?.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff) {
                            try? rep.representation(using: .png, properties: [:])?.write(to: out.appendingPathComponent("tela.png"))
                        }
                        self.writePDF(to: out.appendingPathComponent("teste.pdf")) { ok in
                            print("PDF:", ok)
                            fflush(stdout)
                            exit(0)
                        }
                    }
                }
            }
        }
    }
    #endif
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
#if TESTING
app.setActivationPolicy(.accessory)
#else
app.setActivationPolicy(.regular)
#endif
app.run()
