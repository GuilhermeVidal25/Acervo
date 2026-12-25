import AppKit

// Desenha o ícone do app em um .iconset.
let dir = CommandLine.arguments[1]
try FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)

func draw(_ px: Int) -> Data {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4,
                               hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let s = CGFloat(px) / 1024
    NSColor(red: 0.98, green: 0.97, blue: 0.95, alpha: 1).setFill()
    NSBezierPath(roundedRect: NSRect(x: 100*s, y: 100*s, width: 824*s, height: 824*s), xRadius: 185*s, yRadius: 185*s).fill()
    // "A." em Baskerville, centralizado pelo contorno real das letras.
    let font = NSFont(name: "Baskerville-SemiBold", size: 540 * s)!
    let ink = NSColor(red: 0.12, green: 0.12, blue: 0.11, alpha: 1)
    let line = CTLineCreateWithAttributedString(NSAttributedString(string: "A.", attributes: [.font: font, .foregroundColor: ink]))
    let context = NSGraphicsContext.current!.cgContext
    context.textPosition = .zero
    let bounds = CTLineGetImageBounds(line, context)
    context.textPosition = CGPoint(x: CGFloat(px) / 2 - bounds.midX, y: CGFloat(px) / 2 - bounds.midY)
    CTLineDraw(line, context)
    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])!
}

for size in [16, 32, 128, 256, 512] {
    try draw(size).write(to: URL(fileURLWithPath: "\(dir)/icon_\(size)x\(size).png"))
    try draw(size * 2).write(to: URL(fileURLWithPath: "\(dir)/icon_\(size)x\(size)@2x.png"))
}
