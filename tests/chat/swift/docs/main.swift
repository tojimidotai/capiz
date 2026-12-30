import AppKit

// The same beginning as `main.swift` of Capiz: this program is its own helper.
umask(0o077)
if CommandLine.arguments.dropFirst().first == ChatReader.argument { ChatReader.main(Array(CommandLine.arguments.dropFirst(2))) }
// A mistake in the test must not leave a crash report in the library of whoever runs it.
ChatReader.endWithoutReport()

// docs make <folder>    the files, in the box
// docs pure             what needs no helper, in the box
// docs real <folder>    everything with the real helper. It starts sandbox-exec itself, so it can't be in the box
// docs first <folder>   one recognition of text with an empty cache, and a file that takes too long
// docs wait             a Capiz that runs for a moment
// docs try <file> <port> <memory>   what a taken-over helper would try; started by `real` under the rules of the helper
let arguments = CommandLine.arguments, files = URL(fileURLWithPath: arguments.count > 2 ? arguments[2] : "/nowhere", isDirectory: true)
switch arguments.count > 1 ? arguments[1] : "" {
case "make":
    let port = Listener()
    do { try MakeFiles(folder: files, port: port.port).all(); try WebPictures(folder: files.appendingPathComponent("made-pictures")).all(); try Data("\(port.port)".utf8).write(to: files.appendingPathComponent(".port")) } catch { print("✗ files: \(error)"); exit(1) }
    exit(0)
case "wait": Thread.sleep(forTimeInterval: 1.5); exit(0)
case "try": Attack.run(arguments[2], arguments[3], arguments[4])
case "pure": Task { @MainActor in passages(); pagePictures(); pageTexts(); await hostileAnswers(); await hostilePictures(); await order(); await moving(); await leaving(); await fromThePhone(); finish("docs, pure") }
case "real": Task { @MainActor in await real(); finish("docs, with the helper") }
case "first": Task { @MainActor in await firstScan(); finish("docs, first recognition") }
default: print("✗ make, pure, real or first"); exit(2)
}
RunLoop.main.run()
