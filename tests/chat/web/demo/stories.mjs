// The words of the demo: a made-up lease, made-up web pages, and what the model says about them. No real person, place or company.

/** The pages of "Studio lease 2027.pdf". What the answers name stands on these pages; the rest is there to scroll through. */
const LEASE = {
  1: 'Lease agreement\nStudio apartment 4B, 118 Example Street, New York\n\nThis lease is made between the Landlord, Example Homes LLC, and the Tenant named on the last page. It has 24 pages and three attachments.',
  2: '1. The apartment\nThe Landlord rents to the Tenant the studio apartment 4B on the fourth floor, with one room, a kitchen corner and a bathroom, about 410 square feet.\n\nThe apartment is rented for living only. A desk for work from home is allowed as long as no customers come to it.\n\n2. The time\nThe lease begins on March 1, 2027 and ends on February 29, 2028. It does not go on by itself.',
  3: '3. Rent\nThe rent is $2,450 a month. It is due on the first day of each month and is paid by bank transfer.\n\nWater is included in the rent. Electricity and internet are paid by the Tenant, who makes the contracts for them.\n\nThe Landlord may not raise the rent during the time of this lease.',
  4: '3.4 Late payment\nIf the rent arrives more than five days late, the Tenant pays a late fee of $50 for that month.\n\nIf a bank returns a payment, the Tenant pays what the bank charges the Landlord, up to $20.',
  5: '4. Security deposit\nBefore moving in, the Tenant pays a security deposit of $7,350, which is three months\' rent.\n\nThe Landlord keeps it in a separate bank account and tells the Tenant the name of the bank in writing.\n\nThe deposit is returned within 14 days after the Tenant has left, less the cost of damage that goes beyond normal wear.',
  8: '7. Repairs\nThe Landlord repairs what belongs to the apartment: walls, pipes, windows, the stove and the refrigerator.\n\nThe Tenant reports damage as soon as possible, and pays for damage that the Tenant or a guest has caused.',
  11: '10. Guests\nGuests may stay up to 14 nights in a row. For a longer stay the Tenant asks the Landlord in writing.\n\nThe apartment may not be offered to paying guests, not for a single night either.',
  12: '11. Pets\nOne cat or one dog of up to 25 pounds is allowed. The Tenant pays for damage that it causes. Other animals need a written yes of the Landlord.',
  14: '13. Visits by the Landlord\nThe Landlord may enter the apartment to repair or to show it, between 9 am and 6 pm on workdays, and announces this at least 24 hours before.\n\nIn an emergency, such as water damage or fire, no notice is needed.',
  17: '16. Notice\nThe Tenant may end this lease early with a notice of 60 days, in writing, to the end of a month.\n\nThe Landlord may end this lease early only for the reasons in section 18.',
  18: '16.3 Fee for leaving early\nA Tenant who ends the lease before its last day pays a fee of $4,900, which is two months\' rent. The fee is due together with the last rent.\n\nNo fee is due if a new tenant moves in on the first day after the Tenant has left.',
  24: '23. Signatures\nChanges to this lease count only in writing.\n\nPlace and date: ______________________\n\nLandlord: ______________________\n\nTenant: ______________________',
};
const TITLES = ['Furniture', 'Keys', 'Trash and recycling', 'Laundry room', 'Noise', 'Bicycles', 'Insurance', 'Smoke alarms', 'Windows and heating pipes', 'Mail', 'Balcony', 'Attachments'];
export const leasePages = Array.from({ length: 24 }, (_, i) => LEASE[i + 1]
  ?? `${i}. ${TITLES[i % TITLES.length]}\nThe Tenant treats this part of the building with care and tells the Landlord when something is broken.\n\nThe house rules in attachment B explain the details. If they differ from this lease, the lease counts.`);

export const handbookPages = Array.from({ length: 240 }, (_, i) => `Chapter ${Math.floor(i / 12) + 1}, page ${i + 1}\nThis part of the handbook describes step ${i % 12 + 1} of the work. It names who does it, by when, and where the result is kept.\n\nWhoever finds a mistake in these pages writes it in the list at the end of the chapter.`);
export const notes = 'Questions before I sign\n- Is heating in the rent?\n- Who pays if the washing machine in the basement breaks?\n- Can my sister stay for three weeks in June?\n\nI can move in from the last week of February.';
export const letter = 'Dear Ms. Example,\n\nthank you for the lease. Before I sign it I have two questions about the deposit and about heating.\n\nKind regards';

export const costTable = `Here is what you pay, and when:

| What | How much | When |
|---|---:|---|
| Rent | $2,450 | on the first of each month [d1 p3] |
| Security deposit | $7,350 | before you move in [d1 p5] |
| Late fee | $50 | if the rent is more than five days late [d1 p4] |
| Fee for leaving early | $4,900 | with the last rent [d1 p18] |

Before the first day you need **$9,800**: the deposit and the first rent.

Electricity and internet come on top, water is included [d1 p3]. Heating is not in the document, so ask the landlord about it before you sign.`;

export const leaveAnswer = `Yes, but it costs money.

1. You give notice **60 days** ahead, in writing, to the end of a month [d1 p17].
2. You pay a fee of $4,900, which is two months' rent [d1 p18].
3. There is one way around the fee: a new tenant who moves in right after you [d1 p18].

If you leave at the end of August, the notice has to be there by July 2.`;

const code = `This script adds up what the apartment costs in a year. Change the numbers at the top.

\`\`\`python
# All amounts in dollars
rent = 2450
electricity = 65
internet = 45
deposit = 7350

def year(months=12):
    """What you pay in that many months, without the deposit."""
    return months * (rent + electricity + internet)

for months in (6, 12):
    total = year(months)
    print(f"{months} months: \${total:,} and \${deposit:,} deposit")
\`\`\`

Run it with \`python3 costs.py\`. For twelve months it prints:

\`\`\`text
12 months: $30,720 and $7,350 deposit
\`\`\`

The deposit is shown on its own, because you get it back.`;

const list = `Look at these points before you sign:

- **The deposit.** Three months' rent is a lot [d1 p5]. Ask why it is that high.
- **Heating.** The lease says nothing about it.
- **Guests.** Up to 14 nights in a row are fine [d1 p11]. Your sister's three weeks in June need a written yes.
- **Visits.** The landlord announces them 24 hours before [d1 p14].

What can wait:

1. The laundry room
2. The bicycle room
   - it is small
   - it needs a key of its own
3. The balcony plan in the attachments`;

const long = `${[
  ['What the lease is', 'It is a lease for one year, from March 1, 2027 to February 29, 2028. It ends by itself, so nobody has to give notice for the last day.'],
  ['What you pay', 'The rent is $2,450 a month and can\'t go up during the year [d1 p3]. Water is included. Electricity and internet are yours to pay, and heating is not in the document at all.'],
  ['The deposit', 'You pay $7,350 before you move in [d1 p5]. The landlord has to keep it in an account of its own, and returns it within 14 days after you have left. Normal wear is not a reason to keep some of it.'],
  ['Living there', 'Guests can stay up to 14 nights in a row [d1 p11]. One cat or one small dog is allowed [d1 p12]. You may work at home as long as no customers come [d1 p2].'],
  ['Repairs', 'The landlord repairs walls, pipes, windows, the stove and the refrigerator [d1 p8]. You pay only for what you or a guest have broken. Report damage early, because waiting can make it your problem.'],
  ['Visits', 'The landlord may come between 9 am and 6 pm on workdays and has to say so 24 hours before [d1 p14]. Only an emergency is different.'],
  ['Leaving early', 'You can leave with 60 days\' notice [d1 p17], and it costs $4,900 [d1 p18]. The fee falls away if a new tenant moves in right after you.'],
].map(([title, body]) => `## ${title}\n\n${body}`).join('\n\n')}

> Changes to this lease count only in writing.

That sentence stands on the last page [d1 p24]. If the landlord promises you something about heating, ask for a line in the lease.`;

export const thinking = 'The person asks about the costs in the lease. I should look at the pages about rent, deposit and fees.\n\nPage 3 has the rent, page 4 the late fee, page 5 the deposit. Page 18 has the fee for leaving early. Heating is not named anywhere, so I should say that.\n\nA table fits best. I name the page behind every amount.\n\n';

export const REPLIES = {
  table: costTable,
  code,
  list,
  long,
  short: 'You pay $2,450 a month and $7,350 once as a deposit.',
  simple: 'Each month you pay $2,450. Before you move in you also give the landlord $7,350. You get that back when you leave and nothing is broken.',
  thinking,
  file: costTable,
  plain: `A lease for one year is a promise from both sides: you may stay, and you pay until the last day.

Three things decide what it really costs you:

- the rent and what is included in it
- the deposit, which you get back
- what it costs to leave early

Add the lease with the paper clip, and I can name the pages.`,
};

/** What "Add a file" brings, one after the other. */
export const NEW_FILES = [
  { name: 'Studio lease 2027.pdf', kind: 'pdf', size: 412300, pages: 24 },
  { name: 'Questions.txt', kind: 'text', size: 214, pages: 0 },
  { name: 'Kitchen.jpg', kind: 'picture', size: 1840000, pages: 0 },
  { name: 'Letter to the landlord.docx', kind: 'document', size: 18200, pages: 0 },
];

const source = (url, title, snippet, read = false) => ({ url, site: new URL(url).host.replace(/^www\./, ''), title, snippet, read, by: 'search' });
export const SEARCH = {
  words: 'New York security deposit limit apartment',
  sources: [
    source('https://www.housing.example/tenants/security-deposits', 'Security deposits: what a landlord may ask for', 'A landlord may ask for one month\'s rent at most.'),
    source('https://rent-guide.example/new-york/deposit', 'Getting your deposit back', 'The landlord has 14 days to return the deposit or to send a list of what was damaged.'),
    source('https://www.city-law.example/2019/tenant-protection', 'The tenant protection act in plain words', 'Since 2019 the limit counts for almost every rented apartment.'),
  ],
  text: `The deposit in your lease looks too high. In New York a landlord may ask for **one month's rent** at most [w1]. Your lease asks for three.

- The limit counts for almost every rented apartment since 2019 [w3].
- After you leave, the landlord has 14 days to return the deposit or to send a list of the damage [w2].

I read the first page. The other two are from the list of results. This is no legal advice: a tenant association can look at your lease.`,
};
// Two made-up programs are compared: eight searches with five results each, and fifteen of the pages are opened. `first`: the number of the first source.
const ASKED = ['Acorn Notes', 'Birch Notes', 'Acorn Notes vs Birch Notes', 'Acorn Notes forum', 'Birch Notes forum problems', 'Acorn Notes price', 'Birch Notes price', 'Birch Notes review 2026'];
const PLACES = [['makers.example', 'what the makers say'], ['forum.example', 'a long thread'], ['reviews.example', 'tried for a month'], ['shop.example', 'all plans'], ['blog.example', 'why I changed']];
const SHUT = { 6: 'page_refused', 21: 'page_slow', 31: 'page_empty' };
const isOpened = (i) => i % 5 < 2 && i !== 36;
export const RESEARCH = {
  ask: 'Compare Acorn Notes vs Birch Notes',
  sources: (first = 1) => ASKED.flatMap((words, i) => PLACES.map(([site, what], k) => ({
    ...source(`https://${site}/${words.toLowerCase().replaceAll(' ', '-')}`, `${words}: ${what}`, `${words}, ${what}.`, isOpened(i * 5 + k) && !SHUT[i * 5 + k]), n: first + i * 5 + k, ...(k ? { day: `2026-${String(i + k).padStart(2, '0')}-03` } : {}),
  }))),
  steps: (first = 1) => ASKED.flatMap((words, i) => [
    { id: `s-r${i}`, kind: 'search', words, state: 'done', found: PLACES.map((_, k) => first + i * 5 + k) },
    ...PLACES.map((_, k) => i * 5 + k).filter(isOpened).map((at) => ({ id: `s-p${at}`, kind: 'page', n: first + at, ...(SHUT[at] ? { state: 'failed', error: SHUT[at] } : { state: 'done' }) })),
  ]),
  text: (first = 1) => `**Acorn Notes is the better choice for one person, Birch Notes for a group.** Acorn Notes works without a network and costs nothing [w${first}]. Birch Notes shares every page at once [w${first + 5}], and people in its forum like that most [w${first + 11}].\n\nWhat is disputed: how fast Birch Notes is with many pages. I could not read three of the pages.`,
};
export const WEB_PAGES = {
  'https://www.housing.example/tenants/security-deposits': 'Security deposits\n\nWhat a landlord may ask for\nA landlord may ask for one month\'s rent at most. This counts for a deposit, for a payment in advance and for both together.\n\nWhere the money is kept\nThe landlord may not mix the deposit with other money. In a house with six or more apartments it has to earn interest.\n\nGetting it back\nThe landlord returns the deposit within 14 days after the tenant has left. If something is kept, the landlord sends a list of the damage and of what it costs.\n\nWhat you can do\nWrite to the landlord first and name the law. If that does not help, the housing office takes complaints free of charge.',
};
