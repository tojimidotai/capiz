import Foundation

/// The networks of this Mac in the test: made from an address and what the interface says about it, as `ChatNet.own` does it.
let ownNets = [ChatNet(ChatAddress("2a02:810a:1234:5678:1:2:3:4")!, mask: nil), ChatNet(ChatAddress("141.20.30.40")!, mask: ChatAddress("255.255.255.0"))]

func testAddresses() {
    let file = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("addresses.txt")
    var count = 0
    for line in try! String(contentsOf: file, encoding: .utf8).split(separator: "\n") where !line.hasPrefix("#") {
        let words = line.split(separator: " ", maxSplits: 2, omittingEmptySubsequences: true)
        guard words.count == 3, ["yes", "no"].contains(words[0]), let address = ChatAddress(String(words[1])) else { check(false, "a line that can't be read: \(line)"); continue }
        count += 1
        same(ChatAddress.isPublic(address, own: ownNets), words[0] == "yes", "\(line)")
        check(address.host != nil, "\(words[1]) can be connected to")
    }
    check(count >= 100, "the table has \(count) lines")
    // Both ends of every range, and the first address behind it if that is not special itself.
    for net in ChatNet.special4 + ChatNet.special6 {
        for end in [net.first.bytes, last(net)] { check(!ChatAddress.isPublic(address(end), own: []), "\(end) is special") }
    }
    for bad in ["", "1.2.3", "0x7f.1", "2130706433", "1.2.3.4 ", "::1%lo0", "fe80::1%en0", "[::1]", "one.example", "1.2.3.4/8"] { check(ChatAddress(bad) == nil, "\"\(bad)\" is no address") }
}

private func address(_ bytes: [UInt8]) -> ChatAddress {
    ChatAddress(bytes.count == 4 ? bytes.map(String.init).joined(separator: ".")
                                 : stride(from: 0, to: 16, by: 2).map { String(Int(bytes[$0]) << 8 | Int(bytes[$0 + 1]), radix: 16) }.joined(separator: ":"))!
}
private func last(_ net: ChatNet) -> [UInt8] {
    net.first.bytes.enumerated().map { at, byte in byte | UInt8(0xFF >> min(8, max(0, net.bits - at * 8))) }
}

func testNetworks() {
    let net = ChatNet("172.16.0.0/12")
    check(net.holds(ChatAddress("172.31.255.255")!) && !net.holds(ChatAddress("172.32.0.0")!) && !net.holds(ChatAddress("::ffff:172.16.0.1")!), "a range that ends inside a byte")
    // A tunnel that claims half of the internet must not switch the web off; its own address stays out.
    let tunnel = ChatNet(ChatAddress("25.1.2.3")!, mask: ChatAddress("128.0.0.0"))
    check(tunnel.holds(ChatAddress("25.1.2.3")!) && !tunnel.holds(ChatAddress("25.1.2.4")!), "a tunnel with a very big network")
    check(ChatNet("192.168.1.20/24").leadsOut && ChatNet("2a02:810a::1/56").leadsOut, "with a network")
    check(["127.0.0.1/8", "169.254.3.4/16", "::1/56", "fe80::1/56"].allSatisfy { !ChatNet($0).leadsOut }, "without a network")
    // Reads the interfaces of this Mac, asks nobody.
    let real = ChatNet.own()
    check(real.contains { $0.holds(ChatAddress("127.0.0.1")!) }, "the real list has this Mac")
    check(real.allSatisfy { !ChatAddress.isPublic($0.first, own: real) }, "no own address is public")
    // The real lookup, with names that are numbers: these need no name server.
    for name in ["127.0.0.1", "::1", "1.1.1.1"] { same(ChatAddress.lookUp(name), [ChatAddress(name)!], "lookup of \(name)") }
    let four = ChatAddress("1.2.3.4")!, six = ChatAddress("2a02::1")!
    check(four.isAt(four.host!) && six.isAt(six.host!) && !four.isAt(ChatAddress("1.2.3.5")!.host!) && !six.isAt(four.host!) && !four.isAt("one.example"), "the address at the other end")
    check(!ChatAddress.isPublic(ChatAddress("127.0.0.1")!, own: []), "this Mac is not public without the list either")
}

/// The addresses that a page writes for its pictures, seen from that page: whole ones that may be asked for, each picture once.
func testPictureTargets() {
    let page = try! ChatWebTarget(URL(string: "https://one.example/rooms/kitchen.html?id=7")!)
    func found(_ places: String...) -> [String] { page.pictures(places.map { ChatWebImage(url: $0, alt: "") }).map(\.url) }
    for (place, wanted) in [("/x.jpg", "https://one.example/x.jpg"), ("x.jpg", "https://one.example/rooms/x.jpg"), ("../x.jpg?w=1#a", "https://one.example/x.jpg?w=1"), ("//two.example/x.jpg", "https://two.example/x.jpg"),
                            ("https://two.example/x.jpg", "https://two.example/x.jpg"), ("http://two.example/x.jpg", "https://two.example/x.jpg"), ("K%C3%BCche.jpg", "https://one.example/rooms/K%C3%BCche.jpg"),
                            ("https://two.example:443/x", "https://two.example/x")] { same(found(place), [wanted], "a picture at \(place)") }
    for place in ["https://127.0.0.1/x.jpg", "//localhost/x.jpg", "https://nas.local/x.jpg", "https://router/x.jpg", "http://192.168.1.1/x.jpg", "https://[::1]/x.jpg", "https://1.1.1.1/x.jpg", "https://two.example:8642/x.jpg",
                  "http://two.example:80/x.jpg", "https://user@two.example/x.jpg", "https://user:pass@two.example/x.jpg", "data:image/png;base64,AAAA", "javascript:alert(1)", "blob:https://one.example/1", "file:///etc/hosts",
                  "ftp://two.example/x.jpg", "", "#top", "https://", "https:///x.jpg", "kitchen.html?id=7", "https://two.example/" + String(repeating: "a", count: 2_048)] { same(found(place), [], "no picture at \(place.prefix(60))") }
    same(found("https://one.example/a/photo.jpg", "/a/photo-1024x683.jpg", "/a/photo_300x200.JPG?w=640", "/a/photo.jpg?w=1200", "/b/photo.jpg", "//two.example/a/photo.jpg", "/a/photo-2.jpg", "/a/photo.jpg"),
         ["https://one.example/a/photo.jpg", "https://one.example/b/photo.jpg", "https://two.example/a/photo.jpg", "https://one.example/a/photo-2.jpg"], "the same picture in other sizes")
    same(found("/image?id=1", "/image?id=2", "/image?id=1"), ["https://one.example/image?id=1", "https://one.example/image?id=2"], "without a name of a file the whole address counts")
    let two = page.pictures([ChatWebImage(url: "https://one.example/p.jpg", alt: "", w: 1_200, h: 630), ChatWebImage(url: "/p.jpg", alt: "The kitchen", w: 600, h: 315), ChatWebImage(url: "/p.jpg", alt: "Another word")])
    same(two, [ChatWebImage(url: "https://one.example/p.jpg", alt: "The kitchen", w: 1_200, h: 630)], "the words come from where there are some")
    same(page.pictures((1...12).map { ChatWebImage(url: "/\($0).jpg", alt: "\($0)") }).map(\.alt), (1...6).map(String.init), "no more than are looked at, in their order")
}

/// Addresses of the web: what is asked for (name and path), or why not.
func testTargets() {
    let good: [(String, String)] = [
        ("https://one.example", "https://one.example/"), ("https://ONE.Example/A?b=c&d=%20#part", "https://one.example/A?b=c&d=%20"),
        ("http://one.example/x", "https://one.example/x"), ("https://one.example:443/x", "https://one.example/x"), ("https://one.example./x", "https://one.example/x"),
        ("https://b\u{FC}cher.example/", "https://xn--bcher-kva.example/"), ("https://one.example?q=1", "https://one.example/?q=1"),
        ("https://a_b.one.example/", "https://a_b.one.example/")]
    for (text, wanted) in good { same((try? ChatWebTarget(URL(string: text)!))?.url, wanted, text) }
    let bad: [(ChatErrorCode, [String])] = [
        (.page_private, ["https://localhost/", "https://localhost.:443/", "https://a.localhost/", "https://127.0.0.1/", "https://127.1/", "https://2130706433/", "https://0x7f000001/",
                         "https://0177.0.0.1/", "https://127.0.0.1./", "https://[::1]/", "https://[::ffff:127.0.0.1]/", "https://[::ffff:c0a8:101]/", "https://[fe80::1%25en0]/",
                         "https://192.168.1.1/", "https://10.0.0.1/", "https://100.100.100.100/", "https://0/", "https://router/", "https://nas.local/", "https://box.home.arpa/",
                         "https://pi.lan/", "https://one%2Eexample%2F/", "https://a.ts.net/", "https://127.0.0.1:8642/", "https://localhost:9119/"]),
        (.page_none, ["https://1.1.1.1/", "https://[2606:4700::1111]/", "https://1.2.3.4.5/", "https://one.123/", "https://one.0x7f/", "https://one.example:8642/", "https://one.example:80/",
                      "http://one.example:80/", "https://one.example:0/", "https://user@one.example/", "https://user:pass@one.example/", "https://:@one.example/", "ftp://one.example/",
                      "file:///etc/hosts", "data:text/html,x", "javascript:1", "mailto:a@one.example", "https:///x", "https://one..example/", 
                      "https://" + String(repeating: "a", count: 64) + ".example/", "https://one.example/" + String(repeating: "a", count: 2_048),
                      "http://one.example/" + String(repeating: "a", count: 2_048 - 19), "https://one.ex*mple/", "https://-/"])]
    for (code, list) in bad {
        for text in list {
            guard let url = URL(string: text) else { continue }         // not even an address for macOS
            do { let target = try ChatWebTarget(url); check(false, "\(text.prefix(80)) would be asked as \(target.url.prefix(80))") }
            catch { same((error as? ChatError)?.code, text == "https://-/" ? .page_private : code, String(text.prefix(80))) }
        }
    }
    // Where a redirect leads, seen from a page.
    let base = try! ChatWebTarget(URL(string: "https://one.example/a/b?c=1")!)
    for (place, wanted) in [("/x", "https://one.example/x"), ("x?y", "https://one.example/a/x?y"), ("//two.example/x", "https://two.example/x"), ("../x", "https://one.example/x"),
                            ("https://two.example", "https://two.example/")] { same((try? base.next(place))?.url, wanted, "redirect to \(place)") }
    for place in ["http://two.example/", "http://127.0.0.1/", "//127.0.0.1/", "https://two.example:8642/", "https://one.example\\@127.0.0.1/", "https://one.example@127.0.0.1/", "file:///etc/hosts",
                  "/x\r\nHost: two.example"] {
        let next = try? base.next(place)
        check(next == nil || next!.name == "one.example" && !next!.path.contains { $0.isWhitespace }, "redirect to \(place.debugDescription): \(next?.url ?? "")")
    }
}
