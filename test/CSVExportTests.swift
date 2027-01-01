import Foundation

@main
struct CSVExportTests {
  static func mustFail(_ action: () throws -> Void) {
    do { try action() } catch { return }
    fatalError("Expected the export to fail")
  }

  static func main() throws {
    let fs = FileManager.default
    let folder = fs.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    try fs.createDirectory(at: folder, withIntermediateDirectories: false)
    defer { try? fs.removeItem(at: folder) }
    let file = folder.appendingPathComponent("reading.csv")
    let prior = Data("old,1\n".utf8)
    let fresh = Data("new,2\n".utf8)
    func check(_ expected: Data) throws {
      let actual = try Data(contentsOf: file)
      precondition(actual == expected)
    }
    let new = try CSVExport(destination: file)
    precondition(!fs.fileExists(atPath: new.downloadURL.path))
    try prior.write(to: new.downloadURL)
    try new.finish()
    try check(prior)
    let interrupted = try CSVExport(destination: file)
    try fresh.write(to: interrupted.downloadURL)
    try check(prior)
    interrupted.discard()
    precondition(!fs.fileExists(atPath: interrupted.downloadURL.path))
    try check(prior)
    let absent = try CSVExport(destination: file)
    mustFail { try absent.finish() }
    try check(prior)
    let empty = try CSVExport(destination: file)
    try Data().write(to: empty.downloadURL)
    mustFail { try empty.finish() }
    try check(prior)
    let replace = try CSVExport(destination: file)
    try fresh.write(to: replace.downloadURL)
    try check(prior)
    try replace.finish()
    try check(fresh)
    let changed = try CSVExport(destination: file)
    try fresh.write(to: changed.downloadURL)
    try prior.write(to: file, options: .atomic)
    mustFail { try changed.finish() }
    try check(prior)
    try fs.removeItem(at: file)
    let collision = try CSVExport(destination: file)
    try fresh.write(to: collision.downloadURL)
    try prior.write(to: file)
    mustFail { try collision.finish() }
    try check(prior)
    mustFail { _ = try CSVExport(destination: folder) }
    let link = folder.appendingPathComponent("link.csv")
    try fs.createSymbolicLink(at: link, withDestinationURL: file)
    mustFail { _ = try CSVExport(destination: link) }
    try check(prior)
    print("CSV export passed creation, replacement, cancellation, failure and collision tests")
  }
}
