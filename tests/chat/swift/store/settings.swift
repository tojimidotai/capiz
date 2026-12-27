import Foundation

@MainActor func settingsTests() async {
    let data = newData(), store = open(data)
    let prefs = ChatPrefs(model: "qwen", thinking: "high", textSize: 19, language: "de-DE", voice: "com.apple.x", rate: 0.25)
    store.prefs = prefs
    store.frame = [10, 20, 460, 640]
    check(open(data).prefs == prefs && open(data).frame == [10, 20, 460, 640], "settings after a restart")
    store.frame = [1, 2]
    check(store.frame == nil && open(data).frame == nil && open(data).prefs == prefs, "no place of a window")
    let settings = store.folder.appendingPathComponent("prefs.json")
    put(["model": "other", "thinking": "quantum", "textSize": 400, "language": "../..", "rate": 7, "theme": "later", "frame": ["x"]], settings)
    let read = open(data)
    same(read.prefs, ChatPrefs(model: "other"), "only what makes sense")
    read.prefs.rate = 0.75
    check(object(settings)["theme"] as? String == "later" && open(data).prefs.rate == 0.75, "a setting of a newer Capiz stays")
    try! Data("rubbish".utf8).write(to: settings)
    same(open(data).prefs, ChatPrefs(), "damaged settings")
}
