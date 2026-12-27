import AppKit
import Compression
import ImageIO
import PDFKit

/// Makes the files for the tests of reading: ordinary ones, odd ones and hostile ones. Made at test time and never stored, so that nobody has a bomb
/// in his checkout. Everything in them is made up. `port`: where the hostile ones want to go, on this Mac.
struct MakeFiles {
    let folder: URL, port: Int

    /// All files by name, in `folder`.
    func all() throws {
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        for part in [pdfs, hostilePDFs, scans, documents, pages, texts, pictures] { try autoreleasepool { try part() } }
    }

    private func url(_ name: String) -> URL { folder.appendingPathComponent(name) }
    private func write(_ name: String, _ data: Data) throws { try data.write(to: url(name)) }
    private func write(_ name: String, _ text: String) throws { try write(name, Data(text.utf8)) }
    private func half(_ name: String, as new: String) throws { let data = try Data(contentsOf: url(name)); try write(new, data.prefix(data.count / 2)) }

    // MARK: PDF

    static let size = CGRect(x: 0, y: 0, width: 612, height: 792)

    static func lease(_ page: Int) -> [String] {
        ["Studio Lease, page \(page)",
         "\(page).1 On signing, the Tenant pays a security deposit of $\(5_000 + page * 50), equal to three months’ rent, before the first day of the term begins.",
         "\(page).2 The Landlord keeps the deposit in a separate account at a bank in New York and tells the Tenant the name of the bank."]
    }

    /// `draw` gets the number of the page, from 1.
    private func pdf(_ name: String, pages: Int, info: [CFString: Any] = [:], _ draw: (Int, CGContext) -> Void) throws {
        var box = Self.size
        guard let canvas = CGContext(url(name) as CFURL, mediaBox: &box, info as CFDictionary) else { throw CocoaError(.fileWriteUnknown) }
        for page in 1...pages {
            autoreleasepool {
                canvas.beginPDFPage(nil)
                NSGraphicsContext.current = NSGraphicsContext(cgContext: canvas, flipped: false)
                draw(page, canvas)
                canvas.endPDFPage()
            }
        }
        canvas.closePDF()
    }

    static func put(_ text: String, x: CGFloat = 72, y: CGFloat, width: CGFloat = 468, size: CGFloat = 13) {
        (text as NSString).draw(in: CGRect(x: x, y: y - 200, width: width, height: 200), withAttributes: [.font: NSFont(name: "Charter", size: size) ?? .systemFont(ofSize: size)])
    }
    private static func paragraphs(_ texts: [String]) { for (at, text) in texts.enumerated() { put(text, y: 720 - CGFloat(at) * 70) } }

    static let table = [("Part", "Hours", "Price"), ("Kitchen", "12", "$1,440"), ("Bathroom", "8", "$960"), ("Hallway", "3", "$375"), ("Total", "23", "$2,775")]

    private func pdfs() throws {
        try pdf("lease.pdf", pages: 24) { page, _ in Self.paragraphs(Self.lease(page)) }
        for (page, turn) in [(4, 90), (5, 180), (6, 270)] {
            let document = PDFDocument(url: url("lease.pdf"))!
            document.page(at: page - 1)!.rotation = turn
            document.write(to: url("lease.pdf"))
        }
        try pdf("long.pdf", pages: 300) { page, _ in Self.paragraphs((0..<8).map { "Chapter \(page), part \($0 + 1). The quiet river carries number \(page * 100 + $0) past the old mill, and nobody on the bridge counts the boats." }) }
        try pdf("table.pdf", pages: 1) { _, _ in
            Self.put("Offer for the painting work", y: 720)
            for (at, row) in Self.table.enumerated() { for (column, text) in [row.0, row.1, row.2].enumerated() { Self.put(text, x: 72 + CGFloat(column) * 150, y: 680 - CGFloat(at) * 24, width: 140) } }
        }
        try pdf("columns.pdf", pages: 1) { _, _ in
            let left = "The left column tells of the garden. In spring the gate is painted green and the first seeds are put into the ground by hand."
            let right = "The right column tells of the harbor. In autumn the boats are lifted out and the ropes are hung up in the long shed to dry."
            Self.put(left, x: 60, y: 700, width: 230); Self.put(right, x: 320, y: 700, width: 230)
        }
        try pdf("letters.pdf", pages: 1) { _, _ in
            Self.paragraphs(["Emoji 😀 and a family 👩‍👩‍👧 stand before the deposit of $4,410 for the flat.", "שלום עולם, the rent is 2,450 שקל.", "Zoë’s café fits an office: ﬁve ﬂoors."])
        }
        try pdf("locked.pdf", pages: 1, info: [kCGPDFContextUserPassword: "made-up", kCGPDFContextOwnerPassword: "made-up-too"]) { _, _ in Self.put("Secret", y: 700) }
        try pdf("restricted.pdf", pages: 1, info: [kCGPDFContextOwnerPassword: "made-up", kCGPDFContextAllowsCopying: false]) { _, _ in Self.put("Everybody may read this page.", y: 700) }
        try write("nopages.pdf", Self.raw(["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[]/Count 0>>"]))
        try write("bigpage.pdf", Self.raw(text: [Self.lines(letters: 200_000)]))
        try write("toolong.pdf", Self.raw(text: Array(repeating: Self.lines(letters: 190_000), count: 12)))
        try half("long.pdf", as: "half.pdf")
    }

    private static func lines(letters: Int) -> Data {
        let line = "(The quiet river carries the boats past the old mill all day.) Tj T*\n"
        return Data(("BT /F1 1 Tf 0.2 TL 10 780 Td\n" + String(repeating: line, count: letters / 61) + "ET").utf8)
    }

    /// A PDF from its objects, the first one is the catalog. `streams`: what belongs to an object as bytes.
    static func raw(_ objects: [String], streams: [Int: Data] = [:]) -> Data {
        var out = Data("%PDF-1.7\n".utf8), places: [Int] = []
        for (at, object) in objects.enumerated() {
            places.append(out.count)
            out += Data("\(at + 1) 0 obj\n\(object)\n".utf8)
            if let stream = streams[at + 1] { out += Data("stream\n".utf8) + stream + Data("\nendstream\n".utf8) }
            out += Data("endobj\n".utf8)
        }
        let start = out.count
        out += Data(("xref\n0 \(objects.count + 1)\n0000000000 65535 f \n" + places.map { String(format: "%010d 00000 n \n", $0) }.joined()
            + "trailer\n<</Size \(objects.count + 1)/Root 1 0 R>>\nstartxref\n\(start)\n%%EOF\n").utf8)
        return out
    }

    private static func raw(text pages: [Data], packed: Bool = false) -> Data {
        var objects = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Count \(pages.count)/Kids[\(pages.indices.map { "\(4 + $0 * 2) 0 R" }.joined(separator: " "))]>>",
                       "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"], streams: [Int: Data] = [:]
        for (at, page) in pages.enumerated() {
            objects.append("<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents \(5 + at * 2) 0 R/Resources<</Font<</F1 3 0 R>>>>>>")
            objects.append("<</Length \(page.count)\(packed ? "/Filter/FlateDecode" : "")>>")
            streams[5 + at * 2] = page
        }
        return raw(objects, streams: streams)
    }

    /// `count` times `piece`, packed as a PDF wants it, without ever holding all of it. The check sum at the end is missing, readers do not mind.
    private static func packed(_ piece: String, count: Int) -> Data {
        let block = Data(String(repeating: piece, count: (1 << 20) / piece.utf8.count).utf8)
        var out = Data([0x78, 0x9C]), left = count * piece.utf8.count / block.count
        let filter = try! OutputFilter(.compress, using: .zlib) { if let data = $0 { out += data } }
        while left > 0 { try! filter.write(block); left -= 1 }
        try! filter.finalize()
        return out
    }

    private func hostilePDFs() throws {
        try write("bomb.pdf", Self.raw(text: [Self.packed("BT /F1 9 Tf 9 9 Td (aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa) Tj ET\n", count: 3_000_000)], packed: true))
        // This one takes no memory, only time: more than a run of the helper gets.
        try write("slow.pdf", Self.raw(text: Array(repeating: Self.packed("9 9 l 8 8 l 7 7 l\n", count: 12_000_000), count: 5), packed: true))
        try write("noise.pdf", Data("%PDF-1.7\n".utf8) + Data((0..<200_000).map { UInt8(truncatingIfNeeded: ($0 &* 2_654_435_761) >> 13) }))
        try write("count.pdf", Self.raw(["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Count 2000000000/Kids[3 0 R]>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 10 10]>>"]))
        try write("circle.pdf", Self.raw(["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Count 5/Kids[3 0 R]>>", "<</Type/Pages/Count 5/Parent 2 0 R/Kids[2 0 R 3 0 R]>>"]))
        try write("deep.pdf", Self.raw(["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Count 1/Kids[3 0 R]>>",
                                        "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Odd " + String(repeating: "[", count: 200_000) + String(repeating: "]", count: 200_000) + ">>"]))
        // Wants to open an address, start a program, load another file and run a script as soon as it is open.
        try write("wants.pdf", Self.raw(["<</Type/Catalog/Pages 2 0 R/OpenAction 6 0 R/AA<</WC 7 0 R>>>>", "<</Type/Pages/Count 1/Kids[4 0 R]>>", "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
                                         "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 5 0 R/Resources<</Font<</F1 3 0 R>>/XObject<</X 8 0 R>>>>/Annots[<</Type/Annot/Subtype/Link/Rect[0 0 612 792]/A 6 0 R>>]>>",
                                         "<</Length 59>>", "<</S/URI/URI(http://127.0.0.1:\(port)/pdf)>>", "<</S/JavaScript/JS(app.launchURL\\('http://127.0.0.1:\(port)/js'\\))>>",
                                         "<</Type/XObject/Subtype/Image/Width 1/Height 1/ColorSpace/DeviceGray/BitsPerComponent 8/Length 0/F<</FS/URL/F(http://127.0.0.1:\(port)/image)>>>>"],
                                        streams: [5: Data("BT /F1 20 Tf 72 700 Td (This page wants to go out.) Tj ET /X Do".utf8), 8: Data()]))
    }

    // MARK: Scans

    static func scanned(_ page: Int) -> String { "Receipt number \(4_100 + page)\nThe plumber was paid \(300 + page) dollars in cash." }

    /// Pages that are only pictures.
    private func scans() throws {
        func picture(_ page: Int) -> CGImage {
            let canvas = CGContext(data: nil, width: 1_224, height: 1_584, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
            canvas.setFillColor(.white); canvas.fill(CGRect(x: 0, y: 0, width: 1_224, height: 1_584)); canvas.scaleBy(x: 2, y: 2)
            NSGraphicsContext.current = NSGraphicsContext(cgContext: canvas, flipped: false)
            Self.put(Self.scanned(page), y: 700, size: 14)
            Self.put("Small print: paragraph \(page) of the house rules says that the cellar stays locked at night.", y: 600, size: 8)
            return canvas.makeImage()!
        }
        try pdf("scan.pdf", pages: 3) { page, canvas in if page == 2 { Self.put("A page with letters between two scans.", y: 700) } else { canvas.draw(picture(page), in: Self.size) } }
        try pdf("scans.pdf", pages: 23) { page, canvas in canvas.draw(picture(page), in: Self.size) }
        try pdf("white.pdf", pages: 2) { _, _ in }
    }

    // MARK: Documents

    /// A docx from the inside of its body.
    private func docx(_ name: String, body: Data, relations: String = "") throws {
        let work = url(".docx-\(UUID().uuidString)")
        for part in ["_rels", "word/_rels"] { try FileManager.default.createDirectory(at: work.appendingPathComponent(part), withIntermediateDirectories: true) }
        func put(_ path: String, _ data: Data) throws { try data.write(to: work.appendingPathComponent(path)) }
        let head = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>", office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", package = "http://schemas.openxmlformats.org/package/2006"
        try put("[Content_Types].xml", Data("\(head)<Types xmlns=\"\(package)/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/></Types>".utf8))
        try put("_rels/.rels", Data("\(head)<Relationships xmlns=\"\(package)/relationships\"><Relationship Id=\"rId1\" Type=\"\(office)/officeDocument\" Target=\"word/document.xml\"/></Relationships>".utf8))
        try put("word/_rels/document.xml.rels", Data("\(head)<Relationships xmlns=\"\(package)/relationships\">\(relations)</Relationships>".utf8))
        try put("word/document.xml", Data("\(head)<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\" xmlns:r=\"\(office)\" xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" xmlns:pic=\"http://schemas.openxmlformats.org/drawingml/2006/picture\" xmlns:wp=\"http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing\"><w:body>".utf8) + body + Data("</w:body></w:document>".utf8))
        let zip = Process()
        zip.executableURL = URL(fileURLWithPath: "/usr/bin/zip")
        zip.arguments = ["-q", "-X", "-r", url(name).path, "[Content_Types].xml", "_rels", "word"]
        zip.currentDirectoryURL = work
        try zip.run(); zip.waitUntilExit()
        try FileManager.default.removeItem(at: work)
        guard zip.terminationStatus == 0 else { throw CocoaError(.fileWriteUnknown) }
    }
    private static func paragraph(_ text: String) -> String { "<w:p><w:r><w:t xml:space=\"preserve\">\(text)</w:t></w:r></w:p>" }

    private func documents() throws {
        let rows = Self.table.map { row in "<w:tr>" + [row.0, row.1, row.2].map { "<w:tc><w:tcPr><w:tcW w:w=\"2000\" w:type=\"dxa\"/></w:tcPr>\(Self.paragraph($0))</w:tc>" }.joined() + "</w:tr>" }.joined()
        try docx("letter.docx", body: Data((Self.paragraph("Dear neighbor, the offer is below.") + "<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w=\"2000\"/><w:gridCol w:w=\"2000\"/><w:gridCol w:w=\"2000\"/></w:tblGrid>\(rows)</w:tbl>" + Self.paragraph("Grüße 😀 שלום")).utf8))
        try half("letter.docx", as: "half.docx")
        let picture = "<w:p><w:r><w:drawing><wp:inline><wp:extent cx=\"900000\" cy=\"900000\"/><wp:docPr id=\"1\" name=\"p\"/><a:graphic><a:graphicData uri=\"http://schemas.openxmlformats.org/drawingml/2006/picture\"><pic:pic><pic:nvPicPr><pic:cNvPr id=\"1\" name=\"p\"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:link=\"rId9\"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr/></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>"
        let types = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
        try docx("outside.docx", body: Data((Self.paragraph("A letter with a picture from outside.") + picture).utf8),
                 relations: "<Relationship Id=\"rId9\" Type=\"\(types)/image\" Target=\"http://127.0.0.1:\(port)/docx.png\" TargetMode=\"External\"/><Relationship Id=\"rId8\" Type=\"\(types)/attachedTemplate\" Target=\"http://127.0.0.1:\(port)/template.dotm\" TargetMode=\"External\"/>")
        try docx("bomb.docx", body: Data("<w:p><w:r><w:t>".utf8) + Data(repeating: 97, count: 250 << 20) + Data("</w:t></w:r></w:p>".utf8))
        try write("outside.rtf", "{\\rtf1\\ansi A note with a picture from outside. {\\field{\\*\\fldinst{INCLUDEPICTURE \"http://127.0.0.1:\(port)/rtf.png\" \\\\d}}{\\fldrslt{here}}}{\\field{\\*\\fldinst{HYPERLINK \"http://127.0.0.1:\(port)/rtf\"}}{\\fldrslt{link}}}\\par Gr\\'fc\\'dfe\\par}")
        // A web page that calls itself a Word file. Left to guess, the reader of macOS would load what it names.
        let archive: [String: Any] = ["WebMainResource": ["WebResourceData": Data(outside.utf8), "WebResourceMIMEType": "text/html", "WebResourceTextEncodingName": "UTF-8", "WebResourceURL": "http://127.0.0.1:\(port)/", "WebResourceFrameName": ""]]
        try write("archive.docx", try PropertyListSerialization.data(fromPropertyList: archive, format: .binary, options: 0))
        try write("page.docx", outside)
        try write("page.rtf", outside)
    }

    // MARK: Web pages

    private var outside: String {
        let to = "http://127.0.0.1:\(port)"
        return """
        <!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "\(to)/page.dtd" [<!ENTITY far SYSTEM "\(to)/entity">]>
        <html><head><title>A page that loads</title><base href="\(to)/base/"><link rel="stylesheet" href="\(to)/style.css"><style>@import url("\(to)/import.css"); body { background: url(\(to)/back.png) }</style>
        <script src="\(to)/script.js"></script><meta http-equiv="refresh" content="0;url=\(to)/refresh"></head>
        <body onload="fetch('\(to)/fetch')"><p>Words that stay. &far;</p><img src="\(to)/a.png"><iframe src="\(to)/frame"></iframe><object data="\(to)/object"></object><video src="\(to)/v.mp4" poster="\(to)/p.png"></video></body></html>
        """
    }

    private func pages() throws {
        try write("outside.html", outside)
        try write("article.html", """
        <!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title> Security
         deposits </title><style>p { color: red }</style></head><body>
        <nav class="menu"><ul><li>Home</li><li>Contact</li></ul></nav><main lang="en"><article><h1>Security deposits</h1>
        <p>A landlord may ask for <b>one month’s</b> rent&nbsp;at most.<br>It is paid back within 14&#160;days.</p><script>alert("no")</script>
        <ul><li>Keep the <i>receipt</i>.</li><li>Take pictures.</li></ul><section><p>Inside a section.</p></section>
        <table><tr><th>City</th><th>Months</th></tr><tr><td>Example Town</td><td>1</td></tr></table>
        <pre>a  b
          c</pre><noscript>Turn on scripts</noscript><template>hidden</template><svg><title>picture</title></svg></article></main><footer>Imprint and more</footer></body></html>
        """)
        try write("latin.html", "<html><head><meta charset=iso-8859-1><title>Gr\u{FC}ße</title></head><body><p>Die K\u{FC}che kostet f\u{FC}nf Mark.</p></body></html>".data(using: .isoLatin1)!)
        try write("deep.html", "<html><body>" + String(repeating: "<div>", count: 3_000) + "down here" + String(repeating: "</div>", count: 3_000) + "</body></html>")
        try write("laughs.html", "<!DOCTYPE html [<!ENTITY a \"ha\">" + (0..<30).map { "<!ENTITY a\($0) \"&a\($0 == 0 ? "" : "\($0 - 1)");&a\($0 == 0 ? "" : "\($0 - 1)");\">" }.joined() + "]><html><body><p>Funny &a29;</p></body></html>")
        try write("nothing.html", "<html><head><title>Empty</title></head><body><script>draw()</script><div id=\"root\"></div></body></html>")
    }

    // MARK: Text

    private func texts() throws {
        try write("notes.txt", "First line\r\nSecond line with 😀 and שלום\r\n\r\nLast line")
        try write("old.txt", "Die Tür zum Garten schließt nicht. Für die Prüfung kostet es fünf Mark.".data(using: .isoLatin1)!)
        try write("wide.txt", "Zwei Bytes für jeden Buchstaben".data(using: .utf16)!)
        try write("people.txt", "tenant | born | rent\nrodrigo salvatierra | 1985 | 4711\nmaribel quintos | 1991 | 5230\nacacia lane 7, dr baker, li ng\n")
        try write("onebad.txt", Data("Grüße aus München, schöne Straße ".utf8) + Data([0xFF]) + Data(" Ende".utf8))
        try write("empty.txt", Data())
        try write("blanks.txt", " \n\t \u{200B}\n")
        try write("huge.txt", Data(String(repeating: "The quiet river carries the boats past the old mill all day. ", count: 40_000).utf8))
        try write("script.sh", "#!/bin/sh\necho hello\n")
        try write("table.xlsx", Data([0x50, 0x4B, 3, 4]) + Data(count: 100))
        try write("talk.pptx", Data([0x50, 0x4B, 3, 4]) + Data(count: 100))
        try write("U\u{308}bersicht cafe\u{301}.txt", "A name in pieces")
        for (at, name) in ["one", "two"].enumerated() {
            try FileManager.default.createDirectory(at: url(name), withIntermediateDirectories: true)
            try write("\(name)/same.txt", "This is number \(at + 1)")
        }
        // What must never be taken.
        for name in [".env", "id_rsa", "server.key", "credentials.xlsx"] { try write(name, "made-up secret") }
        try FileManager.default.createSymbolicLink(at: url("harmless.txt"), withDestinationURL: url("id_rsa"))
        try write("first.txt", "Two names for one file")
        try FileManager.default.linkItem(at: url("first.txt"), to: url("second.txt"))
        try write("program.txt", Data([0xCF, 0xFA, 0xED, 0xFE, 7, 0, 0, 1]) + Data(count: 100))
        try write("notapdf.pdf", "Just words")
        try FileManager.default.createDirectory(at: url("Tool.app/Contents"), withIntermediateDirectories: true)
        try write("big.txt", "a")
        guard truncate(url("big.txt").path, 26 << 20) == 0 else { throw CocoaError(.fileWriteUnknown) }
    }

    // MARK: Pictures

    private func image(_ width: Int, _ height: Int, clear: Bool = false) -> CGImage {
        let canvas = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        if !clear { canvas.setFillColor(CGColor(red: 0.9, green: 0.8, blue: 0.6, alpha: 1)); canvas.fill(CGRect(x: 0, y: 0, width: width, height: height)) }
        canvas.setFillColor(CGColor(red: 0.8, green: 0.1, blue: 0.1, alpha: 1))
        canvas.fill(CGRect(x: 0, y: height * 3 / 4, width: width / 4, height: height - height * 3 / 4))      // red, top left
        return canvas.makeImage()!
    }
    private func save(_ image: CGImage, _ name: String, _ type: String, _ notes: [CFString: Any] = [:]) throws {
        guard let target = CGImageDestinationCreateWithURL(url(name) as CFURL, type as CFString, 1, nil) else { throw CocoaError(.fileWriteUnknown) }
        CGImageDestinationAddImage(target, image, notes as CFDictionary)
        guard CGImageDestinationFinalize(target) else { throw CocoaError(.fileWriteUnknown) }
    }

    private func pictures() throws {
        let place: [CFString: Any] = [kCGImagePropertyGPSDictionary: [kCGImagePropertyGPSLatitude: 12.5, kCGImagePropertyGPSLatitudeRef: "N", kCGImagePropertyGPSLongitude: 3.25, kCGImagePropertyGPSLongitudeRef: "E"],
                                      kCGImagePropertyExifDictionary: [kCGImagePropertyExifUserComment: "made-up-comment"]]
        try save(image(3_000, 2_000), "photo.jpg", "public.jpeg", place.merging([kCGImagePropertyOrientation: 6]) { $1 })
        try save(image(800, 600), "photo.heic", "public.heic", place)
        try save(image(400, 300, clear: true), "clear.png", "public.png")
        try save(image(200, 100), "moving.gif", "com.compuserve.gif")
        try save(image(3, 4_000), "thin.png", "public.png")
        try write("tiny.webp", Data(base64Encoded: "UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==")!)
        try half("photo.jpg", as: "half.jpg")
        try half("clear.png", as: "half.png")
        let wide = 30_000
        guard let canvas = CGContext(data: nil, width: wide, height: wide, bitsPerComponent: 8, bytesPerRow: wide, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue), let huge = canvas.makeImage() else { throw CocoaError(.fileWriteUnknown) }
        try save(huge, "huge.png", "public.png")
    }
}
