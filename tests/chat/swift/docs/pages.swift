import AppKit

// The text of web pages: what is taken out before the reader of macOS sees a page, and where its text begins. Pure. The way through the helper is in `real.swift`.

private func read(_ page: String) -> String { ChatHTML.read(page)?.text.trimmingCharacters(in: .whitespacesAndNewlines) ?? "no tree" }
private func isBetween(_ body: String, _ what: String) { same(read("<!doctype html><html><head><title>x</title></head><body><p>before</p>\(body)<p>after</p></body></html>"), "before\n\nafter", what) }

func pageTexts() {
    // Programs, styles and comments end where HTML says so, whatever stands in them. Each of these lost the rest of the page, or showed a piece of the program.
    let programs = ["var a = '<script'", "var a = '<!--'", "var a = '<!-- <script'; b = '<script src=x>'", "<!-- a() //-->", "if (a<b) c('</div></body></html>')", "var a = \"</scripts>\" + '</ script>' + '</scrip'", "a = '<![CDATA['", "//<![CDATA[\na()\n//]]>",
                    "a = `<style>`", "a = '<title>'", "a = '<textarea>'", "a = \"it's\"", "/* \" */", "a = '\u{0}<!-'", "漢字 = '<'"]
    for program in programs {
        for (tag, end) in [("<script>", "</script>"), ("<SCRIPT type='text/javascript' async>", "</Script >"), ("<script data-a=\"></script>\" nonce=a/>", "</script\n>"), ("<script\n>", "</script/>"), ("<script a='<!--'>", "</script b='>'>")] {
            isBetween(tag + program + end, tag + program + end)
        }
    }
    isBetween("<style>p { content: '<!-- <script>' } /* </styles> */</style>", "a style"); isBetween("<script></script><script></script>", "two of nothing")
    isBetween("<textarea><script><!-- </textarea>", "a field for letters"); isBetween("<iframe src=x><!-- <script></iframe>", "a frame"); isBetween("<noscript><p>Turn on scripts</p></noscript>", "for those without programs")
    for comment in ["<!-- a -->", "<!---->", "<!-->", "<!--->", "<!-- a --!>", "<!-- <script> -->", "<!-- > -- > --->", "<!--[if IE]><script><![endif]-->", "<!-- <!-- -->", "<!a>", "<?php a() ?>", "</>", "</ p>", "<![CDATA[x>", "<!doctype html [<!ENTITY a>"] {
        isBetween("<div>\(comment)</div>", comment)
    }

    // Signs inside of a tag begin nothing.
    for (tag, wanted) in [("<div title='<!--'>in</div>", "in"), ("<div title=\"<script>\">in</div>", "in"), ("<a href=x title='a > b'>in</a>", "in"), ("<div a=<!-->in</div>", "in"), ("<div a=<script>in</div>", "in"), ("<div a = '>'>in</div>", "in"),
                          ("<div it's>in</div>", "in"), ("<div a='x'b=\"<\">in</div>", "in"), ("<b>1 < 2 and 3 > 2</b>", "1 < 2 and 3 > 2"), ("a <- b <3", "a <- b <3"), ("&lt;script> &lt;!-- in", "<script> <!-- in"), ("<<script></script>script>in", "<script>in")] {
        same(read("<title>x</title><body>\(tag)<p>after"), wanted + "\n\nafter", tag)
    }
    same(ChatHTML.read("<title>How <script> and <!-- work</title><p>words")?.title, "How <script> and <!-- work", "a title is letters")
    same(ChatHTML.read("<title>a</title><p>words</p><svg><title>b</title></svg>")?.title, "a", "the title of a drawing is another one")

    // In a drawing `<style/>` is all of it, elsewhere it is a beginning.
    for one in ["<svg><style/><path d='M0 0'/></svg>", "<svg><script href=a /></svg>", "<svg><title/></svg>", "<math><style/></math>", "<svg><svg/><style/></svg>"] { isBetween(one, one) }
    same(read("<p>before</p><script/>a()</script><p>after"), "before\n\nafter", "a program with a slash"); same(read("<p>before</p><svg/><script/>a()</script><p>after"), "before\n\nafter", "behind an empty drawing")
    same(read("<?xml version='1.0'?><html><head><title>x</title><script src='a.js'/></head><body><p>before</p><iframe src='b'/><p>after</p></body></html>"), "before\n\nafter", "a page that is XML")

    // What never ends is the rest of the page, as in a browser.
    for rest in ["<script>a()<p>lost", "<script", "<script src='", "<!-- <p>lost</p>", "<!--", "<style>p{}", "<div title='<p>lost</p>", "<title>lost", "</script", "<iframe>lost", "<a b=", "<"] { same(read("<p>before</p>" + rest).replacingOccurrences(of: "<", with: "").trimmingCharacters(in: .whitespacesAndNewlines), "before", rest) }
    for nothing in ["", " ", "<script>a()", "<!-- a", "<!doctype html>"] { same(ChatHTML.read(nothing)?.text ?? "", "", "nothing: \(nothing)") }

    for tag in ["<script<b>", "<script\u{0}>", "<style\"x\">", "<b<script>", "<bé>"] { same(read("<p>before</p>\(tag)in<p>after"), "before\n\nin\n\nafter", "a tag that nobody knows: \(tag)") }

    // Nothing that is left can be taken for a program or a comment, whatever the pieces were.
    let pieces = ["<script", "</script", "<!--", "-->", "--!>", ">", "<", "</", "'", "\"", "=", "/", " ", "a", "<style>", "</style>", "<svg>", "</svg>", "<title>", "</title>", "<div ", "<textarea", "&lt;", "é", "\u{0}", "<?xml", "<iframe/>", "\n"]
    var number: UInt64 = 7, wrong: [String] = []
    for _ in 0..<4_000 {
        var page = ""
        for _ in 0..<24 { number = number &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407; page += pieces[Int(number >> 33) % pieces.count] }
        let bare = ChatHTML.bare(page).lowercased()
        if bare.range(of: "<([!?]|(script|style|iframe|textarea)(?![a-z0-9:_.-]))", options: .regularExpression) != nil { wrong.append(page) }
    }
    same(wrong, [], "left over")

    // 2 MB of beginnings: the time grows with the size only. If each of them were looked for to the end of the page, it would be hours.
    let clock = { ProcessInfo.processInfo.systemUptime }, lock = NSLock()
    let signs = ["<script", "<script>", "<!--", "<!-- --!", "<", "</", "<!", "<?", "<a ", "<a b=\"", "<a b='x", "<title>", "<title/>", "<textarea>", "</script", "<svg>", "<svg><script/>", "<a b=\"<script>\" c='<!--'>x", "<script></script>", "<!-->", "=", "<\u{0}script>",
                       "<script><", "<script></", "<!--<", "<!-->>", "<a b='<", "<title><", "<title></", "<svg><script>"]
    var slow: [String] = []
    DispatchQueue.concurrentPerform(iterations: signs.count) { at in
        let piece = signs[at], page = String(repeating: piece, count: ChatLimit.fetchBytes / piece.utf8.count), start = clock()
        let size = ChatHTML.bare(page).utf8.count, time = clock() - start
        if time > 6 || size > 4 * page.utf8.count { lock.withLock { slow.append("\(piece): \(size) bytes in \(time) s") } }
    }
    same(slow, [], "2 MB of beginnings")
    for piece in ["<script", "<script>", "<!--", "<title>", "<textarea>", "</script", "<a b=\"", "<a b=\"<script>\" c='<!--'>x"] {
        let start = clock()
        _ = ChatHTML.read(String(repeating: piece, count: ChatLimit.fetchBytes / piece.utf8.count), mainFirst: true)
        check(clock() - start < 5, "all of it, 2 MB of \(piece): \(clock() - start) s")
    }
    beginnings()
}

/// A page of the web begins with its `main` or `article`; what stands before that comes behind it.
private func beginnings() {
    let long = String(repeating: "Words of the page. ", count: 60).trimmingCharacters(in: .whitespaces), menu = "<div>Menu</div>"
    func first(_ body: String) -> String {
        (ChatHTML.read("<html><head><title>x</title></head><body>\(body)</body></html>", mainFirst: true)?.text ?? "no tree").trimmingCharacters(in: .whitespacesAndNewlines).replacingOccurrences(of: long, with: "LONG")
    }
    for (body, wanted) in [("\(menu)<main><p>\(long)</p></main><p>below</p>", "LONG\n\nbelow\n\nMenu"), ("\(menu)<article><h1>Title</h1><p>\(long)</p></article>", "Title\n\nLONG\n\nMenu"), ("\(menu)<main><p>short</p></main>", "Menu\n\nshort"),
                           ("\(menu)<main><p>short</p></main><article><p>\(long)</p></article>", "LONG\n\nMenu\n\nshort"), ("\(menu)<main><p>top</p><article><p>\(long)</p></article></main>", "top\n\nLONG\n\nMenu"),
                           ("\(menu)<article><p>\(long)</p><article><p>\(long)</p></article></article>", "LONG\n\nLONG\n\nMenu"), ("\(menu)<article><p>\(long)</p></article><main><p>main</p><p>\(long)</p></main>", "main\n\nLONG\n\nMenu\n\nLONG"),
                           ("\(menu)<p>\(long)</p>", "Menu\n\nLONG"), ("<main><p>\(long)</p></main>", "LONG"), ("\(menu)<MAIN class='a'><p>\(long)</p>", "LONG\n\nMenu")] {
        same(first(body), wanted, String(body.replacingOccurrences(of: long, with: "LONG").prefix(160)))
    }
    // The files of the owner stay in their order.
    check(ChatHTML.read("\(menu)<main><p>\(long)</p></main>")?.text.hasPrefix("Menu") == true, "a file keeps its order")
    let many = String(repeating: "\(menu)<article><p>é", count: 3_000), start = ProcessInfo.processInfo.systemUptime
    check(ChatHTML.read(many, mainFirst: true) != nil && ProcessInfo.processInfo.systemUptime - start < 5, "articles in each other: \(ProcessInfo.processInfo.systemUptime - start) s")
}
