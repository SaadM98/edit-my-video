import Foundation
import Vision
import AppKit
for path in CommandLine.arguments.dropFirst() {
  guard let img = NSImage(contentsOfFile: path), let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else { print(path, "load-fail"); continue }
  let h = VNDetectHumanRectanglesRequest(); h.upperBodyOnly = false
  let f = VNDetectFaceRectanglesRequest()
  let handler = VNImageRequestHandler(cgImage: cg, options: [:])
  try? handler.perform([h, f])
  let hs = (h.results ?? []).map { String(format: "H[%.2f,%.2f,%.2f,%.2f c%.2f]", $0.boundingBox.minX, $0.boundingBox.minY, $0.boundingBox.width, $0.boundingBox.height, $0.confidence) }
  let fs = (f.results ?? []).map { String(format: "F[%.2f,%.2f,%.2f,%.2f]", $0.boundingBox.minX, $0.boundingBox.minY, $0.boundingBox.width, $0.boundingBox.height) }
  print((path as NSString).lastPathComponent, hs.joined(separator: " "), fs.joined(separator: " "))
}
