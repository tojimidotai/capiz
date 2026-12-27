import Foundation

// The list of common words (`ChatCommonWords`): what stands in it, what an ending may do, and that no name passes as a common word unseen.

func testWords() {
    func has(_ word: String) -> Bool { ChatCommonWords.has(Array(word.utf8)) }
    func isDouble(_ word: String) -> Bool { ChatCommonWords.isDouble(Array(word.utf8)) }
    func split(_ text: String) -> [String] { text.split(whereSeparator: \.isWhitespace).map(String.init) }

    let start = ProcessInfo.processInfo.systemUptime
    _ = has("tenant") || isDouble("tenant")
    let first = (ProcessInfo.processInfo.systemUptime - start) * 1000
    check(first < 20, "the first word takes \(first) ms")
    print("  the first word: \(String(format: "%.1f", first)) ms")

    // Everyday searches
    for line in ["best laptops for college students under", "security deposit limit law landlord tenant lease renewal notice clause", "how to fix a leaking faucet", "weather forecast tomorrow",
                 "iphone samsung toyota python windows youtube", "cheapest flights from manila to tokyo in december", "stopped making larger cities easily boxes dishes potatoes cheaper biggest",
                 "is it safe to eat rice after two days", "paano magluto ng adobo", "magkano ang bigas ngayon", "warranty insurance invoice tax contract", "kitchen renovation cost per meter",
                 "learning swimming running hotter prettiest nicely tried trying dropped"] {
        for word in split(line) { check(has(word), "is common: \(word)") }
    }
    // An ending alone makes no word, nor does a piece of one
    for word in ["", "s", "es", "ing", "ly", "ings", "xs", "tenan", "tenantss", "laptopss", "iphone17", "17", "tén", "\u{FF}"] { check(!has(word), "is not common: \(word)") }

    // Left out on purpose
    for word in split("""
        abort aborted abortion abscess abuse abused abuser abusive accusation accuse accused acetaminophen ache acne acquit acquitted activism activist
        activists acupuncture addict addicted addiction adhd adopt adopted adoption adoptive adultery advil affair affairs affidavit affidavits agnostic aids
        alcoholic alcoholism alfa alibi alimony allah allergen allergic allergies allergy alpha altar alzheimer alzheimers amen ammo ammunition amoxicillin
        amputation amputee anaemia anarchist anarchy anemia anesthesia aneurysm angel angels angina annul annulled annulment anorexia anorexic antacid
        antibiotic antibiotics antidepressant antihistamine antiviral anxiety apostle appeal appendicitis arbitration armies army arraignment arrears arrest
        arrested arrests arrhythmia arsenic arson arsonist arthritis arthrosis aspirin assassin assassination assault assaulted asthma asthmatic asylum
        atheism atheist atrial attack attorney attorneys autism autistic autopsy bacteria bacterial bail bailiff bald ballot ballots bankrupt bankruptcies
        bankruptcy baptism baptist baptize baptized barrister bedridden beg beggar bequest bible bigamy biopsies biopsy bipolar birth births bisexual bishop
        bishops blackmail bladder bleed bleeding bless blessed blessing blindness blister blisters bloating blood bloodwork bloody bomb bomber bombing bombs
        borrowed borrower borrowers bowel bravo breast breastfeed breastfeeding breasts bribe bribery bribes bride broke bronchitis brothel bruise buddha
        buddhism buddhist buddhists bulimia bulimic bullet bullets burglar burglary burial buried burqa bury caesarean campaign campaigner cancer candidate
        candidates cannabis capitalism capitalist carcinoma cardiac cardiologist cardiology cartel casino cataract cataracts cathedral catheter catholic
        catholics celiac cemetery cesarean chancellor chapel charlie cheating chemo chemotherapy chickenpox childbirth chlamydia cholera cholesterol christ
        christian christianity christians church churches cirrhosis clergy clot cocaine coffin colitis collateral colonial colonies colonoscopy colony coma
        comatose communion communism communist communists concussion condom condoms confess confession confessional congregation congress congressman
        congresswoman conservative conservatives constipated constipation constituent constitution constitutional contagious contraception contraceptive
        convent convict convicted conviction convictions convulsion cop cops corona coronavirus corpse corrupt corruption cough counsel counseling counselling
        counselor counterfeit coup court courthouse courts covid cramp cramps creditor creditors cremation crime crimes criminal criminals cripple crippled
        crohn crook crucifix crusade crutch crutches cuddle culprit cult custodial custody cyst cysts dagger dating deacon dead deadly deaf death deaths debt
        debtor debtors debts deceased defaulted defaulting defendant defendants defibrillator dehydration delinquency delinquent delirium delta delusion
        dementia democracy democrat democratic democrats demon demonstrator dengue deport deportation deported deposition depressed depression dermatitis
        detective detox devil diabetes diabetic diagnose diagnosed diagnosis diagnostic dialysis diarrhea diarrhoea dictator dictatorship die died dies
        disabilities disability disabled disease dismissal dismissed disorder divine divorce divorced divorcee divorces diwali dizziness dizzy dosage dose
        doses dosing dowry drug drugs drugstore dwarf dying dystrophy easter ebola echo ecstasy eczema edema eid elect elected election elections electoral
        elope embezzle embezzlement embolism embryo emigrant empire endometriosis endoscopy enema epidemic epilepsy epileptic erection erotic escort escorts
        estrogen ethnic ethnicity evangelical evict evicted eviction evictions evidence ex explosive explosives extort extortion faction fainting faith
        faithful fascism fascist fasting fatigue felon felony feminism feminist fentanyl fertility fetish fetus fever feverish fiance fiancee fibroids
        fibromyalgia firearm firearms fired flirt flu foreclose foreclosed foreclosure forge forged forgery foxtrot fracture fractured fraud frauds fraudulent
        fugitive funeral funerals fungus gamble gambler gambling gang gangrene gangs gangster garnishment gastric gastritis gay gays gender genital genocide
        glaucoma glucose god goddess goddesses gods gonorrhea gospel gout governor governors grave graves guardian guardianship guilt guilty gun guns gunshot
        gynecologist gynecology hack hacked hacker hackers hacking halal hallucination handcuff handcuffs hanukkah harass harassed harassment headache heal
        hearing hearings heartburn heaven heir heirs hell hematoma hemorrhage hemorrhoid hemorrhoids hemp hepatitis hernia heroin herpes heterosexual hiccup
        hijab hijack hindu hinduism hindus hiv hives holy homeless homelessness homicide homosexual hooker hormone hormones hospice hospitalized hostage
        hostages hpv hymn hymns hypertension hyperthyroid hypochondriac hypotension ibuprofen icu ill illegal illegally illness imam immigrant immigrants
        immigrate immigration immune impeach impeachment implant implants impotence impotent incense incontinence indicted indictment infarction infected
        infection infectious infertile infertility infidelity inflamed inflammation inflammatory influenza inhaler inherit inheritance inherited inject
        injection injunction injure injured injuries injury inmate innocence innocent insanity insolvency insolvent insomnia insulin insurgent intensive
        intercourse intimacy intimate intoxicated intruder invade invasion irritable islam islamic itch itching ivf jail jailed jaundice jehovah jesus jew
        jewish jews judaism judge judged judgement judges judging judgment judicial juliet juliett juries jurisdiction juror jury kidnap kidnapped kidnapping
        kidney kidneys kill killed killer killing kills kilo kilos kink koran kosher lactose launder laundering lawsuit lawsuits lawyer lawyers laxative
        layoff leftist legislature lender lenders lent lesbian lesbians lesion lesions leukemia lgbt lgbtq liberal liberals libido lice lien liens lima limp
        lingerie litigant litigate litigation liver livers loan loans lobbying lobbyist lobotomy loot looted looting lover lovers lump lumps lung lungs lupus
        lutheran lymphoma mafia magistrate malaria malignant manhunt manslaughter marijuana marines marital marriage marriages marxist mastectomy maternity
        mayor mayors measles medic medical medicate medicated medication medications medicine medicines melanoma meningitis menopause menstrual menstruation
        messiah metastasis metformin meth methadone methamphetamine methodist midwife migraine mike military militia minister ministers ministry miscarriage
        miscarry misdemeanor missing mission missionary mistress mob mohammed molest molested monarch monarchy monastery monk monks mormon morphine mortgage
        mortgages mortuary mosque mosques mourn mourning mugging mumps murder murdered murderer murders muslim muslims mute naked narcolepsy narcotics
        nationalist nausea nazi nazis nerve neuropathy newborn nosebleed nude nudes nudity numb numbness nun nuns obese obesity obituary obsessive
        obstetrician occult offence offender offense ointment oncologist oncology opiate opioid orgasm orphan orthodox oscar osteoporosis outlaw ovaries ovary
        overdose overdosed overdraft overdue ovulation owe owed owing oxycodone pacemaker pain painful painkiller palliative pancreas pandemic panic panties
        papa paracetamol paradise paralegal paralysis paralyzed paranoia paranoid paraplegic parasite parkinson parkinsons parliament parliamentary parole
        passover pastor pastors paternity patients patriot pawn pawnshop payday penicillin penis perjury perscription pharmaceutical pharmacist pharmacy piles
        pilgrim pilgrimage pill pills pimple piracy pistol placebo plague plaintiff plea plead pneumonia poison poisoned poisoning police policeman
        policewoman polio political politically politician politicians politics poll polls polyp polyps pope porn pornography postpartum poverty pray prayed
        prayer prayers praying prays preach preacher pregnancies pregnancy pregnant premier prenup prenuptial prescribe prescribed prescription presidency
        president presidential presidents priest priests prison prisoner prisoners probate probation propaganda prophet prosecute prosecuted prosecuting
        prosecution prosecutor prostate prostitute prostitution protest protestant protester protesting protests prozac psalm psoriasis psychiatric
        psychiatrist psychiatry psychologist psychology psychosis psychotherapy psychotic ptsd puberty pus quarantine quebec queer quran rabbi rabies racial
        racism racist radiotherapy rally ramadan ransom rape raped rapist rash rebel rebellion rebels redundancy referendum reflux reformation refugee
        refugees regime rehab reign relapse religion religions religious remarried remission repay repayment repossess repossessed repossession republican
        republicans respirator restraining reverend revolution revolutionary rifle righteous rightist riot riots ritual rob robbed robber robbery robs romeo
        rosary rubella sabbath sacred saint saints salvation sanction sanctions satan satanic scabies scam scammed scammer scams scar scars schizophrenia
        schizophrenic sclerosis scoliosis scripture sedative seduce segregate segregation seizure seizures senate senator senatorial senators senile sensual
        sentenced separated separation sepsis sermon settlement settlements sex sexes sexting sexual sexuality sexy shingles shooting shoplift shoplifter
        shoplifting shrine shutoff sick sickness sierra sikh sin sinful sinner sins sinusitis slave slavery slaves smuggle smuggler smuggling sneezing sniper
        sober socialism socialist soldier soldiers solicitor soul souls spasm sperm spiritual spleen spouse sprain spy stab stabbed stabbing stalker stalking
        statin std steal stealing steals stepdaughter stepfather stepmother stepson sterile steroid steroids stillbirth stole stolen strangle stress stripper
        stroke strokes subpoena sue sued sues suicidal suicide suing summons surgeon surgeries surgery surgical surrogacy surrogate suspect suspected suspects
        suspicion suspicious swelling swollen symptom symptoms synagogue syndrome syphilis syringe tango tangos temple temples terror terrorism terrorist
        terrorists testament testified testify testimonies testimony testosterone tetanus theft thefts theology therapeutic therapies therapist therapy thief
        thieves threat threaten threats thrombosis thug thyroid tonsillitis toothache torah trafficker trafficking trans transfusion transgender transplant
        trauma traumatic tremor trespass trespassing trial trials tribal tribe tribes tribunal trimester troop troops tuberculosis tumor tumors tumour tylenol
        typhoid ulcer ulcers ultrasound unconscious unemployed unemployment unfaithful uniform unlawful unpaid urinary urine usury uterus vaccinate vaccinated
        vaccination vaccine vaccines vagina valium vandal vandalism vasectomy vegetative verdict verdicts vertigo viagra vicar victim victims victor villain
        violation violence violent viral virgin virginity virus viruses vomit vomited vomiting vomits vote voted voter voters votes voting vow war warfare
        warrant warrior wars wart warts weapon weapons weed wheelchair wheezing whiskey whisky widow widower witch witchcraft witches withdrawal witness
        witnesses worms worship wound wounded wounds xanax xray yankee yankees zen zoloft zulu
        """) { check(!has(word), "left out: \(word)") }

    // Names: unknown, or known as a name as well
    func isSeen(_ name: String) -> Bool { !has(name) || isDouble(name) }
    // Words first. As a name they say nothing by themselves, and no search works without them
    let small: Set = ["an", "can", "do", "he", "to"]
    let surnames = split("""
        abad abadilla abalos abate abbas abbasi abbott abboud abdallah abdi abdulla abdullah abdulrahman abe abebe abel abella abellana abenojar abramov
        abrams abrenica abreu abu abueva acevedo acharya achebe acker acosta adachi adair adams adamski adebayo adel adeyemi adkins adler adriano afolabi
        afridi agarwal agbayani agcaoili aggarwal aglipay agnelli agoncillo agu aguero aguilar aguinaldo aguirre ahluwalia ahmad ahmadi ahmed ahn ahuja
        ainsworth akhtar akinyi akiyama akram alam alano alarcon albanese albrecht alcala alcantara alcaraz alderman aldridge alegre alejandro alexander
        alfonso ali allen allison almario almeda almonte alonso alonzo alston alvarado alvarez alves alwan amadi amador amaral amato ambrosio ames amin amir
        amiri amparo an anand andersen anderson andersson ando andrade andreev andrews ang angel angeles angelopoulos ansari antonio antonov anwar aoki
        aparicio apostol appleton aquino aragon arai araki araneta archer arcilla arellano arevalo arias armas armour armstrong arndt arnold arora arrow
        arroyo arya asad asano asante ash ashby asher ashley ashraf ashton aslam assad asuncion atef atienza atkins atkinson atwood aubert austin austria
        avalos avery avila avraham awad awan ayala aydin ayers ayodele ayoub azam aziz azoulay baba babu bacani bach bachmann backer bacon badawi badger bae
        baek baer bagatsing baghdadi bai bailey bain baird bajaj baker bakir bakshi balagtas balan baldwin ball ballard balogun baltazar banaag banal banda
        bandyopadhyay banerjee banh banks banner bansal banzon bao baptiste barakat baranov baranowski barber barbier barbieri barbosa bark barker barley
        barlow barnes barnett barns baron barone barr barrera barrett barrios barron barros barrow barry barth bartlett bartolome barton bashir basile basilio
        bass bassett basu bateman bates batista batra battaglia battle batungbakal bauer baum baumann bautista baxter bayani bayer beach beam bean bear beard
        beasley beaumont beaver becerra beck becker beckett beckmann bedi bee behrens bell bellamy bellini bellows belmonte belov beltran ben bender benedetti
        benitez bennett benoit benson bentley benton berg berger bergman bergmann bergstrom bernabe bernal bernard bernardi bernardo berry berryman bertrand
        besson best bhandari bhardwaj bhat bhatia bhatt bhattacharya bhatti bianchi bianco biermann biggs binay birch bird bischoff bishara bishop biswas
        biton black blackburn blackmore blackwell blade blair blake blanc blanchard blanco bland blank blanks blevins bliss block blood bloom blue blum blunt
        boateng boatman boatright bock boehm bogdanov boggs bohm bolivar bolt bolte bolton bond bondoc bonds bone bones bonifacio bonner bonnet book booker
        books boone boot booth boots borg borisov borja borkowski borromeo bosch bose boss bottoms boucher bourgeois boutros bowden bowen bower bowers bowes
        bowl bowles bowling bowman boyd boyer boyle brace bradford bradley bradshaw brady branch brand brandt braun bravo bray brennan breuer brewer brewster
        brewton brice bridge bridges briggs bright brink brinkmann briones bristow britton broad broadway brock bronson brook brooks broom brown browning
        bruce brun brunet bruno bryan bryant buchholz buck buckley buckner bucks budd budiman buenaventura bueno bui bull bullock bumatay bunag bunting bunyi
        burch burdick burger burgess burgos burke burks burn burnett burns burr burris burrows burt burton busby busch bush bushell bustamante butcher
        butt butter butterfield buttons byers bykov byrd byrne byun caballero cabral cabrera cade cage cai cain caldeira calder calderon caldwell calhoun calingasan
        callahan calvo camacho camp campbell camper campos can canlas cannady cannon cano canter cantrell cantu cao capili capulong caputo caraan carbone card
        cardenas cardoso cards carey cargill cariaga carino carlin carling carlisle carlos carlson carman carney caron carpenter carpentier carpio carr
        carrasco carreon carroll carson carter cartwright caruso carvalho carver casas case casey cash casillas cassidy castaneda castellanos castillo castle
        castro catacutan cater cattaneo cayabyab cayetano celestino celik cerny cervantes cha chadha chaffin chaiyasit chakraborty chalk chamberlain chambers
        champion chan chance chandler chandra chaney chang chao chapman chappell charles charoen chase chatterjee chau chaudhary chaudhry chauhan chavez
        chawla cheek cheeks chen cheney cheng cheon cherry cheung chevalier chew chiang chiba chick chien childers childs chilton chin china ching chiu cho
        choe choi chong chopra chou choudhury chow chowdhury christensen christian christiansen chu chua chukwu chun chung church churchill cinco cintra
        ciriaco clapp clapper clark clarke clay claypool clayton cleaver clement clemente clements clemons cleveland clever cliff clifton cline close cloud
        clough clover co coates coats cobb cochran cock cockburn coelho coffey coffin cohen cojuangco coke coker colby cold cole coleman coley colin collar
        collier collins colombo colon combs comer compton concepcion conde cone conley conn connell conner conrad constantino conti contreras conway cook
        cooke cool cooley coombs cooper cope copeland coppola corbett corbin cord cordero cordova corleone corn cornell cornish cornwell coronel corpuz correa
        cortes cortez cosentino costa costantini cotton couch cousins covey cowan coward cowell cowper cox crabtree craft craig crane craven crawford cream
        creed creek crisostomo crisp cristobal critchfield crocker croft crook crooks crosby cross crouch crow crowe crowley crown cruise crum crump cruz
        cuenca cuevas cui cullen cummings cummins cunanan cunha cunningham curl currier curry curtin curtis custodio cutler cutter dabrowski dacanay dahan
        daher dahl dai dalal dale dalisay dalton daly damico dancer dang danger daniel daniels danso dantes dar dark darling darwish das dasgupta dash datta
        datu daugherty davenport david davidson davies davis daw dawes dawson day dayan daye dayrit deacon dean deangelis decker deeb deeds deere deguzman
        dekker delacroix delacruz delapena delarosa delgado dell delosreyes delossantos delrosario deluca demir dempsey deng denham denis dennis dent denton
        deocampo derby desai desantis descartes deschamps deshmukh deshpande devi devine dewan dhar dhawan diallo diamond dias diaz dick dickens dickerson
        dickey dicks dickson dietrich dijkstra dill dillard dillinger dillon dimaano dimaculangan dimagiba dimayuga ding dinh dinkins diop dirks dixit dixon
        dizon do doan dodd dodge dodson doe dogan doi dolan doll dollar domingo donaldson dong donovan dorn dorsey dotson dougherty douglas dove dowd dowdy
        dowling down downes downey downing downs doyle drake draper draughn dray dresser drew drexler drinkwater driscoll driver drummond dry du duan duarte
        dubey dubois duck duckworth dudley duenas duff duffy dufour duke dumas dumlao dumont dunbar duncan dunham dunlap dunn dunning duong dupont dupuis
        duque duran durand dutta dutton duval dvorak dy dyer eagle earl earle early earnest eason east easter eastman easton eastwood eaton ebert echiverri
        eckert eddy eden eder edge edison edmonds edwards egger egorov ehlers eid ejaz ejercito eklund elamin elder eliyahu elizalde elkins elliott ellis
        ellison elm emerson encarnacion endo engel engels england english enrile enriquez eom epps erdogan erickson eriksen eriksson ernst escalante escobar
        escudero esparza espina espino espinosa espinoza espiritu esposito esquire estacio esteban estes estrada estrella etienne eugenio evangelista evans
        everett ewing eze fabbri fabre fadel fahmy fairchild fajardo falcon falk fallon fan fang fanning farah faraj fares farias farina farinas farley farmer
        farooq farouk farr farrell fass fast faulkner faure faust fawcett fay feather fedorov feldmann feliciano felipe fellini fellows fender feng ferguson
        fern fernandez fernando ferrara ferrari ferraro ferreira ferrell ferrer ferri fiedler field fielding fields figueroa finch finger fink finley finn
        finney fiore fischer fish fisher fitch fitts fitzgerald fitzpatrick flagg flake flanagan flanders flax fleischer fleming fletcher flint flood flor
        florendo flores flower flowers floyd flynn foley fong fonseca fontaine fontana fontanilla foo foote forbes force ford foreman forest forester forge
        forrest forster fort fortune foster fountain fournier fowler fox foy france francis francisco franco francois frank franke franklin franks frazer
        frazier freed freeman freese freitas french freund frias friedman friedrich friend fries frisch fritz frolov fromm frost fry frye fu fuchs fudge
        fuente fuentes fujii fujimoto fujita fujiwara fukuda fuller fulton fung funk fuqua furlong furman gable gabriel gaddi gagarin gage gaillard gaines
        galang gale galindo gallagher gallant gallardo gallegos galli gallo galloway galvan gamble gamboa game gan gandhi ganguly gant gao garcia gardner garg
        garland garner garnett garnier garrett garrido garrison garry garza gaskill gaskins gaspar gatbonton gatchalian gatdula gates gatti gauthier gautier
        gay gaylord ge gebre genovese gentile gentry george georgiou gerard gerber gerlach geronimo ghanem ghosh giang gibbons gibbs gibson gift gil gilbert
        giles gill gilliam gilmore giordano girard giraud giuliani gladstone glass glaze glazer glenn glover go goel goff gokhale gold goldberg golden golding
        goldman goldsmith goldstein golubev gomes gomez gong gonzaga gonzales gonzalez goo gooch good goode goodman goodwin gorbachev gordon gore goss goto
        gottlieb gould gowda goyal grace grady graf graham granger grant grasso grave gravel graveley graves gray grayson greco green greenberg greene
        greenfield greenlee greenway greenwell greenwood greer gregorio gregory greve gribble grice grier griffin griffith grigsby grimaldi grimes grimm
        grindle gross grove grover groves grubb grubber grubbs gruber gu guan guerin guerra guerrero guess guest guevarra guha guillaume guillot guimaraes
        guinn guinto gulati gulley gunawan gunn gunter gunther guo gupta gustafsson guthrie gutierrez guy guzman gwak gyasi ha haas haase habermann habib
        hackett hadad haddad haddock hagen haggard hahn hailey haines hairston hakim halabi hale haley halili hall halstead ham hamad hamada hamdan hamid
        hamilton hamm hammer hammond hampshire hampton hamza han hancock hand haney hanks hanley hanna hanover hansen hanson hansson hao hara harada harbin
        hardin harding hardy hare hargrove hariri harlan harley harlow harmon haroun harp harper harrell harrington harris harrison hart hartley hartman
        hartmann harvey hasan hasegawa hashem hashimoto hashmi hassan hastings hatch hatcher hatchett hatem hatfield hathaway haupt haven hawk hawkins hawks
        hawley hawthorne hay hayashi hayden hayes haynes hays haywood hazard hazel hazelwood he head healy heard hearn heart heath heather heaton heck hedges
        heinrich heinz held helm helms helmut hemphill henderson hendricks hendriks hendrix henry hensley henson heo herbert herd heredia herman hernandez
        heron herrera herring herrington herrmann herzog hess hesse hester hewitt hewlett hickey hickman hickory hicks hidalgo hidayat higashi higgins
        hightower hijazi hildebrand hill hilliard hillman hilton hines hinton hirano hirata hirsch hitchcock ho hoang hobbs hobson hodge hodges hodgson
        hoffman hoffmann hofmann hogan hohn holbrook holcomb holden holder holiday holland holliday hollingsworth hollis hollister holloway holly holm holman
        holmberg holmes holt honasan honda honey honeycutt hong hood hook hooker hooks hooper hoops hoover hope hopkins hopper horn horne horner horsley
        horton horvat hoshino hoskins hossain hosseini hostetler hou hough house houser houston howard howe howell howland hoyt hsieh hsu hu huang hubbard
        huber hubert huddleston hudson huerta huff huffman huggins hughes hui hull humble hume hummel hummer humphrey hung hunt hunter huntley hurd hurley
        hurst hurt hussain hussein hutchins hutchinson hutchison hutton huynh hwang hyatt hyde hyun ibarra ibrahim idris iglesias ignacio igwe ikeda ilagan im
        imai imran ingram inman inocencio inoue ionescu iqbal irons irvin irving irwin isaacs ishida ishii ishikawa isidro islam ismail issa ito ivanov
        iverson ivey ivy iwasaki iyengar iyer jabbar jaber jacinto jack jackman jacks jackson jacobs jacobson jaeger jafari jager jahn jain jamal james jamil
        jang jansen janssen jaramillo jarvis javed javier jeans jeffers jefferson jeffries jenkins jennings jensen jeon jeong jernigan jessup jewel jewell jha
        jia jiang jiao jimenez jin jo joaquin jobe jobs johansen johansson johar johns johnson johnston joiner jolly joly jones joo jordan jose joseph joshi
        joy joyce joyner juan juarez juco judd judge jun jung junker justice justus kaiser kakkar kale kamal kamara kamath kamau kaminski kane kaneko kang
        kapadia kapoor kapur karam karim karimi karlsen karlsson karpov kassab kassem kastner kato katz kaufman kaul kaur kawaguchi kawasaki kay kaya kazi
        kearney keating keeler keeling keen keene keita keith keller kelley kellogg kelly kelsey kemp kendall kennedy kent kenyatta kern kerns kerr kessler
        key keys khalid khalifa khalil khan khanna khatib khatun khawaja khoury khurana khuu kidd kieu kikuchi kilic kim kimball kimble kimbrough kimura
        kincaid king kinney kinoshita kipchoge kirby kirchner kirk kirkland kirkpatrick kiser kite klee klein kline knapp knight knott knotts knowles knox ko
        kobayashi koc koch koehler koh kohl kohler kohli konate kondo kong konig koo kopp korn kouri kovac kovacs kowalczyk kowalski kozlov kozlowski kraft
        kral kramer kraus krause krawczyk krebs krishnan kroger krug kruger kubo kudo kuhn kulkarni kumar kunz kuo kurz kusuma kuznetsov kwak kwan kwok kwon
        kwong lac lacey lacroix lacson lacuna lacy ladd lagman laguna lai laird lake lakes lal lam lamb lamba lambert lancaster lance land landers landis
        landrum landry lane lang lange langley lansangan lara lark larkin larsen larson larsson lash latham lathrop lau laughlin laurel laurent law lawler
        lawrence lawson lawton laxamana layne layton lazaro le leach leaf leake leal leary lebedev leblanc leclerc lecomte ledbetter ledesma ledger lee
        lefebvre legaspi legg leggett legrand lehmann lei leigh leighton leite lele lemaire lennon lent lenz leon leonard leonardo leone leong leroux leroy
        lesage lestari lester leung lever levi levin levine levy lewandowski lewis li lian liang liao lightfoot lilly lily lim lima lin lincoln lindberg
        linden lindgren lindholm lindqvist lindsay lindsey ling lingad link linton lion lister little litton liu liver livingston liwanag llamas lloyd lo lobo
        lock locke lockhart locklear lodge lodhi loewe loftis loftus logan lomas lomax lombardi lombardo london long longo loomis looney lopes lopez lord
        lorenz lorenzo lott lou louis love lovelace loveless lovell low lowe lowell lowery lowry loya lozada lu lualhati lucas luce lucero luciano luck lucky
        ludwig lugo lui lujan luna lund lundgren luo luong luster luther lutz luu luz ly lyles lyman lynch lynn lyon lyons ma mabini mabry mac macapagal
        macaraeg macaraig mace macedo machado macias mack mackay mackenzie mackey madden maddox madrigal maeda maglaya magno magpantay magsaysay magtanggol
        maguire mahajan mahdi mahmood mahmoud mahoney mai maier majeed major mak makarov malabanan maldonado malhotra malik mallory malone maloney malonzo man
        manalastas manalo mananquil manansala mancini mandela mangubat mani maniego manlapaz manley mann manning mansfield mansour manuel mao maple marasigan
        marble marcelo march marchand marchetti marcos mariani mariano marie marin marini marino marker marks marlow marlowe maroun marques marquez marr marra
        marsh marshall martel martin martinelli martinez martini martins marty maruyama marx masangkay mason masood masri massey masson mast masters masuda
        mata matapang matar mateo mathew mathews mathis mathur matlock matos matsuda matsui matsumoto matsuo matthews mattingly maurer maxwell may mayer mayes
        mayfield maynard mayo mays mazur mazza mbeki mccabe mccall mccarthy mcclain mcclure mcconnell mccormick mccoy mccullough mcdaniel mcdonald mcdowell
        mcfarland mcgee mcgowan mcgrath mcguire mcintosh mcintyre mckay mckee mckenzie mckinney mcknight mclaughlin mclean mcleod mcmahon mcmillan mcneil
        mcpherson mead meade meadow meadows means medina medley medrano medvedev meek meeks mehra mehrotra mehta mei meier mejia mellon melo melton mendes
        mendez mendoza meng menon mensah menzel mercado mercer merchant mercier mercy merkel merrill merritt merry mesa messina metcalf metz metzger meunier
        meyer meyers meza miao michael michel middleton mikhailov milani milburn miles mill miller milligan mills milner mims min minor minton mir miranda
        mirza mishra misra mist mistry mitchell mitra miura mixon miyamoto miyazaki mizrahi mo modi moeller mohamed mohan mohr mok molina moller molnar monk
        monroe montague montano montemayor montero montgomery monti montoya moody moon mooney moor moore moorman mora moradi morales moran moreau morel
        morelli moreno moretti morgan mori morin morini morita morozov morris morrison morrow morse morton moses mosley moss mostafa mott mount moura moussa
        moy moyer moyo mubarak mueller mughal muhammad mukherjee mullen muller mullin mullins munch mundy munoz munro murakami murata murillo murphy murray
        murthy mustafa mutua mwangi myers nadar nader nagar nagel nagy naidoo naidu naik nair najera nakagawa nakajima nakamura nakano nakayama nakpil nam
        nance nanda napier napoli narang naranjo narayan narula naser nash nasr nasser nations nava navarro nawaz nayak nazari nazir ndiaye ndlovu neal neely
        nehru neighbors nelson nepomuceno neri nesbitt nettles neumann neves newberry newcomb newell newman newport newsome newton ng nghiem ngo nguyen nham
        niazi nicholas nichols nicholson nickel nickerson nicks nielsen niemann nieto nievera nightingale nikitin nikolaev nikolaidis nilsen nilsson ning
        nipper nishimura niu nixon njoroge nkosi noack noble noel noguchi nogueira noh nolan nolasco nomura noon noonan noor norfolk norman norris north
        norton norwood novak novikov nowak nowicki nugent nugroho nunes nunez nunn nutt nutter nyberg oak oakes oakley oaks oates oatman obama obi obispo
        obrien ocampo ochoa oconnor oda odhiambo odom odonnell ogawa ogden oh ohara ojo okada okafor okamoto okeke okonkwo okoro olafsson olawale oldham
        olivares olive oliveira oliver olivier olmos olsen olson olsson omar oneal oneil oneill ong ono onyango oquendo orange orchard ordonez organ orlando
        orlov orosa orozco orr ortega ortiz osborn osborne osei osman osmena osorio ota othman otieno otsuka ott otte otto outlaw overton owen owens owusu
        oxford oyster ozawa ozdemir ozturk pablo pace pacheco paciano pacino pack packer paddock padilla paek paez pagano page paguio pai paige paine painter
        pak palma palmer palmieri palumbo pamintuan pan pande pandey pandit pang panganiban pangilinan panlilio papadakis papadopoulos pappas paras pardo
        pardue paredes parekh parikh paris parish parisi park parker parks parr parra parrish parson parsons parton partridge pascual pasion pastore pate
        patel paterno pathak patil patrick patten patterson patton paul pavlov pawar pawlak pawlowski payne payton paz peacock peak peaks pearce pearl pearson
        pease peck pedersen peel peeler peeters peixoto pelaez pellegrini pelletier pena peng penn pennington penny peoples pepper peralta perdue pereira
        peretz perez perkins perrin perrot perry persson peters petersen peterson petit petrov pettit pettway petty pfeiffer pham phan pharr phelps philippe
        phillips phipps phung picard pickens pickering picket pickett pickle pierce pierre pierson pike pilgrim pillai pimentel pine pineda ping pink
        pinkerton pinkston pinto piotrowski piper pipkin piras pires pitcher pitman pitt pittman pitts pizarro platt plaza pledger plumb plummer plunkett poe
        pohl poindexter poirier polat pole poli polk pollard ponce pond ponder pool poole poon poor pope popescu popov popp porras porter portillo posadas
        post poston potter potts poulain poulsen pounds powell power powers pozo prabhu prado prakash prasad prasert pratama prather pratt prescott presley
        pressley presswood preston prevost prewitt price priest priestley prieto prime prince pringle prinz pritchard proctor proffitt pruett pruitt pryce
        pryor pu puckett pugh pulido pullen pullman puno punongbayan purcell purdy puri purnama purnell putin puyat pyle pyo qadir qasim qi qian qiao qin qiu
        qu quach quan quarles quarry quarterman queen quesada quiambao quiambo quick quigley quinn quintana quintero quinto quirino quiroga quizon qureshi
        rabago rabin radcliffe rader rafferty rafiq raghavan ragland rahayu rahimi rahman rai raines rainey rains raj raja rajan raju raleigh ralston ramadan
        raman ramesh ramey ramirez ramos ramsey rana rand randall randolph rangel rankin ransom rao rapp rash rasheed rashid rashidi rasmussen rastogi rathore
        ratliff rausch ravelo raven rawat rawlings rawls ray raymond raynor raza read reader reading reagan reams reaves recto rector redding reddy redman
        redmond reece reed reese reeves regalado regan regis rehman reich reichert reid rein reis reiter remulla remy ren renard renaud render rendon renner
        resurreccion revilla revis rey reyes reynolds reynoso reza rhee rhoades rhodes ribble ribeiro ricafort ricci rice rich richard richards richardson
        richey richmond richter rickard ricker ricks rico riddick riddle ridge ridley riedel rigby riggins riggs riley rinaldi rincon ring ringer rios ripley
        ritchie ritter ritz riva rivard rivas rivera rivers rizal rizzi rizzo roach roan roark robb robbins roberson roberts robertson robin robins robinson
        robledo robles robson rocha rock rockefeller rockwell roco rodgers rodriguez roe roger rogers rohde rojas roland roldan rolland roller rollins roman
        romano romanov romero romine romualdez romulo rook rooney root roper roque rosa rosales rosario rosas roscoe rose rosen rosenberg rosenfeld roses ross
        rossetti rossi roth rothschild round roundtree rouse rousseau roussel roux rowan rowe rowell rowland rowling roxas roy royal royce rubin rubio rucker
        rudd rueda ruff ruffin ruggiero ruiz rule runyon rush rusk russell russo ruth rutherford rutledge rutter ryan ryu saab saad saavedra sabbagh sabry
        sachdeva saddler sadiq sadler saeed saetang sage saha sahin sahni sahu said saini saito sakai sakamoto sakurai sala salah salama salamat salas salazar
        salcedo sale saleem saleh salem sales salinas salisbury salman salmon salonga salt salter salvador salvatore salvi samaan sami samonte sampson samson
        samuel samuels sanchez sander sanders sanderson sandoval sands sandy sane sanford sanna sano sanpedro santana santiago santillan santoro santos
        santoso sanyal saputra sargent sarin sarkar sarma sarmiento sartori sasaki sato satterfield saucedo sauer saunders savage savoy sawyer saxena saxon
        saxton sayed sayegh saylor scales scarborough schaefer schafer schaffer schenk scherer schiller schilling schlegel schmid schmidt schmitt schmitz
        schneider schofield scholz schreiber schroder schroeder schubert schulte schultz schulz schulze schumacher schumann schuster schwab schwartz schwarz
        schweitzer scoggins scott scrivener scroggins scruggs seal sealey seals seaman searcy sears seay sebastian seeley segura sehgal seidel seiler selby
        self sellars sellers semenov sen seo seok sepulveda serra serrano sesay seth sethi setiawan severson seward sewell sexton seymour shade shaffer shah
        shaheen shaikh shalom shams shanks shannon shao shapira shapiro sharif sharma sharon sharp sharpe shaw shea shearer shears sheets sheffield sheikh
        shelby sheldon shell shelley shelton shen sheng shenoy shepard shepherd sheppard sheridan sherman sherwood shetty shi shibata shields shih shim
        shimada shimizu shin ship shipley shipman shipp shirley shoemaker shook shoop shore short shorts showers shu shukla shuler shull shultz siddiqui
        sidorov sidwell siegel sierra sikes sikora silang silva silver silverman silvestre silvestri sim simmons simms simon simonsen simonson simpson sims
        simsek sinclair singer singh singhal singleton sinha sipes siregar sisk sison siu sizemore skaggs skeen skinner skipper slack slade slater slaughter
        sledge sloan small smalley smalls smart smiley smirnov smith smithson smoot smyth snapp snead snell snider snipes snow snyder so soares sodhi sohn
        sokolov solano soliman solis soliven solomon solorzano solovyov sommer sommers son song soni sood sorensen soriano sorrentino sosa soto sotto sousa
        southerland southern souza sow spain spangler spann sparkman sparks sparrow spear spears speed speer spellman spence spencer sperry spicer spies
        spikes spiller spinks spires spivey spooner sprague spring springer springs sprouse spurlock squires srinivasan srisai srivastava stacey stacy
        stafford stahl staley stallings stamper stamps standish stanfield stanford stanley stanton staples star stark starkey starks starling starr staton
        stavros steed steel steele steen stein steiner stepanov stephen stephens stephenson stepien sterling stern stevens stevenson steward stewart stiff
        stiles still stillman stinson stitt stock stocks stockton stoddard stokes stoll stone stoner storey storm story stout stovall stover stowe strand
        strange stratton straub strauss street streeter strickland strickler stringer stringfellow strom strong strother stroud stroup stuart stubbs stull
        sturgill sturgis styles su suarez subramaniam suero suggs sugiyama suh suharto sukarno suleiman sulit sullivan sultan summers sumner sumulong sun
        sundberg sung suri susanto sutanto sutherland sutter sutton suwan suzuki svensson svoboda swain swamy swan swank swann swanson swartz sweat sweeney
        sweet swenson swett swift swisher sword sy sycip sykes sytangco szabo szeto szymanski ta tabor tabuena tackett taft tagore taguiam taha tahan tai
        takagi takahashi takeda takeuchi talavera talbert talbot talib tall talley talwar tam tamayo tamura tan tanada tanaka tandon tang taniguchi tanjuatco
        tanner tantoco tao tapia tapp tarasov tariq tarver tata tate tatlonghari tatum tawfik taylor teague teal tecson tee teixeira tejada tekin tellez tembo
        temple teng tennant tennyson teodoro terrell terry testa thach thai thakur thapar tharp thatcher thayer thi thibault thiel thigpen thomas thompson
        thomsen thomson thongchai thorn thorne thornton thorpe thorsen thrasher thurman thurston tian tiangco tibbs tice tidwell tiede tiller tilley tillman
        tillmann tilton timmons ting tinio tinker tinsley tiongson tipton tisdale tiwari to tobias tobin todd tolbert toledo tolentino toler tolliver tolstoy
        tomlin tompkins toney tong tooley toro torralba torres toscano toth toure tovar townes towns townsend toyoda tracy trainer trammell tran trang traore
        trapp travers travis treadwell trejo trent trevino trieu trimble trinh trinidad tripp trivedi trotman trotter trout troy true truitt trujillo truman
        trump truong tsai tsang tse tseng tso tsui tu tuazon tubbs tubongbanua tucker tudor tulfo tull tung turk turnbull turner turney tuttle tweedy twitty
        ty tyagi tye tyler tyree tyson uchida uddin ueda ueno uhm ulrich umali underhill underwood upadhyay upchurch upshaw upton urban urbina usher utley uy
        vail valdez valencia valente valentine valentini valenzuela valle vallejo van vance vandenberg vanderberg vandyke vanover varela varga vargas varghese
        varma vasiliev vasquez vasseur vaughan vaughn vaz vega velarde velasco velasquez velazquez velez ventura vera verdi verdugo vergara verma vermeer
        verne vicente vick vickers vidal viera villa villafuerte villagomez villalobos villaluz villanueva villar villareal villarreal villegas vincent vines
        vinogradov vinson viray visser vitale vitali vlahos vo vogel vogt voigt volkov voltaire vorobyov voss vu vuong vyas wada waddell wade wadhwa wadsworth
        wagner wahab wainwright waite walden waldon waldron waldrop wales walker wall wallace waller walling wallis walls walsh walter walters walther walton
        wan wang wanjiku ward warden ware warfield warner warren warrick washington wasson watanabe waterhouse waterman waters watkins watson watt watters
        watts way wayne weatherford weathers weatherspoon weaver webb webber weber webster wedge weed weeks weems wegner wei weinstein weir weiss welborn
        welch weldon weller wellington wellman wells welsch welsh wen wendel wendt weng werner wertz wescott west westbrook westfall westmoreland weston
        westphal whaley whang wharton wheat wheatley wheeler whelan whipple whisenant whitacre whitaker whitcomb white whitehead whitfield whiting whitley
        whitlock whitlow whitman whitmore whitney whitt whittaker whittington wibowo wicks widener widodo wiese wiggin wiggins wiggs wijaya wilburn wilcox
        wild wilde wilder wiley wilhelm wilkerson wilkes wilkie wilkins wilkinson wilks will willard willett willey williams williamson willis willoughby
        willow wills wilson wimberly winchester wind windham windsor winfield winfrey wing wingfield winkler winn winning winslow winstead winston winter
        winters wisdom wise wisniewski witherspoon witt witte wojcik wolf wolfe wolff womack wong wongsakul woo wood woodall woodard woodbury woodcock woodley
        woodman woodring woodruff woods woodson woodward woody wooldridge wooley woolf woolley wooten word worden workman worley worrell worsham worth
        worthington worthy wozniak wray wren wright wu wulf wurst wyatt wyman wynn xia xiang xiao xie xin xing xiong xu xue yabut yadav yakovlev yamada
        yamaguchi yamamoto yamashita yamazaki yan yancey yang yao yap yarbrough yardley yarn yassin yates ye yeager yee yeh yeon yeung yi yildirim yildiz
        yilmaz yim yin ying yip yllana yoder yokoyama yong yoo yoon york yosef yoshida yost you younes young youngblood younger yount yousaf yousef youssef yu
        yuan yue yuen yulo yun yung yuson zabala zafra zaidi zaitsev zajac zaki zaman zamora zanetti zapata zaragoza zarate zavala zayed zeigler zein zeller
        zeng zhan zhang zhao zheng zhong zhou zhu zhuang zialcita ziegler zielinski zimmerman zimmermann zobel zou zuckerberg zulu zulueta zuma zuniga
        """), firstNames = split("""
        aarav aaron abby abigail ada adam addison adele adeline aditi aditya adrian agatha agnes aida aileen ailyn aimee aisha aiza ajay akash akira alan
        albert alec alejandra alessandro alessia alex alexa alexandra alexei alexis alfred alice alicia alina alison allan allegra ally alma alon althea alvin
        alyssa amado amanda amber amelia amihan amina amira amit amor amy ana analyn ananya anastasia andre andrea andrew andy angela angelica angie anil
        anita anjali ann anna anne annie anthony anton anya apple april ariana ariel arjun arlene arnel art arthur arun arvin asha ashok astrid athena aubrey
        audrey august aurora autumn ava axel ayesha ayumi baby babylyn badong barbara barney bashar basil bea beatrice beatriz beau becky bella beng benjamin
        benjie benny bernadette bert bertha bessie beth bethany betsy betty beverly bilal bill billy bing bituin bjorn blossom bob bobby bong bongbong bonnie
        boris boy boyet brad brandon brandy bree brenda brent brian bridget brittany buboy buddy bugoy buster caleb caloy calvin cameron camilla camille
        candice candy cardo carina carl carla carlo carmen carol carolina caroline carrie cary cassandra catalina catherine cecil cecilia cedric celeste celia
        cesar chad charity charlene charlie charlotte charo chelsea cheryl chester chiara chip chito chloe chona chris christa christina christine christopher
        chuck cielo cindy clair claire clara clare clarence claude claudia claudio clifford clint clive clyde cody colleen connie constance cora coral corazon
        corey cory courtney cristina crystal curt cynthia cyrus dado daiki daisy dakota damian damon dan dana dane daniela danilo danny dante daphne darcy
        darna darren dave dawn debbie deborah dee deedee deepak deepika delia delilah della dencio denise denzel derek desiree dev dexter diana diane diding
        diego dieter dimitri dina dinah dindo dingdong divya diwa diwata dodong dolly dolores dolphy dominic don donald donna dora doreen doris dorothy doug
        dustin dusty dwayne dwight dylan ebony ed eddie edgar edgardo edith edmund eduardo edward edwin efren eileen elaine eleanor elena eli elias elif
        elijah elisa elisabeth elise eliza elizabeth ella ellen ellie elliot elma elmer eloise elsa elsie elton elvira elvis eman emerald emil emilia emilio
        emily emma emman emmanuel emre enid enrique enzo epifania eric erica erik erin erlinda ernest ernesto ernie erwin esme esra esther ethan ethel eugene
        eunice eva evan eve evelyn everest ezra fabio faith fanny farid fatima faustino faye federica federico felicia felicity felix ferdinand fidel fiona
        flora florante florence frances francesca francesco francine frankie fred freddie frederick freya frida gabriela gabriele gail ganesh gary gaurav
        gavin geeta gemma gene geoffrey georgia georgina gerald geraldine gerardo gert gigi gilda gina ginger ginny giorgio giovanna giovanni girlie giulia
        giuseppe gladys glen glenda gloria gopal greg greta gretchen gwen hal hank hannah hans harmony harold harriet harry haruka haruto hattie hector heidi
        helen helena helga henrietta herb hernan hilda hillary hiroshi homer horace hugh hugo ian ida igor ike ilse imelda imogen inday indira ines inga
        ingrid inting ira irene iris irma isaac isabel isabella isagani isaiah isko isla ivan ivory jackie jacob jacqueline jade jaime jake jamie jamila jan
        jane janelle janet janice janine jared jasmine jason jasper jay jaypee jean jeanette jeff jeffrey jenna jennifer jenny jennylyn jeremiah jeremy
        jericho jerome jerry jess jessa jesse jessica jesus jhun jill jim jimmy jinky joan joanna jodie joe joel joey john johnny jojo jolina jomar jon jonah
        jonas jonathan jonel jorge josefa joselito joshua josie jovelyn juana juanita judith judy juergen jules julia julian juliana julie juliet julius
        juncel june junior junjun jurgen justin kaitlyn kaito kapitan kara karan karen karina karl karthik kate katherine kathleen kathryn kathy katie katrina
        katya kavita kayla kelvin ken kendra kenji kenneth kenny kevin khadija kiko kimberly kirsten kit kitty klaus kofi kokoy kris krishna kristen kristin
        kurt kwame kyle kylie lakambini lakandula lakshmi lana lani larry lars laszlo latifa laura lauren laurie lavender layla lea leah leila leilani lena
        leni leo leona leonor lerma leslie letty liam liberty lila lillian linda lionel lisa lito liway liz liza lizzie lois lola lolita lorena lorna lorraine
        lottie louisa louise lourdes luca lucia lucinda lucy luigi luis luke lulu luzon luzviminda lydia lyka lyle mabel madeleine madeline madison mae magda
        maggie mahesh maja malaya malcolm mandy manish manny manoj manolo mar marc marcel marcia marco marcus margaret margarita margie margot maria marian
        maricar maricel marikit marilou marilyn marina mario marion marites marivic marjorie mark marlene marlon marsha marta martha martina marvin mary
        mathilda matilda matt matteo matthew maureen maurice max maxine maya mayumi megan mehmet mel melanie melchor melinda melissa melody mercedes meredith
        merle merlinda mia micah michelle mickey miguel mike mila milagros mildred millicent millie milo mimi mina minda minerva ming minh minnie mira miriam
        misty mitch mocha mohammad mohammed moira molly mona monica monique muriel mutya mylene myra myrtle nabil nadia nadine nancy nanding nanette naoko
        naomi narding nat natalia natalie natalya natasha nathan nathaniel ned neha neil nelia nell nellie nena nene nenita nessa nestor nettie nia niamh nick
        nicola nicolas nicole nida nigel nikhil nikita nikki nikolai nilo nimfa nina ningning nisha nita noah noelle noli nonoy nora norberto norma noura oca
        octavia odette oging oksana olaf olga olivia ollie onofre opal ophelia oprah oscar otis pacita pacquiao pam pamela pansy paola paolo pat patience
        patrice patricia patsy patti patty paula pauline pavel pedro peggy penelope pepe pepito percy perla pete peter petra petronila petunia phil philip
        phoebe phoenix phyllis pilar pinky piolo piotr polly pooja poppy precious princess priscilla priya prudence quentin quino rachel rachelle rafael rahul
        rajesh rakesh ralph ram ramil ramon ramona randy rania raphael raul ravi raymart rebecca red reggie regina reginald regine remedios renato rene renee
        reuben rex reynaldo rhoda rhonda ricardo richelle rick ricky rita river rizalino rob robbie robert roberta roberto rocco rochelle rocky rod rodel
        rodelio roderick rodney rodolfo rodrigo roel rogelio rohan rohit rolando rolly romeo romy ron ronald ronaldo ronnie roosevelt rory rosalie rosalind
        rosalinda rosanna rosemary rosie rowena roxanne ruben ruby rudolph rudy ruel ruffa rufus rupert russ rusty saanvi sabrina sadie sahil saki sakura
        sally salma sam samantha samboy samir sammy sandeep sandra sanjay santosh sapphire sara sarah sari sasha satoshi saul savannah scarlet scarlett sean
        selena selin selma serena sergio shane shanti shari shaun shawn sheila sherry sheryl shiela shiva shreya sid siddharth sidney sienna silas silvia
        silvio simeon simone sinag sita skip sky skye skylar sneha sofia sonia sonny sophia sophie stan stefan stefano stella stephanie steve steven stig stu
        sue summer sunil sunita sunny sunshine suresh susan susie suzanne sven svetlana sybil sydney sylvia tabitha takashi tala tamara tami tammy tanya tara
        tasha tatiana ted teddy teresa terrance terrence tess tessa tetchie thaddeus thanh thea theo theodore theresa tia tiffany tilda tim timothy tina
        tintin tisoy tito toby tom tomas tommy toni tonton tony totoy trevor tricia trinity trish tristan trixie trudy tuan turo tyrone ulysses uma una ursula
        uwe val valentina valeria valerie vanessa vangie verity vernon veronica vic vicky victor victoria vijay vikram vilma vince vinod viola violet violeta
        virgie virgil virgilio virginia vivek vivian vladimir wally walt wanda wena wendell wendy wes wesley wilbur wilfred wilfredo willa william willie
        willy wilma winifred winnie winona wolfgang xander xavier xena yasmin yasuko yayo yeng ynah yolanda yssa yui yuki yuri yusuf yvette yvonne zach
        zachary zahra zainab zara zelda zena zenaida zeny zhen zoe zoey zoltan
        """), alike = split("""
        abaya abbey abraham acacia acre aiken alder alley alling almond alto alvaro ama amaryllis america amethyst angus arbor arenas arizona armando armani
        arms arturo asia aso aspen aster atlas audi avenue ayan azalea bagas bago baily baines baltimore bang banning barangay barcelona basset bato bay bayan
        beavers beeler beers beeson begonia belling bellinger belo belt bench benedict benin benz berlin biddle bigger biggers billing billings bin binh
        birdsong blackmon blaze blazer bleacher blessing blocker board boeing bohr bologna bonto boole border borders boring boston boulder boulevard bounds
        bourbon bowler box boxer bracken brader braille brain branson brass brave brazil breeding breeze briar brick brie brighter bringer britain brower
        browner brownlee brush bryce bud buenos bugatti buhay bun bunch bunker bunny burden burgundy burner bus buttercup button buzz byron cable cadence
        cairo cake calles cam camden camellia canary canning cantor canyon captain carder cardinal carnation carrier carries cartier catching cedar chalker
        chanel chapel charger charleston chart charter charters chaser cheever chestnut cheyenne chi chico chief chinh choice cinnamon citroen clarity clear
        cleary clementine clinger clipper closer clouser clower coaster codding colder coller colley colling collings columbia columbus comely comfort
        constant cooks cooling copper corder cork corker corner corona counsel count counts cousin cove covert cowling coy crafter cramer crater crescent crew
        crews crosser crowder crower crumb crusher cuba cumming cutting cypress daffodil dagat dagdag dagohoy dahlia dallas dam dance darter darwin dat davao
        deal dealer deals dearing deeley denning denver der destiny devon dial dibble diem diesel diggs din dior divine django dock dockery dogwood dom dot
        dover downer drain drawer dream dressler drinker drive dropper drum duc dugger dukes dula dull dune dung durham dust dyson earley easley easterly
        eaves einstein elk ember emery ending essence essex eucalyptus evens evergreen excell fair fallow falls fancy faraday fargo farm farthing favors fears
        fell felt fiddle fiddler fielder filler finder fine fleeting flick foraker forte foxglove frame franker free freesia freezer freshwater frier frog
        furrow gager gainer gala galing ganda gardener gardenia garfield gatmaitan gauger gauss gaw gee geller gemini genesis geneva gentle geranium german
        germany gilder gillette ginto glad gladiolus glory godly goh goodly gosling graber grass greeley greely greener greeting grim grinder groom groover
        gubat gucci guesser guinhawa guinness gulapa gum gunner habagat haber hacker hai hailer hair halo handler hands handy hang happy harbor harden harder
        hardly harling harvest hass hasty hater hatter hauler hawker hawthorn hayward headley healer healey heater helper heng herder hering heritage hermes
        hero hertz hewer hibiscus hide hien high highlands highley hills hillside hipolito hitter hoa hobby hocking hoe hogg holding holler homely honor
        honour hopping hornbeck horning hosking hosteller hotter householder hoy huckaby huddle hue huling huong hurdle hurling husband husting hyacinth hyder
        iba ibn ilan ilog ina independence india indiana indie indigo infinity ion ireland irises ironside israel italia ives jacaranda jacuzzi jamaica
        janeiro jazz jeddah jersey jester jet journey jump jumper juniper kabayan kalaw kapunan katigbak keeper keepers keeping keh kenya kettle khanh kho kia
        kicker kidlat kin kinder kindred kingfisher kingston kiss kisser kitchen kitchens koa kung labrador lacanilao lafayette lakas lakeside lamborghini lan
        lander langit lao lap lapid lapus larch larder later laws lay leader leak leaning leap leaver legacy legend lemon lemons lender leow levis lie ligaya
        light lilac lime line linh lisbon loader loan locker looker loper lot lotus loud lovely loving lower loyal lum lumbao lux lyric mabait mabuti madding
        madrid maganda magic magnolia magnolias mah main majors malapit malinis mallard manga mangahas mangrove manor map mapa mapes maples marigold market
        marlin marriott mars mas maserati masipag matalino matanda matatag maverick maybee mcdonalds meg melling melon memphis mender merit messer midnight
        milan miner minister miracle mix mixer mock modena mon money mong montana montreal morning moulding mounts mower muna muse mustard my mystic nail
        nailer nan neat neo netter nevada ngoc nhung nice normandy nova null nurse ocean odessa ola olds oleander olympia onyx ooi orchid osaka oslo osprey
        overall pagtalunan pair palace palm palo panalo pancake pangan pansies parsley pascal pass patch pating pato paulo paver pe peace peach pear peg
        pelican peony peppers perl person petersburg peugeot pheasant philips phua phuong piano picker pickles pili pillow pines pip place planck plank plant
        plater player plum plumber poet poh poinsettia poland poplar popper porsche porto portugal pound pounder prada preacher presser pride primrose prior
        profit prosper prosser proud pula purok puso puti quail quang quartz quek quest quezon quiet quill quilter quincy quyen racer raider rain rainbow
        raiser raisin ran ranger razor reaper rebel record redwood reef regal regent register reign remedy renault rentas rhode riding ridings rimmer rin rio
        ripper risk riverside road roads rochester rocks roll rolling rome rooks rounder rounds row rower rusher rushing rust sabado sack sacks saffron sailor
        saint salita sample samples sana sandalwood sang santa santo satin savory saw saya sayer sayers scholar scotland scout seager seah sealer searle
        seaside see seeger seet seller sells seow serenity session sessions setter settle settler settles sharper shaver shed shine shoe shooter shy sia
        siemens siena silayan silk sills silvers sincere sing sink sinta siri sit sitter siy skates skidmore slate sleeper sleet slicer sly smelter smoker
        snelling soh sol sonic sonnet soo soper sower sowers spalding speaker speakes speakman spell spelling spender spinner sprinkle spruce spry squire
        stack stair stalls stapler steamer steeler stelling sticker stickler stocker stocking stopper storer strain straw streets stribling stripling stump
        styler subdivision sum summit sunflower sunrise sunset supper swallow swanner sweeting sweetman swimmer swords sycamore symphony tack tagle tailor
        talino talker tally talon tapang taster tay teh teller tempest tennessee terrace tesla tester tex tham thao thin thinker thong thrift thu thuy tien
        tigas tiger tin tiong tipping tiu toh toller ton topaz topper tower towers towner toy toyota trace trader trail treader treasure treat trieste trimmer
        triumph trung tuck tulip tune tuner tupper turnbow turquoise tuto tuwa tuyet twilight twining twister ulan unique unity vale valley veal vegas velvet
        venice verbena verona versace vesper vest vice vienna viet viewer viking village viner vineyard vinh vining virtue vital vue vuitton waddle wader
        wager wagoner waiters waits walnut waltz waring wash washer watcher wax wedding wee welling wendys whale whistler whittler wicker wilding willing
        winder wine wines winger wings winner wire wisher wisteria witcher withers wonder wooden wooding woodland woodlands wooler woon worker worthing
        wrinkle xuan yam yamaha yarrow yell yellow yen yeo yew yielding zac zed zephyr zinnia zion zurich
        """)
    check(Set(surnames).count == surnames.count && surnames.count > 1500, "\(surnames.count) surnames, each one once")
    for name in surnames + firstNames + alike where !small.contains(name) { check(isSeen(name), "a name: \(name)") }
    for name in small { check(has(name) && !isDouble(name), "a word first: \(name)") }
    for name in ["baker", "hill", "grace", "rose", "joy", "price", "mark", "young", "cook", "stone", "may", "june", "will", "bill", "rich", "page", "woods", "brooks", "banks"] { check(isDouble(name), "a double: \(name)") }

    // The list of macOS has words in it that are no names
    let noNames: Set = ["leads", "list", "ninja", "no", "old", "part", "pilot", "plastic", "real", "revised", "rodent", "shatter", "siping", "sir", "space", "stagger", "the", "think", "those", "tolerant", "trying", "tuna"]
    let proper = (try? String(contentsOfFile: "/usr/share/dict/propernames", encoding: .utf8)).map { split($0.lowercased()) } ?? []
    check(proper.count > 1000, "the names of macOS can be read")
    for name in proper where !noNames.contains(name) && !small.contains(name) { check(isSeen(name), "a name of macOS: \(name)") }

    // How it is written
    let source = (try? String(contentsOf: Kit.root.appendingPathComponent("Capiz/Sources/App/ChatCommonWords.swift"), encoding: .utf8)) ?? ""
    let parts = source.components(separatedBy: "split(\"\"\"").dropFirst().map { split($0.components(separatedBy: "\"\"\"")[0]) }
    check(parts.count == 3, "three lists")
    for part in parts {
        check(part == Set(part).sorted(), "sorted, each word once")
        check(part.allSatisfy { $0.utf8.allSatisfy { (97...122).contains($0) } }, "small letters only")
    }
    if parts.count == 3 { check(parts[1].count > 9000 && parts[2].count >= 500, "\(parts[1].count) words, \(parts[2].count) doubles") }
}
