import Foundation

// The tags of colour and size, taken out for the search, titles and copies (`ChatPlain`).

func testPlain() {
    for (from, to) in [
        ("The <font color=\"green\">**green**</font> one, <mark>marked</mark>, <small>small</small>, <u>under</u>.", "The **green** one, marked, small, under."),
        ("<span style=\"color: rgb(188, 76, 0)\">fair</span> <SPAN STYLE='background: red'>red</SPAN> <kbd>⌘</kbd>", "fair red ⌘"),
        ("540 cm<sup>2</sup>, CO<sub>2</sub>, 10<sup>-3</sup>, the 1<sup>st</sup> of 12", "540 cm², CO2, 10⁻³, the 1st of 12"),
        ("one<br>two<br/>three<BR />four", "one\ntwo\nthree\nfour"), ("| a<br>b | c |\n|---|---|", "| a b | c |\n|---|---|"),
        // Not closed, crossed, half there
        ("<font color=\"red\">open", "open"), ("</mark>a<mark>b</small>", "ab"), ("a <mark", "a <mark"), ("a <font color=\"red", "a <font color=\"red"), ("a <mark <b> c", "a <mark <b> c"),
        // Others stay, and so does everything that only looks like one
        ("<b>x</b> <script>y</script> <markup> <fontx> a < b > c <\u{0}mark>", "<b>x</b> <script>y</script> <markup> <fontx> a < b > c <\u{0}mark>"), ("\\<mark>x", "\\<mark>x"),
        // Code
        ("Use `<mark>` here, <mark>there</mark> and ``a ` <u>`` <u>b</u>", "Use `<mark>` here, there and ``a ` <u>`` b"), ("one ` tick <u>b</u>", "one ` tick b"), ("a `b\n<u>c</u>` <u>d</u>", "a `b\n<u>c</u>` d"),
        ("a `b\n\n<u>c</u>` d", "a `b\n\nc` d"),
        ("<u>a</u>\n```html\n<u>b</u>\n``\n~~~\n```\n<u>c</u>", "a\n```html\n<u>b</u>\n``\n~~~\n```\nc"), ("~~~~\n<u>b</u>\n~~~\n<u>c</u>\n~~~~~\n<u>d</u>", "~~~~\n<u>b</u>\n~~~\n<u>c</u>\n~~~~~\nd"),
        ("> - ```\n>   <u>b</u>\n>   ```\n> <u>c</u>", "> - ```\n>   <u>b</u>\n>   ```\n> c"),
        ("```\n<u>never closed</u>", "```\n<u>never closed</u>"), ("```a``` <u>b</u>", "```a``` b"),
        // "<span>" alone does nothing: the page shows it as a word, and its end with it. An end belongs to the one that was opened last, and to its own paragraph.
        ("Put a <span> around the word.", "Put a <span> around the word."), ("Old pages use <FONT>red</FONT >, new ones <span >red</span>.", "Old pages use <FONT>red</FONT >, new ones <span >red</span>."),
        ("<span><font color=\"red\">a</font> b</span>", "<span>a b</span>"), ("<font>a <font color=\"red\">b</font> c</font> d</font>", "<font>a b c</font> d"),
        ("<span style=\"color: red\">a <span>b</span> c</span>", "a <span>b</span> c"), ("a <span> b\n\n<font color=\"red\">c</font></span>", "a <span> b\n\nc"), ("one </span> two </font>", "one  two "),
        ("a <span/> b <mark>c</mark> <br> <u> d", "a  b c \n  d"), ("10<sup><span>2</span></sup>", "10<span>²</span>"),
        // With one of these inside a tag is only letters: it would cut a table, or begin code
        ("<font color=\"a|b\">c", "<font color=\"a|b\">c"), ("<font color=`red`>c", "<font color=`red`>c"),
        ("", ""), ("<", "<"), ("</", "</"), ("<br>", "\n"), ("ä<u>ö</u>ü\r\n<u>é</u>", "äöü\r\né")
    ] { same(ChatPlain.text(from), to, "without tags: \(from)") }
    // The owner's own words are shown as they were typed, so a title and the search have them like that.
    for question in ["What does <span> do in HTML?", "How do I write <sup> and <sub>?", "<br>", "Why is <font color=\"red\"> old?", "10<sup>2</sup> or `10^2`?"] {
        same(ChatText.line(ChatPlain.own(question), 60), question, "a title")
    }
    let rich = (try? String(contentsOf: Kit.folder.appendingPathComponent("sample/rich.md"), encoding: .utf8)) ?? "", plain = ChatPlain.text(rich)
    check(rich.contains("<font") && !plain.contains("<font") && !plain.contains("</small>") && plain.contains("# <mark>stays a comment</mark>") && plain.contains("```mermaid\n") && plain.contains("| Price | 899 € |"), "a whole answer: tables, figures and code stay")
}
