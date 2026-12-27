import Foundation

private let lease = """
STUDIO LEASE
1. Rent
The rent is $2,450 a month. It is due on the first day of each month and is paid by bank
transfer to the account of the Landlord.
4. Security deposit
Before moving in, the Tenant pays a security deposit of $7,350.
The Landlord returns the deposit within 14 days after the Tenant has moved out. Costs for
damage beyond normal wear are taken off, with a written list.
5. Pets
Dogs and cats are allowed only with written permission of the Landlord. The Tenant pays an extra 45 dollars a month for each dog.
6. Repairs
The Tenant reports leaks at once. Small repairs up to $120 are paid by the Tenant, larger repairs are paid by the Landlord.
"""
private let bill = """
Offer for the painting work
Part Hours Price
Kitchen 12 $1,440
Bathroom 8 $960
Hallway 3 $375
Total 23 $2,775
Valid until 31 March 2027
"""
private let twins = """
The heating is checked every autumn by the company North. The heating is checked every spring by the company South.
The bill for the check in autumn is 210 dollars. The bill for the check in spring is 240 dollars.
"""
private let german = "Der Mietzins beträgt 1.250,00 € im Monat. Die Kündi-\ngungsfrist beträgt drei Monate zum Ende eines Quartals. Haustiere sind nur mit schriftlicher Erlaubnis gestattet, z. B. Hunde und Katzen."
private let japanese = "契約期間は二年です。敷金は家賃の三か月分とします。退去の際は一か月前に通知してください。"

/// near, text, what must stand in the passage (nil: none), what must not.
private let cases: [(near: String, text: String, has: String?, hasNot: String?)] = [
    // Numbers
    ("The deposit is $7,350, three months' rent", lease, "$7,350", "14 days"),
    ("The rent is $2,450 a month", lease, "$2,450", "$7,350"),
    ("You pay 2450 dollars every month", lease, "$2,450", "$120"),
    ("Die Kaution beträgt 7.350,00 $.", lease, "$7,350", nil),
    ("Repairs up to 120 dollars are yours to pay", lease, "$120", "Pets"),
    ("You get it back within 14 days", lease, "within 14 days", "$2,450"),
    ("Each dog costs 45 dollars more a month.", lease, "extra 45 dollars", "$2,450"),
    ("The rent is 9,999 dollars", "On 9 May 999 people came to the concert in the park.", nil, nil),
    ("It costs 24.50", "The ticket costs 24,50 at the door. In 2450 nobody will know.", "24,50", "nobody"),
    // Words only
    ("Pets need written permission from the landlord", lease, "written permission", "14 days"),
    ("The tenant has to report leaks right away", lease, "reports leaks", "Dogs"),
    ("Damage beyond normal wear is taken off the deposit", lease, "beyond normal wear", nil),
    ("The rent is paid by bank transfer", lease, "bank\ntransfer", "Repairs"),
    ("DOGS AND CATS ARE ALLOWED WITH PERMISSION", lease, "Dogs and cats", nil),
    // Rows of a table
    ("The kitchen takes 12 hours and costs $1,440", bill, "Kitchen 12 $1,440", "Bathroom"),
    ("The bathroom is $960", bill, "Bathroom 8 $960", "Kitchen"),
    ("In total you pay $2,775 for 23 hours", bill, "Total 23 $2,775", "Hallway"),
    ("The offer is valid until 31 March 2027", bill, "31 March 2027", "Total"),
    // Two sentences that are nearly the same
    ("The heating is checked in spring by South", twins, "every spring", "every autumn"),
    ("The heating is checked in autumn by North", twins, "every autumn", "every spring"),
    ("The check in autumn costs 210 dollars", twins, "210", "240"),
    ("The check in spring costs 240 dollars", twins, "240", "210"),
    // Other languages, divided words, other forms of a letter
    ("Die Kündigungsfrist beträgt drei Monate", german, "Kündi-\ngungsfrist", "Mietzins"),
    ("The rent is €1,250 a month", german, "1.250,00", "Haustiere"),
    ("Hunde und Katzen brauchen eine schriftliche Erlaubnis".decomposedStringWithCanonicalMapping, german, "Haustiere", "Mietzins"),
    ("敷金は家賃の三か月分です", japanese, "敷金は家賃の三か月分とします。", "退去"),
    ("The office has five floors".uppercased(), "The of\u{FB01}ce has \u{FB01}ve \u{FB02}oors. The garden has three gates.", "\u{FB01}ve", "garden"),
    // From two sentences
    ("The deposit of $7,350 is returned within 14 days", lease, "$7,350.\nThe Landlord returns the deposit within 14 days", "Pets"),
    // Marks and signs of the model do not count
    ("The deposit is **$7,350** [d1 p3]", "Section 3 has 1 page. The deposit is $7,350.", "$7,350", "Section"),
    // Nothing fits
    ("The moon is made of green cheese and shines at night", lease, nil, nil),
    ("The tenant likes music", lease, nil, nil),
    ("It takes 3 weeks", lease, nil, nil),
    ("The landlord must install a lift, new windows, solar panels and a garage before the winter", lease, nil, nil),
    ("[d1 p3]", lease, nil, nil),
    ("", lease, nil, nil),
    ("The rent is $2,450 a month", "", nil, nil),
    ("😀 👩‍👩‍👧 …", lease, nil, nil),
]

func passages() {
    for (at, one) in cases.enumerated() {
        let place = ChatPassage.find(one.near, in: one.text), units = one.text as NSString
        guard let place else { check(one.has == nil, "passage \(at + 1): nothing found for \(one.near)"); continue }
        guard place.lowerBound >= 0, place.upperBound <= units.length, !place.isEmpty else { check(false, "passage \(at + 1): place \(place)"); continue }
        let found = units.substring(with: NSRange(location: place.lowerBound, length: place.count))
        check(one.has.map(found.contains) ?? false, "passage \(at + 1): \(one.near) -> \(found)")
        check(one.hasNot.map { !found.contains($0) } ?? true, "passage \(at + 1): too much: \(found)")
    }
    check(cases.count >= 25, "cases")
    // The example of the contract.
    let command: [String: Any] = Contract.read("commands.json", as: [String: [String: Any]].self)["chat.file.page"] ?? [:], example = (command["examples"] as? [[String: Any]])?.first
    let want: ChatPageText? = try? decode(Contract.expand(example?["answer"] ?? [:]))
    same(ChatPassage.find("The deposit is $7,350, three months' rent", in: want?.text ?? ""), want?.passage?.range, "the example of the contract")
    // Any text, any size, and no letter is cut in half.
    for text in [String(repeating: "a", count: 200_000), String(repeating: "deposit 7,350 ", count: 14_000), String(repeating: "😀", count: 50_000), String(repeating: "\n", count: 100_000), "😀 deposit of 7,350 😀"] {
        let start = ProcessInfo.processInfo.systemUptime, place = ChatPassage.find("The deposit is $7,350 😀", in: text)
        if let place { check(!ChatField.hasHalf((text as NSString).substring(with: NSRange(location: place.lowerBound, length: place.count))), "half a letter") }
        check(place?.count ?? 0 <= 3 * 1_000, "a passage of \(place?.count ?? 0) letters")
        check(ProcessInfo.processInfo.systemUptime - start < 3, "passage: \(ProcessInfo.processInfo.systemUptime - start) s")
    }
}
