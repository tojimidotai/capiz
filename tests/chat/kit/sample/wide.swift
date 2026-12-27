import Foundation

// A tiny program for the set `wide`: one short job through CodeRunner, and one file through DropIntake, in its home inside the project.
@main enum Sample {
    static func main() async {
        let file = Kit.work.appendingPathComponent("note.txt"), root = Kit.work.appendingPathComponent("files")
        try! Data("Hello".utf8).write(to: file)
        let job = CodeJob(program: URL(fileURLWithPath: "/bin/cat"), arguments: [file.path], folder: Kit.work, environment: [:], byteLimit: 100, seconds: 5)
        let result = await CodeRunner().run(job)
        same(String(decoding: result.output, as: UTF8.self), "Hello", "CodeRunner")
        let taken = DropIntake.intake(urls: [file], origin: "test", env: .init(root: root, sensitiveRoots: [], folderTokens: .init()))
        same(taken.items.map(\.name), ["note.txt"], "DropIntake")
        same(AddressClass.classifyResolved(["127.0.0.1"]) == .publicOnly, false, "AddressClass")
        check(NSHomeDirectory().hasPrefix(Kit.root.path), "the home of a test is \(NSHomeDirectory())")
        finish("set wide")
    }
}
