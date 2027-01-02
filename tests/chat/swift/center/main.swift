import Foundation

setvbuf(stdout, nil, _IOLBF, 0)
Task { @MainActor in
    let only = CommandLine.arguments.dropFirst()                // names of parts; without them all
    let parts: [(String, @MainActor () async -> Void)] = [("ways", ways), ("stops", stops), ("many", many), ("versions", versions), ("files", files), ("tools", tools), ("budgets", budgets), ("whole", whole), ("unread", unread), ("asks", asks), ("sites", sites), ("beside", beside), ("late", late), ("enough", enough), ("dropped", dropped), ("finder", finder), ("fallback", fallback), ("services", services), ("posts", posts), ("crowded", crowded), ("searchKey", searchKey), ("narrow", narrow), ("wall", wall), ("hostile", hostile), ("scenes", scenes), ("typed", typed), ("switched", switched), ("pictures", pictures),
                                                          ("views", views), ("boxes", { boxes() }), ("doors", doors), ("links", links), ("disk", disk), ("ends", ends), ("secret", secret),
                                                          ("temporary", temporary), ("kept", kept), ("waits", waits), ("own", own), ("claimed", claimed), ("other", other)]
    for (name, part) in parts where only.isEmpty || only.contains(name) {
        let began = Date()
        await part()
        print("  \(name): \(String(format: "%.1f", Date().timeIntervalSince(began))) s")
    }
    finish("center")
}
RunLoop.main.run()
