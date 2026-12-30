import Foundation

/// `ChatWebAnswer` alone: every answer in one piece, in pieces of 7 bytes and byte by byte has to give the same.
func testAnswers() {
    let html = "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n"
    same(read(html + "Content-Length: 5\r\n\r\nhello"), "html hello", "with a length")
    same(read(html + "Content-Length: 5\r\n\r\nhelloHTTP/1.1 200 OK"), "html hello", "more than it said is not read")
    same(read(html + "\r\nhello"), "html hello", "until the end")
    same(read("HTTP/1.0 200\r\ncontent-type:TEXT/PLAIN ; x=y\r\n\r\nhello"), "text hello", "an old server")
    same(read("HTTP/1.1 200 OK\nContent-Type: text/html\nContent-Length: 2\n\nhi"), "html hi", "line ends without a return")
    same(read(html + "Transfer-Encoding: chunked\r\n\r\n3\r\nhel\r\n2;name=x\r\nlo\r\n0\r\nTrailer: 1\r\n\r\n"), "html hello", "chunks")
    same(read(html + "Transfer-Encoding: Chunked\r\nContent-Length: 1\r\n\r\n00A\r\n0123456789\r\n0\r\n\r\n"), "html 0123456789", "chunks count more than a length")
    same(read("HTTP/1.1 103 Early Hints\r\nLink: </a.css>\r\n\r\n" + html + "\r\nhello"), "html hello", "a hint before the answer")
    for status in [301, 302, 303, 307, 308] { same(read("HTTP/1.1 \(status) x\r\nLocation: /next\r\n\r\n"), "moved /next", "\(status)") }
    for type in ["text/plain", "text/markdown", "application/json; charset=utf-8"] { same(read("HTTP/1.1 200 OK\r\nContent-Type: \(type)\r\n\r\n{}"), "text {}", type) }

    let none: [(String, String)] = [
        ("no HTTP", "SSH-2.0-OpenSSH_9.9\r\n"), ("another version", "HTTP/2 200\r\n\r\n"), ("a status that is no number", "HTTP/1.1 2x0 OK\r\n\r\n"),
        ("a status with a sign", "HTTP/1.1 +20 OK\r\n\r\n"), ("a part", "HTTP/1.1 206 x\r\nContent-Type: text/html\r\n\r\nx"), ("nothing new", "HTTP/1.1 304 x\r\n\r\n"), ("a redirect to nowhere", "HTTP/1.1 302 x\r\n\r\n"),
        ("two places", "HTTP/1.1 302 x\r\nLocation: /a\r\nLocation: /b\r\n\r\n"), ("two lengths", html + "Content-Length: 5\r\nContent-Length: 6\r\n\r\nhello!"),
        ("a length below 0", html + "Content-Length: -1\r\n\r\nhello"), ("a length with a sign", html + "Content-Length: +5\r\n\r\nhello"),
        ("a length of 2^64", html + "Content-Length: 18446744073709551616\r\n\r\nhello"), ("one byte too long", html + "Content-Length: \(ChatLimit.fetchBytes + 1)\r\n\r\nhello"),
        ("packed", html + "Content-Encoding: gzip\r\n\r\nhello"), ("packed in another way", html + "Transfer-Encoding: gzip, chunked\r\n\r\n0\r\n\r\n"),
        ("a header on two lines", "HTTP/1.1 200 OK\r\nContent-Type:\r\n text/html\r\n\r\nhello"), ("a header without a colon", html + "hello\r\n\r\nhello"),
        ("a blank before the colon", "HTTP/1.1 200 OK\r\nContent-Type : text/html\r\n\r\nhello"),
        ("a chunk longer than it said", html + "Transfer-Encoding: chunked\r\n\r\n2\r\nhello\r\n0\r\n\r\n"), ("a chunk below 0", html + "Transfer-Encoding: chunked\r\n\r\n-5\r\nhello\r\n0\r\n\r\n"),
        ("a chunk of 0x5", html + "Transfer-Encoding: chunked\r\n\r\n0x5\r\nhello\r\n0\r\n\r\n"), ("a chunk of 2^63", html + "Transfer-Encoding: chunked\r\n\r\n7fffffffffffffff\r\nhello"),
        ("a chunk without a size", html + "Transfer-Encoding: chunked\r\n\r\n\r\nhello"), ("a size without end", html + "Transfer-Encoding: chunked\r\n\r\n5;" + String(repeating: "a", count: 400)),
        ("a header without end", html + "X: " + String(repeating: "a", count: 70_000)), ("too many headers", html + String(repeating: "X: aaaaaaaaaaaaaaaa\r\n", count: 4_000) + "\r\nhello"),
        ("hints without end", String(repeating: "HTTP/1.1 103 x\r\n\r\n", count: 4_000) + html + "\r\nhello")]
    for (what, text) in none { same(read(text), "page_none", what) }
    // The connection broke, or the server had a bad moment: these may be asked once more.
    for (what, text) in [("nothing", ""), ("only a hint", "HTTP/1.1 103 x\r\n\r\n"), ("headers that stop", html),
                         ("shorter than it said", html + "Content-Length: 9\r\n\r\nhello"), ("chunks that stop", html + "Transfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n")] { same(read(text), "broke", what) }
    for status in [500, 502, 503, 504, 520, 599] { same(read("HTTP/1.1 \(status) x\r\nContent-Type: text/html\r\n\r\nx"), "broke", "\(status)") }
    // Why there is no page: it is gone, or the site wants no programs.
    for status in [404, 410] { same(read("HTTP/1.1 \(status) x\r\nContent-Type: text/html\r\n\r\nx"), "page_gone", "\(status)") }
    for status in [401, 402, 403, 407, 429, 451, 999] { same(read("HTTP/1.1 \(status) x\r\nContent-Type: image/png\r\nContent-Encoding: br\r\n\r\nx"), "page_refused", "\(status)") }
    for status in [201, 204, 300, 305, 400, 405, 406, 418, 600] { same(read("HTTP/1.1 \(status) x\r\nContent-Type: text/html\r\n\r\nx"), "page_none", "\(status)") }
    for (what, text) in [("no body", html + "\r\n"), ("length 0", html + "Content-Length: 0\r\n\r\n")] { same(read(text), "page_empty", what) }
    for type in ["application/pdf", "image/png", "text/css", "application/octet-stream", "text/htmlx", ""] {
        same(read("HTTP/1.1 200 OK\r\nContent-Type: \(type)\r\n\r\nx"), "page_kind", "type \"\(type)\"")
    }
    same(read("HTTP/1.1 200 OK\r\n\r\nx"), "page_kind", "no type")

    // Encodings that only the headers name.
    func bytes(_ type: String, _ body: [UInt8]) -> Data? {
        var answer = ChatWebAnswer(.page)
        try? answer.take(Data("HTTP/1.1 200 OK\r\nContent-Type: \(type)\r\nContent-Length: \(body.count)\r\n\r\n".utf8) + body)
        if case .page(let data, _)? = answer.outcome { return data } else { return nil }
    }
    let mark: [UInt8] = [0xEF, 0xBB, 0xBF]
    same(bytes("text/plain; charset=ISO-8859-1", [0x47, 0xF6, 0x80]), Data("Gö€".utf8), "Latin 1 is read as Windows does")
    same(bytes("text/html; charset=\"shift_jis\"", [0x8A, 0xBF]), Data(mark + Array("漢".utf8)), "Japanese")
    same(bytes("text/html; charset=utf-8", [0xC3, 0xB6]), Data([0xC3, 0xB6]), "UTF-8 stays as it is")
    // Only the headers say that "<script/>" is a whole tag here. The reader sees no headers, so it is written into the page.
    let sign = Array("<?xml version=\"1.0\"?>".utf8), page = Array("<html><script/>Hi</html>".utf8)
    same(bytes("application/xhtml+xml", page), Data(sign + page), "a page in XML"); same(bytes("application/xhtml+xml; charset=utf-8", mark + page), Data(mark + sign + page), "behind the mark")
    same(bytes("application/xhtml+xml", sign + page), Data(sign + page), "it says so itself"); same(bytes("application/xhtml+xml", Array("Hi".utf8)), Data("Hi".utf8), "no page"); same(bytes("text/html", page), Data(page), "ordinary HTML")
    same(bytes("text/html", [0xF6]), Data([0xF6]), "without a name it stays as it is")
    same(bytes("text/html; charset=nonsense", [0xF6]), Data([0xF6]), "an unknown name")
    same(bytes("text/html; charset=", [0xF6]), Data([0xF6]), "an empty name")

    // The limits hold before the bytes are kept: a page is never bigger than 2 MB, whatever comes.
    let piece = Data(repeating: 97, count: 1 << 16)
    for head in [html + "\r\n", html + "Transfer-Encoding: chunked\r\n\r\nffff\r\n"] {
        var answer = ChatWebAnswer(.page), taken = 0
        do { try answer.take(Data(head.utf8)); while taken < 100 << 20 { try answer.take(piece); taken += piece.count } } catch {}
        check(taken <= ChatLimit.fetchBytes, "\(taken) bytes were taken")
    }
    var answer = ChatWebAnswer(.page)
    try? answer.take(Data((html + "Content-Length: \(ChatLimit.fetchBytes)\r\n\r\n").utf8))
    for _ in 0..<32 { try? answer.take(piece) }
    if case .page(let data, _)? = answer.outcome { same(data.count, ChatLimit.fetchBytes, "exactly 2 MB") } else { check(false, "exactly 2 MB") }
    // One byte in each chunk: six bytes come for each one that counts.
    var tiny = ChatWebAnswer(.page), sent = 0
    let start = ProcessInfo.processInfo.systemUptime, ones = Data(String(repeating: "1\r\na\r\n", count: 10_000).utf8)
    do { try tiny.take(Data((html + "Transfer-Encoding: chunked\r\n\r\n").utf8)); while sent < 100 << 20 { try tiny.take(ones); sent += ones.count } } catch {}
    check(sent <= 2 * ChatLimit.fetchBytes, "\(sent) bytes of tiny chunks were taken")
    check(ProcessInfo.processInfo.systemUptime - start < 10, "tiny chunks take no time")
}

/// The same for a picture: here its first bytes count, and not what the server calls it.
func testPictureAnswers() {
    let webp = Data("RIFF".utf8) + [26, 0, 0, 0] + Data("WEBPVP8L".utf8)
    func avif(_ names: String..., size: UInt8? = nil) -> Data { Data([0, 0, 0, size ?? UInt8(16 + 4 * (names.count - 1))]) + Data("ftyp\(names[0])".utf8) + [0, 0, 0, 0] + Data(names.dropFirst().joined().utf8) + Data(repeating: 1, count: 40) }
    let jpeg = Data([0xFF, 0xD8, 0xFF, 0xE0, 0, 16]), png = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0]), gif = Data("GIF89a".utf8) + [1, 0, 1, 0]
    let good: [(String, Data)] = [("jpeg", jpeg), ("png", png), ("gif", gif), ("an old gif", Data("GIF87a".utf8) + [1]), ("webp", webp), ("avif", avif("avif")), ("avif second", avif("mif1", "miaf", "avif"))]
    for (what, bytes) in good {
        for type in ["Content-Type: image/jpeg\r\n", "Content-Type: text/html; charset=iso-8859-1\r\n", "Content-Type: image/svg+xml\r\n", ""] {
            same(read("HTTP/1.1 200 OK\r\n\(type)Content-Length: \(bytes.count)\r\n\r\n", bytes, .picture), "picture \(bytes.base64EncodedString())", "\(what) as \"\(type.dropLast(2))\"")
        }
    }
    let kinds: [(String, Data)] = [
        ("a page", Data("<!doctype html><title>x</title>".utf8)), ("an SVG", Data("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>".utf8)), ("an SVG with a head", Data("<?xml version='1.0'?><svg/>".utf8)),
        ("a PDF", Data("%PDF-1.7".utf8)), ("words", Data("Not a picture".utf8)), ("one byte", Data([0xFF])), ("half a sign", png.prefix(7)), ("RIFF that is a sound", Data("RIFF".utf8) + [26, 0, 0, 0] + Data("WAVEfmt ".utf8)),
        ("a page behind the sign of a TIFF", Data([0x49, 0x49, 0x2A, 0]) + Data("<html>".utf8)), ("an icon", Data([0, 0, 1, 0, 1, 0])), ("a BMP", Data("BM".utf8) + Data(count: 60)), ("a program", Data([0xCF, 0xFA, 0xED, 0xFE]) + Data(count: 60)),
        ("Photoshop", Data("8BPS".utf8) + Data(count: 60)), ("HEIC", avif("heic", "mif1", "heic")), ("a film", avif("isom", "mp41", "avc1")), ("a film with the number \"avif\"", Data([0, 0, 0, 16]) + Data("ftypisomavif".utf8)),
        ("the name behind the box", avif("mif1", "miaf", "avif", size: 20)), ("a box of no size", avif("avif", size: 0)), ("a box that is too large", Data([1, 0, 0, 32]) + Data("ftypavif".utf8) + Data(count: 60)),
        ("a page and then a picture", Data("<html>".utf8) + jpeg)]
    for (what, bytes) in kinds { same(read("HTTP/1.1 200 OK\r\nContent-Type: image/jpeg\r\nContent-Length: \(bytes.count)\r\n\r\n", bytes, .picture), "page_kind", "\(what) as picture") }
    let ok = "HTTP/1.1 200 OK\r\nContent-Type: image/png\r\n"
    same(read("HTTP/1.1 404 x\r\nContent-Type: image/png\r\n\r\n", png, .picture), "page_gone", "a picture: not found")
    same(read(ok + "Content-Length: 90\r\n\r\n", png, .picture), "broke", "a picture: shorter than it said")
    for (what, head, body) in [("nothing", ok + "Content-Length: 0\r\n\r\n", Data()),
                               ("packed", ok + "Content-Encoding: gzip\r\n\r\n", png), ("one byte too long", ok + "Content-Length: \(ChatLimit.webPictureBytes + 1)\r\n\r\n", png), ("a part", "HTTP/1.1 206 x\r\n\r\n", png)] {
        same(read(head, body, .picture), "page_none", "a picture: \(what)")
    }
    same(read("HTTP/1.1 302 x\r\nLocation: /next.png\r\n\r\n", png, .picture), "moved /next.png", "a picture that has moved")
    // 4 MB, and never more, whatever comes. A page keeps its 2 MB.
    let piece = Data(repeating: 97, count: 1 << 16)
    for (head, chunk) in [(ok + "\r\n", Data()), (ok + "Transfer-Encoding: chunked\r\n\r\n", Data("10000\r\n".utf8))] {
        var answer = ChatWebAnswer(.picture), taken = 0
        do { try answer.take(Data(head.utf8)); while taken < 100 << 20 { try answer.take(chunk + piece + chunk.suffix(2)); taken += piece.count } } catch {}
        check(taken > ChatLimit.fetchBytes && taken <= ChatLimit.webPictureBytes, "\(taken) bytes of a picture were taken")
    }
    var answer = ChatWebAnswer(.picture)
    try? answer.take(Data((ok + "Content-Length: \(ChatLimit.webPictureBytes)\r\n\r\n").utf8) + png)
    for _ in 0..<64 { try? answer.take(piece) }
    if case .picture(let data)? = answer.outcome { same(data.count, 4 << 20, "exactly 4 MB") } else { check(false, "exactly 4 MB") }
}

/// "html text", "text text", "picture base64", "moved place" or the code of the error.
private func read(_ text: String, _ body: Data = Data(), _ want: ChatWebAnswer.Want = .page) -> String {
    let all = Data(text.utf8) + body
    let found = [max(1, all.count), 7, 1].map { size -> String in
        var answer = ChatWebAnswer(want)
        do {
            for at in stride(from: 0, to: all.count, by: size) { try answer.take(all[at..<min(all.count, at + size)]) }
            try answer.end()
        } catch { return (error as? ChatError)?.code.rawValue ?? "\(error)" }
        switch answer.outcome {
        case .page(let data, let kind)?: return "\(kind.rawValue) \(String(decoding: data, as: UTF8.self))"
        case .picture(let data)?: return "picture \(data.base64EncodedString())"
        case .moved(let place)?: return "moved \(place)"
        case nil: return "nothing"
        }
    }
    return Set(found).count == 1 ? found[0] : "in pieces: \(found)"
}
