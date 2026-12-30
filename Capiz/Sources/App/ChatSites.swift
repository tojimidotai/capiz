import Foundation

/// Sites that are known well enough to be asked first. A search service ranks by how well the words fit, so a page that somebody made last month for just
/// these words can stand above a newspaper. Here the known ones come first, and the model is told which ones are not known.
///
/// Known does not mean right, and not known does not mean bad: a small project has its own page and nothing else. So nothing is thrown out, and a list always
/// keeps places for the others. The list is the same for everybody. It says nothing about the owner, and the search service may see it.
enum ChatSites {
    /// One line for each field, without "www.". What stands below a name belongs to it: "support.apple.com". No site here gives everybody a name of their own
    /// below it (substack.com, github.io, blogspot.com): there it would say nothing. The service takes 300 at most.
    static let known: [String] = """
    9to5mac.com macrumors.com appleinsider.com macworld.com macstories.net sixcolors.com tidbits.com theverge.com arstechnica.com wired.com engadget.com techcrunch.com
    cnet.com zdnet.com pcmag.com pcworld.com tomsguide.com tomshardware.com techradar.com notebookcheck.net gsmarena.com androidauthority.com 9to5google.com
    androidpolice.com howtogeek.com lifehacker.com xda-developers.com makeuseof.com digitaltrends.com theregister.com bleepingcomputer.com krebsonsecurity.com
    hackernoon.com technologyreview.com ieee.org dpreview.com
    apple.com microsoft.com support.google.com developers.google.com blog.google play.google.com alternativeto.net producthunt.com g2.com capterra.com
    github.com gitlab.com stackoverflow.com stackexchange.com superuser.com askubuntu.com serverfault.com news.ycombinator.com lobste.rs mozilla.org npmjs.com
    pypi.org python.org swift.org rust-lang.org brew.sh infoq.com huggingface.co openai.com anthropic.com arxiv.org simonwillison.net
    reddit.com x.com quora.com
    amazon.com bestbuy.com walmart.com target.com costco.com homedepot.com lowes.com ebay.com etsy.com ikea.com newegg.com bhphotovideo.com camelcamelcamel.com
    consumerreports.org reviewed.com rtings.com which.co.uk goodhousekeeping.com outdoorgearlab.com runnersworld.com trustpilot.com bbb.org
    reuters.com apnews.com bbc.com bbc.co.uk npr.org pbs.org nytimes.com washingtonpost.com wsj.com bloomberg.com ft.com economist.com theguardian.com cnn.com
    nbcnews.com cbsnews.com abcnews.go.com usatoday.com latimes.com axios.com politico.com theatlantic.com newyorker.com time.com aljazeera.com dw.com
    france24.com cbc.ca abc.net.au scmp.com straitstimes.com japantimes.co.jp thehindu.com inquirer.net rappler.com
    cnbc.com marketwatch.com businessinsider.com forbes.com fortune.com hbr.org investopedia.com nerdwallet.com bankrate.com morningstar.com kiplinger.com
    finance.yahoo.com coindesk.com imf.org worldbank.org oecd.org
    nih.gov cdc.gov fda.gov medlineplus.gov who.int mayoclinic.org clevelandclinic.org hopkinsmedicine.org health.harvard.edu nhs.uk webmd.com healthline.com
    drugs.com examine.com cochrane.org bmj.com thelancet.com nejm.org jamanetwork.com heart.org cancer.org diabetes.org
    usa.gov irs.gov sec.gov ftc.gov consumerfinance.gov ssa.gov uscis.gov state.gov congress.gov federalreserve.gov bls.gov census.gov epa.gov energy.gov
    cpsc.gov gov.uk europa.eu canada.ca un.org law.cornell.edu justia.com nolo.com findlaw.com
    wikipedia.org britannica.com nature.com science.org sciencedirect.com scientificamerican.com newscientist.com nationalgeographic.com smithsonianmag.com
    nasa.gov noaa.gov weather.gov usgs.gov ourworldindata.org pewresearch.org gallup.com statista.com snopes.com factcheck.org politifact.com
    tripadvisor.com lonelyplanet.com booking.com airbnb.com expedia.com kayak.com skyscanner.com ricksteves.com cntraveler.com travelandleisure.com
    thepointsguy.com seat61.com
    seriouseats.com allrecipes.com bonappetit.com epicurious.com foodnetwork.com kingarthurbaking.com thekitchn.com eater.com yelp.com opentable.com usda.gov
    caranddriver.com motortrend.com edmunds.com kbb.com iihs.org nhtsa.gov fueleconomy.gov
    zillow.com redfin.com realtor.com apartments.com thisoldhouse.com familyhandyman.com bobvila.com thespruce.com
    ign.com gamespot.com pcgamer.com polygon.com eurogamer.net kotaku.com rockpapershotgun.com metacritic.com steampowered.com rottentomatoes.com imdb.com
    variety.com rollingstone.com pitchfork.com goodreads.com espn.com
    khanacademy.org coursera.org
    """.split(whereSeparator: \.isWhitespace).map(String.init)

    private static let names = Set(known)
    /// Nobody can simply buy a name that ends like this: schools and authorities.
    private static let official = [".gov", ".edu", ".mil", ".gov.uk", ".ac.uk", ".gov.au", ".edu.au", ".gc.ca", ".gov.ph", ".edu.ph"]
    /// Shops with a name of their own in each country. The whole ending counts: "amazon.shop.example" is somebody else.
    private static let shops = "^(amazon|ebay|ikea)\\.(de|fr|it|es|nl|se|pl|ca|in|sg|ph|ae|sa|co\\.uk|co\\.jp|com\\.au|com\\.mx|com\\.br)$"

    /// `site` as `ChatText.site` writes it. Only whole parts count: "not-reddit.com" and "reddit.com.example" are other sites.
    static func isKnown(_ site: String) -> Bool {
        guard !site.isEmpty, !site.hasSuffix(".") else { return false }
        if official.contains(where: site.hasSuffix) { return true }
        var parts = site.split(separator: ".", omittingEmptySubsequences: false)
        while parts.count > 1 {
            let name = parts.joined(separator: ".")
            if names.contains(name) || name.range(of: shops, options: .regularExpression) != nil { return true }
            parts.removeFirst()
        }
        return false
    }

    /// What the model is told if a search was meant for one site and none of its pages came back: else it writes "people on Reddit say" about somebody else's words.
    static func missing(_ site: ChatSite?, in found: [ChatSource]) -> String {
        guard let name = site?.rawValue, !found.contains(where: { $0.site == name || $0.site.hasSuffix("." + name) }) else { return "" }
        return "\nNone of these pages is from \(name). Do not write what people there say. Look for owners and users in other forums and reviews, and tell the person that you could not read \(name)."
    }

    /// So many places are kept for sites that are not known: the page of the maker, a small project.
    static let others = 3

    /// The known ones first, each group in the order of the service, at most `most` together.
    static func ordered(_ found: [ChatFound], most: Int) -> [ChatFound] {
        let good = found.filter { isKnown(ChatText.site($0.url)) }, rest = found.filter { !isKnown(ChatText.site($0.url)) }
        let kept = min(rest.count, max(min(others, most), most - good.count))
        return Array(good.prefix(most - kept) + rest.prefix(kept))
    }
}
