import Foundation

/// Words that say nothing about anybody. `ChatWall` lets them go out in a search although a file or a stranger's page is in the chat.
/// Left out on purpose: names of people, illnesses, medicines, pregnancy, sexuality, debts, crime, courts, religion, politics, and the words of the telephone
/// alphabet but for hotel, golf, India and November. When in doubt a word does not belong here: it still goes out when it stands in the question.
/// Written for Capiz, not copied from a list. English and some Filipino, sorted, small letters without accents, no digits. Plurals and the like are not in it,
/// because `has` finds them by their ending.
enum ChatCommonWords {
    /// `word`: small letters without accents, as `ChatFolded` makes them. Also with a plain English ending ("prices", "cheaper"). A name has to stand in the
    /// list itself, so that no ending turns one into a word: "Harper" is not "harp".
    static func has(_ word: [UInt8]) -> Bool {
        let text = String(decoding: word, as: UTF8.self)
        if list.contains(text) { return true }
        return !doubles.contains(text) && !never.contains(text) && stems(word).contains { list.contains(String(decoding: $0, as: UTF8.self)) }
    }

    /// A common word that is a name as well: of people ("baker", "grace", "hill"), or of streets ("acacia lane"). Also names that only look like a word with an
    /// ending ("harper").
    static func isDouble(_ word: [UInt8]) -> Bool { doubles.contains(String(decoding: word, as: UTF8.self)) }

    /// The word without its ending: "prices", "boxes", "cities", "stopped", "making", "larger", "easily". Never fewer than 3 letters.
    private static func stems(_ word: [UInt8]) -> [ArraySlice<UInt8>] {
        var out: [ArraySlice<UInt8>] = []
        for end in ["s", "es", "ed", "ing", "er", "est", "ly"] where word.count > end.utf8.count + 1 && word.suffix(end.utf8.count).elementsEqual(end.utf8) {
            let stem = word.dropLast(end.utf8.count), last = stem.last
            // "prices" is "price" and "s". Without this rule "Mapes" would be "map".
            if end != "es" || "sxzo".utf8.contains(last!) || stem.suffix(2).elementsEqual("ch".utf8) || stem.suffix(2).elementsEqual("sh".utf8) { out.append(stem) }
            if ["es", "ed", "er", "est", "ly"].contains(end), last == UInt8(ascii: "i") { out.append(stem.dropLast() + "y".utf8) }
            guard ["ed", "ing", "er", "est"].contains(end) else { continue }
            out.append(stem + "e".utf8)
            if stem.count > 3, last == stem.dropLast().last { out.append(stem.dropLast()) }
        }
        return out.filter { $0.count > 2 }
    }

    private static func split(_ text: String) -> Set<String> { Set(text.utf8.split { $0 == 32 || $0 == 10 }.map { String(Substring($0)) }) }

    /// These would come back with an ending: "liver" is not "live", "fired" is not "fire".
    private static let never = split("""
        borrower dating defaulted defaulting disabled dismissed dying easter expecting fasting fired hearing hives hooker inhaler lender liver lobbying looter
        looting lover marines missing molest mugged mugger mugging offender owing paralyzed patients piles priest raped refugees restraining sentenced
        separated shooter shooting sneezing stalker stalking stripper summons swelling swinger worms
        """)

    private static let list = split("""
        a aalis aardvark abandon abidjan ability able abo aboard about above abril abroad abs absence absent absolute absorb abstract abstraction abt abundant
        ac acacia academic academy accelerate acceleration accelerator accent accept acceptable acceptance access accessibility accessible accessory accident
        accidental accommodate accommodation accompany accomplish accomplishment according accordion account accountable accountancy accountant accounting
        accredited accuracy accurate acetate achieve achievement achiote acid acidic acknowledge acorn acoustic acquire acquisition acre acronym across
        acrylic act action activate activation active activity actor actress actual adapt adaptation adapter adaptive adblock add addition additional additive
        addon address adequate adhesive adidas adjacent adjective adjust adjustable adjustment admin administration administrative administrator admire
        admission admit adobe adobo adobong adorable adres adult advance advancement advantage adventure adverb advertise advertisement advertising advice advise
        adviser advisor advisory aerial aerobic aerodynamic aesthetic affect affiliate afford affordable afghan afghanistan afraid africa african afritada
        after aftermarket afternoon aftershock afterwards agad again against age agency agenda agent agentic aggregate aggressive agham agile ago agosto agree
        agreement agricultural agriculture ahas ahead ahmedabad aileron aim ain aioli air airbag airbnb airbrake aircon aircraft airdrop aires airfare airflow
        airline airplane airplay airpods airport airstrip airtag airtight aisle ajax aka akin aking aklat ako akyat alabama alabaster alahas alala alam
        alambre alarm alaska albania albanian albatross album aldi alert alexa alexandria algae algebra algeria algerian algorithm algorithmic alias alibaba
        aliexpress align alignment alike alimango alimasag alin aling alinman alis alisin alive alkaline all alley alligator allocate allocation allocator
        allow allowance alloy almond almost almusal aloe alone along alongside alpaca alphabet alphabetical alpine alps already also alter alteration
        alternate alternative alternator although altitude alto aluminium aluminum always am ama amaretto amaryllis amateur amaze amazing amazon amber
        ambition ambitious amd amend amendment amenity america american amethyst amin aming ammonia amo among amongst amount amp ampalaya ampere ample
        amplifier amplify amplitude amsterdam amuse amusement an anaconda anak analog analogue analogy analyse analysis analyst analytic analytical analyze
        anatomy anchor anchovy ancient and andes andito andorra android andun andyan anecdote anemone ang angeles angelfish angle angola angry angular ani
        anim animal animate animation animator anime animnapu anise ankara anker ankle anklet anniversary annotate annotation announce announcement annoy
        annoyance annual annuity ano anong anonymous anorak another ansible answer ant antagonist antarctic antarctica antas anteater antelope antenna anthem
        anti antialias anticipate antifreeze antigua antilock antimatter antiperspirant antique antivirus antler antok antonym anuman any anybody anyhow
        anymore anyo anyone anything anytime anyway anywhere apache aparador apart apartment apat apatnapu ape aphid api aplikasyon apo apologize apology app
        apparel apparent appear appearance appendix appetite appetizer applaud apple applesauce applet appliance applicable applicant application appoint
        appointment appraisal appraiser appreciate appreciation apprentice apprenticeship approach appropriate approval approve approximate apr apricot april
        apron aptitude aqua aquamarine aquarium aquatic arab arabian arabic aral aralin araling araw aray arbor arboretum arborio arborist arc arcade arch
        archaeologist archaeology archery archipelago architect architectural architecture archive arctic arduino are area aren arena arent argentina
        argentine argentinian argon args argue argument arise arithmetic arizona arkansas arm armadillo armani armchair armenia armenian armoire armor armpit
        aroma aromatic around arpeggio arrabbiata arrange arrangement arranger array arrival arrive arrow arroz art artichoke article articulate artificial
        artisan artist artistic artwork arugula as asap asawa ascend ascii asean ash ashtray asia asiago asian asics aside asin ask asleep aso asparagus
        aspect asphalt aspiration aspire assemble assembly assess assessment asset assign assignment assist assistance assistant associate association assume
        assumption assurance assure aster asteroid astonish astronaut astronomer astronomy astrophysics asukal asul asus async asynchronous at ate athens
        athlete athletic atin ating atis atlanta atlantic atlas atm atmosphere atmospheric atoll atom atomic ats attach attachment attain attempt attend
        attendance attendant attention attic attitude attract attraction attractive attribute auckland auction audacity audi audible audience audio audiobook
        audit auditing audition auditor auditorium aug auger august aunt australia australian austria austrian authentic authentication authenticator author
        authorised authority authorization authorize auto autobiography autocomplete autofill autofocus automate automatic automatically automation automobile
        automotive autonomous autopay autoplay autosave autoscroll autumn auxiliary availability available avalanche avantgarde avatar avenue average avocado
        avoid await awake award aware awareness away awd awesome awful awhile awit awkward awl aws axe axiom axis axle ay ayan ayaw ayos ayun ayusin azalea
        azerbaijan azerbaijani azure ba baba bababa babae babalik baboon baboy baby babysitter bachelor back backbone backdrop backend backfill backgammon
        background backhand backhoe backing backlight backlink backlog backorder backpack backpacker backpacking backseat backspace backsplash backstage
        backstory backstroke backup backward backyard bacon bad badge badger badlands badminton badyet bag bagaman bagay bagel baggage baghdad bago bagong
        bagoong bagpipe baguette bagyo baha bahagi bahaging bahala bahamas bahay bahrain baka bakal bakasyon bake bakelite baker bakery baking bakit baklava
        bakod bakuran balance balat balcony balde bali balik balikat balita balkans ball ballad ballast ballet ballgame balloon ballpoint ballroom balsamic
        baltic baluktot baluster balut balyena bamboo ban banana band bandana bandmate bandsaw bandwidth bang bangalore bangka bangko bangkok bangladesh
        bangladeshi banister banjo bank banker banking banknote banks banner banquet bansa banyo baon bar barangay barbados barbecue barbekyu barbell barber
        barcelona barcode bare barefoot bargain bargaining baritone bark barkada barko barley barn barnacle barometer barong baroque barre barrel barrier
        barya baryo basa basahan basahin base baseball baseboard baseline basement basename bash basic basically basil basin basis basket basketball basmati
        baso basque bass basset bassist bassline bassoon basura basurahan bat bata batang batch batchoy baterya bath bathe bathing bathmat bathrobe bathroom
        bathtub bato baton batter battery battle bawal bawang bawas bawasan bawat bay bayabas bayad bayan bayaran bayarin bayaw bayou baywang bazaar be beach
        bead beagle beak beaker beam bean beanbag beanie bear beard bearing beast beat beatbox beaten beautiful beauty beaver became because bechamel become
        bed bedbug bedding bedframe bedroom bedsheet bedside bedspread bedtime bee beech beef beehive been beer beet beetle beetroot before beforehand began
        begin beginner beginning begonia begun behave behavior behaviour behind beige beignet beijing being belarus belarusian belgian belgium belief believe
        believer belize bell belly belo belong belonging beloved below belt bench benchmark bend beneath beneficial beneficiary benefit bengali benin bent
        benta bentilador bentley bento benz benzene berde beret berlin beside bespoke best bestida bestseller bet beta better between bevel beverage beware
        beyond bhutan bias bib bibe bibig bibili bibimbap bibingka biceps bicycle bid bidder bidet biennial big bigas bigat bigay bigger bihira bihis bihon
        bike biker bikini biko bilang bilhin bili bilihin bilingual bill billable billboard billiard billing billion billionaire bilog bilugan bilyon bin
        binary binata bind binder binding bing binge bingo binhi binigay binili binocular bintana binti binuksan biochemistry biodegradable biodiversity
        biography biological biologist biology biomass biome bios biosphere birch bird birdhouse birmingham biro birthday birthplace biryani bisaya biscotti
        biscuit bisect bisikleta bisita bison bisque bistek bit bitcoin bite bitmap bitrate bitten bitter bituin biyahe biyenan biyernes black blackberry
        blackboard blackout blade blame blanch bland blank blanket blanks blast blaze blazer bleach blend blender blew blind blink blizzard block blockbuster
        blockchain blocker blog blogger blonde bloom bloomers blooming blossom blouse blow blower blown blowtorch blue blueberry bluebird bluegrass blueprint
        bluetooth bluff blur bluray blurry blush bmw bmx bnb boar board boardgame boarding boast boat boating bobbin bobcat body bodybuilder bodybuilding
        bodyguard bodysuit bodyweight boeing bog bogota bohr boil boiler bold bolivia bolivian bollywood bolognese bolpen bolt bond bonds bone bones bonfire
        bongo bonnet bonsai bonus book bookcase bookend booking bookkeeper bookkeeping booklet bookmark bookmarklet books bookshelf bookshelves bookshop
        bookstore boolean boom boost booster boot bootable booth bootloader boots bootstrap border bore boredom boring born boron bosch bosnia bosnian boss
        boston botanical botany bote both bother botswana bottle bottleneck bottom bought bouillon bounce bouncy bound boundary bouquet boutique bovine bow
        bowl bowling bowtie box boxer boxing boxset boxwood boy boyfriend bra brace bracelet bracket braid brain brainstorm braise brake bramble bran branch
        brand branding brandy brasilia braso brass braun brave brazil brazilian breach bread breadbox breadth break breakable breakage breakdown breaker
        breakfast breakpoint breakthrough breaststroke breath breathable breathe breed breeder breeze breezy brew brewer brewery briar brick bricklayer
        brickwork bridge bridges brie brief briefcase briefing bright brighten brighter brightness brilliant brine bring brioche brisbane brisket britain
        british brittle broad broadband broadcast broadcaster broadway broccoli brochure broil broiler broken broker brokerage bromeliad bromine bronze brooch
        brook broom broth brother brought brow brown brownie browse browser brulee brunch brunei bruschetta brush brussels brutal bsc btw bubble bubong
        bubuyog bucket buckle bud budapest buddy budget budgie buenos buffalo buffer buffet bug bugatti buhangin buhat buhatin buhok buhos build builder
        building built bukas bukid buko buksan bulaklak bulalo bulate bulb bulgaria bulgarian bulk bulkan bulky bull bulldog bulldozer bulletin bullfrog bulok
        bumaba bumalik bumblebee bumibili bumili bump bumper bumpy bun bunch bundle bundok bunga bungalow bungee bunk bunker bunny bunso bunt buo buod buong
        buoyancy burberry burden bureau bureaucracy burger burgundy burkina burlap burmese burn burner burnt burol burpee burrata burrito burst bus busan bush
        bushel business businessman businesswoman busog busy but butcher butiki buto butones butte butter butterball buttercream buttercup butterfly
        buttermilk button buttonhole buttons buwan buwang buwaya buwis buy buyer buzz by byahe bye bylaw bypass byte bytecode cab cabbage cabernet cabin
        cabinet cabinetmaker cabinetry cable cache cactus cad cadbury caddy cadence cadillac cafe cafeteria caffeine cage cagr cairo cake caladium calcium
        calculate calculation calculator calculus calendar calf calibrate calibration calico california caliper call callback caller calligraphy calliper calm
        calorie calorimeter calves cambodia cambodian came camel camellia camembert cameo camera cameroon camisole camouflage camp camper campfire campground
        camping campsite campus camshaft can canada canadian canal canape canary cancel cancellation candle candlelight candlestick candy canine canister
        cannoli cannot canoe canoeing canon canopener canopy cant canton cantonese canvas canyon cap capability capable capacitor capacity cape capers
        capillary capital capitalize cappella cappuccino capri capsule captain captcha caption captivating capture capybara car carafe caramel caravan
        carbohydrate carbon carbonara carbonate carburetor carburettor card cardamom cardboard cardigan cardio cards care career careful caregiver careless
        caretaker cargo caribbean caribou caring carnation carnival carnivore carnivorous carolina carousel carp carpenter carpentry carpet carpool carport
        carriage carrier carries carrot carry carryon cart cartier carton cartoon cartoonist cartridge cartwheel carve carving cascade case cash cashback
        cashew cashflow cashier cashmere casing casio cassava casserole cassette cast castanets casters castle casual cat catalan catalog catalogue catalysis
        catalyst catalytic catch catcher catching categorize category caterer catering caterpillar catfish cathode cattail cattle caught cauliflower caulk
        caulking causal cause causeway caution cautious cave cavern caviar cavity cayenne cdn cease cebu cebuano cedar ceiling celebrate celebration celebrity
        celery cell cellar cellist cello cellophane cellphone cellular cellulose celsius celtic cement census cent centennial center centerpiece centimeter
        centimetre centipede central centralize centre centrifugal centrifuge centripetal century ceo ceramic cereal ceremony certain certainty certificate
        certification certify cerulean ceviche cfo chad chain chainsaw chair chairlift chairman chairperson chalet chalk challah challenge challenger
        challenging chamber chameleon chamomile champagne champion championship champorado chance chandelier chanel change changeable changelog changer
        channel chaos chapter character characteristic charcoal chard chardonnay charge chargeback charger charisma charitable charity charm charming charset
        chart charter charters chartreuse chase chassis chat chatbot chatgpt chatroom chatter cheap cheatsheet check checkbook checkbox checker checkin
        checklist checkmate checkout checkpoint checksum checkup cheddar cheek cheekbone cheer cheerful cheerleader cheerleading cheese cheeseburger
        cheesecake cheetah chef chemical chemist chemistry chengdu chenille chennai cheque cherry chervil chess chessboard chest chestnut chevrolet chevy chew
        chewy chi chia chicago chick chicken chickpea chief chiffon chihuahua child childcare childhood childish children chile chilean chili chill chilli
        chilly chimichurri chimney chimpanzee chin china chinchilla chinese chino chip chipmunk chipset chisel chive chloride chlorine chlorophyll chocolate
        choice choir chongqing choose chop chopper chopstick choral chord chore choreographer choreography chorizo chorus chose chosen chow chowder christmas
        chrome chromebook chromium chromosome chronicle chronological chrysanthemum chrysler chubby chunk chunky churro chutney ciabatta cicada cider cilantro
        cinderblock cinema cinematic cinematographer cinematography cinnamon cipher circa circle circuit circular circulate circulation circumference
        circumstance circus cisco citation cite citibank citizen citizenship citroen citrus city civic civil civilization cladding claim clam clamp clang clap
        clapboard clarification clarify clarinet clarinetist clarity clash clasp class classic classical classification classify classmate classroom claude
        clause claw clay clean cleaner cleaning cleanliness cleanse cleanser cleanup clear clearance clematis clementine clerical clerk clever cli click
        clickable client clientele cliff cliffhanger climate climatology climax climb climber climbing cling clinic clip clipboard clipper cloak clock
        clockwise clog clone close closet closing closure cloth clothes clothesline clothespin clothing cloud cloudburst cloudless cloudy clove clover clown
        clownfish club clue clumsy cluster clutch clutter cm cmake cmyk coach coaching coal coarse coast coastal coaster coastline coat coating coats cobalt
        cobbler cobol cobweb coca cockatiel cockatoo cockpit cockroach cocktail cocoa coconut cod code codebase codec codepen coder coding coefficient coffee
        coffeehouse coffeemaker cognitive coherent coil coin coincidence coke cola colander cold colder coleslaw colgate collaborate collaboration
        collaborative collage collapse collapsible collar collarbone colleague collect collectible collection collective collector college collie collision
        cologne colombia colombian colon color colorado colorful colorspace colour colourful columbia column columnist comb combination combine combo
        combustion come comeback comedian comedy comet comfort comfortable comfortably comforter comfy comic coming comma command commander commandline
        comment commentary commentator commerce commercial commission commit commitment committee commodity common communicate communication community
        commutative commute commuter comoros compact companion company comparable comparative compare comparison compartment compass compatibility compatible
        compel compelling compensate compensation compete competence competency competent competition competitive competitor compile compiler complain
        complaint complement complementary complete completion complex complexity compliance compliant complicate compliment complimentary comply component
        compose composer composite composition compost composting compound comprehend comprehension comprehensive compress compression compressor comprise
        compromise compulsory computation computational compute computer computerized computing con concatenate concave conceal concentrate concentration concept
        conceptual concern concert concerto concierge concise conclude conclusion concrete concurrency concurrent condensation condense condenser condiment
        condition conditional conditioner condo condominium condor conduct conductive conductivity conductor conduit cone confectionery conference confidence
        confident confidential confidentiality config configurable configuration configure confirm confirmation confit conflict confluence confront confuse
        confusing confusion congestion congo congolese congratulate congratulation congruent conifer conjunction connect connecticut connecting connection
        connectivity connector conquer conscious consecutive consensus consent consequence consequently conservation conserve consider considerable
        considerate consideration consignee consist consistency consistent console consolidate consomme consonant constant constellation constitute constraint
        construct construction constructive constructor consulate consult consultant consultation consumable consume consumer consumption contact contactless
        contain container contemporary content contest contestant context contextual continent continental contingency continual continue continuity
        continuous contour contract contraction contractor contractual contradict contradiction contrary contrast contribute contribution contributor control
        controller controversial convection convenience convenient convention conventional converge conversation conversational converse conversion convert
        converter convertible convex convey conveyor convince cook cookbook cooker cookery cookie cooking cooks cooktop cookware cool coolant cooler cooling
        coop cooperate cooperation cooperative coordinate coordination coordinator copay cope copenhagen copier copilot coping copper copy copyright
        copywriter coral cord cordless corduroy core corgi coriander cork corkscrew corn cornbread corner cornerstone cornice cornmeal cornstarch corollary
        coroutine corporate corporation correct correction correlate correlation correspond correspondence correspondent corresponding corridor corrosion
        corrosive corset corvette cosign cosigner cosine cosmetic cosmic cosmology cosmos cosplay cost costa costco costume cosy cottage cotton cottonwood
        couch cougar could couldn couldnt coulomb council count countable countdown counter counterclockwise counteroffer counterpart countersink countertop
        countless country countryside counts county coupe couple coupon courage courier course courteous courtesy courtyard couscous cousin covalent cove
        cover coverage cow cowboy coworker coyote cozy cpa cpu crab crack cracker cradle craft craftsman craftsmanship cramped cranberry crane crank
        crankshaft crash crate crater cravat crawl crawler crayfish crayon crazy cream creamer creamy create creation creative creativity creator creature
        credential credibility credible credit creek creep creepy crepe crescendo crescent crest crevice crew crews crib cricket crimson crisis crisp crispy
        criteria criterion critic critical criticism criticize croatia croatian crochet crockery crocodile crocs crocus croissant cron crooked crop cross
        crossfade crossfit crossing crossover crossplay crossroads crosswalk crossword crouton crow crowbar crowd crowdfund crowdfunding crown crucial crude
        cruise cruiser crumb crumble crumple crunch crunchy crush crust crustacean cry crypto cryptocurrency cryptography crystal crystalline crystallize css
        csv cto cub cuba cuban cube cubic cubicle cuckoo cucumber cuda cue cuff cufflinks cuisine culinary culottes cultivar cultivate cultivation cultural
        culture cumin cumulative cup cupboard cupcake cupholder cupola curate curator curb curd cure curiosity curious curl curling curly currant currency
        current curriculum curry cursive cursor curtain curve cushion custard custom customary customer customization customize cut cute cutlery cutlet cutoff
        cutout cutter cutting cuttlefish cv cyan cyber cyberspace cyclamen cycle cycling cyclist cyclocross cyclone cygnet cylinder cylindrical cymbal cypress
        cypriot cyprus cytoplasm czech czechia daan dachshund dad dadami daemon daffodil daga dagat dagdag dagdagan dahil dahilan dahlia dahon daigdig daikon
        daing dairy daisy dakota dala dalaga dalampasigan dalandan dalawa dalawampu dalawang dalhin dalian daliri dallas dalmatian dam damage dami damit damo
        damp dance dancefloor dancer dancing dandelion danger dangerous danggit danish danube dapat darating dare dark darken darkness darling dart dartboard
        dash dashboard dashcam dashi data database datacenter dataframe dataset datasheet datatype date dati daughter davao daw dawn day daybreak daycare
        daylight daytime dazzle db dc deactivate deadlift deadline deadlock deal dealer dealership deals dealt dear debatable debate debian debit debounce
        debris debug debugger deburr debut dec decade decaf decanter decarbonize decay december decent decibel decide deciduous decimal decipher decision
        decisive deck declaration declare decline declutter decluttering decode decoder decompose decompress decor decorate decoration decorative decorator
        decrease decrypt dedicate dedication deduce deduct deductible deduction deduplicate deed deep deepen deepseek deer default defeat defect defective
        defence defend defender defense defensive defer deficit define definite definition definitive deflate defogger defragment defrost deglaze degree
        dehumidifier dehydrate dehydrator dekada delaware delay delegate delete deletion delhi deli deliberate delicate delicious delight delightful delimiter
        deliver delivery dell delphinium demand demanding demo demolish demolition demonstrate demonstration den denim denmark denominator denote dense
        density dent dental dentist denver deodorant depart department departure depend dependable dependence dependency dependent depict deploy deployment
        deposit depot deprecate depreciate depreciation depth derivation derivative derive desalination descaler descaling descend descendant descending describe description
        descriptive descriptor deserialize desert deserve design designate designation designer desirable desire desk desktop despite dessert destination
        destiny destroy destruction destructive detach detachable detail detailing detalye detect detection detector detergent deteriorate determination
        determine detour detroit develop developer development deviation device devise devops devote dew dewalt dewpoint dfa dhaka dhcp di diagonal diagram dial
        dialect dialog dialogue diameter diamond diaper diary dibdib dice dictate dictation dictionary did didn didnt diesel diet dietary diff differ
        difference different differential differentiate difficult difficulty diffraction diffuser diffusion dig digestion digestive digger digit digital
        dignity dijon dila dilaw dilemma diligent dill dilute dim dime dimension dimmer din dinala dine diner dingding dingo dining dinner dinnerware dinosaur
        dinuguan dior dioxide dip diploma diplomat diplomatic dipole dipper dipstick direct directing direction directional director directory directx
        direksyon diretso dirt dirty disable disadvantage disagree disagreement disappear disappoint disappointing disappointment disassemble disaster
        disbursement disc discard discharge discipline disclaimer disclose disclosure disco discography discomfort disconnect discontinue discord discount
        discourage discover discovery discreet discrepancy discrete discretion discus discussion disengage disguise disgusting dish dishcloth dishrag
        dishtowel dishwasher dishwashing disinfect disinfectant disk diskwento dislike dismantle dismiss disney disorganized dispatch dispense dispenser
        displace display disposable disposal dispose dispute disqualify disregard disrupt disruption dissatisfied dissolve distance distant distill
        distillation distinct distinction distinctive distinguish distort distortion distract distraction distribute distribution distributive distributor
        district disturb disturbance disyembre ditch dito dive diver diverse diversify diversity divide dividend divider diving divisible division divisor diy
        diyan dj django djibouti dlc dmv dna dns do doberman dock docker dockerfile docs doctor doctorate document documentary documentation docx dodge dodgeball
        does doesn doesnt dog doghouse dogwood doha doing doktor dokumento doll dollar dolphin dom domain dome domestic dominant dominate dominica dominican
        domino don donate donation done dongguan dongle donkey donor dont donut doodle doon door doorbell doorframe doorknob doormat doorstep doorway doppler
        doritos dorm dormitory dormouse dot dotfile dotnet double doubt doubtful dough doughnut dove dovetail dowel down downgrade downhill downlight download
        downpayment downpour downside downspout downstairs downtime downtown downward doze dozen dpi draft drag dragon dragonfly drain drainage drama dramatic
        dramatically drank drape drastic draw drawback drawer drawing drawn drayber dream dreamer dreamt dreamworks dress dresser dressing drew dribble drift
        driftwood drill drink drinkable drinkware drip drive driven driver driveshaft drivetrain driveway driving drizzle drizzly drone drop dropbox dropdown
        dropout dropper dropshipping drought drove drown drum drumbeat drummer drumming drumstick drupal dry dryer drywall dual dubai dubbed dublin dubstep
        ducati duck duckling duct ductwork due duel duet duffel dug duhat dull dulo dulot dumating dumbbell dummy dump dumpling dumpster dune dungarees
        dungeon duo duolingo duplex duplicate durability durable duration durian during dusk dust duster dustpan dusty dutch dutiful duty dutyfree duvet dvd
        dwell dwelling dyaket dyan dyaryo dye dyip dyipni dynamic dyson each eager eagle ear earbud earlier earlobe early earmuffs earn earner earnings
        earphone earring earth earthquake earthworm earwig ease easel east eastern easy eat eatable eaten eater eatery eating eaves ebay eclipse eco
        ecological ecologist ecology ecommerce economic economical economist economy ecosystem ecru ecuador ecuadorian edad edamame edge edging edi edible
        edinburgh edit edition editor editorial edm educate education educational educator eel effect effective effectiveness efficiency efficient effort
        effortless eg egg eggnog eggplant eggshell ego egypt egyptian eh eigenvalue eight eighteen eighteenth eighth eightieth eighty either eject elaborate
        elastane elastic elasticity elbow elder eldest electric electrical electrician electricity electrode electrolux electrolysis electrolyte electromagnet
        electromagnetic electromagnetism electron electronic electrostatic elegance elegant element elementary elephant elevate elevation elevator eleven
        eleventh elf eligibility eligible eliminate elimination elite elixir elk ellipse elliptical elm eloquent else elsewhere emacs email embark
        embarrassing embassy embed embedding embellish embrace embroidery emerald emerge emergency emerging eminent emirates emission emit emoji emote emotion
        emotional empanada empathy emperor emphasis emphasize empirical empleyado employ employability employable employee employer employment empower empty
        emu emulate emulator emulsion enable enamel enchant enchilada enclose enclosure encode encoder encompass encore encounter encourage encouragement
        encouraging encrypt encryption encumbrance encyclopedia end endanger endeavor ending endive endless endorse endorsement endothermic endowment endpoint
        endurance endure energetic energize energy enero enforce enforceable engage engagement engaging engine engineer engineering england english engrave
        engraving enhance enhancement enjoy enjoyable enjoyment enlarge enlist enormous enough enquire enquiry enrich enroll enrollment ensaymada ensemble
        ensure entail entangled enter enterprise entertain entertainer entertainment enthusiasm enthusiast enthusiastic entire entitle entity entrance entree
        entrepreneur entrepreneurial entropy entry enum enumerate env envelope environment environmental envy enzyme epekto epic episode epoxy epson epub
        equal equality equalizer equate equation equator equatorial equestrian equidistant equilateral equilibrium equine equinox equip equipment equity
        equivalence equivalent era erase eraser ergonomic eritrea erode eroplano erosion errand erratic erroneous error erupt eruption escalate escalation
        escalator escape escargot escarpment escrow eskwela eskwelahan espadrilles especially esperanto esports espresso essay essence essential establish
        establishment estate ester estimate estimation estimator estonia estonian estuary estudyante eswatini etc eternal etf ethanol ethernet ethic ethical
        ethiopia ethiopian etiquette etsy etude etymology eu eucalyptus euphonium eur eurasia euro europe european evaluate evaluation evaporate evaporation
        eve even evening event eventual ever everest evergreen every everybody everyday everyone everything everywhere evident evolution evolutionary evolve
        ewan exact exaggerate exam examination examine examiner example excavate excavation excavator exceed excel excellence excellent except exception
        exceptional excerpt excess excessive exchange excise excite excitement exciting exclamation exclude exclusion exclusive excursion excuse executable
        execute execution executive exempt exemption exercise exhale exhaust exhibit exhibition exist existence exit exothermic exotic expand expandable
        expansion expansive expect expectancy expectation expedia expedition expenditure expense expensive experience experiment experimental experimentation
        expert expertise expiration expire expiry explain explainer explanation explanatory explicit explode exploit exploration explore explorer explosion
        expo exponent exponential exponentiation export expose exposure express expression expressway extend extension extensive extent exterior external
        extinct extinction extinguish extinguisher extra extract extraction extracurricular extraneous extraordinary extrapolate extravagant extreme extrovert
        eye eyeball eyebrow eyeglasses eyelash eyelid eyeliner eyeshadow eyesight fabric fabricate fabrication fabulous facade face facebook facelift facetime
        facial facilitate facility fact factor factorial factory factual fad fade fahrenheit fail failure fair fairing fairness fairy fairytale fajita fake
        falafel falcon fall fallback fallen falls false falsetto fame familiar familiarity familiarize family famous fan fanart fancy fandom fanfic fanfiction
        fanta fantastic fantasy faq far farad fare fares farewell farm farmer farmhouse farming farmland farsi farther farthest fascinate fascinating fashion
        fashionable fast fasten fastener fat fate father fathom fatty faucet fault faulty faux favicon favor favorable favorite favors favour favourite fax
        fear fearless feasibility feasible feast feather feature feb february fed fedex fedora fee feedback feeder feel feeling feet feline fell fellow
        fellows fellowship felt female feminine fence fencing fender fennel ferment fermentation fern ferrari ferret ferry fertilize fertilizer fescue
        festival festive festivity feta fetch fettuccine few fewer ffmpeg fiat fiber fiberboard fiberfill fiberglass fibonacci fibre fiction fictional ficus
        fiddle fiduciary field fielder fields fierce fiesta fifa fifteen fifteenth fifth fiftieth fifty fig fight fighter figma figure figurine fiji file
        filename filesystem filing filipina filipino fill filler fillet filling film filming filmmaker filmography filter filtration fin final finale finalist
        finalize finance financial finch find finder finding fine finger fingernail fingerprint fingertip finish finisher finite finland finnish fintech fir
        fire firebase firefight firefighter firefly firefox fireplace fireproof firewall firewood firework firm firmware first firsthand fiscal fish fishbowl
        fisherman fishery fishing fishy fission fist fit fitbit fitness fitting five fix fixture fizzy fjord flag flagship flake flaky flambe flame flamingo
        flan flange flannel flap flare flash flashback flashcard flashing flashlight flashy flask flat flatbread flatmate flatten flatter flatware flavor
        flavorful flavour flaw flawless flaxseed flea fleece fleet flemish flesh flew flex flexbox flexibility flexible flick flicker flight flip flipflops
        flipper float flock flood flooding floodplain floor flooring floral florida florist floss flounder flour flourish flow flowchart flower flowerpot
        flowers flown fluctuate fluctuation fluency fluent fluffy fluid fluorescent fluoride fluorine flush flute flutist flutter flux fly flyer flyswatter
        foal foam focaccia focal focus fog foggy foil fold folder foliage foliar folk folklore follow follower following followup fond fondant fondue font
        food foodie foodpanda foolproof foot footage football footer foothill footnote footpath footprint footrest footstep footwear for forbid forbidden
        force ford foreach forearm forecast forecaster forefront forehand forehead foreign foreigner foreseeable forest forestry forever forex forfeit forgave
        forget forgetful forgive forgiveness forgot forgotten fork forklift form formal formaldehyde formality format formation formatter formatting former
        formula formulate formwork forsythia fort forte forth forthcoming fortieth fortify fortnight fortran fortunate fortune forty forum forward foshan
        fossil foster fought foul found foundation foundational founder foundry fountain four fourteen fourteenth fourth fowl fox foxglove fps fractal
        fraction fragile fragment fragrance fragrant frame framework framing france franchise franchisee frankfurt frankly frappe free freebie freebsd freedom
        freelance freelancer freelancing freesia freeware freeway freeze freezer freezing freight french frequency frequent fresco fresh freshen freshman
        freshness freshwater fri friction friday fridge friend friendliness friendship fries frightening fringe frisbee frittata fritter frock frog from front
        frontend frontier frost frostbite frosting frosty frown froze frozen frugal fruit fruitful fruity frustrate frustrating frustration fry fryer ft ftp
        fuchsia fudge fuel fujifilm fujitsu fulfil fulfill fulfillment full fullback fullscreen fullstack fully fun func function functional functionality
        fund fundamental funding fundraiser fundraising fungicide funk funnel funny fur furnace furnish furniture furring furry further furthermore furthest
        fuse fusion futile futon future futuristic fuzzy fyi gaano gabay gabi gabing gable gabon gacha gadget gaelic gagamba gagawa gagawin gain gala galactic
        galaxy gale galit gallery gallon gallop galoshes galvanized gambia game gameboy gamepad gameplay gamer gamertag gametes gaming gamit gamitan gamitin
        gamma ganito ganitong ganoon ganoong gansa ganun ganyan ganyang gap garage garahe garam garapon garbage garden gardener gardenia gardening gargle
        garland garlic garment garmin garnish gas gasket gasolina gasoline gastos gata gatas gate gates gateway gather gathering gauge gave gawa gawin gaya gaze
        gazebo gazelle gazpacho gb gbp gcash gcc gdp gear gearbox gearshift gecko geek geese geforce gel gelatin gelato gem gemini gene general generalize
        generate generation generator generic generically generosity generous genetic geneva genius genome genre gentle gentleman gently genuine geographic
        geographical geography geologic geological geologist geology geometric geometry geophysics georgia georgian geothermal geranium gerbil germ german
        germany germination gesture get getaway getting geyser ghana ghanaian ghee ghz giant gibbon gif gift gig gigabit gigabyte gigahertz gigantic giggle
        gilid gillette ginagamit ginagawa ginamit ginawa ginger gingerbread gingham ginisa ginto giraffe girder girl girlfriend gisa gising git github gitlab
        gitna give giveaway given giving glacial glacier glad gladiolus glamorous glamour glance glare glasgow glass glassware glaze glazing gleam glide
        glider glimmer glimpse glitch glitter global globe glockenspiel gloomy glorious glory gloss glossary glossy glove glovebox glow glue gluten glutes
        glycerin glycogen gmail gmat gnat gnocchi gnome gnu go goal goalie goalkeeper goalpost goat gochujang goes goggles going golang gold golden goldenrod
        goldfinch goldfish golf golfer goma gone gonna good goodbye goodness google goose gopher gopro gorge gorgeous gorgonzola gorilla gossip got goto gotta
        gotten gouda gourd gourmet government gown gpa gps gpt gpu grab graba grace graceful grade gradient gradle grado gradual graduate graduation grafana
        graffiti grafting grain gram grammar grammatical gramophone grand grandchild grandchildren granddaughter grandfather grandma grandmother grandpa
        grandparent grandson granite granola grant grape grapefruit grapevine graph graphic graphical graphite graphql grappling grasp grass grasshopper
        grassland grateful grater gratis gratitude gratuity gravel gravitational gravity gravy gray grayish grayscale gre grease greaseproof greasy great
        greatness greece greek green greener greenery greenhouse greenish greenland greet greeting greige grenada grep grew grey greyhound grid griddle grill
        grille grim grin grind grinder grip gripo grit grizzly groan grocery groom groove gross ground groundbreaking groundcover groundhog groundwater
        groundwork group grouper grouping grouse grout grouting grove grow grower growl grown growth grunge gst guacamole guadalajara guangzhou guarantee
        guarantor guard guatemala guatemalan guava gubat gucci guess guest guesthouse gui guidance guide guidebook guideline guild guinea guitar guitarist
        gujarati gulaman gulay gulch gulf gull gulong gum gumagana gumamit gumana gumawa gumbo gumising gummy guppy guro gust gusto gustong gusty gut gutom
        gutter guy guyabano guyana gym gymnasium gymnast gymnastics gypsum gyro gzip haba habanero habang habit habitat hacksaw had haddock hadn hadnt hadoop
        hagdan haikou hail hailstorm hair hairbrush haircut hairdresser hairdryer hairline hairpin hairspray hairstyle hairy haiti haitian hakbang halaga
        halaman half halfback halftime halfway halibut halika halimbawa hall halloumi hallway halo halogen halt halter haluin halves ham hamburg hamburger
        hammer hammock hamper hampshire hamster hamstring hanap hanapin hand handa handaan handbag handball handbook handbrake handcraft handful handheld
        handicraft handkerchief handle handlebar handler handmade handout handover handrail hands handshake handsome handstand handwriting handwritten handy
        handyman hang hanger hanggang hangin hangout hangzhou hanoi hapon happen happiness happy hapunan harap harbor harbour hard hardboard hardcode
        hardcover harden harder hardin hardly hardness hardship hardware hardwood hardworking hare harm harmful harmless harmonica harmonics harmonious
        harmonize harmony harness harp harpist harpsichord harsh harvest harvester has hash hashbrown hashtag haskell hasn hasnt hassle hat hatch hatchback
        hatchling hati haul haunted have haven havent having hawaii hawaiian hawak hawakan hawk hawks hawthorn hay hayop hazard hazardous haze hazelnut hazy
        hdmi hdr he head headband headboard headcount header headgasket heading headlamp headland headlight headline headliner headphone headquarters headrest
        headscarf headset headstart headwaters headway healer health healthy heap hear heard heart heartbeat hearth heartwarming hearty heat heater heating
        heatwave heavy hebrew hectare hectic hedge hedgehog hedges heel heifer height heighten heineken heirloom held helicopter helium helix hello helmet
        help helper helpful helpline helsinki hem hemisphere hemline hen hence heograpiya her herb herbal herbicide herbivore herd here heritage hero heroic
        heroine heroku heron herring herself hertz herzegovina hes hesitant hesitate hesitation hessian heterogeneous heto hexadecimal hexagon hey hi
        hibernate hibernation hibiscus hid hidden hide hierarchical hierarchy higa high highchair highland highlands highlight highlighter highway higit hiit
        hikaw hike hiker hiking hila hilaga hilahin hilarious hilaw hiligaynon hill hills hillside hilly hilton him himalayas himself hinahanap hindi
        hindsight hinge hint hintay hintayin hinterland hinto hip hipag hiphop hipon hippo hippopotamus hire hiring his hisense histogram historian historic
        historical history hit hitachi hitch hive hiwa hiwain ho hob hobby hockey hoe hoisin hold holder holding holdover hole holiday holland hollandaise
        hollow holly hollywood hologram home homebrew homemade homemaker homeowner homepage homerun homeschool hometown homework homogeneous honda honduran
        honduras honest honesty honey honeycomb honeymoon hong honor honorary honour hood hoodie hoof hook hooks hoop hooray hoover hop hope hopeful hopia
        hopping horchata horizon horizontal horizonte horn hornet horrible horror horse horseback horsepower horseradish horseshoe horticulture hose
        hospitable hospital hospitality host hosta hostel hostess hosting hostname hot hotdog hotel hotfix hotkey hotpot hotspot hotter hound hour hourglass
        house houseboat household householder housekeeper housekeeping houseplant housewarming housewife housework housing houston hover how howdy however
        howl howto hoy hp hr html http huawei hub hubcap hue hug hugas hugasan huge hugis huli huling hull hulu hulyo hum human humane humanity humble humid
        humidifier humidity humiga huminto hummingbird hummus humor humorous humour hump humus hundred hundredth hung hungarian hungary hungry hunt hunter
        hunyo hurdle hurricane hurry husband husk husky hut hutch huwag huwebes hvac hyacinth hybrid hyderabad hydrangea hydrant hydrate hydration hydraulic
        hydrocarbon hydroelectric hydrogen hydrolysis hydroponic hydroxide hyena hygiene hygienic hyperbola hyperlink hypervisor hyphen hypotenuse hypotheses
        hypothesis hypothetical hyundai hz i iba ibabaw iban ibang ibenta ibig ibigay ibm ibon ibuhos ice iceberg icebox icebreaker iceland icelandic icicle
        icing icloud icon iconic icy id idaho ide idea ideal idealistic identical identifiable identification identifier identify identity ideya idiom idle
        ids ie ielts if iframe igisa igloo ignite ignition ignorance ignore iguana ihain ihaw iinom ika ikaapat ikabit ikalawa ikalawang ikatlo ikaw ikea
        ikumpara ilagay ilalim ilan ilang ilaw illegible illinois illogical illuminate illumination illusion illustrate illustration illustrative illustrator
        ilocano ilog ilong im imac image imagery imaginable imaginary imagination imaginative imagine imap imbalance imdb imei img imitate imitation immature
        immediate immense immerse immersion immersive immobile immortal immutable imo impact impair impala impartial impatient impeccable imperative imperfect
        imperial implement implementation implication implicit imply impolite impormasyon import importance important importante importer impose impossible
        impractical impress impression impressionism impressive imprint impromptu improper improv improve improvement improvisation improvise impulse
        impulsive in ina inability inaccessible inaccurate inactive inadequate inappropriate inayos inbound inbox incapable incentive inch incident incidental
        inclement inclination incline include inclusion inclusive incoherent income incoming incomparable incompatibility incompatible incomplete
        incomprehensible inconsistency inconsistent inconvenience inconvenient incorporate incorrect increase increasingly incredible incredibly increment
        incremental incubator incur indecisive indeed indefinite indemnify indemnity indent indentation independence independent index indexation india indian
        indiana indicate indication indicator indie indifferent indigenous indigo indirect indispensable individual indonesia indonesian indoor induction
        indulge industrial industry ineffective inefficient ineligible inequality inert inertia inevitable inexpensive inexperienced infer inference inferior
        infield infinite infinitesimal infiniti infinity inflatable inflate inflation inflight influence influencer influential info infographic inform
        informal information informational informative infrared infrastructure infrequent infringe infringement infuser ingat ingles ingredient inhabit
        inhabitant inhale inherent inhinyero inihaw inilagay init initial initialize initiate initiative injector ink inkscape inland inlet inn inner inning
        innovate innovation innovative inode inom inorganic input inquire inquiry insect insecticide inseparable insert insertion inside insight insightful
        insignificant insist inspect inspection inspector inspiration inspirational inspire inspiring instagram install installation installer installment
        instance instant instantiate instead instinct institute institution instruct instruction instructional instructor instrument instrumental insufficient
        insulate insulation insurance insure insurer int intact intake intangible integer integral integrate integration integrity intel intellect
        intellectual intelligence intelligent intellij intend intense intensity intent intention intentional interact interaction interactive interchange
        interchangeable interconnected intercooler interest interesting interface interfere interference interim interior interlude intermediate intermission
        intern internal international internet internship interpersonal interplay interpolate interpolation interpret interpretation interpreter interrupt
        interruption intersection interstate interval intervene interview interviewer intimidating intindi intindihin into intranet intricate intrigue intro
        introduce introduction introductory introspection introvert intuition intuitive invalid invaluable invasive invent invention inventor inventory
        inverse invert inverter invest investigate investigation investment investor invisible invitation invite inviting invoice invoicing involve
        involvement inward inyo inyong iodine ion ionic ionize ios iot iowa ipad ipakita iphone ipis ipod ipon iprito iran iranian iraq iraqi ireland irises
        irish iron ironic ironing irons irony irrational irregular irrelevant irresistible irresponsible irreversible irrigate irrigation irritate irritating
        irs is isa isama isandaan isang isanlibo isara isaw isda isip isipin iskedyul isla island isle islet isn isnt iso isolate isolation isosceles isotope
        israel issue istanbul istasyon isthmus isulat isuzu it itabi itago italian italic italy itapon item itemize iterate iteration iterator itigil itik
        itim itinerary itlog ito itong its itself itsura itulak ituloy ituro ive ivory ivy iyak iyan iyo iyon iyong jacaranda jack jackal jacket jackhammer
        jackpot jacks jade jaguar jakarta jalapeno jam jamaica jamaican jambalaya jan janeiro janitor janitorial january japan japanese jar jargon jasmine
        java javanese javascript javelin jaw jawline jazz jbl jean jeans jeep jeepney jeggings jelly jellyfish jerky jersey jet jetlag jetski jewel jeweler
        jewellery jewelry jicama jigsaw jingle jira jitsu jiu job jobs jobseeker jog jogger jogging johannesburg join joinery joint joist joke joker jollibee
        jolly jordan jordanian joule journal journalism journalist journey jowa joy joyful joystick jpeg jpg jquery json judo juice juicer juicy jukebox jul
        julienne july jumble jumbo jump jumper jumprope jumpstart jumpsuit jumpy jun junction june jungle junior juniper junk jupyter just justifiable
        justification justify jute ka kaarawan kabayo kabinet kabisera kabit kable kabuuan kafka kagabi kagamitan kahapon kahel kahit kahon kahoy kahulugan
        kaibigan kailan kailangan kailangang kailanman kain kakain kaklase kalabasa kalabaw kalahati kalamansi kalan kalapati kalaykay kaldereta kaldero kale
        kalendaryo kalidad kalikasan kalimutan kaliwa kalsada kalye kama kamag kamatis kamay kambing kami kamiseta kamote kamusta kanan kandado kangaroo
        kangkong kanila kanilang kanin kanina kanino kaninong kanluran kansas kanta kanto kanya kanyang kapag kapareho kapatid kape kapitbahay kapuluan
        karachi karaoke karapatan karate karayom karne karpintero kasal kasali kasalungat kasama kasamang kasaysayan kasha kasi kasingkahulugan kasunduan
        kasya katapusan katawan katulad katulong katydid kaunti kaunting kausap kawali kawasaki kay kaya kayak kayaking kayo kaysa kayumanggi kazakh
        kazakhstan kb kbps kcal kebab keen keep keeper keepers keeping kefir kellogg kelvin kennel kentucky kenya kenyan kept keras kernel kerning keso
        ketchup kettle kettlebell kevlar key keybinding keyboard keycard keychain keyhole keynote keypad keys keystroke keyword kfc kg kgs khaki khartoum
        khmer khz kia kick kickball kickboxer kickboxing kickoff kickstand kickstart kid kidding kidlat kilay kiln kilobyte kilocalorie kilogram kilohertz
        kilojoule kilometer kilometre kilowatt kilt kimchi kimono kin kina kind kinda kindergarten kindle kindness kinetic king kingdom kingfisher kinig
        kinilaw kinita kinshasa kinuha kiosk kiribati kiss kit kita kitchen kitchenette kitchens kitchenware kite kitkat kitten kitty kiwi klase kleenex klima
        km kmh knead knee kneecap knew knickknack knife knight knit knitting knitwear knives knob knock knoll knot know knowledge knowledgeable known knuckle
        ko koala kodak kohlrabi koi kolkata kombucha kompleto kompyuter kong konti kontrata korea korean kosovo kotlin kotse kph kpi kpop krill krudo kuala
        kubernetes kuha kuko kulang kulay kulog kumain kumakain kumanta kumot kumpanya kumpleto kumpunihin kumquat kumuha kumusta kung kunin kurdish kurtina
        kuryente kusina kusinero kustomer kuting kutsara kutsilyo kutsinta kutson kuwaderno kuwait kuwaiti kuwento kuya kvm kw kwarto kwek kwento kwentuhan
        kwh kwintas kyoto kyrgyzstan lab laba labada labahan labanos label labi labing labor laboratory laborious labour labrador labyrinth lace lack lacquer
        lacrosse ladder ladle lady ladybug lag laga lagari lagay lagi lagoon lagos lagyan lahat lahore laid lain laing lakad lake lakes lakeside laki lakwatsa
        lalabas lalaki lalawigan lalo laman lamang lamb lambak lambda lamborghini lamesa lamig laminate lamok lamp lampara lampas lampshade lan land landfill
        landform landing landlady landline landlord landmark landscape landscaping landslide lane lang langaw langgam langis langit langka langoy language
        lansones lantern lao lap lapad lapdog lapel lapis laptop laravel larawan larch large laro laruan larva larvae las lasa lasagna laser last lasting lata
        latch late latency latent later latex lathe lather latin latina latino latitude latte latter latvia latvian laugh laughter launch launcher launchpad
        laundromat laundry lava lavender lavish law lawa lawn lawnmower laws lay layer layo layout layover lazada lazy lb lbs lcd lead leader leaderboard
        leadership leaf leaflet leafy league leak leakage lean leaning leant leap learn learner learnt lease leasehold leaseholder leash least leather
        leatherette leave lebanese lebanon leche lechon lecture lecturer led leeg leek leetcode left leftover leg legacy legal legend legendary leggings
        legibility legible legitimate lego legume leisure lemming lemon lemonade lemongrass lemons lemur length lengthen lenient lenovo lens lentil leopard
        leotard lepton lesotho less lessee lesson lessor let letter letterhead lettering lettuce level leveling levelling lever leverage levy lexus lg
        liability liable liaison liberia libo librarian library libre libreng libreoffice libro libya libyan licence license licensee licensing licensor
        lichen lid lie liechtenstein life lifecycle lifeguard lifeless lifelike lifelong lifespan lifestyle lifetime lift light lightbulb lighten lighter
        lighthouse lighting lightning lightweight ligo liham likable like likelihood likewise likod lila lilac lily limampu limang limb lime limestone limit
        limitation limitless limot limousine lindol line linear linebacker linen liner lineup linger linggo linggong linguine linguistic linis linisin link
        linkedin linkin linoleum lint lintel linter linux lion lip lipad lipid lipstick liquid liquidity liquor lisbon lisensya list listahan listen listener
        listing lit lite liter literacy literal literary literature lithium lithuania lithuanian litrato litre litter little live livelihood liverpool
        livestock living lizard ll llama llamas llm load loader loadout loaf loafer loam loaves lobby lobster local locale localhost locality localization
        localize localstorage locate location lock locker locksmith locust lodge lodging loft log logarithm logarithmic logbook logic logical login logistic
        logitech logo logout lol lola lolo london long longer longevity longganisa longitude loob look lookup loom loop loophole loose loosen lora loreal
        lorry los lose loser lost lot lotion lottery lotus loud loudspeaker louisiana lounge louver love loveliness lovely loveseat low lower lowercase
        lowland lox loyal loyalty lto lua luanda lube lubid lubricant lubricate luck lucky lucrative lufthansa lugar lugaw luggage lukewarm lullaby lululemon luma
        lumabas lumangoy lumba lumber lumen luminous lumipad lumpia lumpur lunar lunch lunchbox lunchtime lunes lunges lungsod lupa lupine lush lute luto
        lutuan lutuin lux luxembourg luxurious luxury luya lvl lychee lycra lying lynx lyric lyrical lyricist maaari maalala maalat maanghang maari maasim
        maayos mababa mabagal mabait mabigat mabilis mabuhay mabuti mabuting mac macadamia macaron macaroni macaroon macau macaw macbook macedonia macedonian
        machine machinery mackerel macos macro mad madagascar madalas madali madaling madam made madilim madrid madulas madumi mag magaan maganda magandang
        magaral magaspang magazine magbasa magbayad magbenta magbigay magbihis magdala mage magenta maggot maghanap maghintay maghugas magic magical magician
        magiging maginaw maging magkaiba magkano maglaba maglakad maglaro maglinis magluto magma magnesium magnet magnetic magnetism magnificent magnify
        magnitude magnolia magpa magpatuloy magpie magsabi magsafe magsasaka magsimula magsulat magtanim magtanong magtrabaho magturo magulang magulo magusap
        mahaba mahabang mahal mahalaga mahi mahina mahirap mahjong mahogany mahusay maid maikli mail mailbox mailman main mainboard maine mainframe maingay
        mainit mainland mainstream maintain maintainable maintainer maintenance maintindihan mais maize majestic major majority majors makapal make makefile
        makeover maker makeshift makeup makina making makinig makinis makipag makita makitid malagasy malakas malaki malaking malaman malambot malamig malapad
        malapit malas malasa malawi malay malayo malaysia malaysian maldives male malfunction mali maligo maliit maling malinis maliwanag mall mallard mallet
        malloc malta maltese malunggay malungkot malware mamaya mamimili mammal mammoth man manage manageable management manager managerial mananahi manatee
        manchego manchester mandarin mandate mandatory mandolin maneuver manga manganese mangga manggagawa mangingisda mango mangrove mani manicure manifest
        manifold manila manipis manipulate manipulation mankind manner manok manood manor mansanas mansion mantel mantika mantis mantle manual manufacture
        manufacturer manufacturing manure manuscript many map mapa mapait maple maples mapping mar marahil marami maraming marathi marathon marble march
        margarine margin marginal marigold marimba marina marinade marinara marinate marine marinig marionette marjoram mark marka markdown marker market
        marketer marketing marketplace markup marlin marmalade marmot maroon marriott marry mars marsh marshland marshmallow marso marsupial martes martilyo
        marumi marupok marvel maryland marzipan mas masala masama masamang masarap masaya masayang mascara mascarpone mascot masculine maserati mash masipag
        mask maski masonry massachusetts massage massive mast master mastercard masterclass masterpiece masters mastiff masungit masyado mat mata mataas
        matalino matamis matanda match matcha matchbox mate matematika material math mathematical mathematician mathematics matibay matigas matinee matlab
        matrices matrix mats matte mattel matter mattress matulog matulungan mature maturity matuto mauritania mauritius mauve max maximal maximize maximum
        may mayaman maybe maynila mayo mayonnaise mayron mayroon mazda maze mb mba mbps mcdonalds mdf me meadow meal mealybug mean meaning meaningful means
        meant meantime meanwhile measurable measure measurement meat meatball meatloaf mechado mechanic mechanical mechanism medal media median mediocre
        meditate meditation mediterranean medium medjool medyas medyo meerkat meet meeting megabyte megahertz megapixel meiosis melbourne mellow melodic
        melody melon melt member membership membrane meme memo memoir memoize memorabilia memorable memorandum memorial memorize memory men mend mensahe
        mention mentor mentorship menu menudo mercedes merchandise merchant mercury mere merge merger merienda meringue merit merlot mermaid meron merry mesa
        mesh mess message messenger messy met metabolism metadata metal metallic metallurgy metamorphic metamorphosis metaphor meteor meteorite meteorological
        meteorologist meteorology meter methane method methodology meticulous metre metric metro metronome metropolis metropolitan mexican mexico mezzo mg mga
        mhz miami mice michigan microbe microbiology microchip microcontroller microfiber microfibre microgram microloan micrometer micron micronesia
        microorganism microphone microprocessor microscope microscopic microservice microsoft microwave mid midday middle middleware midfield midfielder midi
        midjourney midnight midterm midway midweek might mighty migrate migration milan mild mile mileage miles milestone milk milkshake milky mill millennium
        millet milliamp milligram milliliter millimeter millimetre million millionaire millipede millisecond millivolt mills milyon mime mimic mince mind
        mindful mindfulness mindset mine minecraft miner mineral minestrone minesweeper mingle minh mini miniature minibus minify minigame minimal minimalism
        minimalist minimize minimum miniskirt minivan mink minnesota minor minority minsan mint minuet minus minute minuto mirin mirror miscellaneous
        misconception misinformation misinterpret mislead misleading mismatch miso misplace misprint miss mississippi missouri misspell mist mistake mistaken
        mistook mistral misty misunderstand misunderstanding misunderstood misuse miter mitigate mitochondria mitosis mitre mitsubishi mitten mix mixer
        mixtape mixture miyerkules mkdir ml mlb mm mmo mmorpg mo moan moat moba mobile mobility moccasin mocha mock mocktail mockup mode model modem moderate
        moderation moderator modern modernization modernize modification modify mods modular module modulus mohair moist moisture moisturize moisturizer molar
        molarity molasses mold molding moldova moldovan moldy mole molecular molecule mollusk moment momentary momentum mon monaco monday monetary monetize
        money mong mongodb mongolia mongolian mongoose monitor monkey mono monochromatic monochrome monologue monopoly monorail monorepo monotone monotonous
        monsoon monster montage montana montenegro monterey monterrey month montreal monument monumental mood moody moon moonflower moonlight moor moose mop
        morale more moreover morning moroccan morocco mortar mortise mosaic moscow mosquito moss most motel moth mother motherboard motion motivate motivation
        motivational motive motocross motor motorbike motorboat motorcycle motorcyclist motorhome motorist motorola motorsiklo motorway moulding mount
        mountain mountaineer mountaineering mountainous mountainside mountaintop mounts mouse mousepad mousse moustache mouth mouthwash movable move movement
        mover movie moving mow mower mozambique mozzarella mpeg mph much mud muddy mudguard muesli muffin muffler mug muji mukha mukhang mula mulberry mulch
        mulching mule multi multicast multicolor multiculture multilingual multimedia multimeter multiplayer multiple multiplex multiplication multiplier
        multiply multipurpose multitask multithread multithreading multitude multivariable multivitamin mumbai mumble muna mundane mundo munggo munich
        municipal municipality mura mural murang muscle muscular museum mushroom mushy music musical musician musika muslin mussel must musta mustache mustang
        mustard mustn mutable mutate mutex mutual my myanmar mycelium myself mysql mysterious mystery mythical mythology na naalala naan nachos nag nagaral
        nagbasa nagbayad nagbenta nagbigay nagdala naghanap naghintay nagiging naging naglakad naglalaro naglaro naglinis nagluto nagoya nagpa nagsabi
        nagsimula nagsulat nagtanong nagtatrabaho nagtrabaho nagturo nail nailer naintindihan nairobi nais naive nakalimutan nakaraan nakaraang nakikita
        nakita nako naku naligo naman name namespace namibia namin naming nan nanay nandito nandiyan nandoon nanjing nanny nano nanometer nanood nap napaka
        nape napkin naples narcissus narinig narito naroon narrate narration narrative narrator narrow nars narwhal nas nasa nasaan nasal nasan nashville
        nasturtium natapos natin nating nation national nationality nations nationwide native natulog natural nature natuto naughty nauru nautical navbar
        navigate navigation navigator navy nba nbi nda near nearby neat nebraska nebula necessary necessity neck necklace necktie nectar nectarine need needle
        needless needn negative neglect negligible negosyo negotiable negotiate negotiation negotiator neighbor neighborhood neighbors neighbour neighbourhood
        neither neon neoprene neovim nepal nepalese nepali nephew nerf nescafe nespresso nest nestle net netball netbook netflix netherlands nettle network
        networking neuter neutral neutrino neutron nevada never nevertheless new newcomer newfound newsletter newspaper newsroom newt newton next nfc nfl ng
        nga ngayon nginx ngipin ngiti ngo ngumiti ngunit nhl ni nibble nicaragua nicaraguan nice nickel nickname niece niger nigeria nigerian night nightclub
        nightfall nightgown nightlife nightlight nightshirt nightstand nighttime nike nikon nila nilaga nilagay nilang nile nimble nina nine nineteen
        nineteenth ninetieth ninety ninja nintendo ninth ninyo nissan nito nitrate nitric nitrogen nivea niya niyan niyang niyog niyon no noble nobody
        nobyembre nocturnal nocturne nod node nodejs noise noisy nokia nomad nomenclature nominal nominate nomination nominee non none nonetheless nonfiction
        nonlinear nonprofit nonrefundable nonsense nonstick nonstop noo nood noodle nook noon nope nor nordic normal normalize north northeast northern
        northward northwest norway norwegian nose nostalgia nostalgic nostril not notable notably notarize notary notation notch note notebook notepad
        noteworthy nothing notice noticeable noticeably notification notify notion nougat noun nourish nourishment nov novel novelist novella novelty november
        novice now nowadays nowhere nozzle npc npm nuance nubuck nuclear nucleotide nucleus nugget nuisance null nullable number numeral numerator numeric
        numerical numero numerous numpad numpy nurse nursery nut nutcracker nutella nutmeg nutrient nutrition nutritional nutritionist nutritious nutshell
        nutty nvidia nvme nylon nyo o oak oaks oar oases oasis oat oatmeal oauth obedience obedient obey object objection objective obligate obligation
        obligatory oblige oblong oboe obscure observation observatory observe observer obsidian obsolete obstacle obstruct obtain obvious occasion occasional
        occupancy occupant occupation occupational occupy occur occurrence ocean oceania oceanic oceanography ocelot ocher ochre ocr oct octagon octave
        october octopus odd odometer odor odour of off offbeat offboarding offensive offer offering offhand office officer official offline offset offshore
        offside offspring offwhite often ohio ohm oil oily ok okay oklahoma okra oktubre old oleander oled olive ollama olympiad olympic oman omega omelet
        omelette omg omit omnivore on onboarding once onclick oncoming one onedrive onenote ongoing onion online onlooker only onsen onset onshore onsite
        ontario onto onward onyx oo oops opacity opaque opel open openai opener opengl opening openness opensource openssl opera operand operate operating
        operation operational operator opinion opinyon opisina opo opossum opponent opportunity oppose opposite opposition opt optic optical optician optimal
        optimism optimist optimistic optimization optimize optimizer optimum option optional or oracle orange orangutan oras orasan orb orbit orbital orca
        orchard orchestra orchestral orchestration orchid order ordinal ordinance ordinary ore oregano oregon oreo organ organic organisation organise
        organism organist organization organizational organize organizer organza orient orientation origami origin original originality originate orleans orm
        ornament ornamental orzo osaka oscillate oscilloscope oslo osmosis osprey ostrich other otherwise otter ottoman ought ounce our ourselves out outage
        outback outbound outburst outcome outcrop outdated outdo outdoor outer outfield outfit outgoing outgrow outing outlet outline outlook outnumber
        outperform output outrage outrageous outreach outright outset outside outsider outskirts outsource outsourcing outstanding outward outweigh oval oven
        ovenproof over overall overcast overcharge overclock overclocking overcoat overcome overcooked overcrowded overdo overestimate overflow overhaul
        overhead overhear overheat overlap overlay overload overlook overnight overpay overpriced overrated override overseas oversee oversight oversized
        oversleep oversteer overtake overtime overtone overture overturn overview overwatering overwhelm overwhelming overwork overworld overwrite owl own
        owner ownership oxen oxford oxidation oxide oxidize oxygen oyster oz ozone pa paa paalam paano paaralan pace pacific pack package packaging packer
        packet packing pacman pad padding paddle paddleboard paddling paddock pader padlock paella pag pagbasa pagbayad pagbili page pager paggamit paghahanap
        paghambingin paginate pagination pagitan pagkain pagkakaiba pagkakapareho pagkatapos pagkuha paglilinis pagluto pagod pagong pagpili pagsubok pagsulat
        pagsusulit pahinga pahintulot paid pail paint paintbrush painter painting pair pajamas paki pakinggan pakisabi pakistan pakistani pakita pako paksiw
        pakuluan pakwan pala palabas palabok palace palagi palaka palaman palanggana palaro palau palay palda pale palengke palestine palestinian palette
        paligid paligsahan paliparan palit palitan palitaw paliwanag pallet palm pamangkin pamasahe pamilihan pamilya paminta pampalasa pampas pan panahon
        panalo panama panamanian panasonic panayam pancake pancetta pancit panda pandesal pandikit pandiwa pane panel paneling pang pangalawa pangalawang
        panganay pangatlo panghalip pangit pangngalan pangungusap paniki paninda panini panko panlipunan pano panoorin panorama panoramic pansies pantalan
        pantalon panther pantry pants pantyhose panyo papasok papaya papel papeles paper paperback paperclip paperless paperweight paperwork papillon
        pappardelle papremyo paprika papua papunta papuntang papyrus para paraan parabola parachute parade paradigm paradox paragraph paraguay paraguayan
        parakeet parallel param parameter paramount parang paraphrase parasol parboil parcel parchment pardon pareho parent parental parentheses parenthesis
        parenting parfait paris parisukat park parka parking parkour parks parkway parm parmesan parody parquet parrot parse parser parsley parsnip part
        partial participant participate participation participle particle particleboard particular partition partner partnership party paruparo pasahe
        pasalubong pascal pasensya pashto pasok pass passable passage passcode passenger passion passionate passive passkey passport password past pasta paste
        pastel pastillas pastime pastrami pastry pasture pasyal pat pataba patagonia patakaran patatas patawad patayin patch pate patent path pathway patience
        patiently pating patio patis pato pattern paulo paumanhin pause pave pavement paver pavilion paw pay payable paycheck payee payer payload payment payo
        payong payout paypal payroll paystub pdf pea peace peaceful peach peacock peak peaks peanut pear pearl peasant peat pebble pebrero pecan pechay
        peculiar pedal pede pedestrian pedicab pedicure peek peel peeler peer peg peke pekingese pelican pelikula pellet pen penalty pencil pendant pending
        pendulum penguin peninsula penne pennsylvania penny pension pentagon penthouse peony people peoples pepper peppercorn peppermint pepperoni peppers
        pepsi peptide per pera perceive percent percentage percentile perceptible perception perceptive perch percolator percussion percussionist perennial
        perfect perfection perfectionist perform performance performer perfume perhaps perimeter period periodic periodical periphery periscope perishable
        periwinkle perk perl perlite perm permafrost permalink permanent permeable permissible permission permissive permit permutation pero perpendicular
        perpetual perseverance persian persimmon persist persistence persistent person persona personal personality personalize personnel perspective persuade
        persuasion persuasive pertain perth pertinent peru peruvian peso pest pesticide pesto pet petal petersburg petite petrol petroleum petsa petticoat
        petty petunia peugeot pewter pharaoh phase phd pheasant phenomena phenomenal phenomenon philadelphia philhealth philippine philips philodendron philosopher
        philosophical philosophy phishing pho phoenix phone phonebook phonetic phosphate phosphorus photo photocopier photocopy photogenic photograph
        photographer photographic photography photon photoshop photosynthesis php phrasal phrase phuket physical physicist physics physique pi pianissimo
        pianist piano piccolo pick picker pickle pickleball pickles pickup picky picnic pictorial picture picturesque pie piece pier pierce piercing pierogi
        pig pigeon piggy piglet pigment piko pilaf pilak pilates pile pili piliin pilipinas pillar pillow pillowcase pilot pin pinafore pinaka pinakamabilis
        pinakamagandang pinakamahusay pinakamalaki pinakamalapit pinakamura pinakbet pinalitan pinay pinball pincers pinch pine pineapple pinecone pines ping
        pinggan pinili pink pinkish pinout pinoy pinpoint pinsan pinstripe pint pinterest pinto pintura pinya pioneer pip pipe pipeline piping piranha pirate
        pirma pisara piso pista pistachio piston pit pita pitaka pitch pitcher pitfall pito pitong pitumpu pivot pivotal pixar pixel piyesa pizza pizzeria
        placard place placeholder placemat placement plaid plain plan plane planet planetarium planetary plank plankton planner planning plano plant plantain
        plantation planter plantsa plasma plaster plasterboard plastic plastik plate plateau platform platformer platinum platito plato platter platypus
        plausible play playable playback player playful playground playlist playoff playroom playstation playthrough playtime playwright plaza pleasant please
        pleasing pleasure pleat pledge plentiful plenty plexiglass pliers plot plow pls pluck plug plugin plum plumb plumber plumbing plume plump plunge
        plunger plural plus plush plutonium plywood plz pm pneumatic png po poach pocket pocketknife pod podcast podcaster podium poem poet poetic poetry
        poinsettia point pointer pointless poke pokemon poker poland polar polarity polarization polaroid pole polecat polenta policy polish polite politeness
        polka pollen pollinate pollination pollinator pollutant pollute pollution polo polvoron polycarbonate polyester polyethylene polyfill polygon polymer
        polymorphism polynesian polynomial polypropylene polystyrene polyurethane pom pomegranate pomeranian poncho pond ponder ponkan pony ponytail ponzu
        poodle pook pool poor pop popcorn poplar popper poppy popsicle popstar popular popularity populate population popup porcelain porch porcupine pore
        pork porpoise porridge porsche port portable portal portfolio porthole portion porto portrait portraiture portray portugal portuguese pose position
        positive possess possession possessive possibility possible possibly possum post postage postal postbox postcard postcode poster postgres postgresql
        postman postpone postscript posture pot potassium potato potential pothole pothos potion potluck pottery potting pouch poultry pound pounds pour
        poutine powder power powerful powerhouse powerlifting powerpoint powers powershell powertrain powerup ppe ppm practicable practical practicality
        practice practise prada prague prairie praise praline prank prawn preamp prebuilt precaution precede precedent preceding precious precipitation
        precise precision precondition predator predecessor predetermine predict predictable prediction predictive predominant prefabricated preface prefer
        preferable preferably preference prefetch prefix preflight prehistoric preliminary prelude premature premiere premise premium premyo preno prep
        prepaid preparation prepare prepayment prequel prerequisite preschool presence present presentable presentation presenter preservation preservative
        preserve press pressing pressure prestige prestigious presumably presume presyo pretend prettier pretty pretzel prevail prevalent prevent preventable
        prevention preventive preview previous price priceless pricey pricing pride primary primate prime primer primitive primrose prince princess principal
        principle pringles print printable printer printf printing printout prior prioritize priority prism pristine prito pritong privacy private privilege
        prize pro proactive probability probable probably probe probinsiya probinsya problem problema problematic procedural procedure proceed proceeding
        process processor proclaim procrastinate procrastination procure procurement produce producer product production productive productivity produkto
        profession professional professor proficiency proficient profile profiler profit profitability profitable profound program programmable
        programmatically programme programmer programming progress progression progressive prohibit project projection projector prolog prolong prom promenade
        prometheus prominence prominent promise promising promissory promo promote promoter promotion promotional prompt prone pronoun pronounce pronunciation
        proof proofread proofreading prop propagate propagation propane propel propeller proper property proportion proportional proposal propose proposition
        proprietary proprietor proprietorship prorated prosciutto proseso prospect prospective prosper prosperity prosperous protagonist protect protection
        protective protector protein protocol proton prototype protractor proud prove proven proverb provide provider province provincial provision
        provisional provoke provolone proximity proxy prudent prune pruning prutas pry psa pseudocode pseudonym psi pub public publication publicity publicize
        publish publisher publishing puce pudding puddle puff puffin pug puhunan pula pull pulley pullover pulo pulp pulse pulseras pulutan puma pumasok
        pumili pump pumpkin pumunta pumupunta pun punch punctual punctuality punctuate punctuation puncture pune punjabi punk puno punta pup pupil puppet
        puppeteer puppy pupunta pupuntahan purchase purchaser pure puree purifier purify purok purple purplish purpose purse pursue pursuit pusa push pushup
        pusit put puti putik puto putol putt putty putulin puwede puzzle pvc pvp pwede pyjamas pyramid pytest python pytorch qatar qatari qingdao qr quack
        quad quadrant quadratic quadriceps quadrilateral quadruple quail quaint qualification qualifier qualify quality quantify quantitative quantity
        quantize quantum quark quarrel quarry quart quarter quarterback quarterfinal quartet quartz quartzite quay quechua queen query quesadilla quest
        question questionable questionnaire queue quezon quiche quick quicksand quicktime quiet quill quilt quinoa quintet quirky quit quite quiz quora quota
        quotable quotation quote quotient qwen rabbit raccoon race racecourse racer racing rack racket racquet racquetball radar radial radians radiant
        radiate radiation radiator radical radicchio radio radioactive radish radius radon radyo raffle raft rafter rag ragdoll raglan ragu raid rail railing
        railroad railway rain rainbow raincoat raindrop rainfall rainforest rains rainstorm rainy raise raisin rake raking ram rambutan ramen ramp ran ranch
        rancher random randomize randomness rang range ranger rank ranking rap rapid rapper rapping rare rarity raspberry rat ratatouille ratchet rate rather
        rating ratio ration rational rationale rattan rattle rattlesnake rave raven ravine ravioli raw ray rayban rayon raytracing razer razor re reach react
        reactant reaction reactive reactor read readable reader readiness reading readme ready reagent real realign realise realism realist realistic
        realistically reality realization realize realm realtime realtor realty reappear rear rearrange rearview reason reasonable reasonably reasoning
        reassure reassuring rebar rebate rebook reboot rebound rebounder rebrand rebuild rebuilt recall recap receipt receivable receive receiver recent
        reception receptionist receptive recess recession recharge rechargeable recipe recipient reciprocal recital recite reckless reckon reclaim recliner
        recognise recognition recognizable recognize recollect recommend recommendation reconcile reconciliation reconnect reconsider reconstruct
        reconstruction record recorder recording recourse recover recovery recreate recreation recreational recruit recruiter recruiting recruitment rectangle
        rectangular rectify recur recurring recursion recursive recyclable recycle red reddish reddit redecorate redeem redesign redirect redis redo reduce
        reduction redundant redux redwood reebok reed reef reel ref refactor refactoring refer referee reference referral refill refillable refine refinement
        refinery reflect reflection reflective reflector reflex refraction refresh refresher refreshing refreshment refrigerate refrigeration refrigerator
        refund refundable refurbish refusal refuse regadera regain regalo regard regarding regardless regex regexp reggae region regional register registrar
        registration registry regression regret regular regularity regulate regulation regulator regulatory rehearsal rehearse reheat rehistro rehiyon
        reimburse reimbursement rein reindeer reinforce reinforcement reinstall reinvent reject rejection rejuvenate relatable relate relation relationship
        relative relativity relax relaxation relaxing relay release relentless relevance relevancy relevant reliability reliable reliably reliance reliant
        relief relieve relish relo reload relocate relocation reluctant rely remain remainder remake remark remarkable remarkably remaster remedy remember
        remind reminder remit remittance remix remodel remodeling remote removable removal remove remover rename renault render renew renewable renewal
        renovate renovation renowned rent renta rental renter reopen reorganize repaint repair repairman repeat repeatedly repel repellent repetition
        repetitive rephrase repl replace replaceable replacement replant replay replenish replica replicate reply repo repolyo report reportedly reporter
        reporting reposition repository repot repotting represent representation representative reprint reproduce reproduction reptile republic repurpose
        reputable reputation request requiem require requirement rerun resale resampling reschedule rescue research researcher resell reseller resemblance
        resemble reservation reserve reservoir reset reshape resibo reside residence resident residential residue resilience resilient resin resist resistance
        resistant resistivity resistor resize resolution resolve resonance resonate resort resource resourceful respawn respect respectful respective respond
        respondent response responsibility responsible responsive rest restart restaurant restful restless restock restoration restore restrict restriction
        restrictive restroom restructure result resulta resume resurface retail retailer retain retake retention rethink retire retirement retrieval retrieve
        retriever retro retrofit retrospective return returnable reunion reusable reuse revamp reveal revenue reverb reverse reversible revert review reviewer
        revise revision revisit revitalize revival revive revocation revoke revolve reward rewarding rewind rewire rework rewrite rewritten rgb rhetorical
        rhinoceros rhizome rhode rhododendron rhombus rhubarb rhyme rhythm rhythmic rib ribbon ribcage rice rich richness ricotta rid ridden riddle ride rider
        rideshare ridge ridiculous riding riff rigatoni right rightful rigid rigor rigorous rim rin rind ring ringer ringtone rinig rink rinse rio rip ripe
        ripen ripple rise risen riser risk risky risotto ritz rival rivalry river riverbank riverbed rivers riverside rivet riyadh rna roach road roadblock
        roadmap roads roadside roadster roadtrip roadwork roadworthy roam roar roast robe robin robins roblox robot robotic robust robustness rock rocker
        rocket rocks rocky rod rode rodent rodeo roguelike roi roku role rolex roll roller rollercoaster rolling rollover roman romance romania romanian
        romantic romcom rome rondo roof roofer roofing rooftop rook rookie room roomba roommate roomy rooster root rootstock rope rosas rose rosebush rosemary
        roses roster rosy rot rotary rotate rotation rotten rotterdam rottweiler rough round roundabout rounds roundtrip roundup route router routine routing
        roux row rowboat rowing royal royalty rpg rpm rtx rub rubato rubber rubbish rubble rubric ruby rucksack rudder rude rudimentary rug rugby ruin rule
        ruler rum rumor rumour run runaway rung runner running runny runtime runway rural rush rushing russet russia russian rust rustic rusty rut rutabaga
        rwanda ryanair rye ryzen sa saan saang saanman saas sabado sabaw sabi sabihin sabon sack sacks sad saddle sadness safari safe safeguard safety saffron
        sage saging sago sagot sagutin sahara sahig sahod said sail sailboat sailing sailor saka sakahan sakay sakayan sake sakin saksakan sakto sala salad
        salamander salamat salami salamin salary sale sales salesman salesperson saleswoman sali salita salitang salmon salon salsa salt salty salute salvador
        salvage sama samahan samakatuwid samantala same samin samoa samosa samoyed sampalok sample sampu sampung samsung san sana sand sandaan sandal
        sandalwood sandalyas sandbag sandbox sandcastle sander sanderling sanding sandisk sandok sandpaper sands sandstone sandstorm sandwich sandy sang sanga
        sanggol sangkap sangria sanitary sanitize sanitizer sank santiago santol sanyo sao sap sapat sapatos sapiens sapin sapling sapphire sarado sarcasm
        sarcastic sardine sari sariwa sarong sasakyan sash sashimi sass sat satay sateen satellite satin satire satisfaction satisfactory satisfy satisfying
        saturate saturation saturday sauce saucepan saucer saudi sauerkraut sauna sausage saute savanna savannah save saver saving savory saw sawdust sawhorse
        sawmill saxophone saxophonist say sayang sayaw saying sayo scaffold scaffolding scala scalable scalar scale scalene scales scallion scallop scan
        scandinavia scandinavian scanner scarce scarcity scare scarecrow scarf scarlet scarves scary scatter scavenger scenario scene scenery scenic scent
        schedule scheduler scheduling schema schematic scheme schnauzer schnitzel scholar scholarship scholastic school schoolbag schoolboy schoolhouse
        schooling schoolwork schoolyard science scientific scientifically scientist scifi scikit scissors sconce scone scoop scooter scope scorching score
        scoreboard scorecard scorer scorpion scotland scots scottish scout scrabble scramble scrap scrapbook scrape scraper scraping scratch screen screencast
        screening screenplay screensaver screenshare screenshot screenwriter screw screwdriver scribble scrimmage script scriptwriter scroll scrollable
        scrollbar scrub scrubber scrutinize scuba sculpt sculptor sculpture sdcard sdk sea seabed seabird seafood seafront seagull seahorse seal sealant
        sealer sealion seals seam seamless seamstress seaplane seaport sear search searchable seashell seashore seaside season seasonal seasoning seat
        seatbelt seating seattle seawater seaweed second secondary secondhand secrecy secret secretarial secretary section sector secure security sedan sedge
        sediment sedimentary see seedling seeing seek seem seemingly seen seersucker seesaw sega segment segundo seguro seiko seismic seldom select selection
        selective selector self selfie selfless sell seller sellers selling sells selpon semantic semento semester semicircle semicolon semiconductor
        semifinal seminar semolina send sender senior sennheiser sensation sensational sense sensible sensibly sensitive sensitivity sensor sensory sent
        sentence sentiment sentimental sentimo seo seoul separate separator sephora sepia sept september septic sequel sequence sequential serbia serbian
        serbisyo serendipity serene serial serialize serializer series serious serum servant serve server serverless service serviceable serving seryoso
        sesame session sessions set setback setter setting settle settler setup setyembre seven seventeen seventeenth seventh seventieth seventy several
        severe sew sewage sewer sewing seychelles shabby shack shade shadow shady shaft shake shaken shaker shaky shall shallot shallow shampoo shanghai shape
        shapeless share shareable shareholder shark sharp sharpen sharpener sharper sharpie shatter shave shaver shaving shawarma shawl she shear shed sheep
        sheepdog sheepskin sheer sheet sheetmusic sheetrock sheets shein shelf shell shellfish shelter shelve shelving shenzhen shepherd sherbet shield
        shields shift shifter shihtzu shiitake shim shimmer shin shingled shiny ship shipment shipping shipyard shirt shiver shock shocking shoe shoelace
        shoestring shogi shone shook shoot shop shopee shopify shopkeeper shopper shopping shore shoreline short shortage shortbread shortcoming shortcut
        shorten shorthand shortlist shorts shot should shoulder shouldn shouldnt shout shovel show showcase shower showerhead showers shown showroom showtime
        shrank shred shredder shrewd shriek shrimp shrink shrub shrubbery shrunk shuffle shut shutdown shutter shuttle shy si sibling sibuyas side sidebar
        sideboard sidecar sideline sidestep sidewalk sideways siding siemens sienna sieve sift sige sight sightseeing siglo sign signage signal signatory
        signature significance significant signpost signup siguro sila silangan silence silencer silent silhouette silica silicate silicon silicone silid silk
        silkworm silky sill silly silo silver silverware similar similarity simmer simple simpleng simplicity simplification simplify simplistic simply simula
        simulan simulate simulation simulator simultaneous sina sinabi sinara sinasabi since sincere sincerity sindi sindihan sine sing singapore singaporean
        singer singing single singleplayer singleton singsing singular sinhala sinigang sining sink sinkhole sino sinong sinturon sinubukan sinulid sinuman
        sinusoidal sip sir sira siren siri sirloin sisig sister sit sitaw sitcom site sitemap sitter situate situation six sixteen sixteenth sixth sixtieth
        sixty siya siyam siyamnapu siyudad sizable size sizzle skate skateboard skateboarding skater skates skating skechers skeleton skeptic skeptical sketch
        sketchbook sketchy skewer ski skier skiing skill skillet skillful skim skin skincare skinny skip skirt skoda sku skull skunk sky skydiving skylight
        skyline skype skyrim skyscraper slab slack slalom slam slang slant slap slate slavic sled sleek sleep sleeper sleepover sleepwear sleepy sleet sleeve
        sleeveless sleigh slender slept slice slicer slick slid slide slider slideshow slight slim slime slimy sling slingback slip slipcover slipper slippery
        slogan slope sloppy slot sloth slovak slovakia slovenia slovenian slow slug slugger sluggish slump slush sly small smart smartphone smartwatch smash
        smell smelly smile smog smoke smoky smooth smoothie sms smtp snack snail snake snap snapchat snapdragon snapper snappy snapshot snarky snatch sneak
        sneaker snickerdoodle snippet snooker snooze snorkel snorkeling snorkelling snout snow snowball snowboard snowboarding snowdrift snowdrop snowfall
        snowflake snowman snowmobile snowplow snowshoe snowstorm snowy snug so soak soap soapy soar soba sobra sobrang soc soccer sociable social society
        sociology sock socket sod soda sodium sofa sofabed soffit soft softball softdrinks soften softener software soggy soil solar sold solder soldering
        sole solemn solid solidarity solidify solitaire solitary solitude solo soloist solomon solstice solubility soluble solusyon solute solution solvable
        solve solvent solver somali somalia some somebody someday somehow someone something sometime somewhat somewhere son sonata song songbook songwriter
        songwriting sonic sony soon sooner soothe soothing sophisticated soprano sorbet sorghum sorry sort sorta sorter souffle sought sound soundbar
        soundboard soundcard soundcloud soundproof soundtrack soup sour source sourdough south southeast southern southward southwest souvenir souvlaki sow
        soy soybean spa space spacebar spacecraft spaceship spacing spacious spackle spade spaghetti spain spam span spandex spaniard spaniel spanish spare
        spareribs sparingly spark sparkle sparkling sparkplug sparks sparring sparrow sparse spatial spatula spawn spayed speak speaker spear spearmint
        special specialise specialist speciality specialization specialize specialty species specific specifically specification specify specimen speck
        spectacle spectacular spectator spectroscopy spectrum speculate speculation speculative speech speed speedboat speeding speedometer speedrun
        speedrunning speedy spell spellcheck spelling spelt spend spending spent sphere spherical spice spicy spider spigot spike spikes spiky spill spin
        spinach spindle spine spinner spinoff spiral splash splendid splinter split splitter spoil spoiler spoke spoken spokesman spokesperson sponge spongy
        sponsor sponsorship spontaneous spooky spool spoon sporadic spores sport sporting sportsman sportsmanship sportswear sporty spot spotify spotless
        spotlight spout sprang spray sprayer spread spreadsheet spring springboard springs springtime sprinkle sprinkler sprint sprinter sprinting sprite
        sprout spruce spun spur sqft sql sqlite sqm squad squall square squash squat squeak squeaky squeegee squeeze squeezer squid squirrel sriracha ssd ssh
        ssl ssn sss stability stabilize stabilizer stable staccato stack stackoverflow stadium staff staffing stage stagecraft stagger stain stainless stair
        staircase stairway stairwell stake stakeholder stale stalk stall stalls stamen stamina stamp stamps stance stand standalone standard standardize
        standby standing standpoint standstill standup staple stapler staples star starbucks starch stare starfish starling start starter startle startling
        startup starve state statement static station stationary stationery statistic statistical statistician stats statue status statute statutory stay
        stderr stdin stdlib stdout steadfast steady steak steakhouse stealth steam steamer steel steep steer steering stellar stem stencil step stepladder
        steppe stepper stepwise stereo stereotype stereotypical sterling stern stew stewardess stick sticker sticky stiff stiffness stihl stiletto still
        stimulate stimulus sting stingray stingy stipend stipulate stipulation stir stirfry stitch stock stockbroker stockholm stocking stocks stoichiometry
        stomach stone stonework stood stool stop stoplight stopover stopper stopwatch storage store storefront storeroom stork storm stormy story storyboard
        storybook storyline storyteller storytelling stove stovetop straight straighten straightener straightforward strain strainer strait strand strange
        stranger strap strata strategic strategically strategist strategy stratosphere straw strawberry stray streak stream streamer streaming streamline
        streamlit street streetcar streetlight streets strength strengthen strenuous stretch stretcher streusel strict stride strike striker strikethrough
        striking string stringent stringify strip stripe strive strobe strong stronger struck struct structural structure strudel struggle strum strumming
        strut stubborn stucco stuck stud student studio studious study stuff stuffing stuffy stumble stump stun stunning stunt stuntman sturdy style styles
        stylesheet styling stylish stylist stylistic stylus styrofoam sub subalit subaru subatomic subclass subcompact subconscious subcontract subcontractor
        subdirectory subdivision subdomain subfloor subfolder subject subjective sublease sublet subletting sublimation submarine submenu submerge submission
        submit submodule subnet subok subordinate subprocess subquery subrogation subscribe subscriber subscript subscription subsequent subset subsidiary
        subsidize subsidy substance substandard substantial substitute substitution substrate substring subtask subtitle subtle subtlety subtotal subtract
        subtraction subukan suburb suburban subway succeed success successful succession successive successor succinct succulent such suction sudan sudanese
        sudden sudoku suede suffice sufficient suffix sugar sugarcane sugary suggest suggestion suggestive suha suit suitability suitable suitably suitcase
        suite suka sukat sukli sulat sulfate sulfur sulfuric sultry sum sumac sumagot sumali sumama suman sumayaw sumbrero summarize summary summer summers
        summertime summit summon sumo sump sun sunbathe sunbeam sunbelt sunblock sundae sunday sundial sunflower sung sunglasses sunk sunken sunlight sunny
        sunrise sunroof sunroom sunscreen sunset sunshade sunshine super superb supercar superclass supercomputer superficial superfood superhero superior
        superiority superlative supermarket supernova supersonic superstar supervise supervision supervisor supervisory supot supper supple supplement
        supplementary supplier supply support supporter supportive suppose supposedly supreme surat surcharge sure surety surf surface surfboard surfer
        surfing surge suriname surname surpass surplus surprise surprising surreal surrealism surrender surround surrounding survey surveyor survival survive
        survivor susceptible sushi susi suspend suspender suspense suspension sustain sustainability sustainable sustainably susunod suv suzhou suzuki svelte
        svg swahili swallow swam swamp swampy swan swap swarm swarovski swatch sway swear sweat sweater sweatpants sweatshirt sweaty sweden swedish sweep
        sweeper sweet sweeten sweetener sweetheart sweetness sweldo swell swept swerte swift swiftui swim swimmer swimming swimsuit swimwear swine swing swipe
        swirl swiss switch switchboard switzerland swivel sword swordfish swords swore sworn swum swung sycamore sydney syllable syllabus symbol symbolic
        symbolism symbolize symmetric symmetrical symmetry sympathetic sympathy symphonic symphony symposium synchronization synchronize syncopation synergy
        synonym synonymous synopsis syntax synth synthesis synthesize synthesizer synthetic syria syrian syrup sysadmin system systematic systematically taas
        tab tabasco tabby tabi tabla table tablecloth tableclothes tablespoon tablet tabletop tableware tabo tachometer tack tackle taco tactful tactic
        tactical tactile tadpole taekwondo taffeta tag tagal tagalog tagaraw taglish tago tagulan tahi tahimik tahini taho tahong taiga tail tailgate
        taillight tailor tailpipe tailwind tainga taipei taiwan taiwanese tajikistan takal takbo takdang take takeaway taken takeoff takeout takeover taking
        takot taksi talaba talaga talambuhay talampakan talata tale talent tali talk talkative talker tall tally talo talon talong talyer tama tamad tamale
        tamang tamarind tambourine tame tamil tan tandem tangent tangerine tanggal tanggalin tanghali tanghalian tangible tangle tangy tanim taniman tank
        tanker tanktop tanong tanso tanungin tanzania tao taon taong tap tapa tape tapenade tapestry tapioca tapon tapos tapusin tar tara tarantula target
        tariff tarp tarpaulin tarragon tart tartar tasa task taskbar taste tasteful tasteless tasty tataas tatay tater tatlo tatlong tatlumpu tatsulok tattoo
        taught tauhan taun taupe tawa tawad tawag tawagan tax taxable taxation taxi taxicab taxpayer tayo tb tba tbd tbsp tcp tea teach teacher teaching
        teacup teak teakettle teal team teammate teamwork teapot tear teardrop tease teaser teaspoon tech technical technician technique techno technological
        technology tectonic teddy tedious tee teen teenage teenager teeth tehran teka tela telebisyon telecom telecommunication telegram telegraph telephone
        telepono teleport telescope televise television tell teller telnet telugu tempeh temper temperate temperature template tempo temporary tempting
        tempura ten tenancy tenant tend tendency tender tenderize tenderloin tenga tennessee tennis tenon tenor tense tensile tension tensor tensorflow tent
        tentative tenth tenure tepid terabyte teriyaki term terminal terminate termination terminology termite terno terrace terracotta terraform terrain
        terrarium terrazzo terrible terribly terrier terrific terrify territory terrycloth tesla tesseract test tester testflight testimonial testing tetris
        texas text textbook textile textual texture thai thailand than thank thankful thanksgiving that thatch thaw the theater theatre theatrical theatrics
        their them theme themselves then theorem theoretical theory there thereafter thereby therefore thermal thermodynamic thermometer thermos thermostat
        thesaurus these thesis they theyre theyve thick thicken thickness thigh thimble thin thing think thinker thinking thinkpad third thirst thirsty
        thirteen thirteenth thirtieth thirty this thistle thorn thorough those though thought thoughtful thoughtfulness thoughtless thousand thousandth thread
        three threshold threw thrift thrifty thrill thriller thrive thriving throat throne through throughout throughput throw throwback thrown thru thrust
        thu thumb thumbnail thumbtack thunder thunderbolt thunderstorm thursday thx thyme tianjin tibetan tick ticket ticketing tickle tictactoe tidal tide
        tidiness tidy tidying tie tiebreaker tier tiff tiger tight tighten tigil tikman tiktok tilapia tile tiling till tiller tilt timba timbang timber
        timberland timberline time timecard timeframe timeless timeline timeout timer timescale timeshare timesheet timestamp timetable timezone timid timing
        timog timor timpani timpla tin tinapa tinapay tindahan tindera tindero tinfoil tingin tingnan tinidor tinola tint tiny tip tipping tirahan tiramisu
        tire tireless tiring tissue tita titanium title tito titration tiya tiyan tiyo tls to toad toast toaster tobago toblerone tocino today toddler toe
        toefl toenail toffee tofu toga together toggle togo toilet toiletries token tokenize tokenizer tokyo told tolerable tolerance tolerant tolerate toll
        tomato tomorrow ton tone toner tonga tongs tongue tonic tonight tonne too took tool toolbar toolbox toolchain toolkit tooltip tooth toothbrush
        toothpaste toothpick top topaz topcoat topiary topic topology topping topsoil torch tore torn tornado toronto torque torso tortellini tortilla
        tortoise toshiba toss tostada total tote totoo toucan touch touchdown touchpad touchscreen tough toughness tour tourism tourist tournament tow toward
        towel tower towers towing town townhouse towns township toxic toy toyo toyota trabaho trace traceback tracing track tracker tracking trackpad tracksuit traction
        tractor trade trademark trader trading tradition traditional traffic tragedy trail trailer train trainee trainer training trait trak tram trampoline
        tranquil transaction transcend transcribe transcript transcription transfer transferable transferee transform transformation transformative
        transformer transient transistor transit transition transitional translate translation translator translucent transmission transmit transmitter
        transparency transparent transpile transport transportation trap trapezoid trapik trash trashcan travel traveler traveller travelling travertine
        trawler tray traysikel tread treadmill treasure treasurer treasury treat treatment treaty treble tree treehouse trek trekking trellis trello tremble
        tremendous tremolo tren trench trend trending trendy triangle triangular triathlon tributary tribute triceps trick trickle tricky tricycle trigger
        trigonometric trigonometry trillion trilogy trim trimmer trinidad trio trip tripadvisor triple tripod triumph trivet trivia trivial trod trolley
        trombone trombonist trophy tropical tropics trot trouble troubleshoot troubleshooter troubleshooting troublesome trousers trout trowel truck trucker
        true truetype truffle truly trumpet trumpeter trunk truss trust trustee trustworthy truth try tryout tsaa tshirt tsinelas tsismis tsokolate tsp
        tsunami tty tub tuba tube tubero tubig tubo tuck tue tuesday tug tuhod tuition tuko tula tulad tulak tulay tulip tulle tulog tulong tuloy tulungan
        tumakbo tumawa tumawag tumayo tumble tumbler tumingin tumulong tumultuous tuna tunay tundra tune tuner tungkulin tunic tuning tunisia tunisian tunnel
        tuntunin tupa tuple tupperware turbine turbo turbocharged turbocharger turbulence turf turfgrass turkey turkish turkiye turkmenistan turmeric turn
        turnaround turnbased turnilyo turning turnip turnkey turnout turnover turnpike turntable turo turon turquoise turtle turtleneck tuta tutor tutorial
        tutu tuvalu tuwid tuwing tuxedo tuyo tuyot tv twang tweak tweed tweet tweezers twelfth twelve twentieth twenty twice twig twilight twill twin twine
        twinkle twist twister twitch twitter two txt tycoon tying type typeface typescript typewriter typhoon typical typing typist typo typography tyre
        tzatziki ubas ube uber ubiquitous ubuntu udemy udon udp ufc uganda ugat ugly uhaw ui uk ukraine ukrainian ukulele ulam ulan ulap ulo ultimate ultra
        ultramarathon ultramarine ultrasonic ultraviolet umaga umakyat umalis umami umani umber umbrella umiinom uminom umiyak umpire umpisa umupo umuupa
        umuwi una unable unacceptable unan unang unanimous unattended unattractive unauthorized unavailable unavoidable unaware unbearable unbeatable
        unbelievable unbiased unbreakable uncanny uncertain uncertainty unchanged uncle unclear unclog uncomfortable uncommon unconditional uncooked uncover
        undecided undefined under underarmour underestimate undergo undergraduate underground underlayment underline underlying undermine underneath
        underpants underrated undershirt undersigned understand understandable understanding understated understeer understood undertake underwater underway
        underwear underwriter underwriting undesirable undo undone undoubtedly uneasy unequal unesco unethical uneven unexpected unfair unfamiliar unfavorable
        unfinished unfold unforeseen unforgettable unfortunate unfriendly unfurnished unggoy unhappy unhealthy unhelpful unicode unicorn unicycle unification
        unify unilateral unilever unimportant uninhabited uninstall uninstaller unintended unintentional uninterrupted union uniqlo unique unisex unit unite
        unity universal universe university unix unkind unknown unleaded unless unlike unlimited unload unlock unlucky unmute unnatural unnecessary unnoticed
        unopened unorganized unpack unpleasant unplug unpopular unprecedented unpredictable unprepared unproductive unprofessional unqualified unread
        unreadable unreal unrealistic unreasonable unrecognizable unrelated unreliable unresolved unresponsive unrestricted unsafe unsalted unscrew
        unseasonable unseen unsigned unsolicited unsolved unspecified unstable unstoppable unsubscribe unsuccessful unsuitable unsupported unsure
        unsustainable unsweetened untidy untie until untitled unto untouched untrue unusable unused unusual unveil unwanted unwelcome unwind unwrap unzip uod
        up upa upahan upang upbeat upbringing upcoming update upfront upgrade uphill uphold upholster upholstery upkeep uplands uplifting upload uploader upo
        upon upper uppercase upright ups upscale upset upside upstairs upstream uptime uptown upuan upward uranium urban urdu urge urgency urgent uri url
        uruguay uruguayan us usa usability usable usage usap usb usbc uscis usd use useful usefulness useless user username using usual utah utensil utf util utility
        utilization utilize utmost utos utter uuid uuwi uwi ux uy uzbek uzbekistan vacancy vacant vacate vacation vacuum vacuuming vague vain valence
        valentine valid validate validation validator validity valley valuable valuation value valve van vancouver vanilla vanish vanity vanuatu vapor vaporize
        variability variable variadic variance variant variation variegated variety various varnish vary vase vast vat vatican vault vba ve veal vector vegan
        vegas vegetable vegetarian vegetation veggie vehicle veil velcro velocity velour velvet vend vendor veneer venezuela venezuelan venice venison vent
        ventilate ventilation ventilator ventriloquist venture venue veranda verb verbal verbena verbose vercel verifiable verification verify vermicelli
        vermiculite vermilion vermillion vermont versace versatile versatility verse version versus vertex vertical very vespa vessel vest vet veterinarian
        veterinary via viable vibe vibrancy vibrant vibraphone vibrate vibration vibrato vice vicinity victory video videographer videography vienna vietnam
        vietnamese view viewer viewpoint viewport vignette vigor vigorous villa village villager vim vinaigrette vine vinegar vines vineyard vintage vinyl
        viola violet violin violinist vip virginia virtual virtualbox virtualization virtue virtuoso visa viscose viscosity vise visibility visible vision
        visionary visit visitation visitor visor visual visualization visualize vital vitality vitamin vite vivid vlan vlog vlogger vlookup vmware vocabulary
        vocal vocalist vocation vocational vodka voice voicemail voiceover void voip volatile volatility volcanic volcano vole volkswagen volleyball volt
        voltage volume volumetric voluntary volunteer volvo vortex voucher vowel voyage vpn vram vs vscode vue vulture vuvuzela wacky wafer waffle wag wage
        wagon wainscoting waist waistband waistcoat waistline wait waiter waiters waiting waitress waive waiver wakas wake wala walang wales walis walk
        walkable walker walking walkthrough walkway wall wallaby wallet wallpaper walls walmart walnut walo walong walrus waltz walumpu wand wander wanna want
        warbler warcraft wardrobe warehouse warm warmer warmth warmup warn warning warp warrantee warranty warsaw warthog was wasabi wash washable washbasin
        washcloth washer washing washington washroom wasn wasnt wasp waste wastebasket wasteful watch watchdog watcher watchmaker watchos water watercolor
        watercress waterfall waterfront watering watermark watermelon waterproof waterproofing waters watershed waterside waterway watt wattage watts wave
        wavelength wavy wax way wayfinding we weak weaken weakness wealth wealthy wear wearable weary weasel weather weatherproof weave weaver web webassembly
        webcam webcast webhook webinar webkit weblog webmaster webp webpage webserver website websocket webtoon webview wed wedding wedge wednesday weeding
        week weekday weekend weeks weeping weevil weigh weighing weight weightless weightlifter weightlifting weird welcome weld welder welding well wellbeing
        wellhead wellies wellness wells welsh went were weren werent west western westward wet wetland wetsuit weve wh whale wharf what whatever whatsapp
        wheat wheel wheelbarrow wheelbase wheeler when whenever where whereabouts whereas wherever whether whetstone which whichever while whilst whimsical
        whip whirlpool whirlwind whisk whisker whisper whistle white whiteboard whitelist whiten whitespace whitish who whodunit whoever whole wholesale
        wholesaler wholesome wholly whom whose why wick wicker wide widen widescreen widespread widget width wife wifi wig wii wika wiki wikipedia wild
        wildcard wildebeest wilderness wildfire wildflower wildlife will willing willingness willow wilt win winch wind windbreaker windchill windex windier
        winding windmill window windowpane windowsill windscreen windshield windstorm windsurf windsurfing windy wine wineglass winery wines wing wings
        wingtip wink winner winning winter winterize winters wipe wiper wire wireframe wireless wiring wisconsin wisdom wise wish wishlist wisteria witcher
        with withdraw withdrawn withdrew wither withhold withholding within without withstand witty wives wizard wobble wobbly wok woke woken wolf wolves
        woman wombat women won wonder wonderful wonderland wont wonton wood woodcarving woodcut wooden woodgrain woodland woodlands woodpecker woods woodwind
        woodwork woodworker woodworking wool woolen worcestershire word wording wordplay wordpress wordy wore work workable workaround workbench workbook
        workday worker workflow workforce workhorse working workload workman workmanship workout workplace worksheet workshop workspace workstation world
        worldwide worm worn worry worrying worse worsen worst worth worthwhile worthy would wouldn wouldnt wove woven wow wrap wrapper wrapping wreath wreck
        wrench wrestle wrestler wrestling wriggle wring wringer wrinkle wrist wristband wristwatch write writer writing written wrong wrote wrought wuhan
        wyoming wysiwyg xaml xbox xcode xiaomi xls xlsx xml xp xylem xylophone yacht yahoo yak yam yamaha yaml yan yangon yard yardstick yarn yarrow yata yawn
        yay yaya yeah year yearbook yearend yearn yeast yell yellow yellowing yellowish yelo yelp yema yemen yemeni yen yep yero yes yesterday yet yew yield
        yml yodel yoga yogurt yoke yolk york yoruba you youll young younger youngster your youre yourself yourselves youth youthful youtube youve yucca yummy
        yun yung yuzu zambia zara zebra zelda zenith zero zest zigbee zigzag zimbabwe zinc zinnia zip zipline zipper zither ziti zodiac zombie zone zoning zoo
        zoologist zoology zoom zsh zucchini zurich
        """)

    private static let doubles = split("""
        acacia acre alam alexa alley alling almond alto ama amaryllis amber america amethyst amin amos ang angeles apple april arbor archer arenas arizona
        armani arms arrow art ash asher asia aso aster atlas audi august austria autumn avenue ayan azalea baba baby backer bacon badger bago baily baker ball
        bang banks banner banning barangay barber barcelona bark barker barley barns basil bass basset bato battle bay bayan bayer beach beam bean bear beard
        beaver beavers bee beers begonia bell belling belo belt bench bender benin bentley benz berlin best bigger biggers bill billing billings bin bing
        birch bird bituin black blade bland blank blanks blaze blazer bleacher block blocker bloom blossom blue board boeing bohr bolt bond bonds bone bones
        bonnet book booker books boot booth boots border borders boring bosch boss boston bottoms bounds bower bowl bowler bowling box boxer boy boyer brace
        brain branch brand brandy brass braun brave brazil breeding breeze brewer briar brick bridge bridges brie bright brighter bringer britain broad
        broadway brook brooks broom brower brown browner browning brush bud buddy buenos bugatti bull bun bunch bunker bunny bunting burden burger burgundy
        burn burner burns bus bush butcher butter buttercup button buttons buzz cable cadence cage cairo cake camellia camp camper canary candy canning canter
        canyon captain card carder cards carnation carolina carpenter carrier carries carter cartier carver case cash castle catching cater cedar chad chalk
        chalker chambers champion chance chanel charger charity chart charter charters chase chaser cheek cheeks cherry chester chestnut chew chi chick chief
        childs chin china chip choice chow cinnamon citroen clapper clarity claude clay clear clementine clever cliff clinger clipper close closer cloud
        clover coaster coats codding coke coker cold colder collar collier colon columbia combs comely comer comfort cone conner constant cook cooks cool
        cooling cooper cope copper coral cord corder cork corker corn corner costa cotton couch count counts cousin cousins cove craft crafter crane crater
        cream creek crescent crew crews crisp cross crosser crow crowder crower crown cruise crumb crusher crystal cuba curl currier curry cutter cutting
        cypress daffodil dagat dagdag dahlia daisy dakota dallas dam dance dancer danger dark darling darter dash davao daw dawn day deal dealer deals dearing
        decker deeds dell denning dent denver destiny dial diamond diding diesel dieter dill din dior django dock dodge dogwood doll dollar dom don dot dove
        dover down downer downing downs drain draper drawer dream dresser drew drinker drive driver dropper drum dry duck dugger dull dune dust dusty dyer
        dyson eagle early earnest east eaves edge egger elder elk elm elmer emerald ending england english essence eucalyptus eve evens everest evergreen fair
        falcon falls fan fancy fanning fares farm farmer fast favors fears feather fell fellows felt fender fern ferrari fiddle fiddler field fielder fielding
        fields filler finch finder fine finger fish fisher flake fleeting flick flood flower flowers force ford forest forester forrest fort forte fortune
        foster fountain fowler fox foxglove frame france frances free freed freesia freezer french freshwater friend frier fries frog frost fry fudge fuller
        funk gable gainer gala gale galing game gardener gardenia garland gates gauger geller gemini gene geneva gentle georgia geranium german germany
        gibbons gift gillette ginger ginto glad gladiolus glass glaze glazer glory glover go gold golden golding good goodly goto graber grace grant grass
        gravel gray green greener greer greeting grim grinder groom groover gross grove grover groves gubat gucci guess guesser guest gum guy haddock hailer
        hair hall halo ham hammer hampshire hand handler hands handy hang happy harbor harden harder hardin harding hardly hare harmony harp harper harvest
        hass hatch hatcher hater hatter hauler haven hawk hawker hawks hawthorn hay hays hazard head healer heard heart heater hedges held helper herb herd
        herder hering heritage hero heron herring hertz hess hibiscus hide high highlands hill hills hillside hilton hitter ho hobby hoe holder holding
        holiday holland holly homely homer honda honey hong honor honour hood hook hooks hooper hoops hoover hope hopper hopping horn horner horning hosteller
        hotter house householder houser houston hoy huber hue huling hull humble hummer hung hunt hunter hurdle husband hyacinth iba ilan ilog im ina
        independence india indiana indie indigo infinity inting ion ireland irises irons isla israel ito ives ivory ivy jacaranda jack jacks jade jamaica jan
        janeiro jared jasmine jazz jean jeans jersey jet jewel jobs joiner jolly jordan journey joy jump jumper jun june junior juniper junker kale kawasaki
        kay kaya keen keeper keepers keeping kellogg kelvin kenya kettle key keys kia kicker kidlat kin kinder king kingfisher kiss kisser kit kitchen
        kitchens kite kitty knight ko kong kung labrador lake lakes lakeside lamb lamborghini lan land lander lane lang langit lao lap larch later lavender
        law laws lay leader leaf leak leaning leap leaver legacy legend lemon lemons lever levy lie light lila lilac lily lime line link lion lisbon lister
        little llamas loader lock locker lodge lola london long looker lot lotus loud love lovely loving low lower loyal luck lucky lux lyric mabait mabuti
        mac madding madrid maganda magic magnolia magnolias maier main major majors malapit malinis mallard man manga mangrove mani manning manor map mapa
        maple maples mar marble march marigold marina mark marker market marks marlin marriott mars marsh mas maserati masipag mast masters mat mata matalino
        matanda mats max may mayer mayo mays mcdonalds meadow meadows means melody melon mender mercedes merchant merit merry mesa messer midnight milan miles
        mill miller mills miner minh minor mist misty mix mixer mo mocha mock mon money mong montana montreal moody moon moor morales morning moss moulding
        mount mounts mower muna mustard my nail nailer nan naser nasser nations neat neighbors netter nettles nevada newton ng ngo nice nickel nina noble noon
        north null nurse nutter oak oaks ocean olds oleander olive oliver onyx orange orchard orchid organ osaka oslo osprey overall oxford oyster pace pack
        packer paddock page painter pair palace palm palmer pan panalo pancake pang panos pansies paras paris park parker parks parsley pascal pass pat patch
        pate patience pating pato paulo paver peace peach peacock peak peaks pear pearl peel peeler peg pelican penny peony peoples pepper peppers per perl
        person peter petersburg petty petunia peugeot pheasant philips phoenix piano picker pickering pickle pickles pierce pili pillow pine pines ping pink
        pinto pip piper pitcher place plank plant plater player plaza pledger plum plumb plumber plummer po poet poinsettia poland pole pond ponder pool poor
        poplar popper poppy porsche porter porto portugal post potter pound pounder pounds power powers prada precious presser price pride prime primrose
        prince princess prior profit prosper prosser proud pula puno purok puti quail quarry quartz queen quest quezon quick quiet quill quilter racer raider
        rain rainbow rainer rains raiser raisin ram ran ranger raven ray razor read reader reading record red redding redwood reed reef register rein reiner
        remedy renault render rentas rhode rhodes rice rich riddle ridge riding ridings rimmer rin ring ringer rio rios ripper risk ritz river rivers
        riverside roach road roads robin robins rock rocks rocky rod roll roller rolling roman rome rook rooks root roper rosas rose rosemary roses round
        rounder rounds roux row rower royal ruby rule rush rusher rushing rust rusty rutter sabado sack sacks saddler saffron sage said sailor sala salamat
        salas sale sales salita salmon salt salter salvador sample samples sana sandalwood sander sanders sands sandy sang santiago sapphire sari satin
        savannah savory saw sayed sayer scales scarlet scholar scotland scout seal sealer seals sears seaside see self seller sellers sells seo session
        sessions setter settle settler settles shade shadow sharp sharper shaver shearer shears shed sheets shell shepherd shields shim shin ship shoe shook
        shore short shorts showers shy siemens sienna silas silk sills silver silvers sincere sing singer singleton sink siri sit sitter skates skinner skip
        skipper sky slack slate slater sleeper sleet slicer sly small smalls smart smoker snow so solomon son song sonic southern sow sower spain sparks
        sparrow speaker spear spears speed spell spelling spender spicer spike spikes spiller spinner spooner spring springer springs sprinkle spruce stack
        stair stalls stamper stamps stapler staples star starling steamer steel steeler sterling stern sticker stiff still stock stocker stocking stocks stone
        stoner stopper storer storm story stover strain strand strange straw street streeter streets stringer strong stump styler styles subdivision sum
        summer summers summit sun sunflower sung sunny sunrise sunset sunshine supper suzuki swallow swan swanner sweat sweet sweeting swift swimmer sword
        swords sycamore sydney symphony tack tailor talker tall tally talon tan tanner tao tara taster teal teddy tee teller tennessee terrace tesla tester
        thai thatcher thin thinker thorn thrift thu tiger tiller tin tipping tito toller ton topaz topper tower towers towner towns toy toyota trace trader
        trail trainer treader treasure treat trimmer trinidad triumph trotter trout true tuck tucker tulip tune tuner turner turo turquoise twilight twining
        twister ulan una unique unity urban uri uy valentine valley van veal vegas velvet venice verbena versace vest vice vienna viewer villa village viner
        vines vineyard vining viola violet virginia virtue vital vue wager wagoner waiters waits wales walker wall waller walling walls walnut waltz warner
        wash washer washington watcher waters watt watts wax way weathers weaver webber weber wedding wedge weeks weller welling wells welsh west whale wheat
        wheeler whistler white whiting wicker wicks widener wild wilder wilding will willing willow wills win wind winder wine wines wing winger wings winner
        winning winter winters wire wisdom wise wisher wisteria witcher withers wolf wonder wood wooden wooding woodland woodlands woods wooler word worker
        workman worth worthing worthy wrinkle yam yamaha yan yarn yarrow yell yellow yen yew yielding york you young younger yun yung zara zelda zinnia zurich
        """)
}
