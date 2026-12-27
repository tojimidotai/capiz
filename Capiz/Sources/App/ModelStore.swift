import Foundation

/// The models of Capiz's own oMLX: `<data>/models.noindex/<owner>/<name>/`. An unfinished one lies in `.part-<name>/`, where oMLX does not look, and moves
/// into place in one step when every file is there and right. oMLX never sees half a model.
///
/// Where a link lies in the place of one of these folders, what it leads to belongs to somebody else, perhaps to the owner's own oMLX. Nothing behind it
/// is looked at, counted, renamed or deleted.
final class ModelStore: ModelStoring {
    /// Meta's rules of use for Muse Glimmer, for `SetupCatalog`. A page that a person opens in the browser; Capiz loads nothing from it. It stands here
    /// because every address of Hugging Face is in this one file.
    static let museRules = "https://huggingface.co/meta-models/Muse-Glimmer-1.5-30B/blob/main/USAGE_POLICY.md"

    struct Source {
        var hosts: FetchHosts
        // Big files come from Hugging Face's own file servers. Their names change; its papers say to allow all of hf.co.
        static let huggingFace = Source(hosts: FetchHosts(first: "huggingface.co", next: ["huggingface.co", ".hf.co"]))

        #if HS_DEV
        /// The line that `tests/setup/kit/fake_setup.py` prints: where, and which models it has.
        static func fake(_ line: Data) -> (source: Source, catalog: [SetupModel])? {
            struct File: Decodable { var path: String, size: Int, sha256: String }
            struct Model: Decodable { var id: String, repository: String, revision: String, name: String, about: String, maker: String, license: String, sees: Bool, context: Int, files: [File] }
            struct Line: Decodable { var port: Int, models: [Model] }
            guard let line = try? JSONDecoder().decode(Line.self, from: line) else { return nil }
            var source = huggingFace
            source.hosts.stand = line.port
            return (source, line.models.map { model in
                SetupModel(id: model.id, repository: model.repository, revision: model.revision, name: model.name, about: model.about, maker: model.maker, license: model.license,
                           sees: model.sees, context: model.context, files: model.files.map { SetupFile(path: $0.path, size: $0.size, sha256: $0.sha256) })
            })
        }
        #endif

        func path(_ model: SetupModel, _ file: SetupFile) -> String { "\(model.repository)/resolve/\(model.revision)/\(file.path)" }
    }

    /// In the folder of an unfinished model. What was checked is not read again after a restart: that would be gigabytes.
    private struct Note: Codable { var revision: String; var checked: [String: Int] }

    let catalog: [SetupModel]
    let folder: URL
    private let source: Source, space: (URL) -> Int, fetch: CheckedFetch
    private let turn = SetupTurn()

    init(data: URL, catalog: [SetupModel] = SetupCatalog.models, source: Source = .huggingFace, space: @escaping (URL) -> Int = SetupDisk.free, pace: FetchPace = FetchPace()) {
        folder = data.appendingPathComponent("models.noindex", isDirectory: true)
        self.catalog = catalog.filter(Self.isClean)
        self.source = source
        self.space = space
        fetch = CheckedFetch(source.hosts, pace: pace)
        // Parts of models that this Capiz does not offer any more, or in another version: nobody could go on with them or see them.
        Task {
            guard (try? await turn.take()) != nil else { return }
            defer { turn.give() }
            for name in Self.names(folder) where name.hasPrefix(".part-") && model(String(name.dropFirst(6))).flatMap(note) == nil { Self.wipe(folder.appendingPathComponent(name)) }
        }
    }

    private func model(_ id: String) -> SetupModel? { catalog.first { $0.id == id } }
    private func place(_ model: SetupModel) -> URL { folder.appendingPathComponent(model.repository, isDirectory: true) }
    private func maker(_ model: SetupModel) -> URL { place(model).deletingLastPathComponent() }
    private func part(_ id: String) -> URL { folder.appendingPathComponent(".part-\(id)", isDirectory: true) }
    private func noteFile(_ id: String) -> URL { part(id).appendingPathComponent(".checked.json") }
    private func note(_ model: SetupModel) -> Note? {
        guard Self.isFolder(folder), Self.isFolder(part(model.id)),
              let note = CodeDisk.read(noteFile(model.id), limit: 64 << 10).flatMap({ try? JSONDecoder().decode(Note.self, from: $0) }), note.revision == model.revision else { return nil }
        return note
    }

    /// Names become folders and parts of addresses: plain letters, never "..", nothing hidden.
    static func isClean(_ model: SetupModel) -> Bool {
        func plain(_ text: String, _ parts: ClosedRange<Int>) -> Bool {
            let names = text.split(separator: "/", omittingEmptySubsequences: false)
            return text.utf8.count <= 200 && parts.contains(names.count) && names.allSatisfy { name in
                name.first.map { $0 != "." } == true && name.utf8.allSatisfy { (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || [45, 46, 95].contains($0) }
            }
        }
        return plain(model.repository, 2...2) && model.repository.split(separator: "/").last.map(String.init) == model.id
            && model.revision.utf8.count == 40 && plain(model.revision, 1...1)
            && !model.files.isEmpty && model.files.allSatisfy { plain($0.path, 1...4) && $0.size > 0 } && Set(model.files.map { $0.path.lowercased() }).count == model.files.count
    }

    // MARK: - What is here

    func isHere(_ id: String) -> Bool { model(id).map { isOurs($0) && Self.isFolder(place($0)) && isWhole($0, in: place($0)) } ?? false }
    /// No link above the model's own folder.
    private func isOurs(_ model: SetupModel) -> Bool { Self.isFolder(folder) && Self.isFolder(maker(model)) }
    private func isWhole(_ model: SetupModel, in folder: URL) -> Bool { model.files.allSatisfy { CodeDisk.size(folder.appendingPathComponent($0.path)) == $0.size } }

    func got(_ id: String) -> Int {
        guard let model = model(id), note(model) != nil else { return 0 }
        return model.files.reduce(0) { $0 + have(model, $1) }
    }
    private func have(_ model: SetupModel, _ file: SetupFile) -> Int { min(file.size, CodeDisk.size(part(model.id).appendingPathComponent(file.path)) ?? 0) }

    // MARK: - Loading

    func get(_ id: String, _ tell: @escaping (SetupProgress) -> Void) async throws {
        guard let model = model(id) else { throw SetupError(.bad_request) }
        try await turn.take()
        defer { turn.give() }
        let size = model.bytes, part = part(id)
        @Sendable func say(_ got: Int, checking: Bool = false, waiting: Bool = false) {
            DispatchQueue.main.async { tell(SetupProgress(got: got, size: size, checking: checking, waiting: waiting)) }
        }
        if isHere(id) { return say(size) }
        guard SetupDisk.folder(folder) else { throw SetupError(.no_space) }
        if Self.exists(maker(model)), !isOurs(model), !hide(maker(model)) { throw SetupError(.no_space) }       // a link, as in `check`; not after gigabytes
        if Self.exists(place(model)) { _ = await Self.aside { self.isRight(model) } }       // one that lost a file: the others are not loaded again
        var note = note(model) ?? Note(revision: model.revision, checked: [:])
        if self.note(model) == nil { dropPart(id) }         // nothing yet, or a part of another version of this model
        guard CodeDisk.folder(part), CodeDisk.write(note, to: noteFile(id)) else { throw SetupError(.no_space) }
        guard space(folder) >= size - got(id) + SetupLimit.air else { throw SetupError(.no_space) }

        func isChecked(_ file: SetupFile) -> Bool { note.checked[file.path] == file.size && have(model, file) == file.size }
        for file in model.files where !isChecked(file) {
            let here = part.appendingPathComponent(file.path)
            var inside = part
            for name in file.path.split(separator: "/").dropLast() {
                inside.appendPathComponent(String(name), isDirectory: true)
                guard CodeDisk.folder(inside) else { throw SetupError(.no_space) }
            }
            var isSecond = false
            while true {
                let others = model.files.reduce(0) { $0 + ($1 == file ? 0 : have(model, $1)) }
                try await fetch.load(source.path(model, file), into: here, size: file.size) { say(others + $0, waiting: $1) }
                if others + file.size == size { say(size, checking: true) }
                if try CheckedFetch.isOriginal(here, size: file.size, sha256: file.sha256) { break }
                unlink(here.path)
                if isSecond { throw SetupError(.bad_file) }
                isSecond = true
            }
            note.checked[file.path] = file.size
            guard CodeDisk.write(note, to: noteFile(id)) else { throw SetupError(.no_space) }
        }
        try Task.checkCancellation()
        let place = place(model)
        guard isWhole(model, in: part), CodeDisk.folder(folder), CodeDisk.folder(maker(model)) else { throw SetupError(.no_space) }
        Self.wipe(place)
        guard rename(part.path, place.path) == 0 else { throw SetupError(.no_space) }
        unlink(place.appendingPathComponent(noteFile(id).lastPathComponent).path)
    }

    func dropPart(_ id: String) { if model(id) != nil, Self.isFolder(folder) { Self.wipe(part(id)) } }

    /// Nobody may use it any more.
    func remove(_ id: String) -> Bool {
        guard let model = model(id), Self.isFolder(folder) else { return false }
        let place = place(model), isOurs = isOurs(model)
        if isOurs {
            Self.wipe(place)
            rmdir(maker(model).path)                        // if it is empty now
        }
        dropPart(id)
        return !(isOurs && Self.exists(place)) && !Self.exists(part(id))
    }

    // MARK: - Nothing else than what was loaded

    /// Any program of the owner can write here after the download, and a small file is enough to make Python load foreign code. So those are read again,
    /// about 35 MB for each model. Of the weights, which are only numbers, the size counts: they have gigabytes, and `get` reads them if anything is wrong.
    func check() async -> [String] {
        await Self.aside { [self] in
            guard Self.isFolder(folder) else {
                if Self.exists(folder) { Log.error("Set-up: the folder of models is a link and is left alone") }
                return []                                   // `EngineProcess` does not start with it either
            }
            // oMLX takes every folder with a `config.json` for a model, in two levels, and of two with the same name only one. What is not in the list may
            // belong to somebody, so it is not deleted. With a dot in front oMLX does not look at it.
            for maker in Self.names(folder) where !maker.hasPrefix(".") {
                let inside = folder.appendingPathComponent(maker, isDirectory: true)
                guard catalog.contains(where: { $0.repository.hasPrefix(maker + "/") }), Self.isFolder(inside) else { hide(inside); continue }
                for name in Self.names(inside) where !name.hasPrefix(".") && !catalog.contains(where: { $0.repository == "\(maker)/\(name)" }) { hide(inside.appendingPathComponent(name)) }
            }
            return catalog.filter { Self.exists(place($0)) && !isRight($0) }.map(\.id)
        }
    }

    /// Puts it aside, where oMLX does not look. Of a link only the link itself gets another name.
    @discardableResult private func hide(_ url: URL) -> Bool {
        rename(url.path, url.deletingLastPathComponent().appendingPathComponent(".other-\(UUID().uuidString.prefix(8))-\(url.lastPathComponent)").path) == 0
    }

    /// The folder of a model has exactly the files of the list. If not, it becomes an unfinished one, without what is wrong. Not on the main thread.
    private func isRight(_ model: SetupModel) -> Bool {
        let place = place(model)
        guard isOurs(model) else { return false }
        guard Self.isFolder(place) else { Self.wipe(place); return false }          // only the link goes
        var right = clean(place, model), checked: [String: Int] = [:]
        for file in model.files {
            let here = place.appendingPathComponent(file.path), isWeight = file.path.hasSuffix(".safetensors")
            if isWeight ? CodeDisk.size(here) == file.size : (try? CheckedFetch.isOriginal(here, size: file.size, sha256: file.sha256)) == true {
                if !isWeight { checked[file.path] = file.size }
            } else { Self.wipe(here); right = false }
        }
        guard !right else { return true }
        Log.error("Set-up: the files of a model were changed")
        if !CodeDisk.write(Note(revision: model.revision, checked: checked), to: place.appendingPathComponent(noteFile(model.id).lastPathComponent))
            || rename(place.path, part(model.id).path) != 0 { Self.wipe(place) }
        rmdir(maker(model).path)
        return false
    }

    /// Away with everything that is not in the list, also what the Finder leaves. False: something could not be deleted.
    private func clean(_ folder: URL, _ model: SetupModel, under: String = "") -> Bool {
        var isClean = true
        for name in Self.names(folder) where !model.files.contains(where: { $0.path == under + name }) {
            let url = folder.appendingPathComponent(name)
            if model.files.contains(where: { $0.path.hasPrefix("\(under)\(name)/") }), Self.isFolder(url) { isClean = clean(url, model, under: "\(under)\(name)/") && isClean; continue }
            Self.wipe(url)
            if Self.exists(url) { isClean = false }
        }
        return isClean
    }

    // MARK: - Small things

    private static func aside<T>(_ work: @escaping () -> T) async -> T {
        await withCheckedContinuation { done in DispatchQueue.global(qos: .userInitiated).async { done.resume(returning: work()) } }
    }
    private static func names(_ folder: URL) -> [String] { !isFolder(folder) ? [] : (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? [] }
    private static func exists(_ url: URL) -> Bool { var info = stat(); return lstat(url.path, &info) == 0 }
    private static func isFolder(_ url: URL) -> Bool { var info = stat(); return lstat(url.path, &info) == 0 && (info.st_mode & S_IFMT) == S_IFDIR }
    private static func wipe(_ url: URL) { try? FileManager.default.removeItem(at: url) }
}
