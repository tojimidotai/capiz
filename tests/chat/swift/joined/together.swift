import AppKit
import WebKit

/// Two answers at once, a third one, and a small window with Capiz's own page that hears only of its own chat.
@MainActor func two(_ capiz: Capiz, _ server: StandIn) async {
    server.play([Turn.long])
    let mine = await capiz.chat(), own = await capiz.send(mine, "The first long one")
    same(await capiz.ask("window.open", ["chat": mine], click: false)["failed"] as? String, "need_click", "a window that nobody opened")
    guard let web = await capiz.page(mine, "The first long one") else { return }
    _ = await js(web, "window.heard = []; const push = window.__hsLocalChat.push; window.__hsLocalChat.push = (batch) => { window.heard.push(batch); return push(batch); }")

    let other = await capiz.chat(); _ = await capiz.send(other, "The second long one")
    await capiz.writes(mine); await capiz.writes(other)
    let third = await capiz.chat()
    same(await capiz.ask("send", ["chat": third, "text": "A third one"])["failed"] as? String, "too_many", "two answers at once are enough")
    _ = await capiz.ask("set", ["chat": other, "title": "A private title", "pinned": true])
    _ = await capiz.ask("stop", ["chat": other]); await capiz.quiet()
    same(capiz.phase(mine), .writing, "the first one goes on")

    // The window: its answer grows, and it knows nothing of the others
    let heard = await js(web, "return window.heard") as? [[String: Any]] ?? [], events = heard.flatMap { $0["events"] as? [[String: Any]] ?? [] }
    check(events.filter { $0["t"] as? String == "text" }.count > 2, "the window hears its own answer: \(events.count) events")
    check(![other, third, "A private title", "second long", "third"].contains { text(events).contains($0) }, "and nothing of another chat")
    let hello = await js(web, "return await webkit.messageHandlers.chatWindow.postMessage({ op: 'chat.hello' })") as? [String: Any] ?? [:]
    same((hello["chats"] as? [[String: Any]])?.compactMap { $0["id"] as? String }, [mine], "not in its hello either")
    let refused = "try { await webkit.messageHandlers.chatWindow.postMessage(body); return 'answered' } catch (error) { return String(error.message ?? error) }"
    for body in [["op": "chat.open", "chat": other], ["op": "chat.stop", "chat": other], ["op": "chat.delete", "chat": mine], ["op": "chat.key.set", "key": "x"], ["op": "chat.find", "text": "private"], ["op": "storage.get"]] {
        same(await js(web, refused, ["body": body]) as? String, "bad_request", "from a window: \(body["op"] ?? "")")
    }
    check(await js(web, "return document.documentElement.outerHTML") as? String != nil, "the page is there")
    same(await js(web, "return (await webkit.messageHandlers.chatWindow.postMessage({ op: 'chat.stop', chat })).stopped", ["chat": mine]) as? Bool, true, "stopped from the window")
    await until { capiz.center.runs.isEmpty }
    await seconds(0.2)
    same(capiz.answer(own.answer, mine).end, .stopped, "stored")
    let shown = await js(web, "return (await webkit.messageHandlers.chatWindow.postMessage({ op: 'chat.open', chat })).messages.at(-1).end", ["chat": mine]) as? String
    same(shown, "stopped", "the window knows")

    // Unread in the one that nobody looks at; back to the main window
    same(capiz.store.chat(other)?.unread, true, "nobody had it open"); await capiz.open(other); same(capiz.store.chat(other)?.unread, false, "now it is read")
    _ = await js(web, "return await webkit.messageHandlers.chatWindow.postMessage({ op: 'chat.window.main' })")
    await capiz.quiet()
    same(capiz.mains, 1, "the main window comes"); same(capiz.main.outlet.events("show").last?["chat"] as? String, mine, "with this chat")

    // Deleted while it writes: the answer ends, the window goes, and nothing of it is found or left
    server.play([Turn.long])
    await capiz.open(mine); _ = await capiz.send(mine, "Something about herons"); await capiz.writes(mine)
    let folder = capiz.store.folder(mine)!, closed = server.events("closed").count
    let before = await capiz.ask("find", ["text": "herons"])["hits"] as? [[String: Any]] ?? []
    same(before.map { $0["chat"] as? String }, [mine], "found")
    capiz.desk.says = false
    same(await capiz.ask("delete", ["chat": mine])["removed"] as? Bool, false, "the owner says no")
    capiz.desk.says = true
    same(await capiz.ask("delete", ["chat": mine])["removed"] as? Bool, true, "deleted")
    check(await until(2) { server.events("closed").count > closed }, "oMLX stops"); check(capiz.windows.window(mine) == nil, "its window is closed")
    check(!FileManager.default.fileExists(atPath: folder.path), "its folder is gone")
    same((await capiz.ask("find", ["text": "herons"])["hits"] as? [Any])?.count, 0, "and it is not found")
    await capiz.quiet(); check(!capiz.main.chats.contains(mine), "the list knows")
}

/// Search in everything that was said, and the version that holds what was found.
@MainActor func search(_ capiz: Capiz) async {
    let hits = await capiz.ask("find", ["text": "THREE AND three"])["hits"] as? [[String: Any]] ?? []
    guard let hit = hits.first, let chat = hit["chat"] as? String, let message = hit["message"] as? String else { return check(false, "not found: \(hits)") }
    await capiz.open(chat, message: message)
    check(capiz.store.path(chat, to: nil).contains { $0.text == "What is three and three?" }, "a hit in another version opens it"); await capiz.equal(chat, "a hit")
}
