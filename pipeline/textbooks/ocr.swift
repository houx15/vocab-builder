// OCR a set of canonical page renders with Apple Vision.
// Each record is [x, y, width, height] in normalized top-left coordinates.
import Foundation
import Vision

struct Token: Encodable {
    let text: String
    let box: [Double]
}
struct Line: Encodable {
    let text: String
    let box: [Double]
    let confidence: Float
    let tokens: [Token]
}

func box(_ rect: CGRect) -> [Double] {
    [rect.minX, 1 - rect.maxY, rect.width, rect.height].map {
        min(1, max(0, (Double($0) * 1_000_000).rounded() / 1_000_000))
    }
}

let args = Array(CommandLine.arguments.dropFirst())
guard args.count >= 2 else {
    fputs("usage: ocr OUTPUT_DIR RENDER.png [RENDER.png ...]\n", stderr)
    exit(2)
}
let output = URL(fileURLWithPath: args[0], isDirectory: true)
try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
let encoder = JSONEncoder()
encoder.outputFormatting = [.sortedKeys]

for file in args.dropFirst() {
    let url = URL(fileURLWithPath: file)
    let request = VNRecognizeTextRequest()
    request.recognitionLanguages = ["en-US", "zh-Hans"]
    request.recognitionLevel = .accurate
    request.usesLanguageCorrection = false
    do {
        if #available(macOS 14.0, *) {
            if let cpu = try request.supportedComputeStageDevices[.main]?.first(where: {
                $0.description.contains("CPU")
            }) {
                request.setComputeDevice(cpu, for: .main)
            }
        }
        try VNImageRequestHandler(url: url).perform([request])
    } catch {
        fputs("\(file): \(error)\n", stderr)
        exit(1)
    }
    let lines = try (request.results ?? []).compactMap { observation -> Line? in
        guard let candidate = observation.topCandidates(1).first else { return nil }
        let source = candidate.string
        let pattern = try NSRegularExpression(pattern: #"[A-Za-z0-9]+(?:['’][A-Za-z]+)*"#)
        let tokens = try pattern.matches(in: source, range: NSRange(source.startIndex..., in: source))
            .compactMap { match -> Token? in
                guard let range = Range(match.range, in: source),
                      let bounds = try candidate.boundingBox(for: range) else { return nil }
                return Token(text: String(source[range]), box: box(bounds.boundingBox))
            }
        return Line(text: source, box: box(observation.boundingBox),
                    confidence: observation.confidence, tokens: tokens)
    }
    let destination = output.appendingPathComponent(url.deletingPathExtension().lastPathComponent + ".json")
    try encoder.encode(lines).write(to: destination, options: .atomic)
}
