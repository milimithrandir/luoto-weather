import Foundation

/// WebKit requires a new file. Give it a private staging URL and leave the
/// destination chosen in NSSavePanel alone until the whole CSV has arrived.
final class CSVExport {
  private let destination: URL
  private let previous: Revision?
  private let staging: URL
  let downloadURL: URL

  private struct Revision: Equatable {
    let inode: UInt64
    let modified: Date
    let bytes: UInt64

    init(_ url: URL) throws {
      let attributes = try FileManager.default.attributesOfItem(atPath: url.path)
      guard attributes[.type] as? FileAttributeType == .typeRegular,
        let id = attributes[.systemFileNumber] as? NSNumber,
        let date = attributes[.modificationDate] as? Date,
        let size = attributes[.size] as? NSNumber
      else { throw CocoaError(.fileWriteInvalidFileName) }
      inode = id.uint64Value
      modified = date
      bytes = size.uint64Value
    }
  }

  init(destination: URL) throws {
    let manager = FileManager.default
    self.destination = destination
    previous = manager.fileExists(atPath: destination.path) ? try Revision(destination) : nil
    staging = try manager.url(
      for: .itemReplacementDirectory, in: .userDomainMask, appropriateFor: destination, create: true
    )
    downloadURL = staging.appendingPathComponent("forecast.csv")
  }

  func finish() throws {
    defer { discard() }
    guard try Revision(downloadURL).bytes > 0 else { throw CocoaError(.fileReadCorruptFile) }
    if let previous {
      guard try Revision(destination) == previous else { throw CocoaError(.fileWriteFileExists) }
      // Luoto CSVs are small. Foundation commits the replacement in one
      // atomic write. A failed transfer or failed read keeps the old file.
      try Data(contentsOf: downloadURL).write(to: destination, options: .atomic)
    } else {
      // A file created since the user chose the path must not be clobbered.
      try FileManager.default.moveItem(at: downloadURL, to: destination)
    }
  }

  func discard() {
    // Only the private replacement directory is ours to remove.
    try? FileManager.default.removeItem(at: staging)
  }

  deinit { discard() }
}
