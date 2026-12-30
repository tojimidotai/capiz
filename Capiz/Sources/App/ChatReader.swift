import AppKit
import ImageIO
import PDFKit
import Vision

/// The inside of the helper that takes foreign files apart: Capiz's own program, started as `Capiz --capiz-reader <mode> <folder> <numbers>` by
/// `ChatDocs`, under rules of macOS that let it read this one folder and nothing else. It lives for one job.
///
/// It takes the file in the folder whose name has no dot in front, and answers on its standard output, one JSON object per line:
/// `{"start":true}`, then what the mode gives, then `{"end":true}`. Without the last line the job counts as failed.
///
///     text <from> <to>                        {"pages":24}, {"p":1,"t":"…"} for each page. A file without pages: {"pages":0} and one text
///     picture                                 {"send":"base64"}, {"small":"base64"}: JPEG
///     draw <page> <start> <length> <letters>  {"draw":"base64","marks":[[x,y,w,h]]}
///     web                                     {"title":"…","t":"…","pictures":[{"url":"…","alt":"…","w":0,"h":0}]}
///     webpicture                              {"send":"base64"}: JPEG
///     scan                                    {"p":12,"t":"…"} for each picture <page>.jpg in the folder
enum ChatReader {
    static let argument = "--capiz-reader"
    enum Mode: String { case text, picture, draw, web, webPicture = "webpicture", scan }
    /// How it ended. What a crash or macOS gives is none of these.
    enum End: Int32 { case done = 0, broken = 40, locked, heavy, empty }

    static func main(_ arguments: [String]) -> Never {
        umask(0o077)
        // Else any program could have Capiz read files with the rights that macOS gave to Capiz. The first check alone can be got around: a program can
        // start a child and then turn itself into Capiz. So the folder has to be one that only Capiz makes, and no file in it may lead out of it.
        guard let own = path(of: getpid()), own == path(of: getppid()) else { _exit(1) }
        guard arguments.count >= 2, let mode = Mode(rawValue: arguments[0]), let place = place(arguments[1]), quiet() else { _exit(1) }
        endWithoutReport()
        watch()
        say(["start": true])
        let folder = URL(fileURLWithPath: place, isDirectory: true), numbers = arguments.dropFirst(2).compactMap { Int($0) }
        let end = work(mode, folder, numbers)
        if end == .done { say(["end": true]) }
        _exit(end.rawValue)
    }

    private static func work(_ mode: Mode, _ folder: URL, _ numbers: [Int]) -> End {
        let names = ((try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []).filter { !$0.hasPrefix(".") }
        if mode == .scan { return scan(names.map(folder.appendingPathComponent)) }
        guard names.count == 1 else { return .broken }
        let file = folder.appendingPathComponent(names[0]), kind = file.pathExtension.lowercased()
        switch mode {
        case .text where kind == "pdf": return numbers.count == 2 ? pages(file, numbers[0], numbers[1]) : .broken
        case .text: return document(file, kind)
        case .picture: return picture(file)
        case .draw: return numbers.count == 4 ? draw(file, page: numbers[0], start: numbers[1], length: numbers[2], letters: numbers[3]) : .broken
        case .web: return web(file, kind)
        case .webPicture: return webPicture(file)
        case .scan: return .broken
        }
    }

    // MARK: - What it may read

    /// A file of a chat, also of a temporary one (`tmp.noindex/t-<chat>`), or a job in `tmp.noindex`: with the ids as `ChatStore`, `DropIntake` and `ChatDocs` make them.
    private static let places = "/chat/(tmp\\.noindex|(chats/|tmp\\.noindex/t-)c-[0-9a-f]{8}/files)/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$"

    /// The folder as the disk spells it, without links.
    private static func place(_ path: String) -> String? {
        guard let real = try? CodeDisk.realFolder(path).get(), real.range(of: places, options: .regularExpression) != nil else { return nil }
        return real
    }

    /// The only way to a file. Not through a link, and none that has a second name somewhere else: both would lead to any file whose path somebody knows.
    /// Mapped, so that the system reads only what is looked at and none of it counts as memory of the helper.
    private static func bytes(_ file: URL) -> Data? {
        let fd = open(file.path, O_RDONLY | O_NOFOLLOW_ANY | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { return nil }
        defer { close(fd) }
        var info = stat()
        guard fstat(fd, &info) == 0, (info.st_mode & S_IFMT) == S_IFREG, info.st_nlink == 1 else { return nil }
        let size = Int(info.st_size)
        guard size > 0 else { return Data() }
        guard let place = mmap(nil, size, PROT_READ, MAP_PRIVATE, fd, 0), place != MAP_FAILED else { return nil }
        return Data(bytesNoCopy: place, count: size, deallocator: .none)          // the helper ends soon, and with it this
    }

    // MARK: - The process

    private static func path(of process: Int32) -> String? {
        var buffer = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
        return proc_pidpath(process, &buffer, UInt32(buffer.count)) > 0 ? String(cString: buffer) : nil
    }

    private static var out: Int32 = -1

    /// PDFKit and others write notes to both outputs. Only `say` still reaches Capiz.
    private static func quiet() -> Bool {
        out = dup(STDOUT_FILENO)
        let null = open("/dev/null", O_WRONLY)
        return out >= 0 && null >= 0 && dup2(null, STDOUT_FILENO) >= 0 && dup2(null, STDERR_FILENO) >= 0
    }

    private static func say(_ line: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: line, options: [.sortedKeys]), CodeDisk.writeAll(data + Data([10]), to: out) else { _exit(1) }
    }

    /// A file that crashes a reader ends the helper and nothing else: no core dump, no "Capiz quit unexpectedly", no crash report with pieces of the file.
    static func endWithoutReport() {
        setrlimit(RLIMIT_CORE, [rlimit(rlim_cur: 0, rlim_max: 0)])
        let size = 64 << 10
        var spare = stack_t(ss_sp: malloc(size), ss_size: size, ss_flags: 0)        // for the case that the stack itself is full
        sigaltstack(&spare, nil)
        for signal in [SIGSEGV, SIGBUS, SIGILL, SIGTRAP, SIGABRT, SIGFPE, SIGSYS] {
            var action = sigaction()
            action.__sigaction_u.__sa_handler = { _ in _exit(End.broken.rawValue) }
            action.sa_flags = SA_ONSTACK
            sigaction(signal, &action, nil)
        }
    }

    /// A small file can unpack to gigabytes, and nothing inside PDFKit can be stopped. Also ends when Capiz is gone.
    private static func watch() {
        let parent = getppid()
        Thread.detachNewThread {
            while true {
                if memory() > ChatLimit.readerMemory { _exit(End.heavy.rawValue) }
                if getppid() != parent { _exit(1) }
                usleep(UInt32(ChatLimit.readerLook * 1e6))
            }
        }
    }

    static func memory() -> Int {
        var info = task_vm_info_data_t(), count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
        let result = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count) }
        }
        return result == KERN_SUCCESS ? Int(info.phys_footprint) : 0
    }

    // MARK: - PDF

    private static func opened(_ file: URL) -> (PDFDocument?, End) {
        guard let pdf = bytes(file).flatMap(PDFDocument.init(data:)) else { return (nil, .broken) }
        if pdf.isLocked { return (nil, .locked) }
        return pdf.pageCount > 0 ? (pdf, .done) : (nil, .empty)
    }

    /// The text exactly as PDFKit gives it: `draw` counts its letters again.
    private static func pages(_ file: URL, _ from: Int, _ to: Int) -> End {
        let (found, end) = opened(file)
        guard let pdf = found else { return end }
        say(["pages": pdf.pageCount])
        var room = ChatLimit.fileText, any = false
        for number in max(1, from)...max(1, from, min(to, pdf.pageCount)) where room > 0 && number <= pdf.pageCount {
            autoreleasepool {
                let page = pdf.page(at: number - 1), text = ChatText.cut(ChatText.whole(page?.string ?? ""), ChatLimit.fileText)
                any = any || page != nil
                room -= text.utf16.count
                say(["p": number, "t": text])
            }
        }
        // The number of pages is only what the file says of itself.
        return any || from > pdf.pageCount ? .done : .broken
    }

    private static func draw(_ file: URL, page number: Int, start: Int, length: Int, letters: Int) -> End {
        let (found, end) = opened(file)
        guard let pdf = found else { return end }
        guard number > 0, let page = pdf.page(at: number - 1) else { return .broken }
        let box = page.bounds(for: .cropBox), size = page.rotation % 180 == 0 ? box.size : CGSize(width: box.height, height: box.width)
        guard size.width >= 1, size.height >= 1, size.width.isFinite, size.height.isFinite else { return .broken }
        let scale = min(CGFloat(ChatLimit.drawWidth) / size.width, 3 * CGFloat(ChatLimit.drawWidth) / size.height)
        guard let canvas = canvas(size.width * scale, size.height * scale) else { return .broken }
        canvas.scaleBy(x: scale, y: scale)
        page.draw(with: .cropBox, to: canvas)
        guard let jpeg = jpeg(canvas.makeImage()) else { return .broken }
        var marks: [[Double]] = []
        // Another number of letters: the text that was stored is not this one, and a mark would stand in the wrong place.
        if length > 0, start >= 0, page.string?.utf16.count == letters, start + length <= letters,
           let passage = page.selection(for: NSRange(location: start, length: length)) {
            let move = page.transform(for: .cropBox)
            for line in passage.selectionsByLine().prefix(200) {
                let place = line.bounds(for: page).applying(move).intersection(CGRect(origin: .zero, size: size))
                guard !place.isNull, place.width > 0, place.height > 0 else { continue }
                marks.append([place.minX / size.width, 1 - place.maxY / size.height, place.width / size.width, place.height / size.height].map(Double.init))
            }
        }
        say(["draw": jpeg.base64EncodedString(), "marks": marks])
        return .done
    }

    // MARK: - Pictures

    /// Without the notes that a camera adds (the place, the time), turned upright, first picture of an animation.
    private static func picture(_ file: URL) -> End {
        guard let data = bytes(file), hasEnd(data), let source = CGImageSourceCreateWithData(data as CFData, nil), CGImageSourceGetCount(source) > 0,
              let large = first(source, ChatLimit.pictureSide),
              let send = resized(large, ChatLimit.pictureSide), let small = resized(large, ChatLimit.smallSide) else { return .broken }
        say(["send": send.base64EncodedString()])
        say(["small": small.base64EncodedString()])
        return .done
    }

    /// What a web page may show here. Everything else that macOS can open (camera files, Photoshop, medical pictures) is only more that can be attacked.
    private static let webFormats = ["public.jpeg", "public.png", "org.webmproject.webp", "com.compuserve.gif", "public.avif"]
    private static let webDots = 50_000_000, webFrames = 1_000

    /// The same for a picture of a web page. What it says about itself is looked at before anything is unpacked: 30 bytes can claim to be 16,000 dots wide.
    private static func webPicture(_ file: URL) -> End {
        if #available(macOS 14.2, *) { CGImageSourceSetAllowableTypes(webFormats as CFArray) }
        guard let data = bytes(file), hasEnd(data), let source = CGImageSourceCreateWithData(data as CFData, nil),
              let type = CGImageSourceGetType(source) as String?, webFormats.contains(type), (1...webFrames).contains(CGImageSourceGetCount(source)),
              let about = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let w = about[kCGImagePropertyPixelWidth] as? Int, let h = about[kCGImagePropertyPixelHeight] as? Int,
              min(w, h) >= ChatLimit.webPictureLeast, w <= webDots / h,
              let send = first(source, ChatLimit.webPictureSide).flatMap({ resized($0, ChatLimit.webPictureSide) }) else { return .broken }
        say(["send": send.base64EncodedString()])
        return .done
    }

    private static func first(_ source: CGImageSource, _ side: Int) -> CGImage? {
        CGImageSourceCreateThumbnailAtIndex(source, 0, [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
                                                        kCGImageSourceThumbnailMaxPixelSize: side] as CFDictionary)
    }

    /// Half a JPEG or PNG counts as whole for macOS: the rest of the picture would just be grey, and the model would describe that.
    private static func hasEnd(_ data: Data) -> Bool {
        if data.starts(with: [0x89, 0x50, 0x4E, 0x47]) { return data.range(of: Data("IEND".utf8), options: .backwards) != nil }
        guard data.starts(with: [0xFF, 0xD8]) else { return true }
        // The end mark behind the first scan: the small preview inside of a photo has one of its own.
        var at = 2
        while at + 4 < data.count, data[at] == 0xFF, data[at + 1] != 0xDA { at += data[at + 1] == 0xFF ? 1 : 2 + (Int(data[at + 2]) << 8 | Int(data[at + 3])) }
        return at < data.count && data.range(of: Data([0xFF, 0xD9]), options: .backwards, in: at..<data.count) != nil
    }

    private static func resized(_ image: CGImage, _ side: Int) -> Data? {
        let scale = min(1, CGFloat(side) / CGFloat(max(image.width, image.height)))
        guard let canvas = canvas(CGFloat(image.width) * scale, CGFloat(image.height) * scale) else { return nil }
        canvas.interpolationQuality = .high
        canvas.draw(image, in: CGRect(x: 0, y: 0, width: canvas.width, height: canvas.height))
        return jpeg(canvas.makeImage())
    }

    /// White, because JPEG knows no transparent places and would make them black.
    private static func canvas(_ width: CGFloat, _ height: CGFloat) -> CGContext? {
        let wide = max(1, Int(width.rounded())), high = max(1, Int(height.rounded()))
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let canvas = CGContext(data: nil, width: wide, height: high, bitsPerComponent: 8, bytesPerRow: 0, space: space,
                                     bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
        canvas.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
        canvas.fill(CGRect(x: 0, y: 0, width: wide, height: high))
        return canvas
    }

    private static func jpeg(_ image: CGImage?) -> Data? {
        let data = NSMutableData()
        guard let image, let target = CGImageDestinationCreateWithData(data, "public.jpeg" as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(target, image, [kCGImageDestinationLossyCompressionQuality: ChatLimit.pictureQuality] as CFDictionary)
        return CGImageDestinationFinalize(target) ? data as Data : nil
    }

    // MARK: - Text recognition

    /// Only ever sees pictures that `draw` made under the tight rules.
    private static func scan(_ files: [URL]) -> End {
        let numbered = files.compactMap { file in Int(file.deletingPathExtension().lastPathComponent).map { ($0, file) } }.sorted { $0.0 < $1.0 }
        for (number, file) in numbered {
            let read: Bool = autoreleasepool {
                guard let picture = bytes(file) else { return false }
                var words = ""
                // Nothing at all: asked once more. A busy macOS can answer the first time with nothing and no error, and the page would count as white.
                for _ in 1...2 where words.isEmpty {
                    let request = VNRecognizeTextRequest()
                    request.recognitionLevel = .accurate
                    request.usesLanguageCorrection = true
                    request.automaticallyDetectsLanguage = true
                    do { try VNImageRequestHandler(data: picture).perform([request]) } catch { return false }
                    words = ChatText.whole((request.results ?? []).compactMap { $0.topCandidates(1).first?.string }.joined(separator: "\n"))
                }
                say(["p": number, "t": words])
                return true
            }
            if !read { return .broken }
        }
        return numbered.isEmpty ? .broken : .done
    }

    // MARK: - Documents and text

    private static func document(_ file: URL, _ kind: String) -> End {
        guard let data = bytes(file) else { return .broken }
        let text: String
        switch kind {
        case "docx": guard let found = rich(data, .officeOpenXML) else { return .broken }; text = found
        case "rtf": guard let found = rich(data, .rtf) else { return .broken }; text = found
        case "html", "htm": guard let found = ChatHTML.read(string(data, html: true)) else { return .broken }; text = found.text
        default: text = string(data, html: false)
        }
        say(["pages": 0])
        say(["p": 1, "t": ChatText.cut(ChatText.whole(plain(text)), ChatLimit.fileText)])
        return .done
    }

    private static func web(_ file: URL, _ kind: String) -> End {
        guard let data = bytes(file) else { return .broken }
        guard kind == "html" else {
            say(["title": "", "t": ChatText.whole(plain(string(data, html: false)))])
            return .done
        }
        guard let found = ChatHTML.read(string(data, html: true), mainFirst: true) else { return .broken }
        say(["title": ChatText.whole(found.title), "t": ChatText.whole(plain(found.text)),
             "pictures": found.pictures.map { ["url": $0.url, "alt": ChatText.whole($0.alt), "w": $0.w, "h": $0.h] as [String: Any] }])
        return .done
    }

    /// The type is always named. Left to guess, or told "a web page", this reader fetches what the file names.
    private static func rich(_ data: Data, _ type: NSAttributedString.DocumentType) -> String? {
        guard let found = try? NSAttributedString(data: data, options: [.documentType: type], documentAttributes: nil) else { return nil }
        let text = found.string as NSString
        var out = "", at = 0, last: NSTextTableBlock?
        while at < text.length {
            let line = text.paragraphRange(for: NSRange(location: at, length: 0))
            let style = found.attribute(.paragraphStyle, at: at, effectiveRange: nil) as? NSParagraphStyle
            let cell = style?.textBlocks.last as? NSTextTableBlock
            // The cells of a row stay on one line, or nobody could tell which number belongs to which word.
            if at > 0 {
                let row = cell != nil && cell?.table === last?.table && cell?.startingRow == last?.startingRow
                out += !row ? "\n" : cell === last ? " " : "\t"
            }
            out += text.substring(with: line).trimmingCharacters(in: .newlines)
            last = cell
            at = NSMaxRange(line)
        }
        return out
    }

    /// One kind of line end, and nothing that stands for a picture or is no letter at all.
    private static func plain(_ text: String) -> String {
        var out = String.UnicodeScalarView(), afterReturn = false
        for letter in text.unicodeScalars {
            switch letter.value {
            case 13, 0x2028, 0x2029, 11, 12: out.append("\n")
            case 10: if !afterReturn { out.append("\n") }
            case 9: out.append("\t")
            case 0..<32, 127, 0xFFFC, 0xFEFF: break
            default: out.append(letter)
            }
            afterReturn = letter.value == 13
        }
        return String(out).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// UTF-8 or what a mark at the beginning says; else what the page itself says, else a guess.
    private static func string(_ data: Data, html: Bool) -> String {
        if data.starts(with: [0xFF, 0xFE]) || data.starts(with: [0xFE, 0xFF]) { return String(data: data, encoding: .utf16) ?? String(decoding: data, as: UTF8.self) }
        if let text = String(data: data, encoding: .utf8) { return text }
        // One bad byte does not make it another encoding: text of old encodings has next to no letters that are right in UTF-8.
        let mended = String(decoding: data, as: UTF8.self), wrong = mended.unicodeScalars.lazy.filter { $0.value == 0xFFFD }.count
        if mended.unicodeScalars.lazy.filter({ $0.value > 127 }).count > 5 * wrong { return mended }
        if html, let named = charset(data.prefix(4_096)), let text = String(data: data, encoding: named) { return text }
        var text: NSString?
        let guess = NSString.stringEncoding(for: data, encodingOptions: [.suggestedEncodingsKey: [String.Encoding.windowsCP1252.rawValue], .allowLossyKey: false],
                                            convertedString: &text, usedLossyConversion: nil)
        if guess != 0, let text { return text as String }
        return String(data: data, encoding: .isoLatin1) ?? mended
    }

    private static func charset(_ head: Data) -> String.Encoding? {
        let text = String(decoding: head, as: UTF8.self)
        guard let found = text.range(of: "charset\\s*=\\s*[\"']?[A-Za-z0-9_:-]+", options: [.regularExpression, .caseInsensitive]) else { return nil }
        let name = text[found].split { "=\"' \t\n".contains($0) }.last.map(String.init) ?? ""
        let number = CFStringConvertIANACharSetNameToEncoding(name as CFString)
        return number == kCFStringEncodingInvalidId ? nil : String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(number))
    }
}

/// The words of a web page, and which pictures it names. Nothing is loaded and nothing is run: the page is only taken apart.
enum ChatHTML {
    /// No text for people, or only buttons and menus around it.
    private static let skipped: Set<String> = ["script", "style", "head", "noscript", "template", "svg", "math", "iframe", "object", "select", "button", "textarea", "nav", "footer"]
    private static let blocks: Set<String> = ["p", "div", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "dl", "dt", "dd", "table", "tr", "pre", "blockquote", "hr", "br",
                                              "form", "fieldset", "address", "center", "article", "section", "main", "header", "aside", "figure", "figcaption", "details", "summary"]
    private static let spaced: Set<String> = ["p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "table", "pre", "blockquote"]
    /// The reader of macOS is older than these and leaves out their tags, so they become a `div` with a note.
    private static let newer = "<(/?)(nav|footer|article|section|main|header|aside|figure|figcaption|details|summary|template|svg)(?=[\\s>/])"
    private static let note = "capiz-was"

    /// `mainFirst`: the text begins with the `main` or `article` of the page, if that has enough of it. The menus and headings before it come behind it: only the
    /// beginning of a long page is kept, but the day or the name of the writer may stand there.
    static func read(_ page: String, mainFirst: Bool = false) -> (title: String, text: String, pictures: [ChatWebImage])? {
        let bare = bare(page)
        guard !bare.isEmpty else { return ("", "", []) }
        let known = bare.replacingOccurrences(of: newer, with: "<$1div lang=\"\(note)-$2\"", options: [.regularExpression, .caseInsensitive])
            .replacingOccurrences(of: "</div lang=\"\(note)-[a-zA-Z]+\"", with: "</div", options: .regularExpression)
        guard let tree = try? XMLDocument(xmlString: known, options: [.documentTidyHTML, .nodeLoadExternalEntitiesNever]), let root = tree.rootElement() else { return nil }
        var text = Text(), pictures = Pictures(), title = ""
        // Not by calling itself: a page can have so many boxes in each other that the stack would be full.
        var open: [(node: XMLNode, next: Int, name: String, start: Int)] = [(root, 0, "", 0)]
        var main = (rank: 2, start: 0)      // the first `main`, else the first `article`
        while let top = open.last {
            guard let child = top.node.child(at: top.next, of: top.node.childCount) else {
                if let rank = ["main", "article"].firstIndex(of: top.name), text.size - top.start >= mainLeast, (rank, top.start) < main { main = (rank, top.start) }
                text.end(top.name)
                pictures.end(top.name)
                open.removeLast()
                continue
            }
            open[open.count - 1].next += 1
            if child.kind == .text { let words = child.stringValue ?? ""; text.add(words); pictures.hear(words); continue }
            guard child.kind == .element, let element = child as? XMLElement else { continue }
            var name = element.localName?.lowercased() ?? ""
            if name == "div", let was = element.attribute(forName: "lang")?.stringValue, was.hasPrefix(note) { name = String(was.dropFirst(note.count + 1)).lowercased() }
            if name == "head" { title = element.elements(forName: "title").first?.stringValue ?? ""; pictures.head(element) }
            if name == "img", !open.contains(where: { $0.name == "aside" }) { pictures.add(element, in: open.dropFirst(2).suffix(4).map(\.node)) }
            if skipped.contains(name) { continue }
            open.append((child, 0, name, text.size))
            text.begin(name)
            pictures.begin(name)
        }
        return (title.split(whereSeparator: \.isWhitespace).joined(separator: " "), mainFirst ? text.begins(at: main.start) : text.whole, pictures.found)
    }

    /// The page without programs, styles and comments, divided into tags and text as a browser does it. The reader of macOS takes "<script" or "<!--" inside of a
    /// program for a beginning, and then the rest of the page is gone. Here a "<" is only left where a tag begins, so there is nothing that it could mistake.
    /// What never ends goes to the end of the page, as in a browser. That is also why the time grows with the size only: nobody looks for an end twice.
    static func bare(_ page: String) -> String {
        let p = Array(page.utf8), isXML = page.prefix(200).contains("<?xml")
        var out: [UInt8] = [], at = 0, drawings = 0
        out.reserveCapacity(p.count)
        while let start = p[at...].firstIndex(of: UInt8(ascii: "<")) {
            out += p[at..<start]
            let isEnd = start + 1 < p.count && p[start + 1] == UInt8(ascii: "/"), first = start + (isEnd ? 2 : 1)
            guard first < p.count, isLetter(p[first]) else {
                if isEnd || first < p.count && [UInt8(ascii: "!"), UInt8(ascii: "?")].contains(p[first]) {
                    guard let end = commentEnd(p, start) else { return String(decoding: out, as: UTF8.self) }
                    at = end
                } else {
                    out += Array("&lt;".utf8)
                    at = first
                }
                continue
            }
            guard let tag = tagEnd(p, first) else { return String(decoding: out, as: UTF8.self) }
            let name = String(decoding: p[first..<min(tag.name, first + 12)], as: UTF8.self).lowercased()
            at = tag.end
            // In a drawing, and in a page that is XML, `<script/>` is all of it. Elsewhere the "/" says nothing.
            if !isEnd, name == "title" || programs.contains(name), !(tag.isClosed && (isXML || drawings > 0)) {
                guard let close = closing(p, name, tag.end), let behind = tagEnd(p, close + 2)?.end else { return String(decoding: out, as: UTF8.self) }
                // The letters of a title are no tags, whatever they look like. Nobody reads the end of a very long one.
                if name == "title" { out += Array("<title>".utf8); add(p[tag.end..<min(close, tag.end + 4_096)], to: &out); out += Array("</title>".utf8) }
                at = behind
                continue
            }
            // "<script<b>" is a tag of its own name for a browser, but a program for the reader of macOS. Nobody knows such a tag, so it goes.
            if programs.contains(name) || !p[first..<tag.name].allSatisfy({ isLetter($0) || (45...58).contains($0) && $0 != 47 || $0 == 95 }) { continue }
            if name == "svg" || name == "math" { drawings = isEnd ? max(0, drawings - 1) : drawings + (tag.isClosed ? 0 : 1) }
            out.append(UInt8(ascii: "<"))
            add(p[(start + 1)..<(tag.end - 1)], to: &out)
            out.append(UInt8(ascii: ">"))
        }
        return String(decoding: out + p[at...], as: UTF8.self)
    }

    /// What stands in them is no part of the page: only `</name` ends it.
    private static let programs: Set<String> = ["script", "style", "textarea", "iframe", "noembed", "noframes"]
    /// So much text in UTF-8 makes a `main` or an `article` the place where the page begins.
    private static let mainLeast = 1_000

    private static func isLetter(_ byte: UInt8) -> Bool { (97...122).contains(byte | 32) }
    private static func isBlank(_ byte: UInt8) -> Bool { [32, 10, 9, 13, 12].contains(byte) }

    /// Text or the inside of a tag, with nothing in it that looks like the beginning or the end of a tag.
    private static func add(_ bytes: ArraySlice<UInt8>, to out: inout [UInt8]) {
        for byte in bytes {
            if byte == UInt8(ascii: "<") { out += Array("&lt;".utf8) } else if byte == UInt8(ascii: ">") { out += Array("&gt;".utf8) } else { out.append(byte) }
        }
    }

    /// Behind the comment that begins at `start`: "<!--" and "-->" or "--!>", or anything else from "<!", "<?" or "</" to the next ">".
    private static func commentEnd(_ p: [UInt8], _ start: Int) -> Int? {
        guard p[start...].starts(with: Array("<!--".utf8)) else { return p[start...].firstIndex(of: UInt8(ascii: ">")).map { $0 + 1 } }
        var at = start + 4
        while let end = p[at...].firstIndex(of: UInt8(ascii: ">")) {
            // "<!-->" and "<!--->" are whole comments too.
            if p[(start + 2)..<end].suffix(2).elementsEqual("--".utf8) || p[(start + 4)..<end].suffix(3).elementsEqual("--!".utf8) { return end + 1 }
            at = end + 1
        }
        return nil
    }

    /// Where the name of the tag ends, and where the tag does, behind its ">". A ">" inside of quotes is none, and quotes count only right behind a "=".
    private static func tagEnd(_ p: [UInt8], _ first: Int) -> (name: Int, end: Int, isClosed: Bool)? {
        func skip(_ at: Int, _ goesOn: (UInt8) -> Bool) -> Int { var at = at; while at < p.count, goesOn(p[at]) { at += 1 }; return at }
        let slash = UInt8(ascii: "/"), more = UInt8(ascii: ">"), name = skip(first) { !isBlank($0) && $0 != slash && $0 != more }
        var at = name, isNamed = false, isClosed = false
        while at < p.count {
            let byte = p[at]
            at += 1
            if byte == more { return (name, at, isClosed) }
            if isBlank(byte) { isClosed = false; continue }
            isClosed = byte == slash
            guard byte == UInt8(ascii: "="), isNamed else { isNamed = byte != slash; continue }
            isNamed = false
            at = skip(at, isBlank)
            guard at < p.count else { return nil }
            let quote = p[at]
            if quote == UInt8(ascii: "\"") || quote == UInt8(ascii: "'") { at = skip(at + 1) { $0 != quote } + 1 } else { at = skip(at) { !isBlank($0) && $0 != more } }
        }
        return nil
    }

    /// Where the first `</name` stands, behind which the name does not go on.
    private static func closing(_ p: [UInt8], _ name: String, _ from: Int) -> Int? {
        let name = Array(name.utf8)
        var at = from
        while let start = p[at...].firstIndex(of: UInt8(ascii: "<")) {
            let behind = start + 2 + name.count
            guard behind < p.count else { return nil }
            if p[start + 1] == UInt8(ascii: "/"), zip(p[(start + 2)..<behind], name).allSatisfy({ $0 | 32 == $1 }),
               isBlank(p[behind]) || [UInt8(ascii: "/"), UInt8(ascii: ">")].contains(p[behind]) { return start }
            at = start + 1
        }
        return nil
    }

    /// Puts the words together as a browser shows them: blanks only where words are divided, a new line for each block.
    private struct Text {
        private var out = "", lines = 0, blank = false, pre = 0
        var whole: String { out }
        var size: Int { out.utf8.count }

        /// What stands before this place comes behind everything else.
        func begins(at start: Int) -> String {
            let place = out.utf8.index(out.startIndex, offsetBy: start)
            return start == 0 ? out : out[place...].trimmingCharacters(in: .whitespacesAndNewlines) + "\n\n" + out[..<place]
        }

        mutating func add(_ words: String) {
            if pre > 0 { flush(); out += words; return }
            for letter in words.unicodeScalars {
                if letter.properties.isWhitespace && letter.value != 0xA0 { blank = true; continue }
                flush()
                out.unicodeScalars.append(letter)
            }
        }
        mutating func begin(_ name: String) {
            if blocks.contains(name) { line(spaced.contains(name) ? 2 : 1) }
            if name == "pre" { pre += 1 }
            if name == "li" { flush(); out += "- "; blank = false }
        }
        mutating func end(_ name: String) {
            if name == "pre" { pre -= 1 }
            if name == "td" || name == "th" { if lines == 0 { out += "\t" }; blank = false }
            if blocks.contains(name) { line(spaced.contains(name) ? 2 : 1) }
        }
        private mutating func line(_ count: Int) { lines = max(lines, count); blank = false }
        private mutating func flush() {
            if out.isEmpty { lines = 0; blank = false }
            if lines > 0 {
                while out.hasSuffix("\t") || out.hasSuffix(" ") { out.removeLast() }
                out += String(repeating: "\n", count: lines)
            } else if blank, !out.hasSuffix("\t") { out += " " }
            lines = 0; blank = false
        }
    }

    /// So many pictures of a page are named at most. More than Capiz looks at: some lead to the same one, some to nowhere.
    static let most = 12

    /// The pictures that belong to what the page says: first the one it shows when somebody shares it, then those in its text. Nobody has looked at one
    /// yet, so this only goes by what the page writes about them. Addresses stay as they are there, but for `<base>`.
    private struct Pictures {
        private(set) var found: [ChatWebImage] = []
        private var base: URL?
        /// The open `<figure>`s: which pictures are in them, and what stands below them.
        private var figures: [(pictures: [Int], caption: String)] = [], captions = 0

        mutating func head(_ head: XMLElement) {
            base = head.elements(forName: "base").lazy.map { $0.says("href") }.first { !$0.isEmpty }.flatMap { URL(string: $0) }
            var said: [String: String] = [:]
            for meta in head.elements(forName: "meta") {
                let name = (meta.says("property").isEmpty ? meta.says("name") : meta.says("property")).lowercased()
                if said[name, default: ""].isEmpty { said[name] = meta.says("content") }
            }
            func first(_ names: String...) -> String { names.lazy.compactMap { said[$0] }.first { !$0.isEmpty } ?? "" }
            add(first("og:image", "og:image:url", "og:image:secure_url", "twitter:image", "twitter:image:src"), alt: first("og:image:alt", "twitter:image:alt"),
                w: Self.size(first("og:image:width")), h: Self.size(first("og:image:height")))
        }

        /// `around`: the boxes next to it, the page itself is none of them (many say in its class that they have a logo somewhere).
        mutating func add(_ image: XMLElement, in around: [XMLNode]) {
            guard found.count < most else { return }
            let boxes = [image] + around.compactMap { $0 as? XMLElement }, alt = image.says("alt")
            guard !boxes.contains(where: { Self.has($0.says("class") + " " + $0.says("id"), Self.names.union(Self.boxes)) }),
                  !Self.has(alt, ["logo", "logos", "advertisement"]) else { return }
            let w = Self.size(image.says("width")), h = Self.size(image.says("height"))
            guard Self.isLarge(w, h), !Self.banners.contains([w, h]) else { return }
            // Lazy pages keep the real address somewhere else until somebody scrolls there, and have a dot or a grey sheet in `src`.
            for name in ["data-srcset", "data-lazy-srcset", "srcset"] {
                guard let one = Self.nearest(image.says(name), w), Self.isAddress(one.url) else { continue }
                return add(one.url, alt: alt, w: one.w, h: w > 0 && one.w > 0 ? h * one.w / w : 0)
            }
            for name in ["data-src", "data-lazy-src", "data-original", "src"] where Self.isAddress(image.says(name)) { return add(image.says(name), alt: alt, w: w, h: h) }
        }

        private mutating func add(_ place: String, alt: String, w: Int, h: Int) {
            guard Self.isAddress(place), Self.isLarge(w, h),
                  let url = URL(string: place, relativeTo: base)?.absoluteString, url.utf16.count <= ChatLimit.url,
                  let parts = URLComponents(string: url), [nil, "http", "https"].contains(parts.scheme?.lowercased()) else { return }
            let path = parts.path.lowercased(), name = (path.split(separator: "/").last ?? "").prefix { $0 != "." }
            guard ![".svg", ".svgz", ".ico"].contains(where: path.hasSuffix), !Self.counters.contains(String(name)),
                  !Self.has((parts.host ?? "") + " " + parts.path, Self.names) else { return }
            let at = found.firstIndex { $0.url == url } ?? found.count
            if at == found.count {
                guard at < most else { return }
                found.append(ChatWebImage(url: url, alt: alt, w: w, h: h))
            }
            if found[at].alt.isEmpty { found[at].alt = alt }
            if let last = figures.indices.last { figures[last].pictures.append(at) }
        }

        // MARK: What stands below a picture

        mutating func begin(_ name: String) {
            if name == "figure" { figures.append(([], "")) }
            if name == "figcaption" { captions += 1 }
        }
        mutating func hear(_ words: String) {
            guard captions > 0, let last = figures.indices.last, figures[last].caption.utf8.count < 1_000 else { return }
            figures[last].caption += words
        }
        mutating func end(_ name: String) {
            if name == "figcaption" { captions -= 1 }
            guard name == "figure", let figure = figures.popLast() else { return }
            let caption = figure.caption.split(whereSeparator: \.isWhitespace).joined(separator: " ")
            for at in figure.pictures where found[at].alt.isEmpty { found[at].alt = caption }
        }

        // MARK: What a page writes about its pictures

        /// Whole words in a class, an id or an address of what is no picture of the text.
        private static let names: Set<String> = ["logo", "logos", "icon", "icons", "favicon", "avatar", "avatars", "gravatar", "emoji", "emojis", "smiley", "smilies",
                                                 "sprite", "sprites", "spacer", "beacon", "ads", "advert", "adverts", "advertising", "advertisement", "advertisements",
                                                 "sponsored", "adserver", "adsbygoogle", "doubleclick"]
        /// These only say it in a class or an id: a photo can well be called "pixel-9.jpg".
        private static let boxes: Set<String> = ["ad", "pixel", "tracker", "tracking", "sponsor", "sponsors", "badge"]
        /// Names of files that only count who comes, or fill a place.
        private static let counters: Set<String> = ["pixel", "blank", "1x1", "clear", "transparent", "count", "counter", "placeholder"]
        /// The sizes in which advertisements are sold and photos never come.
        private static let banners: Set<[Int]> = [[300, 250], [336, 280], [970, 250], [300, 600], [250, 250]]

        /// "headerLogo", "site-logo" and "site_logo" have the word "logo", "catalogo" and "logout" do not.
        private static func has(_ text: String, _ names: Set<String>) -> Bool {
            var word = "", small = false
            for letter in text.unicodeScalars.prefix(4_000) {
                let isLetter = letter.properties.isAlphabetic, isLarge = letter.properties.isUppercase
                if !isLetter || isLarge && small { if names.contains(word) { return true }; word = "" }
                if isLetter { word += letter.properties.lowercaseMapping }
                small = isLetter && !isLarge
            }
            return names.contains(word)
        }

        /// Not `data:`, `blob:` or a script. What it leads to is checked where it is fetched.
        private static func isAddress(_ place: String) -> Bool {
            guard !place.isEmpty, !place.hasPrefix("#") else { return false }
            guard let colon = place.firstIndex(of: ":"), !place[..<colon].contains(where: { "/?#".contains($0) }) else { return true }
            return ["http", "https"].contains(place[..<colon].lowercased())
        }

        private static func isLarge(_ w: Int, _ h: Int) -> Bool { [w, h].allSatisfy { $0 == 0 || $0 >= ChatLimit.webPictureLeast } }

        /// "600", "600px". 0: it does not say, or only a share of the page ("100%"). Said to be nothing is 1: the page hides it.
        private static func size(_ text: String) -> Int {
            guard !text.hasSuffix("%"), let number = Int(text.prefix { "0"..."9" ~= $0 }.prefix(6)) else { return 0 }
            return max(1, number)
        }

        /// The one of a `srcset` that comes nearest to what Capiz keeps, and how wide it says it is. `shown`: the width on the page, which "2x" goes by.
        /// An address can have commas inside, so the list is taken apart as a browser does it.
        private static func nearest(_ set: String, _ shown: Int) -> (url: String, w: Int)? {
            var words = Array(set.split(maxSplits: 200, whereSeparator: \.isWhitespace).prefix(200).reversed()), best: (url: String, w: Int, far: Int)?
            while let first = words.popLast() {
                var size: Substring = "", url = first
                if first.hasSuffix(",") { while url.hasSuffix(",") { url.removeLast() } } else if let next = words.popLast() {
                    size = next.prefix { $0 != "," }
                    let rest = next.dropFirst(size.count + 1)
                    if !rest.isEmpty { words.append(rest) }         // "a.jpg 1x,b.jpg 2x"
                }
                guard !url.isEmpty else { continue }
                let number = Double(size.dropLast()) ?? 1, isWidth = size.hasSuffix("w")
                guard number.isFinite, number > 0, number < 100_000 else { continue }
                let w = isWidth ? Int(number) : Int(number * Double(shown)), far = abs((w > 0 ? w : Int(number * 600)) - ChatLimit.webPictureSide)
                if best.map({ far < $0.far || far == $0.far && w > $0.w }) ?? true { best = (String(url), w, far) }
            }
            return best.map { ($0.url, $0.w) }
        }
    }
}

private extension XMLNode {
    func child(at index: Int, of count: Int) -> XMLNode? { index < count ? child(at: index) : nil }
}

private extension XMLElement {
    /// "" if it is not there.
    func says(_ name: String) -> String { attribute(forName: name)?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "" }
}
