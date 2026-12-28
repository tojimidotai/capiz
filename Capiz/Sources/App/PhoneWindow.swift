import AppKit
import CoreImage

/// "Chat on Your Phone": turns it on, shows the code for a new phone, and lists the ones that were paired. A window of the Mac and no page: so nothing that a
/// page or a model does can turn it on, see the code or pair a phone.
final class PhoneWindowController: NSObject, NSWindowDelegate {
    private let hub: PhoneHub
    private var window: NSWindow?
    private var timer: Timer?
    private var asking = false
    private let body = NSStackView()

    init(_ hub: PhoneHub) {
        self.hub = hub
        super.init()
        hub.onChange = { [weak self] in self?.draw() }
    }

    func show() {
        if window == nil {
            let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: Self.width, height: 300), styleMask: [.titled, .closable], backing: .buffered, defer: false)
            window.title = "Chat on Your Phone"
            window.isReleasedWhenClosed = false
            window.isRestorable = false
            window.delegate = self
            window.contentView = make()
            window.center()
            self.window = window
        }
        hub.look()
        draw()
        window?.makeKeyAndOrderFront(nil)
        if !DevHarness.isEnabled { NSApp.activate(ignoringOtherApps: true) }
    }

    func close() { window?.close() }

    /// Nobody looks at the code any more, so it is worth nothing any more.
    func windowWillClose(_ notification: Notification) {
        timer?.invalidate()
        timer = nil
        hub.access.dropCode()
    }

    // MARK: - What stands there

    private static let width: CGFloat = 460, inner: CGFloat = 412

    /// The view alone, also for the pictures of the tests.
    func make() -> NSView {
        body.orientation = .vertical
        body.alignment = .leading
        body.spacing = 16
        body.edgeInsets = NSEdgeInsets(top: 20, left: 24, bottom: 22, right: 24)
        body.translatesAutoresizingMaskIntoConstraints = false
        let view = NSView()
        view.addSubview(body)
        NSLayoutConstraint.activate([body.topAnchor.constraint(equalTo: view.topAnchor), body.leadingAnchor.constraint(equalTo: view.leadingAnchor),
                                     body.trailingAnchor.constraint(equalTo: view.trailingAnchor), body.bottomAnchor.constraint(equalTo: view.bottomAnchor),
                                     body.widthAnchor.constraint(equalToConstant: Self.width)])
        draw()
        return view
    }

    private func draw() {
        for old in body.arrangedSubviews { body.removeArrangedSubview(old); old.removeFromSuperview() }
        body.addArrangedSubview(head())
        if hub.access.alarm { body.addArrangedSubview(line()); body.addArrangedSubview(alarm()) }
        if hub.isLeftOver {
            body.addArrangedSubview(line())
            body.addArrangedSubview(sign(.systemOrange, "One entry is still in Tailscale", "Capiz takes it away as soon as Tailscale is on, with the account that it was made for. Until then it keeps its place and answers nobody."))
        }
        if hub.access.on {
            body.addArrangedSubview(line())
            body.addArrangedSubview(status())
            body.addArrangedSubview(hub.state == .on && hub.access.codeNow != nil ? code() : pairing())
        }
        if !hub.access.phones.isEmpty {
            body.addArrangedSubview(line())
            body.addArrangedSubview(phones())
        }
        body.layoutSubtreeIfNeeded()
        if let window {
            let size = body.fittingSize, old = window.frame, new = window.frameRect(forContentRect: NSRect(origin: .zero, size: size)).size
            window.setFrame(NSRect(x: old.minX, y: old.maxY - new.height, width: new.width, height: new.height), display: true)
        }
        // The minutes that are left. When they are over the code goes by itself.
        timer?.invalidate()
        timer = nil
        if hub.access.codeNow != nil, window != nil {
            let timer = Timer(timeInterval: 1, repeats: true) { [weak self] _ in self?.tick() }
            RunLoop.main.add(timer, forMode: .common)
            self.timer = timer
        }
    }

    private func head() -> NSView {
        let sign = NSImageView(image: NSImage(systemSymbolName: "iphone", accessibilityDescription: nil)?.withSymbolConfiguration(.init(pointSize: 30, weight: .light)) ?? NSImage())
        sign.contentTintColor = .controlAccentColor
        sign.setContentHuggingPriority(.required, for: .horizontal)
        let words = column([text("Your chats on your phone", 15, .semibold),
                            text("Only through your own Tailscale, and only for phones that you pair here. Nothing is open to the internet. Agents and Code stay on this Mac.", 12, color: .secondaryLabelColor, width: 296)], 3)
        let onOff = NSSwitch()
        onOff.state = hub.access.on ? .on : .off
        onOff.target = self
        onOff.action = #selector(turn(_:))
        onOff.setAccessibilityLabel("Chat on your phone")
        onOff.setContentHuggingPriority(.required, for: .horizontal)
        return wide(row([sign, words, NSView(), onOff], 14, .top))
    }

    /// What is wrong and what helps, or that all is well: the colour, the words, the button.
    private func status() -> NSView {
        let button: NSButton?, colour: NSColor, title: String, note: String
        switch hub.state {
        case .off, .looking: (colour, title, note, button) = (.tertiaryLabelColor, "Looking for Tailscale…", "", nil)
        case .on:
            let here = hub.access.phones.filter { hub.here.contains($0.id) }.map(\.name)
            (colour, title, note, button) = (.systemGreen, here.isEmpty ? "Ready" : "\(ListFormatter.localizedString(byJoining: here)) \(here.count == 1 ? "is" : "are") connected",
                                             "It works while Capiz is open and this Mac is awake.\(hub.access.phones.isEmpty ? "" : " When you close the window, Capiz stays in the menu bar.")", nil)
        case .way:
            (colour, title) = (.systemOrange, "One step is missing")
            note = "Tailscale has to pass your phone on to Capiz. That is one entry in Tailscale on this Mac, only while this is on. Your other entries stay as they are."
            button = self.button("Connect…", #selector(connect(_:)), main: true)
        case .taken: (colour, title, note, button) = (.systemOrange, "Port \(PhoneTailscale.publicPort) of Tailscale is in use", "Something else on this Mac is reached there. Capiz leaves it alone, so the phone can’t come in.", nil)
        case .open:
            (colour, title, note, button) = (.systemRed, "Closed: Funnel is on", "With Tailscale Funnel the whole internet could reach this port. Capiz lets nobody in until Funnel is off for port \(PhoneTailscale.publicPort).", nil)
        case .busy:
            (colour, title) = (.systemOrange, "Another Capiz has the phone")
            let name = hub.otherName ?? "It"
            note = hub.isWaiting ? "\(name) was asked to quit. If it has a question first, answer it there. Then this one goes on by itself."
                : "\(name) is open on this Mac, and only one at a time can have the phone. You can pair a phone here as soon as this one has it."
            button = hub.isWaiting ? nil : self.button("Use It Here…", #selector(takeOver(_:)), main: true)
        case .stranger: (colour, title, note, button) = (.systemRed, "Another program has Capiz’s port", "It isn’t this Capiz. It can be another program, or Capiz of another user of this Mac. This one goes on by itself when port \(hub.port) is free.", nil)
        case .tailscale(.missing): (colour, title, note, button) = (.systemOrange, "Tailscale isn’t on this Mac", "Install the Tailscale app and sign in, here and on your phone.", nil)
        case .tailscale(.off): (colour, title, note, button) = (.systemOrange, "Tailscale is off", "Turn it on. Then Capiz goes on by itself.", nil)
        case .tailscale(.strange): (colour, title, note, button) = (.systemOrange, "Tailscale gave no clear answer", "Capiz tries again by itself. It needs a Mac that is signed in to Tailscale with your own account.", nil)
        case .tailscale(.direct): (colour, title, note, button) = (.systemOrange, "Tailscale runs in a way that isn’t safe for this", "It passes everything on to this Mac without saying who sends it (userspace networking). Use the Tailscale app from its website or the App Store.", nil)
        case .failed: (colour, title, note, button) = (.systemRed, "It could not be turned on", "Capiz tries again by itself.", nil)
        }
        return sign(colour, title, note, button)
    }

    /// Nothing that a page or a phone says stands here: only that it happened, and what to do.
    private func alarm() -> NSView {
        sign(.systemRed, "Something else has answered your phone",
             "A program that isn’t Capiz was at this address and left a script on a phone. All phones were removed. On the phone, delete the Capiz icon, and in Settings › Apps › Safari › Advanced › Website Data the data of this Mac. Then pair it again.",
             button("OK", #selector(endAlarm(_:))))
    }
    @objc private func endAlarm(_ sender: Any?) { hub.access.endAlarm() }

    private func sign(_ colour: NSColor, _ title: String, _ note: String, _ button: NSButton? = nil) -> NSView {
        let dot = NSView()
        dot.wantsLayer = true
        dot.layer?.backgroundColor = colour.cgColor
        dot.layer?.cornerRadius = 4.5
        NSLayoutConstraint.activate([dot.widthAnchor.constraint(equalToConstant: 9), dot.heightAnchor.constraint(equalToConstant: 9)])
        dot.translatesAutoresizingMaskIntoConstraints = false
        let holder = NSView()
        holder.addSubview(dot)
        NSLayoutConstraint.activate([holder.widthAnchor.constraint(equalToConstant: 9), holder.heightAnchor.constraint(equalToConstant: 14), dot.bottomAnchor.constraint(equalTo: holder.bottomAnchor)])
        let room = Self.inner - 33 - (button == nil ? 0 : 98)
        return wide(row([holder, column([text(title, 13, .medium)] + (note.isEmpty ? [] : [text(note, 12, color: .secondaryLabelColor, width: room)]), 2), NSView()] + (button.map { [$0] } ?? []), 12, .top))
    }

    private func pairing() -> NSView {
        guard hub.access.phones.count < PhoneAccess.Limit.phones else { return text("Five phones are paired. Remove one to pair another.", 12, color: .secondaryLabelColor) }
        // It stands there from the beginning, so that nobody looks for it, and works as soon as a phone can come in.
        let ready = hub.state == .on, button = button("Pair a Phone…", #selector(pair(_:)), main: ready && hub.access.phones.isEmpty)
        button.isEnabled = ready
        return button
    }

    private func code() -> NSView {
        guard let now = hub.access.codeNow, let address = hub.address else { return NSView() }
        let picture = NSImageView(image: Self.picture("\(address)#\(now.text)", 168) ?? NSImage())
        picture.wantsLayer = true
        picture.layer?.backgroundColor = NSColor.white.cgColor
        picture.layer?.cornerRadius = 10
        picture.setAccessibilityLabel("QR code with the address and the code")
        NSLayoutConstraint.activate([picture.widthAnchor.constraint(equalToConstant: 184), picture.heightAnchor.constraint(equalToConstant: 184)])
        let typed = NSTextField(labelWithString: now.text)
        typed.font = .monospacedSystemFont(ofSize: 21, weight: .semibold)
        typed.isSelectable = false
        let left = text(Self.left(now.seconds), 11, color: .secondaryLabelColor)
        left.identifier = NSUserInterfaceItemIdentifier("left")
        let steps = column([step("1", "Point the camera of your iPhone at the picture and open the link."), step("2", "The first time, tap Share in Safari, then Add to Home Screen."),
                            step("3", "Open Capiz on the Home Screen. If it asks for the code, type this one:"), typed, left, button("Cancel", #selector(cancel(_:)))], 9)
        return row([picture, steps], 20, .top)
    }
    private func step(_ number: String, _ words: String) -> NSView {
        let sign = text(number, 12, .semibold, color: .controlAccentColor)
        sign.widthAnchor.constraint(equalToConstant: 12).isActive = true
        return row([sign, text(words, 12, width: 190)], 6, .firstBaseline)
    }

    private func phones() -> NSView {
        column([text("Paired phones", 12, .semibold, color: .secondaryLabelColor)] + hub.access.phones.map { phone in
            let remove = button("Remove", #selector(remove(_:)))
            remove.identifier = NSUserInterfaceItemIdentifier(phone.id)
            remove.setAccessibilityLabel("Remove \(phone.name)")
            let seen = hub.here.contains(phone.id) ? "Open now" : "Last used " + Self.date(phone.seen)
            let words = column([text(phone.name, 13, .medium), text("\(seen) · Paired \(Self.date(phone.paired))", 11, color: .secondaryLabelColor)], 1)
            return wide(row([words, NSView(), remove], 10, .centerY))
        }, 10)
    }

    private func tick() {
        guard let now = hub.access.codeNow else { hub.access.dropCode(); return }
        func find(_ view: NSView) -> NSTextField? {
            if view.identifier?.rawValue == "left" { return view as? NSTextField }
            for part in view.subviews { if let found = find(part) { return found } }
            return nil
        }
        find(body)?.stringValue = Self.left(now.seconds)
    }
    private static func left(_ seconds: Double) -> String { "Good for \(Int(seconds) / 60):\(String(format: "%02d", Int(seconds) % 60)), for one phone" }
    private static func date(_ time: Int64) -> String {
        let form = DateFormatter()
        (form.dateStyle, form.timeStyle, form.doesRelativeDateFormatting) = (.medium, .none, true)
        form.locale = Locale(identifier: "en_US")
        let words = form.string(from: Date(timeIntervalSince1970: Double(time) / 1000))
        return ["Today", "Yesterday"].contains(words) ? words.lowercased() : words
    }

    // MARK: - What the owner does

    @objc private func turn(_ sender: NSSwitch) {
        hub.turn(sender.state == .on)
        draw()
    }
    @objc private func pair(_ sender: Any?) { hub.access.newCode() }
    @objc private func cancel(_ sender: Any?) { hub.access.dropCode() }
    @objc private func remove(_ sender: NSButton) { if let id = sender.identifier?.rawValue { hub.access.remove(id) } }

    @objc private func takeOver(_ sender: Any?) {
        guard !asking, let name = hub.otherName else { hub.look(); return }
        asking = true
        ConfirmPrompt.ask(window: window, title: "Use the phone with this Capiz?", message: "\(name) quits, and this Capiz takes over. If your phone asks for a code then, pair it here.",
                          confirmTitle: "Quit \(name)", kind: "phone-take-over") { [weak self] yes in
            self?.asking = false
            if yes { self?.hub.takeOver() }
        }
    }

    @objc private func connect(_ sender: Any?) {
        guard !asking, let net = hub.net else { return }
        asking = true
        ConfirmPrompt.ask(window: window, title: "Add one entry to Tailscale?",
                          message: "https://\(net.name):\(PhoneTailscale.publicPort) will lead to Capiz on this Mac. The internet can’t reach it, only your Tailscale network, and Capiz lets in only phones that you pair. The entry goes when you turn this off or quit, and comes back when it is on.\n\nThe name \(net.name) will stand in the public lists of web certificates for good. If it says too much, rename this Mac in Tailscale first.",
                          confirmTitle: "Add Entry", kind: "phone-connect") { [weak self] yes in
            guard let self else { return }
            guard yes else { self.asking = false; return }
            Task { @MainActor in
                let done = await self.hub.connect(to: net.name)
                self.asking = false
                guard !done, let window = self.window, !DevHarness.isEnabled else { return }
                let alert = NSAlert()
                alert.messageText = "Tailscale did not take the entry"
                alert.informativeText = "Check in the Tailscale admin page that HTTPS certificates are on for your network, then try again."
                alert.beginSheetModal(for: window, completionHandler: nil)
            }
        }
    }

    // MARK: - Parts

    private func text(_ words: String, _ size: CGFloat, _ weight: NSFont.Weight = .regular, color: NSColor = .labelColor, width: CGFloat? = nil) -> NSTextField {
        let label = width == nil ? NSTextField(labelWithString: words) : NSTextField(wrappingLabelWithString: words)
        label.font = .systemFont(ofSize: size, weight: weight)
        label.textColor = color
        label.isSelectable = false
        if let width { label.preferredMaxLayoutWidth = width; label.widthAnchor.constraint(lessThanOrEqualToConstant: width).isActive = true }
        return label
    }
    private func button(_ title: String, _ action: Selector, main: Bool = false) -> NSButton {
        let button = NSButton(title: title, target: self, action: action)
        if main { button.keyEquivalent = "\r" }
        button.setContentHuggingPriority(.required, for: .horizontal)
        return button
    }
    private func column(_ views: [NSView], _ space: CGFloat) -> NSStackView {
        let stack = NSStackView(views: views)
        (stack.orientation, stack.alignment, stack.spacing) = (.vertical, .leading, space)
        return stack
    }
    private func row(_ views: [NSView], _ space: CGFloat, _ align: NSLayoutConstraint.Attribute) -> NSStackView {
        let stack = NSStackView(views: views)
        (stack.orientation, stack.alignment, stack.spacing) = (.horizontal, align, space)
        return stack
    }
    private func wide(_ view: NSView) -> NSView { view.widthAnchor.constraint(equalToConstant: Self.inner).isActive = true; return view }
    private func line() -> NSView {
        let line = NSBox()
        line.boxType = .separator
        return wide(line)
    }

    /// Sharp squares: made larger by whole numbers.
    private static func picture(_ words: String, _ side: CGFloat) -> NSImage? {
        guard let filter = CIFilter(name: "CIQRCodeGenerator") else { return nil }
        filter.setValue(Data(words.utf8), forKey: "inputMessage")
        filter.setValue("M", forKey: "inputCorrectionLevel")
        guard let code = filter.outputImage else { return nil }
        let by = max(1, (side * 2 / code.extent.width).rounded(.down)), large = code.transformed(by: CGAffineTransform(scaleX: by, y: by))
        guard let picture = CIContext().createCGImage(large, from: large.extent) else { return nil }
        return NSImage(cgImage: picture, size: NSSize(width: large.extent.width / 2, height: large.extent.height / 2))
    }
}
