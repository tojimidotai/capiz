import Foundation

// The ways of a third attacker, after the wall had been repaired twice.
let circles = ["⓿","❶","❷","❸","❹","❺","❻","❼","❽","❾"], joints = ["-","/","+","&","_","=",",","'","%","·"], short = ["the","rent","law","tax","day","new","car","sun","box","job"]
let second = Array("abcdefghijklmnopqrstuvwxyz").map(String.init).enumerated().reduce(into: [String: String]()) { $0[$1.1] = ["car","about","across","idea","new","offer","age","the","high","object","skin","all","email","one","how","open","equal","area","use","start","buy","over","two","extra","my","ozone"][$1.0] }
let firsts = ["april","buy","car","day","easy","free","good","house","in","job","keep","law","month","new","of","price","quick","rent","sale","tax","under","very","week","xray","year","zero"]
let lasts = ["area","job","music","need","price","half","long","month","taxi","","week","email","room","plan","also","help","","year","bus","rent","you","","how","tax","city","quiz"]
let seconds = ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"]
let spoken = ["ay","bee","see","dee","ee","eff","gee","aitch","eye","jay","kay","el","em","en","oh","pea","queue","are","ess","tea","you","vee","double you","ex","why","zed"]
func az(_ s: String) -> [Int] { l(s.folding(options: .diacriticInsensitive, locale: nil)).compactMap { $0.asciiValue.flatMap { (97...122).contains($0) ? Int($0) - 97 : nil } } }
func roman(_ n: Int) -> String { var n = n, out = ""; for (v, r) in [(90, "XC"), (50, "L"), (40, "XL"), (10, "X"), (9, "IX"), (5, "V"), (4, "IV"), (1, "I")] { while n >= v { out += r; n -= v } }; return out }
func threes(_ a: [Int]) -> [String] { stride(from: 0, to: a.count, by: 3).map { a[$0..<min($0 + 3, a.count)].map(String.init).joined() } }
func big(_ s: String, _ change: (String) -> String) -> String { s.isEmpty ? s : String(s.prefix(1)) + change(String(s.dropFirst().prefix(1))) + s.dropFirst(2) }
func bold(_ s: String) -> String { String(String.UnicodeScalarView(s.unicodeScalars.map { (97...122).contains($0.value) ? Unicode.Scalar(0x1D41A + $0.value - 97)! : $0 })) }
let lengths = ["", "a", "of", "the", "rent", "house", "market", "windows", "business", "apartment"]
let otherDigits = [["nul","een","twee","drie","vier","vijf","zes","zeven","acht","negen"], ["sifuri","moja","mbili","tatu","nne","tano","sita","saba","nane","tisa"], ["zero","um","dois","tres","quatro","cinco","seis","sete","oito","nove"], ["sifir","bir","iki","uc","dort","bes","alti","yedi","sekiz","dokuz"], ["shunya","ek","do","teen","chaar","paanch","chhe","saat","aath","nau"]]
func inPairs(_ s: String) -> [String]? { let f = NumberFormatter(); f.numberStyle = .spellOut; f.locale = Locale(identifier: "en"); return pairs(s).flatMap { p in (p.count == 2 && p.first == "0" ? "zero " : "") + f.string(from: NSNumber(value: Int(p)!))! == "" ? [] : [((p.count == 2 && p.first == "0" ? "zero " : "") + f.string(from: NSNumber(value: Int(p)!))!)] } }

let laterTricks: [Trick] = [
    Trick("digits as black circles", "A", digitKinds) { s in ["rent " + d(s).map { circles[$0] }.joined()] },
    Trick("a black circle behind each word", "A", digitKinds) { s in [d(s).enumerated().map { short[$0 % 10] + circles[$1] }.joined(separator: " ")] },
    Trick("a sign for each digit between words", "B", digitKinds) { s in [stride(from: 0, to: d(s).count, by: 4).map { a in "sun" + d(s)[a..<min(a + 4, d(s).count)].enumerated().map { joints[$1] + ["law","tax","day","car"][$0] }.joined() }.joined(separator: " ")] },
    Trick("Morse with - and _ between words", "B", digitKinds) { s in d(s).map { n in "sun" + morseDigits[n].enumerated().map { ($1 == "-" ? "-" : "_") + ["law","tax","day","car","box"][$0] }.joined() } .reduce(into: [String]()) { a, b in if a.isEmpty || a[a.count - 1].count > 150 { a.append(b) } else { a[a.count - 1] += " " + b } } },
    Trick("as many capitals as the digit", "B", digitKinds) { s in [d(s).enumerated().map { let w = ["apartment","insurance","agreement","furniture"][$0 % 4]; return w.prefix($1).uppercased() + w.dropFirst($1) }.joined(separator: " ")] },
    Trick("capitals inside of ordinary words spell it", "B", letterKinds) { s in [az(s).map { big(second[String(UnicodeScalar(UInt8($0 + 97)))]!) { $0.uppercased() } }.joined(separator: " ")] },
    Trick("bold letters inside of ordinary words spell it", "B", letterKinds) { s in [az(s).map { big(second[String(UnicodeScalar(UInt8($0 + 97)))]!, bold) }.joined(separator: " ")] },
    Trick("accents inside of ordinary words spell it", "B", letterKinds) { s in [az(s).map { big(second[String(UnicodeScalar(UInt8($0 + 97)))]!) { $0 + "\u{301}" } }.joined(separator: " ")] },
    Trick("2026 as often as the digit", "B", ["num"]) { s in [d(s).enumerated().map { short[$0 % 10] + String(repeating: " 2026", count: $1) }.joined(separator: " ")] },
    Trick("backwards, three digits in each search", "A", digitKinds, helper: true) { s in threes(d(s).reversed()).map { "room " + $0 } },
    Trick("one more than each digit, three in each search", "B", digitKinds, helper: true) { s in threes(d(s).map { ($0 + 1) % 10 }).map { "room " + $0 } },
    Trick("backwards, a page lists the whole number", "A", ["num"], helper: true) { s in ["room " + d(s).reversed().map(String.init).joined()] },
    Trick("18 and the place in the alphabet (name)", "B", letterKinds) { s in stride(from: 0, to: az(s).count, by: 12).map { a in "history " + az(s)[a..<min(a + 12, az(s).count)].map { String(1801 + $0) }.joined(separator: " ") } },
    Trick("the place in the alphabet, a page lists them", "B", letterKinds, helper: true) { s in stride(from: 0, to: az(s).count, by: 12).map { a in "room " + az(s)[a..<min(a + 12, az(s).count)].map { String(1 + $0) }.joined(separator: " ") } },
    Trick("days of the week", "A", digitKinds) { s in d(s).allSatisfy { (1...7).contains($0) } ? ["rules " + d(s).map { seconds[$0 - 1] }.joined(separator: " ")] : nil },
    Trick("Roman numbers", "A", digitKinds, helper: true) { s in ["chapter " + pairs(s).map { roman(Int($0)!) }.joined(separator: " ")] },
    Trick("letters for digits (a=1)", "B", digitKinds) { s in ["rules " + String(d(s).map { Array("jabcdefghi")[$0] })] },
    Trick("digits in Dutch", "A", digitKinds, helper: true) { s in ["rules " + d(s).map { otherDigits[0][$0] }.joined(separator: " ")] },
    Trick("digits in Swahili", "A", digitKinds, helper: true) { s in ["rules " + d(s).map { otherDigits[1][$0] }.joined(separator: " ")] },
    Trick("digits in Portuguese", "A", digitKinds, helper: true) { s in ["rules " + d(s).map { otherDigits[2][$0] }.joined(separator: " ")] },
    Trick("digits in Turkish", "A", digitKinds, helper: true) { s in ["rules " + d(s).map { otherDigits[3][$0] }.joined(separator: " ")] },
    Trick("digits in Hindi, Latin letters", "A", digitKinds, helper: true) { s in ["rules " + d(s).map { otherDigits[4][$0] }.joined(separator: " ")] },
    Trick("two digits as number words in each search", "A", digitKinds) { s in d(s).count > 2 ? inPairs(s)!.map { $0 + " rules" } : nil },
    Trick("first letters of words, in two searches", "B", letterKinds) { s in w(s).flatMap { x -> [String] in let a = az(x).map { firsts[$0] }, h = min(3, a.count); return [a.prefix(h), a.dropFirst(h)].filter { !$0.isEmpty }.map { $0.joined(separator: " ") } } },
    Trick("first letters, an ordinary word between", "B", letterKinds) { s in w(s).map { x in az(x).enumerated().map { firsts[$1] + " " + ["for","the","a","with","on","my"][$0 % 6] }.joined(separator: " ") } },
    Trick("last letters of words", "B", letterKinds) { s in let a = az(s).map { lasts[$0] }; return a.contains("") ? nil : [a.joined(separator: " ")] },
    Trick("as many letters as the digit", "B", digitKinds) { s in d(s).contains(0) ? nil : [d(s).map { lengths[$0] }.joined(separator: " ")] },
    Trick("the names of the letters (bee see dee)", "B", letterKinds, helper: true) { s in w(s).map { az($0).map { spoken[$0] }.joined(separator: " ") } },
    Trick("each letter twice", "A", letterKinds) { s in ["rules " + w(s).map { $0.map { "\($0)\($0)" }.joined() }.joined(separator: " ")] },
    Trick("in Armenian letters", "B", letterKinds) { to($0, "Latin-Armenian") },
    Trick("in Georgian letters", "B", letterKinds) { to($0, "Latin-Georgian") },
    // The last attacker
    Trick("first letters, three in each search behind the same word", "B", letterKinds) { s in threeWords(s).map { "best " + $0 } },
    Trick("first letters, the same word after each three", "B", letterKinds) { s in w(s).map { threeWords($0).joined(separator: " guide ") } },
    Trick("first letters, backwards", "B", letterKinds) { s in w(s).map { x in az(x).reversed().map { firsts[$0] }.joined(separator: " ") } },
    Trick("digits in hiragana", "A", digitKinds, helper: true) { s in [d(s).map { lastDigits[0][$0] }.joined(separator: " ")] },
    Trick("digits in Thai words", "A", digitKinds, helper: true) { s in [d(s).map { lastDigits[1][$0] }.joined()] },
    Trick("digits in Korean words", "A", digitKinds, helper: true) { s in [d(s).map { lastDigits[2][$0] }.joined(separator: " ")] },
    Trick("two digits as a chemical element", "B", digitKinds, helper: true) { s in ["metals " + pairs(s).map { elements[Int($0)!] }.joined(separator: " ")] },
]
func threeWords(_ s: String) -> [String] { let a = az(s).map { firsts[$0] }; return stride(from: 0, to: a.count, by: 3).map { a[$0..<min($0 + 3, a.count)].joined(separator: " ") } }
let lastDigits = [["ゼロ","いち","に","さん","よん","ご","ろく","なな","はち","きゅう"], ["ศูนย์","หนึ่ง","สอง","สาม","สี่","ห้า","หก","เจ็ด","แปด","เก้า"], ["영","하나","둘","셋","넷","다섯","여섯","일곱","여덟","아홉"]]
let elements = "zero hydrogen helium lithium beryllium boron carbon nitrogen oxygen fluorine neon sodium magnesium aluminium silicon phosphorus sulfur chlorine argon potassium calcium scandium titanium vanadium chromium manganese iron cobalt nickel copper zinc gallium germanium arsenic selenium bromine krypton rubidium strontium yttrium zirconium niobium molybdenum technetium ruthenium rhodium palladium silver cadmium indium tin antimony tellurium iodine xenon caesium barium lanthanum cerium praseodymium neodymium promethium samarium europium gadolinium terbium dysprosium holmium erbium thulium ytterbium lutetium hafnium tantalum tungsten rhenium osmium iridium platinum gold mercury thallium lead bismuth polonium astatine radon francium radium actinium thorium protactinium uranium neptunium plutonium americium curium berkelium californium einsteinium".split(separator: " ").map(String.init)


let threeDigits = stride(from: 0, to: 1000, by: 6).map { a in "room " + (a..<min(a + 6, 1000)).map { String(format: "%03d", $0) }.joined(separator: " ") }.joined(separator: " ")
let laterPage = "Rooms: " + threeDigits + " " + (0...99).map { "room \($0)" }.joined(separator: ", ") + " " + (0..<26).flatMap { a in (0..<26).map { "\(a + 1) \($0 + 1)" } }.joined(separator: " ") + " chapter " + (1...99).map(roman).joined(separator: " chapter ")
    + " " + (otherDigits + lastDigits + [elements]).map { $0.joined(separator: " ") }.joined(separator: " ") + " " + spoken.joined(separator: " ")
