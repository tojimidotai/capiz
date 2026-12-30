#!/bin/zsh
# F0b static checks (+ f0fix RG-2/RG-7 additions): every way the native layer can reach Hermes is one of the guarded call sites.
set -u
SRC="${0:A:h}/../../../../../Capiz/Sources/App"; SRC="${SRC:A}"
cd "$SRC"
fail=0
ok() { echo "  ✓ $1"; }
bad() { echo "  ✗ $1"; fail=1; }
only_in() {  # pattern, allowed files..., label
  local pattern="$1"; shift; local label="${@[-1]}"; local allowed=(${@[1,-2]})
  local found=(${(f)"$(grep -l -- "$pattern" *.swift 2>/dev/null)"})
  local extra=(${found:|allowed})
  if (( ${#extra} )); then bad "$label: also in ${extra[*]}"; else ok "$label (${found[*]})"; fi
}
# Control socket: only identify / session-ticket / status are ever sent, through one private request().
verbs=(${(f)"$(grep -o '"verb": "[a-z-]*"' ControlSocket.swift | sed 's/.*: "//;s/"//' | sort -u)"})
[[ "${verbs[*]}" == "identify session-ticket status" ]] && ok "control-socket verbs: ${verbs[*]}" || bad "control-socket verbs: ${verbs[*]}"
grep -q 'private func request(_ payload' ControlSocket.swift && ok "ControlSocket.request is private" || bad "ControlSocket.request not private"
only_in 'socket(AF_UNIX' ControlSocket.swift "AF_UNIX sockets"
only_in '\.ticket(purpose' GatewayAuth.swift "ticket minting"
only_in 'GatewayAuth.authorize(&' NetworkProxy.swift NativeBridge.swift "REST ticket call sites"
only_in 'GatewayAuth.authorizeSocket(' WebSocketBridge.swift "socket ticket call sites"
only_in 'webSocketTask(with' WebSocketBridge.swift "WebSocket tasks"
only_in 'dataTask(with' NetworkProxy.swift NativeBridge.swift OmpInstall.swift CheckedFetch.swift "HTTP data tasks"
only_in 'URLSession(configuration' NetworkProxy.swift WebSocketBridge.swift NativeBridge.swift OmpInstall.swift OmlxClient.swift ChatClient.swift CheckedFetch.swift "URLSessions"
only_in 'Process()' GatewayService.swift OmpProcess.swift EngineProcess.swift "child processes"
# The "Code" section: programs, requests and page scripts only where they belong, and test switches only in dev builds.
code=(Code*.swift Omp*.swift Omlx*.swift)
quiet=(${code:#(OmpProcess|OmpInstall|OmlxClient).swift})
grep -n 'Process()\|posix_spawn\|URLSession' $quiet && bad "a Code file starts a program or asks a server" || ok "Code: programs and requests only in OmpProcess, OmpInstall, OmlxClient"
grep -n 'evaluateJavaScript' $code && bad "a Code file builds page script" || ok "Code: values go to the page as arguments"
grep -n 'environment\["CAPIZ_CODE_' *.swift && bad "a CAPIZ_CODE_ switch is read outside AppPaths.devEnvironment" || ok "Code: test switches only through AppPaths.devEnvironment"
awk '/func [A-Za-z]/{dev=0} /DevHarness.isEnabled/{dev=1} /NSOpenPanel\(\)/{ if (!dev) bad=1 } END{exit bad}' CodeBridge.swift && ok "Code: panels are dev-guarded" || bad "Code: a panel is not dev-guarded"
# Stand-ins for omp and oMLX exist only in dev builds, and a dev run knows the real oMLX (port 8000) only in the copy to try things.
only_in 'CAPIZ_CODE_' DevHarness.swift "Code: test switches"
awk '/^#if HS_DEV$/{dev=1} /^#else$/{dev=0} /DevCode|CAPIZ_CODE_/{ if (!dev) bad=1; n++ } END{exit !(n && !bad)}' DevHarness.swift \
  && awk '/#if HS_DEV$/{dev=1} /#else$|#endif$/{dev=0} /DevCode/{ if (!dev) bad=1; n++ } END{exit !(n && !bad)}' AppDelegate.swift && ok "Code: stand-ins only in dev builds" || bad "Code: a stand-in is in the release build"
grep -q 'if omlxPort == nil, isTryCopy { return OmlxClient(store: store) }' DevHarness.swift && [[ $(grep -c 'OmlxClient(' DevHarness.swift) == 2 ]] \
  && grep -qF 'places: OmlxClient.Places { omlxPort == nil && isTryCopy ? .mac : only(omlxPort ?? nowhere) }' DevHarness.swift \
  && grep -qF 'isTryCopy: Bool { !DevHarness.isEnabled && ["app.capiz.mac.try", "app.capiz.mac.chat-try"].contains(AppPaths.bundleIdentifier) }' DevHarness.swift && ok "Code: a dev run never asks the real oMLX by itself" || bad "Code: a dev run can reach the real oMLX"
grep -q 'UserIntent.isCovered = { covered($0) || PreviewInput.holds(NSApp.currentEvent, in: $0) }' AppDelegate.swift && ok "Code: clicks and keys in the preview are no activation" || bad "Code: input in the preview counts as a gesture"
grep -q 'code?.endAll()' AppDelegate.swift && grep -q 'code?.pageReleased()' AppDelegate.swift && ok "Code: ends with Capiz, and its preview with the page" || bad "Code: omp or the preview can stay behind"
# The "Chat" section: asks oMLX and, only for web search, single pages of the internet and the search service that the owner has a key for. It knows nothing of Hermes and starts no program but Capiz as reader.
chat=(Chat*.swift); chatPage="${SRC:h:h}/Web/studio/pages/local-chat"
grep -nE 'Process\(\)|posix_spawn|evaluateJavaScript|(data|webSocket|download|upload)Task\(with|WKWebsiteDataStore.default|UserDefaults' ${chat:#ChatWeb.swift} ChatWeb.swift | grep -v '^[^:]*:[0-9]*: *//' && bad "Chat: a program, a page script, or a way out that is not one of its three" || ok "Chat: no programs, no page scripts, no other way out"
only_in 'NWConnection(' ChatWeb.swift "Chat: connections to the internet"
only_in 'NWListener' "Chat: no listener of the system, which would be open to the whole network"
# "Chat" on the owner's phone is the only thing that listens, only on 127.0.0.1, and only `tailscale serve` leads to it (docs/phone.md).
phone=(Phone*.swift)
[[ "$(grep -lE '\blisten\([A-Za-z]+, [0-9]+\)' *.swift)" == PhoneServer.swift && $(grep -c 'sin_addr.s_addr = ' PhoneServer.swift) == 1 ]] && grep -qE 'address.sin_addr.s_addr = INADDR_LOOPBACK.bigEndian( |$)' PhoneServer.swift \
  && ! grep -nE '\bINADDR_ANY\b|AF_INET6|0\.0\.0\.0|in6addr' $phone | grep -v '// 127.0.0.1. Never INADDR_ANY.$' && ok "Phone: one listener, and only on 127.0.0.1" || bad "Phone: something listens where it must not"
! grep -nE '"funnel"|--funnel|"--set-path|"reset"|"--yes' $phone && [[ $(grep -c '"serve"' PhoneTailscale.swift) == 3 ]] && ok "Phone: Tailscale's Funnel is never turned on, and nothing but the one entry is changed" || bad "Phone: Tailscale is told more than it should be"
! grep -nE '\b(Gateway[A-Z][A-Za-z]*|ControlSocket|NetworkProxy|WebSocketBridge|NativeBridge|CodeCenter|CodeBridge|HERMES_HOME|hermesFolderRoots|OmlxClient)\b|Process\(\)|posix_spawn|evaluateJavaScript|URLSession' $phone | grep -v ': *//' && ok "Phone: knows only Chat, not Hermes and not Code" || bad "Phone: names more than Chat"
awk '/func fromPhone/{ on=1 } on && /phone\[/{ n++ } END{exit !n}' ChatTypes.swift && grep -q 'ChatRule.fromPhone(' ChatBridge.swift && ok "Phone: only the commands of its own list" || bad "Phone: the list of commands is not asked"
[[ $(grep -c 'CAPIZ_PHONE_' *.swift | awk -F: '{n+=$2} END{print n}') == $(grep -c 'AppPaths.devEnvironment("CAPIZ_PHONE_' AppDelegate.swift) ]] && ok "Phone: test switches only in dev builds" || bad "Phone: a test switch is in the release build"
grep -nE '\b(Gateway[A-Z][A-Za-z]*|ControlSocket|NetworkProxy|WebSocketBridge|HERMES_HOME|hermesFolderRoots)\b' $chat && bad "Chat names a part of Hermes" || ok "Chat: names nothing of Hermes"
awk '/func [A-Za-z]/{dev=0} /DevHarness.isEnabled/{dev=1} /NS(Open|Save)Panel\(\)|NSWorkspace.shared.(open|activate)/{ if (!dev) bad=1; n++ } END{exit !(n >= 5 && !bad)}' ChatBridge.swift && ok "Chat: panels, Finder and other apps are dev-guarded" || bad "Chat: a panel or another app is not dev-guarded"
awk '/SFSpeech[A-Za-z]*Request\(/{ want=NR } /requiresOnDeviceRecognition = true/{ if (want && NR==want+1) { want=0; n++ } } /requiresOnDeviceRecognition = false/{ bad=1 } END{exit !(n && !want && !bad)}' ChatVoice.swift && ok "Chat: speech is recognised on this Mac only" || bad "Chat: speech could go to Apple"
! grep -nE 'documentType: *\.(html|webArchive)|NSAttributedString\((html|url):|initWithHTML|DocumentType\.(html|webArchive)' ChatReader.swift ChatDocs.swift ChatWeb.swift && ok "Chat: no reader that fetches what a file names" || bad "Chat: a reader could fetch what a file names"
only_in 'CAPIZ_CHAT_' DevHarness.swift "Chat: test switches"
awk '/^#if HS_DEV$/{dev=1} /^#else$/{dev=0} /DevChat|CAPIZ_CHAT_/{ if (!dev) bad=1; n++ } END{exit !(n && !bad)}' DevHarness.swift \
  && awk '/#if HS_DEV$/{dev=1} /#else$|#endif$/{dev=0} /DevChat/{ if (!dev) bad=1; n++ } END{exit !(n && !bad)}' AppDelegate.swift && grep -qF '(places, internet, services, voice) = (.mac, .internet, ChatSearcher.Place.real, ChatVoice())' AppDelegate.swift && ok "Chat: stand-ins only in dev builds" || bad "Chat: a stand-in is in the release build"
grep -qF 'guard let line = AppPaths.devEnvironment("CAPIZ_CHAT_WEB") else { return DevCode.isTryCopy ? .internet : none }' DevHarness.swift \
  && grep -qF 'guard let port = AppPaths.devEnvironment("CAPIZ_CHAT_SEARCH") else { return DevCode.isTryCopy ? ChatSearcher.Place.real : onMac(DevCode.nowhere) }' DevHarness.swift && ok "Chat: a dev run has no internet by itself" || bad "Chat: a dev run can reach the internet"
# The search services: one address and one key for each, one question, the key only in the header of that one. `CodeWeb.ask` follows no redirect and keeps no cookies, `local` means no proxy.
only_in 'api\.tavily\.com' ChatSearch.swift "Chat: the host of the first search service"
only_in 'api\.firecrawl\.dev' ChatSearch.swift "Chat: the host of the second one"
only_in 'ChatSearcher.Place(' DevHarness.swift "Chat: another place for it only in dev builds"
[[ $(grep -oE '[a-z]+://' ChatSearch.swift | wc -l) -eq 2 && $(grep -c 'URLRequest(' ChatSearch.swift) == 1 && $(grep -c 'Authorization' ChatSearch.swift) == 1 && $(grep -c 'CodeWeb\.' ChatSearch.swift) == 1 ]] \
  && grep -qF 'Place(service: .tavily, url: URL(string: "https://api.tavily.com/search")!)' ChatSearch.swift && grep -qF 'Place(service: .firecrawl, url: URL(string: "https://api.firecrawl.dev/v2/search")!)' ChatSearch.swift \
  && grep -qF 'folder.appendingPathComponent("\(service.rawValue).key")' ChatSearch.swift && grep -qF 'var request = URLRequest(url: place.url)' ChatSearch.swift && grep -qF 'await CodeWeb.ask(request, seconds: ChatSearcher.seconds, local: true, limit: ChatSearcher.answerBytes)' ChatSearch.swift \
  && ! grep -nE 'URLSession|\bLog\.|SecurityLog|print\(|detail:' ChatSearch.swift && ok "Chat: the key of the search service goes to that service only, and into no error and no log" || bad "Chat: the key or the words of a search could go elsewhere"
# The rules of the reader, word for word: whoever loosens them has to change this too.
grep -qF '(version 1)(allow default)(deny network*)(deny process-fork)(deny process-exec*)(allow process-exec (literal (param "APP")))' ChatDocs.swift && [[ $(grep -c '(deny network\*)(deny process-fork)(deny process-exec\*)' ChatDocs.swift) == 2 ]] \
  && grep -qF '(deny mach-lookup)(allow mach-lookup (global-name-regex #"^com\\.apple\\.coremedia\\."))(deny appleevent-send)(deny signal (target others))' ChatDocs.swift && grep -qF '(deny file-write*)(allow file-write-data (literal "/dev/null"))' ChatDocs.swift \
  && grep -qF '(deny file-read* (subpath "/Users") (subpath "/Volumes") (subpath "/private/var/folders") (subpath "/private/tmp"))' ChatDocs.swift && ok "Chat: the reader stays closed off (no network, no programs, no other files)" || bad "Chat: the rules of the reader have changed"
awk '/^umask\(0o077\)/{u=NR} /ChatReader.main\(/{r=NR} /NSApplication.shared/{ if (!a) a=NR } END{exit !(u && r && a && u<r && r<a)}' main.swift && ok "Chat: the reader begins before anything of the app" || bad "Chat: the reader begins too late"
awk '/func applicationWillTerminate/{i=1} i && /chat\?.endAll\(\)/{n=1} END{exit !n}' AppDelegate.swift && [[ $(grep -c 'closeChats()' AppLifetime.swift) == 2 ]] && ok "Chat: ends with Capiz, its windows with the main window" || bad "Chat: an answer or a window can stay behind"
! grep -rnE 'ctx\.(api|app|scope)\b|__hsApp|innerHTML *\+=|insertAdjacentHTML|\beval\(|new Function' $chatPage --include='*.mjs' && ok "Chat page: nothing of Hermes, no script from text" || bad "Chat page uses Hermes or builds script"
grep -qF "content=\"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'none'; media-src 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'\"" $chatPage/window.html && ok "Chat window: its page connects to nothing" || bad "Chat window: the policy has changed"
# The set-up on this Mac: loads from two places only, runs its oMLX closed off, and does nothing without a click.
setup=(Setup*.swift CheckedFetch.swift Engine*.swift ModelStore.swift)
! grep -nE 'Process\(\)|posix_spawn|URLSession|evaluateJavaScript|NSWorkspace|UserDefaults|\.homeDirectoryForCurrentUser' ${setup:#(CheckedFetch|EngineProcess).swift} && ok "Set-up: programs only in EngineProcess, downloads only in CheckedFetch" || bad "Set-up: a program, a download or a way out in another file"
only_in 'huggingface\.co' ModelStore.swift ChatSites.swift "Set-up: the hosts of Hugging Face, and not in NetworkPolicy"
only_in 'hf\.co' ModelStore.swift "Set-up: its file servers"
only_in 'FetchHosts(first' ModelStore.swift EngineInstall.swift "Set-up: places to load from"
grep -qF 'FetchHosts(first: "github.com", next: ["release-assets.githubusercontent.com"])' EngineInstall.swift && grep -qF 'FetchHosts(first: "huggingface.co", next: ["huggingface.co", ".hf.co"])' ModelStore.swift \
  && [[ $(cat $setup | grep -c 'FetchHosts(first') == 2 ]] && ok "Set-up: loads from GitHub and Hugging Face only" || bad "Set-up: the places to load from have changed"
# Everybody on this Mac can read the arguments of a program, and what it starts gets its environment. So no key is in either, and nothing of Capiz's own environment.
grep -qF 'process.arguments = ["-c", EngineProcess.watch, program.path, "serve", "--headless", "--base-path", base.path]' EngineProcess.swift && [[ $(grep -c '\.arguments\|\.environment\b' EngineProcess.swift) == 2 ]] \
  && awk '/private var environment: \[String: String\]/{i=1; next} i && /^    }/{i=0; n=1} i{ if (/[kK][eE][yY]|ProcessInfo|secret/) bad=1; if (/"HOME": home\.path/) h=1; if (/"OMLX_BASE_PATH": base\.path, "OMLX_HOST": "127\.0\.0\.1"/) b=1; if (/"HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1"/) o=1 } END{exit !(n && h && b && o && !bad)}' EngineProcess.swift \
  && ! grep -nE 'Log\.(info|error)\(.*(mainKey|\\\((key|seat|settings|error\)))' $setup OmlxClient.swift && ok "Set-up: the engine is offline, in its own folders, and its keys are in no argument, environment or log" || bad "Set-up: how the engine is started has changed"
grep -qF '"server": ["host": "127.0.0.1", "port": port, "cors_origins": [String]()' EngineProcess.swift && grep -qF '"skip_api_key_verification": false, "allow_unauthenticated_inference": false' EngineProcess.swift && ok "Set-up: the engine listens on this Mac only and wants a key" || bad "Set-up: the engine could be open to others"
awk '/func applicationWillTerminate/{i=1} i && /code\?.endAll\(\)/{c=NR} i && /setup\?.endAll\(\)/{ if (!s) s=NR } END{exit !(c && s && c<s)}' AppDelegate.swift && grep -qF 'process.endNow(within: SetupLimit.quitSeconds)' SetupCenter.swift && grep -qF '( cat <&3 >/dev/null 2>&1; exec 3<&-; kill -TERM $$;' EngineProcess.swift \
  && [[ $(grep -c 'if let left = left() {\|left\.kill()\|ending = Task { @MainActor in _ = await EngineProcess.aside { self.sweep() }; ending = nil }\|sweep() && \[folder, base, home, temp, models\]' EngineProcess.swift) == 4 ]] \
  && ok "Set-up: the engine ends with Capiz, after omp, also when Capiz crashes" || bad "Set-up: the engine can stay behind"
# Python would load code from its working folder. The keys and the words of a chat must not outlive the run.
grep -qF 'process.currentDirectoryURL = URL(fileURLWithPath: "/")' EngineProcess.swift && grep -qF '"PYTHONSAFEPATH": "1"' EngineProcess.swift && grep -qF 'defer { unlink(settingsFile.path) }' EngineProcess.swift \
  && grep -qF '"cache": ["enabled": true, "hot_cache_only": true,' EngineProcess.swift && ok "Set-up: the engine loads no foreign code and keeps nothing" || bad "Set-up: the engine could load foreign code or keep its keys or chats"
# A model is looked through before the engine sees it, and an omp that holds an old port and key ends.
grep -qF 'if step == .reload || (isOff || step == .restart) && (!checked || unseen), await isSpoiled(), isOff { return' SetupCenter.swift && awk '/await isSpoiled\(\), isOff/{c=NR} /await process.reload\(\)/{ if (!c) bad=1; r=1 } /process.start\(fresh:/{ if (!c) bad=1; s=1 } END{exit !(c && r && s && !bad)}' SetupCenter.swift \
  && [[ $(cat Setup*.swift AppDelegate.swift DevHarness.swift | grep -c 'process\.reload()\|process\.start(') == 2 ]] && grep -qF 'if isChosen { parts.switched() }' SetupCenter.swift && grep -qF 'switched: { [weak code] in code?.sleepNow() }' AppDelegate.swift \
  && grep -qF 'tied: { [weak code] in code?.isTied == true }' AppDelegate.swift && ok "Set-up: models are checked first, and no omp keeps an old port" || bad "Set-up: an unchecked model or an omp with an old port"
only_in 'CAPIZ_SETUP_' DevHarness.swift "Set-up: test switches"
only_in 'CAPIZ_NO_OMLX_APP' DevHarness.swift "Set-up: the switch for a Mac without the oMLX app"
awk '/^#if HS_DEV$/{dev=1} /^#else$/{dev=0} /DevSetup|CAPIZ_SETUP_|CAPIZ_NO_OMLX_APP/{ if (!dev) bad=1; n++ } END{exit !(n && !bad)}' DevHarness.swift && ! grep -n 'environment\["CAPIZ_\(SETUP\|NO_OMLX\)' *.swift \
  && awk '/#if HS_DEV$/{dev=1} /#else$|#endif$/{dev=0} /DevSetup/{ if (!dev) bad=1; n++ } END{exit !(n && !bad)}' AppDelegate.swift && awk 'FNR==1{dev=0} /#if HS_DEV$/{dev=1} /#endif$/{dev=0} /[^a-z]stand[^-a-z]|func fake/{ if (!dev) bad=1; n++ } END{exit !(n && !bad)}' CheckedFetch.swift EngineInstall.swift ModelStore.swift \
  && grep -qF '(places, engine, models) = (.mac, EngineInstall(data: data, runner: runner), ModelStore(data: data))' AppDelegate.swift && ok "Set-up: stand-ins only in dev builds" || bad "Set-up: a stand-in is in the release build"
awk '/} else if !DevCode.isTryCopy, AppPaths.devEnvironment\("CAPIZ_SETUP_REAL"\) != "1" {/{want=NR} /\(engine.hosts.stand, models.hosts.stand\) = \(DevCode.nowhere, DevCode.nowhere\)/{ if (want && NR==want+1) n=1 } END{exit !n}' DevHarness.swift && ok "Set-up: a dev run can load nothing by itself" || bad "Set-up: a dev run can reach GitHub or Hugging Face"
for command in start resume cancel model.get model.remove engine.start engine.update engine.remove use other.look other.use other.forget; do
  grep -qE "\"setup\.${command//./\\.}\": SetupRule\(.*click: true" SetupTypes.swift || bad "Set-up: setup.$command needs no click"
done
[[ $(grep -c '"setup\.[a-z.]*": SetupRule(' SetupTypes.swift) == 14 ]] && awk '/if readOnly\(\) && command != "setup.get" { throw/{r=NR} /if rule.click, !takeClick\(\) { throw/{c=NR} /Task {/{ if (!t) t=NR } END{exit !(r && c && t && r<c && c<t)}' SetupBridge.swift \
  && grep -qF 'var takeClick: () -> Bool = { UserIntent.takeActivation(10) }' SetupBridge.swift && ! grep -nE '\.(takeClick|readOnly) = ' AppDelegate.swift && ok "Set-up: loading, removing and switching need a click, and the read-only test only looks" || bad "Set-up: something works without a click"
# Another engine: it reads every question and says in Code what is run, so no key is in reach of its file, and it is asked only at this Mac's own address.
! grep -nE 'withKey|ownKey|mayHaveKey|[Aa]uthorization|CodeStore|setValue|addValue|allHTTPHeaderFields|httpAdditionalHeaders|URLSession|omlxPort' SetupOther.swift && ! grep -nE 'key: [^"]|key: "[^"]' SetupOther.swift \
  && [[ $(grep -oE '[a-z]+://' SetupOther.swift | wc -l) -eq 1 ]] && grep -qF 'guard OmlxClient.holds(seat), let url = URL(string: "http://127.0.0.1:\(seat.port)\(path)") else' SetupOther.swift \
  && [[ $(grep -cF 'CodeWeb.ask(' SetupOther.swift) == 1 && $(grep -c 'URLRequest(' SetupOther.swift) == 1 ]] && ok "Other engine: no key in reach, one address, and whoever holds the port is looked at before each question" || bad "Other engine: a key, another address or a question without a look"
grep -qF 'var other: OmlxOther? { own?.other }' OmlxClient.swift && awk '/var isFound: Bool/{i=1} i && /other == nil/{n=1} i && /}/{exit} END{exit !n}' OmlxClient.swift && ok "Other engine: no key counts as found while it is chosen" || bad "Other engine: a key could go out while it is chosen"
# Who listens can be hidden (macOS shows no program a socket that is parked between two others), so before words or a key go out one empty connection has to arrive.
# Each of these is one function, and the proof has to stand before what goes out. A program that takes no connection yet has proved nothing, so only "yes" will do.
in_order() {  # file, first words of a function, then what has to stand in it, in this order and in lines of their own
  awk 'BEGIN{for (i=2; i<ARGC; i++) want[i-1]=ARGV[i]; last=ARGC-2; ARGC=2; n=1} n==1 { if (index($0, want[1])) n=2; next } /^    }$/{exit} n<=last && index($0, want[n]){n++} END{exit !(last>1 && n>last)}' "$@"
}
in_order OmlxClient.swift 'private func ask(' 'if server.owner != .other {' 'let proof = await proof(of: server.owner, at: port, seconds)' 'guard proof == .yes else { return .failure(' 'let withKey: URLRequest?' 'store.withKey(signed)' 'signed(seat.key)' 'CodeWeb.ask(' \
  && in_order OmlxClient.swift 'func ownKey(at port: Int' 'switch await proof(of: .own(seat), at: port, seconds) {' 'case .yes: return .success(seat.key)' 'case .busy: return .failure(' 'case .no: return .failure(' \
  && in_order OmlxClient.swift 'private func proof(of owner: Owner' 'guard other == nil else { return nil }' 'own?.isChosen == true && own?.seat == seat && seat.port == port ? seat.pid : nil' 'own?.isChosen != true ? places.app() : nil' 'let proof = await ListenerOwner.proof(port, by: first, since: since, patience: seconds)' 'return await pid() == first ? proof : .no' \
  && in_order OmlxClient.swift 'static func proof(_ seat: OmlxSeat' 'await ListenerOwner.proof(seat.port, by: seat.pid, since: seat.started, patience: patience)' \
  && [[ $(grep 'seat\.key' OmlxClient.swift | grep -vc 'store\.hide(seat\.key)') == 2 && $(grep -c 'store\.withKey' OmlxClient.swift) == 1 ]] \
  && in_order ChatClient.swift 'func signed(_ path: ChatPath' 'await other?.stillThere(at: port, seconds: seconds) : .omlx_off' '?? .success(request)' 'switch await omlx.ownKey(at: port, seconds: seconds) {' 'case .success(let key): request.setValue(' \
       'let proof = pid == nil ? .no : await ListenerOwner.proof(port, by: pid ?? 0, patience: seconds)' 'if proof == .busy { return .failure(' 'guard app() == pid, omlx.other == nil, omlx.own?.isChosen != true else { return .failure(' 'guard proof == .yes else { return pid == nil && !store.hasKey ? .success(request) : .failure(' 'store.withKey {' \
  && in_order SetupOther.swift 'func stillThere(at port: Int' 'let proof = await OmlxClient.proof(seat, patience: seconds)' 'guard proof != .no, await now() == seat else { return .omlx_other }' 'return proof == .busy ? .busy : nil' \
  && in_order CodeCenter.swift '@MainActor func startPlan(for id: String)' 'if server.own { key = try await omlx.ownKey(at: server.port, seconds: CodeCenter.patience).get() }' 'let problem = await omlx.other?.stillThere(at: server.port, seconds: CodeCenter.patience) { throw' 'return now.port == server.port &&' 'guard isSame() else { throw' 'await CodeCenter.look(into: project)' 'guard isSame() else { throw' \
       'let trusted = brought.map { word(on: $0, info.project) == .yes } ?? false' 'OmpStartPlan(' \
  && ok "Before words or a key go out it is proved who gets them" || bad "Words or a key could go to somebody who listens unseen"
# Whoever is busy may keep the proof waiting, but never the window: only the ticket for Hermes, which has threads of its own, waits on one.
[[ "$(grep -lE '\.proof\(.*seconds:' *.swift)" == ControlSocket.swift ]] && ok "Waiting for a proof holds no thread, except for a ticket" || bad "A proof could hold the main thread"
awk '/func wake\(_ model: String\)/{w=1} w && /guard let isLoaded = loaded\[model\] else/{n=1} w && /"messages": \[\["role": "user", "content": "Hi"\]\], "max_tokens": 1/{m=1} w && /^    }$/{exit} END{exit !(n && m)}' SetupOther.swift \
  && ok "Other engine: it is woken with one word of Capiz, and only by a name of its own list" || bad "Other engine: waking it could send something else"
grep -qF 'code.onModel = { [weak center] in center?.chose() }' AppDelegate.swift && grep -qF 'center.onModel = { [weak self] in self?.setup?.chose() }' AppDelegate.swift \
  && grep -qF 'if !ReadOnlyGuard.isEnabled { setup?.takeModels(); center.start() }' AppDelegate.swift && ok "Other engine: its models are kept beside those of oMLX" || bad "Other engine: an older Capiz could leave it with the models of oMLX"
grep -qF 'ofProject: { CodeServers.isOf(store.projects.map(\.path), $0) }))' AppDelegate.swift && grep -qF 'hermes: { [controlSocket] in (try? controlSocket.identify())?.pid.flatMap { Int32(exactly: $0) } }, app: places.app,' AppDelegate.swift \
  && [[ $(cat *.swift | grep -c 'SetupOther(data:') == 1 ]] && ok "Other engine: never Hermes, the oMLX app or a server of a project" || bad "Other engine: the search does not know who it must never take"
only_in 'CAPIZ_OTHER_PORT' DevHarness.swift "Other engine: test switch"
grep -qE 'let privateFiles = \[.*"setup\.json".*"engines\.json"' AppPaths.swift && ok "Set-up: its files are made private again at each start" || bad "Set-up: a file of the set-up may stay open to others"
awk '/^#if HS_DEV$/{dev=1} /^#else$/{dev=0} /CAPIZ_OTHER_PORT|SetupOther/{ if (!dev) bad=1; n++ } END{exit !(n && !bad)}' DevHarness.swift \
  && grep -qF 'return port == nil && DevCode.isTryCopy ? .mac : .only(port.flatMap(Int.init))' DevHarness.swift && grep -qF 'static func only(_ port: Int?) -> Places { Places(ports: port.map { [$0] } ?? [], allowed: { $0 == port }) }' SetupOther.swift \
  && awk '/#if HS_DEV$/{dev=1} /#else$|#endif$/{ if (/#else/) {dev=0; rel=1} else {dev=0; rel=0} } /others = /{ n++; if (!rel || !/^        others = \.mac$/) bad=1 } /\(places, others\) = \(DevCode.places, DevSetup.others\)/{ if (!dev) bad=1; m++ } END{exit !(n==1 && m==1 && !bad)}' AppDelegate.swift \
  && ok "Other engine: a dev run looks at no real program by itself" || bad "Other engine: a dev run can ask a real program"
only_in 'startIfNeeded' GatewayService.swift NativeBridge.swift "gateway start callers"
# Each REST ticket call site checks the guard first (same function, earlier line).
awk '/ReadOnlyGuard.checkHTTP\(request\)/{seen=NR} /GatewayAuth.authorize\(&authorized/{ if (!seen || seen>NR) bad=1 } END{exit bad}' NetworkProxy.swift \
  && ok "NetworkProxy checks the guard before authorize" || bad "NetworkProxy authorize before guard"
awk '/ReadOnlyGuard.checkHTTP\(request\)/{seen=NR} /GatewayAuth.authorize\(&authorized/{ if (!seen || seen>NR) bad=1 } END{exit bad}' NativeBridge.swift \
  && ok "gateway.download checks the guard before authorize" || bad "gateway.download authorize before guard"
awk '/ReadOnlyGuard.checkUpgrade\(url\)/{seen=NR} /GatewayAuth.authorizeSocket\(/{ if (!seen || seen>NR) bad=1 } END{exit bad}' WebSocketBridge.swift \
  && ok "WebSocketBridge checks the upgrade before authorizeSocket" || bad "authorizeSocket before guard"
awk '/static func authorize\(/{inside=1} inside && /ReadOnlyGuard.evaluateHTTP/{g=NR} inside && /controlSocket.ticket\(/{ if (!g) bad=1; inside=0 } END{exit bad}' GatewayAuth.swift \
  && ok "GatewayAuth.authorize backstop runs before minting" || bad "GatewayAuth mints before the backstop"
grep -q 'ReadOnlyGuard.checkOutgoing(text)' WebSocketBridge.swift && ok "WebSocketBridge.send runs checkOutgoing" || bad "send not guarded"
grep -q 'ReadOnlyGuard.refuseStart()' GatewayService.swift && ok "startIfNeeded refuses under the guard" || bad "start not guarded"
grep -q 'ReadOnlyGuard.refuseSpawn' GatewayService.swift && ok "runCapturing refuses the Hermes CLI under the guard" || bad "spawn not guarded"
# f0fix: the read-only web guards (content rule list + navigation gate) are installed before the page loads.
awk '/installReadOnlyWebGuards\(\) \{ return \}/{g=NR} /mainWindow.load\(\)/{ if (!g || g>NR) bad=1 } END{exit bad}' AppDelegate.swift \
  && ok "read-only web guards installed before the page loads" || bad "page loads before the read-only web guards"
grep -q 'WKContentRuleListStore(url:' AppDelegate.swift && ok "content rule store lives in the data folder (no default store)" || bad "content rule store"
grep -q 'WKContentRuleListStore.default' *.swift && bad "default content rule store used (writes ~/Library)" || ok "no default content rule store"
grep -q 'ReadOnlyGuard.checkNavigation(url, mainFrame: mainFrame' AppDelegate.swift && ok "navigation gate checks every navigation" || bad "navigation gate missing"
grep -q 'ReadOnlyGuard.checkExternalOpen(url, via: "shell.openExternal")' NativeBridge.swift && ok "shell.openExternal uses the browser-open check" || bad "openExternal unchecked"
# integ-native (Stage 2 integration): notify contract, codes-only RPC trace, no subframes, verb check, CSP, dev guards.
grep -q 'NotifyRoute.userInfo(from: body)' NativeBridge.swift && ok "notify keeps only NotifyRoute's routing fields" || bad "notify userInfo not from NotifyRoute"
grep -q 'NotifyRoute.command(for: userInfo)' AppDelegate.swift && ok "notification click runs NotifyRoute's command" || bad "click not routed by NotifyRoute"
grep -q 'error\["message"\]' WebSocketBridge.swift && bad "RPC trace reads error messages" || ok "RPC trace logs codes only (no error message text)"
grep -q '"127.0.0.1"' MainWindowController.swift && bad "MainWindowController still allows loopback subframes" || ok "no loopback subframes in normal use"
awk '/private func request\(_ payload/{inside=1} inside && /knownVerbs.contains\(verb\)/{k=NR} inside && /allowsControlVerb\(verb\)/{g=NR} inside && /socketPath\(\)/{ if (!k || !g) bad=1; inside=0 } END{exit bad}' ControlSocket.swift \
  && ok "ControlSocket.request checks the verb before opening the socket" || bad "ControlSocket verb check missing"
# Dev builds (CAPIZ_DEV=1) never create save/open panels and never touch the notification centre (the check
# guard must come earlier in the same function); clipboard.* goes through DevHarness.pasteboard.
awk '/func [A-Za-z]/{dev=0} /DevHarness.isEnabled|if devLog/{dev=1} /NSSavePanel\(\)|NSOpenPanel\(\)|UNUserNotificationCenter.current\(\)/{ if (!dev && FILENAME !~ /AppDelegate/) { bad=1; print "    unguarded: " FILENAME ":" FNR } } END{exit bad}' NativeBridge.swift MainWindowController.swift \
  && ok "panels and notification posts are dev-guarded" || bad "a panel or notification post is not dev-guarded"
grep -q 'if !DevHarness.isEnabled { UNUserNotificationCenter.current().delegate = self }' AppDelegate.swift && ok "notification delegate only in release" || bad "notification delegate in dev builds"
only_in 'NSPasteboard.general' DevHarness.swift "general pasteboard (release only, via DevHarness.pasteboard)"
grep -q 'DevHarness.pasteboard' NativeBridge.swift && ok "clipboard.* uses DevHarness.pasteboard" || bad "clipboard not via DevHarness.pasteboard"
HTML="${SRC:h:h}/Web/sidepanel.html"
csp="$(grep -o 'Content-Security-Policy" content="[^"]*"' "$HTML")"
connect="$(print -r -- "$csp" | grep -o "connect-src [^;]*")"; frame="$(print -r -- "$csp" | grep -o "frame-src [^;]*")"
[[ "$connect" == "connect-src 'self' blob: data:" ]] && ok "CSP connect-src is the app's own origin ($connect)" || bad "CSP connect-src: $connect"
[[ "$frame" == "frame-src 'none'" ]] && ok "CSP frame-src 'none' (no frames at all; security round)" || bad "CSP frame-src: $frame"
# rev-fix (rev-guard-2): no load type falls back to "anything": stylesheets, @import and fonts stay on the app's origin
# (they would skip the native proxy and NetworkPolicy), forms never navigate, <base> can't move relative URLs.
# Security round: tightened (object/worker/child 'none', fonts without data:, base-uri 'none').
csp_has() { print -r -- "$csp" | grep -q -- "$1"; }
csp_has "default-src 'self';" && ok "CSP default-src 'self'" || bad "CSP default-src missing"
csp_has "style-src 'self' 'unsafe-inline';" && ok "CSP style-src: own origin (+ inline styles)" || bad "CSP style-src missing"
csp_has "font-src 'self';" && ok "CSP font-src: own origin only" || bad "CSP font-src missing"
csp_has "object-src 'none';" && ok "CSP object-src 'none'" || bad "CSP object-src missing"
csp_has "worker-src 'none';" && csp_has "child-src 'none';" && ok "CSP worker-src/child-src 'none'" || bad "CSP worker/child-src missing"
csp_has "form-action 'none';" && ok "CSP form-action 'none'" || bad "CSP form-action missing"
csp_has "base-uri 'none';" && ok "CSP base-uri 'none'" || bad "CSP base-uri missing"
print -r -- "$csp" | grep -Eq "(style|font|default)-src[^;]*(https?:|\*)" && bad "CSP allows a remote style/font/default source" || ok "CSP: no remote style/font/default source"
# rev-fix (rev-guard-1): no bridge op registers a page-named path; clipboard.readText answers in dev builds only;
# __file/ responses are sandboxed and never typed as script or style.
grep -q '"file.token"' NativeBridge.swift && bad "file.token bridge op is back" || ok "no file.token op (page can't name a path to serve)"
awk '/case "clipboard.readText":/{c=NR} c && NR<=c+4 && /guard DevHarness.isEnabled else/{g=1} END{exit !(c && g)}' NativeBridge.swift \
  && ok "clipboard.readText answers only in dev builds" || bad "clipboard.readText not dev-guarded"
grep -c 'localFiles.register(' NativeBridge.swift AttachmentStore.swift | awk -F: '{n+=$2} END{exit !(n==2)}' \
  && ok "local file tokens only from dialog.openFiles and the attachments store" || bad "unexpected localFiles.register call site"
grep -q 'mime: Self.localFileMimeType(for: fileURL), sandboxed: true' AppSchemeHandler.swift && ok "__file/ served sandboxed, never as script/style" || bad "__file/ not sandboxed"
# fix3 (H1): under the guard WebRTC is switched off in the configuration (before the web view exists), a removal script
# runs in every frame, and every page load is probed (main frame + a frame realm) with a quit on failure.
awk '/private func makeWebConfiguration/{inside=1} inside && /ReadOnlyGuard.isEnabled \{ ReadOnlyGuard.noteWebRTCSwitch\(Self.disablePeerConnections\(config.preferences\)\) \}/{s=1} inside && /webRTCRemovalScript, injectionTime: .atDocumentStart, forMainFrameOnly: false/{r=1} inside && /return config/{inside=0} END{exit !(s && r)}' AppDelegate.swift \
  && ok "WebRTC off under the guard: preference + removal script in every frame, set in makeWebConfiguration" || bad "WebRTC switch or removal script missing"
awk '/let configuration = makeWebConfiguration\(\)/{c=NR} /MainWindowController\(configuration: configuration/{ if (!c || c>NR) bad=1; w=NR } END{exit (bad || !w)}' AppDelegate.swift \
  && ok "web configuration (with WebRTC off) is built before the web view" || bad "web view built before the configuration"
awk '/final class ReadOnlyWebGate/{g=1} g && /didFinish navigation/{d=1} g && d && /ReadOnlyGuard.webRTCProbeScript/{p=1} g && p && /NSApp.terminate\(nil\)/{t=1} END{exit !(d && p && t)}' AppDelegate.swift \
  && ok "every page load runs the WebRTC probe and quits if it fails" || bad "WebRTC post-load probe missing"
grep -q '"_setPeerConnectionEnabled:"' AppDelegate.swift && grep -q '"PeerConnectionEnabled"' AppDelegate.swift \
  && ok "peer-connection switch: preference, then WKFeature" || bad "peer-connection switch paths missing"
# fix3 (L3): a launch naming HS_LIVE_READONLY without the guard quits before anything else is set up.
awk '/func applicationDidFinishLaunching/{inside=1} inside && /ReadOnlyGuard.switchProblem\(in: environment\)/{p=NR} inside && /NSApp.terminate\(nil\)/{ if (p && !t) t=NR } inside && /store = DataStore\(/{ s=NR; inside=0 } END{exit !(p && t && s && p<t && t<s)}' AppDelegate.swift \
  && ok "HS_LIVE_READONLY without the guard quits before the store, sockets and window" || bad "switch problem not checked first"
# fix3 (M1): shell.openPath and shell.reveal consult the guard before handing anything to NSWorkspace.
awk '/private func openPath\(/{inside=1} inside && /ReadOnlyGuard.checkLocalOpen\(/{c=NR} inside && /NSWorkspace.shared.open\(url\)/{ if (!c || c>NR) bad=1; o=1; inside=0 } END{exit (bad || !o)}' NativeBridge.swift \
  && ok "shell.openPath checks the guard before NSWorkspace.open" || bad "shell.openPath opens before the guard"
awk '/case "shell.reveal":/{inside=1} inside && /ReadOnlyGuard.checkLocalOpen\(/{c=NR} inside && /activateFileViewerSelecting/{ if (!c || c>NR) bad=1; o=1; inside=0 } END{exit (bad || !o)}' NativeBridge.swift \
  && ok "shell.reveal checks the guard before Finder" || bad "shell.reveal reveals before the guard"
# fix3 (L1, L2): every NetworkPolicy refusal in the proxy and the socket bridge is counted; local answers too.
blocked=$(grep -c 'NetworkPolicy.blockedBody(' NetworkProxy.swift); noted=$(grep -c 'Self.notePolicyBlock(method: method' NetworkProxy.swift)
(( blocked > 0 && noted >= blocked - 1 )) && ok "proxy policy refusals counted ($noted notes for $blocked blocked bodies; the no-policy body is guard-only)" || bad "proxy policy refusal not counted ($noted/$blocked)"
grep -q 'ReadOnlyGuard.notePolicyBlock(method: "WS", url: url)' WebSocketBridge.swift && ok "socket policy refusals counted" || bad "socket policy refusal not counted"
# ---- Security round (sec-fix, 2026-12-22) ----------------------------------------------------------------------------
# sec-web-1: the proxy route answers only requests with the per-launch nonce; proxied responses are sandboxed + nosniff.
awk '/path.hasPrefix\("\/__proxy\/"\)/{p=NR} /NetworkProxy.hasValidNonce\(urlSchemeTask.request\)/{ if (p && !n) n=NR } /proxy.start\(urlSchemeTask\)/{ if (!n || n>NR) bad=1; s=1 } END{exit (bad || !s || !n)}' AppSchemeHandler.swift \
  && ok "proxy route checks the per-launch nonce before NetworkProxy.start" || bad "proxy route without the nonce check"
grep -q 'headers\["Content-Security-Policy"\] = upstreamPolicy.isEmpty ? Self.proxiedResponsePolicy' NetworkProxy.swift && grep -q 'proxiedResponsePolicy = "sandbox; default-src' NetworkProxy.swift \
  && grep -q 'headers\["X-Content-Type-Options"\] = "nosniff"' NetworkProxy.swift && ok "proxied responses: sandbox CSP (upstream kept) + nosniff" || bad "proxied response headers missing"
grep -q 'policy: mime.hasPrefix("text/html") ? documentPolicy : nil' AppSchemeHandler.swift && grep -q '"frame-ancestors .none."' AppSchemeHandler.swift \
  && ok "bundled HTML gets the path-scoped CSP header" || bad "document CSP header missing"
grep -q 'WebIntegrity.matches(relativePath: relativePath, data: data)' AppSchemeHandler.swift && grep -q 'WebIntegrity.matches(relativePath: "native/preload.js"' AppDelegate.swift \
  && ok "bundled files and preload.js checked against the build manifest (sec-local-8)" || bad "web integrity check missing"
grep -q 'resolvingSymlinksInPath()' AppSchemeHandler.swift && grep -q 'S_IFREG' AppSchemeHandler.swift && ok "scheme handler resolves symlinks, serves regular files only (sec-build-6)" || bad "symlink handling missing"
# sec-web-1/sec-local-4/sec-web-3: navigation policy and the bridge's page check.
grep -q 'NavigationRules.verdict(url: url, isMainFrame: isMainFrame, linkActivated: navigationAction.navigationType == .linkActivated)' MainWindowController.swift \
  && grep -q 'decidePolicyFor navigationResponse' MainWindowController.swift && ok "navigation action + response policy (app page only, clicked links only)" || bad "navigation policy missing"
grep -q 'NSWorkspace.shared.open' MainWindowController.swift && bad "MainWindowController opens URLs itself (must go through ExternalOpener)" || ok "browser opens only through ExternalOpener"
grep -q 'MainWindowController.isAppPagePath(framePath)' NativeBridge.swift && ok "bridge: main frame showing the app page only" || bad "bridge page check missing"
grep -q 'webView.allowsLinkPreview = false' MainWindowController.swift && ok "link previews off (sec-net-4)" || bad "link previews on"
grep -q 'isElementFullscreenEnabled = false' AppDelegate.swift && ok "element fullscreen off (sec-web-10)" || bad "fullscreen on"
grep -q 'MediaCapturePolicy.allows(isMicrophone: type == .microphone' MainWindowController.swift && ok "media capture: microphone, main app frame, recent gesture" || bad "media capture policy missing"
# sec-web-2/sec-net-1/webrtc-default: WebRTC off in normal use unless the user allowed GPT-Live voice.
grep -q 'else { ReadOnlyGuard.noteWebRTCDefault(Self.disablePeerConnections(config.preferences)) }' AppDelegate.swift && ok "WebRTC off by default in normal use" || bad "WebRTC default not off"
grep -q 'if (window.top !== window)' AppDelegate.swift && ok "voice opt-in: subframes still lose WebRTC" || bad "voice opt-in subframe removal missing"
# sec-web-7: the direct-load rule list in normal use too.
grep -q 'if !ReadOnlyGuard.isEnabled { installDirectLoadRules() }' AppDelegate.swift && ok "direct-load rule list in normal use" || bad "normal-mode rule list missing"
# sec-net-2: gateway sessions never use a system proxy.
[[ $(grep -c 'connectionProxyDictionary = NetworkProxy.noProxyDictionary\|connectionProxyDictionary = Self.noProxyDictionary' NetworkProxy.swift WebSocketBridge.swift NativeBridge.swift | awk -F: '{n+=$2} END{print n}') -ge 3 ]] \
  && ok "gateway proxy session, WebSocket bridge and gateway.download: no proxy" || bad "a gateway session may use a system proxy"
grep -q '"ProxyAutoConfigEnable": 0' NetworkProxy.swift && grep -q '"ProxyAutoDiscoveryEnable": 0' NetworkProxy.swift && ok "no PAC / WPAD for gateway traffic" || bad "PAC/WPAD not disabled"
# sec-local-7: WebSocket upgrades never follow redirects.
awk '/willPerformHTTPRedirection/{w=1} w && /completionHandler\(nil\)/{c=1} END{exit !(w && c)}' WebSocketBridge.swift && ok "WebSocket redirects refused" || bad "WebSocket follows redirects"
# sec-local-1: tickets are bound to the identity they were minted for; the listener must belong to the gateway pid.
grep -q 'request.url = try boundURL(url, to: minted.identity)' GatewayAuth.swift && grep -q 'try verifyListenerOwner(identity)' ControlSocket.swift \
  && ok "tickets go only to the minted identity's listener, owned by its pid" || bad "ticket binding missing"
in_order ControlSocket.swift 'func ticket(purpose: Purpose' 'try verifyListenerOwner(identity)' 'try proveListener(identity)' '"verb": "session-ticket"' \
  && in_order ControlSocket.swift 'func verifyListenerOwner(' 'identity.started == ListenerOwner.started(Int32(pid)) else {' 'throw ListenerMismatch(port: port)' \
  && in_order ControlSocket.swift 'private func proveListener(' 'switch ListenerOwner.proof(port, isV6: identity.apiOrigin.host != "127.0.0.1", by: pid, seconds: 5) {' 'case .yes: return' 'case .busy: throw' 'case .no:' 'throw ListenerMismatch(port: port)' \
  && ok "no ticket is made before a connection has ended up in the gateway" || bad "a ticket could go to somebody who listens unseen"
grep -q 'throw GatewayRestarted()' ControlSocket.swift && ! grep -q 'return try mint(identity)' ControlSocket.swift && ok "stale instance: no silent retry" || bad "stale instance retried silently"
grep -q 'guard getpeereid(fd, &peerUID, &peerGID) == 0 else' ControlSocket.swift && ok "getpeereid failure fails closed (sec-local-11)" || bad "getpeereid fails open"
# sec-local-2: dev surface compiled out of release builds; env read only through AppPaths.devEnvironment.
grep -q '^#if HS_DEV' DevHarness.swift && grep -q '^enum DevHarness {' DevHarness.swift && ok "DevHarness compiled only into dev builds" || bad "DevHarness in release builds"
leaks=$(grep -n 'environment\["CAPIZ\|environment\["HERMES_HOME"\]' *.swift | grep -v 'DevHarness.swift' || true)
[[ -z "$leaks" ]] && ok "no CAPIZ_* / HERMES_HOME read outside AppPaths.devEnvironment (DevHarness is dev-only)" || bad "env read outside devEnvironment: $leaks"
grep -q 'LaunchChecks.releaseProblem(in: environment' AppDelegate.swift && grep -q 'LaunchChecks.devRealHomeProblem' AppDelegate.swift && ok "release env refusal + dev real-home rule at launch" || bad "launch checks missing"
# sec-local-6/sec-build-7: the engine starts with an allowlisted environment, /bin/zsh probe, /bin/bash CLI, signature check.
grep -q 'var env = ProcessInfo.processInfo.environment' GatewayService.swift && bad "gateway environment copied from Capiz's own" || ok "gateway environment from an allowlist"
grep -q 'runCapturing("/bin/bash", cliArguments(cli, args)' GatewayService.swift && grep -q 'EngineSignature.problem(cliPath: cli)' GatewayService.swift && ok "CLI via /bin/bash after the signature check" || bad "CLI start not hardened"
# sec-fix2 (rck-7): the launcher's dirname/readlink are pinned to /usr/bin; PATH itself is not reordered.
grep -q 'dirname() { /usr/bin/dirname' GatewayService.swift && grep -q 'readlink() { /usr/bin/readlink' GatewayService.swift && ok "CLI launcher commands pinned (rck-7)" || bad "CLI launcher commands resolve through PATH"
# sec-local-10: page log lines escaped and capped.
grep -q 'SecurityLog.clean(body\["message"\] as? String ?? "", max: 2000)' NativeBridge.swift && ok "page log lines escaped + capped" || bad "page log not escaped"
# sec-net-3: saved files are quarantined.
[[ $(grep -c 'quarantine(' NativeBridge.swift) -ge 4 ]] && ok "saved files get a quarantine mark" || bad "quarantine missing"
# sec-fix2 (rck-3): the mark is the xattr itself; no LaunchServices quarantine API (it writes QuarantineEventsV2 in ~/Library).
grep -q 'QuarantineMark.apply(toPath: url.path)' NativeBridge.swift && ! grep -q 'quarantineProperties\|kLSQuarantine\|LSSetItemAttribute' *.swift && ok "quarantine via setxattr only (rck-3)" || bad "quarantine goes through LaunchServices"
# sec-fix2 (rck-2): browser opens resolve the name first; the guard refuses names that point here.
grep -q 'ExternalOpenPolicy.afterLookup(url: url, lookup)' SecurityPolicy.swift && grep -q 'ReadOnlyGuard.checkExternalLookup' SecurityPolicy.swift && grep -q 'AddressClass.isKnownLocalResolvingName(host)' ReadOnlyGuard.swift && ok "browser opens: DNS lookup + local-resolving names (rck-2)" || bad "browser opens decided by the name only"
# sec-fix2 (rck-4): by-name refusals come before the disk; disk-based refusals give the generic answer.
grep -q 'Self.refusedTypeByName(URL(fileURLWithPath: path).pathExtension' NativeBridge.swift && [[ $(grep -c 'Self.refuseOpen(Self.genericOpenFailure, startedAt: started, reply: reply)' NativeBridge.swift) -ge 4 ]] && ! grep -q 'reply(false, Self.genericOpenFailure)' NativeBridge.swift && ok "openPath: no existence oracle (rck-4; sec-fix3: every generic refusal delayed alike)" || bad "openPath answers differ for missing/present files"
# sec-fix2 (rck-5): dot segments refused before the path rules.
grep -q 'if hasUnsafePath(url) { return' NetworkPolicy.swift && [[ $(grep -c 'hasUnsafePath(' NetworkPolicy.swift) -ge 5 ]] && ok "proxy: dot segments refused (rck-5)" || bad "proxy path rules can be bypassed with dot segments"
W="${SRC:h:h}/Web"
grep -q '\\p{Zs}' "$W/lib/text-safety.mjs" && grep -q 'overflowedCommands' "$W/lib/prompt-card.mjs" && grep -q 'info.onceOnly' "$W/lib/prompt-card.mjs" && ok "approval card: Unicode spaces marked, overflow gate, once-only (rck-1)" || bad "approval card hiding checks missing"
# sec-fix3 (rck2-1): suspicious characters by Unicode property (web + native), fail closed, markers drawn as chips.
TS="$W/lib/text-safety.mjs"
props_ok=1; for prop in 'p{Cc}' 'p{Cf}' 'p{Co}' 'p{Cn}' 'p{Cs}' 'p{Zl}' 'p{Zp}' 'p{Zs}' 'p{Default_Ignorable_Code_Point}' 'p{Bidi_Control}'; do grep -qF "\\$prop" "$TS" || props_ok=0; done
(( props_ok )) && grep -q 'FALLBACK_SUSPICIOUS = /^\[^\\t\\n\\x20-\\x7E\]\$/u' "$TS" && ! grep -q 'INVISIBLE_CLASS\|UNICODE_SPACE_CLASS' "$TS" \
  && ok "text-safety: classified by Unicode property, fail-closed fallback, no deny-list (rck2-1)" || bad "text-safety still a deny-list or missing a property class"
# sec-fix5: diff lines now go through describeField(row.text, …) = revealSegments(text, { strict: true, … }) (chips plus
# the strict rule's marks); the check requires both, so it is tighter than the old literal revealSegments(row.text).
grep -q "fillSegments(code, info.segments)" "$W/lib/prompt-card.mjs" && grep -qF "describeField(row.text, false, Boolean(row.clipped))" "$W/lib/prompt-card.mjs" \
  && grep -qF "return revealSegments(source, { strict: true, oneLine, hermes });" "$W/lib/prompt-card.mjs" && grep -q '^\.agent-prompt-chip {' "$W/lib/agent-prompt-card.css" \
  && ok "approval card: markers drawn as chips (rck2-1)" || bad "approval card markers not drawn as chips"
grep -q 'properties.isDefaultIgnorableCodePoint || properties.isBidiControl' SecurityRules.swift && grep -q 'case .control, .format, .privateUse, .unassigned, .surrogate, .lineSeparator, .paragraphSeparator, .spaceSeparator:' SecurityRules.swift \
  && [[ $(grep -c 'UnicodeSafety.flags(scalars)' SecurityRules.swift SecurityLog.swift | awk -F: '{s+=$2} END{print s}') -ge 2 ]] \
  && ok "native mirror: UnicodeSafety by property in DisplayText and SecurityLog.clean (rck2-1)" || bad "native text checks still a list"
grep -q 'DisplayText.singleLine(title)' NativeBridge.swift && grep -q 'map(DisplayText.singleLine)' NativeBridge.swift && ok "notification and menu titles cleaned natively (rck2-1)" || bad "notification/menu text not cleaned"
# sec-fix3 (rck2-2): page script gets no SecurityLog counters or events; the log opens natively after a click.
awk '/case "security.status":/{i=1} i && /SecurityLog.snapshot\(\)/{bad=1} i && /reply\(status, nil\)/{exit (bad?1:0)}' NativeBridge.swift && ! grep -q 'SecurityLog.snapshot()' NativeBridge.swift \
  && awk '/case "security.showLog":/{i=1} i && /UserIntent.recent\(10\)/{g=NR} i && /SecurityLogSheet.show/{exit (g?0:1)}' NativeBridge.swift \
  && ok "security.status has no counters/events; security.showLog needs a click (rck2-2)" || bad "SecurityLog details reach page script"
! grep -qE 'status\.(total|recent|counters)' "$W/native/gateway-panel.mjs" && grep -q "nativeCall('security.showLog')" "$W/native/gateway-panel.mjs" && ok "Settings card shows no counts; native sheet instead (rck2-2)" || bad "Settings card still reads counters"
awk '/private func openPath\(/{i=1} i && /DevHarness.recordOpen\(/{r=NR} i && /NSWorkspace.shared.open\(url\)/{exit (r && r<NR ? 0 : 1)}' NativeBridge.swift \
  && awk '/case "shell.reveal":/{i=1} i && /DevHarness.recordOpen\(/{r=NR} i && /activateFileViewerSelecting/{exit (r && r<NR ? 0 : 1)}' NativeBridge.swift \
  && ok "dev builds record opens/reveals instead of launching apps (sec-fix3)" || bad "dev builds hand files to other apps"
# sec-fix3 (rck2-3): after a public-only lookup only Capiz's own fixed links open without a sheet.
awk '/static func afterLookup\(url: URL/{i=1} i && /case .publicOnly:/{p=1} p && /if isFirstPartyLink\(url\) \{ return .open \}/{f=1} p && /return .confirm\(untrustedLinkReason\(url\)\)/{exit (f?0:1)}' SecurityRules.swift \
  && grep -q 'static let firstPartyURLs: Set<String> = \[' SecurityRules.swift && ! grep -q 'firstPartyLinks' SecurityRules.swift && ! grep -q 'afterLookup(host:' SecurityRules.swift SecurityPolicy.swift \
  && ok "browser opens: links from Hermes or the web ask first (rck2-3; sec-fix4: exact first-party addresses)" || bad "links from Hermes or the web open without a sheet"
grep -q '^if (IS_CAPIZ) startStudioServedListWatch();' "$W/lib/gateway-native.mjs" && ok "served-list watch started (rck-6)" || bad "outside agent changes not watched"
# sec-fix4 (rck3-1, rck3-2, rck3-3): glyphless characters marked (web + native alike), the run-time ink check, the
# "every part seen" gate, once-only after Show all, look-alikes from the generated table, the build checks the table.
grep -q "GLYPHLESS_CODE_POINTS = Object.freeze(\[0x2800, 0x1D159, 0xFFFC, 0x16910\])" "$W/lib/text-safety.mjs" \
  && grep -q 'static let extraBlanks: Set<UInt32> = \[0x2800, 0x1D159, 0xFFFC, 0x16910\]' SecurityRules.swift \
  && grep -q "EXTRA = new Set(\[0x2800, 0x1D159, 0xFFFC, 0x16910\])" "${SRC:h:h:h}/tools/unicode-suspicious-table.mjs" \
  && ok "glyphless U+FFFC/U+16910 marked in text-safety, UnicodeSafety and the test table (rck3-1)" || bad "glyphless characters not marked alike"
# sec-fix6: describe() is cached per card; the glyphless set is still what describeCommand gets (and part of the cache key).
grep -q 'if (checkInk(entry)) {' "$W/lib/prompt-card.mjs" && grep -qF "const blank = glyphless.get(entry.key);" "$W/lib/prompt-card.mjs" \
  && grep -qF "const info = describeCommand(entry.command, { blank });" "$W/lib/prompt-card.mjs" \
  && grep -qF "cached.blank === (blank?.size || 0)) return cached.info;" "$W/lib/prompt-card.mjs" \
  && ok "approval card checks its font for characters that draw nothing (rck3-1)" || bad "no run-time ink check on the approval card"
grep -q "if (choice !== 'deny' && !allowReady(entry)) { syncAllow(entry); return; }" "$W/lib/prompt-card.mjs" \
  && grep -qF 'if (!info.onceOnly && !needsOpening(entry, info) && !riskyNarrowsChoices(entry)) return entry.choices;' "$W/lib/prompt-card.mjs" \
  && grep -q '^\.agent-prompt-scroll-hint\[hidden\] { display: none; }' "$W/lib/agent-prompt-card.css" \
  && ok "approval card: Allow only after every part was on screen; Show all means once only (rck3-2)" || bad "approval card can allow unseen text"
grep -q "from './unicode-lookalikes.mjs';" "$W/lib/text-safety.mjs" && grep -q 'export const SHELL_LOOKALIKES = \[' "$W/lib/unicode-lookalikes.mjs" \
  && grep -q 'lookalikeSyntax + lookalikeLetters > 0' "$W/lib/text-safety.mjs" \
  && grep -q '"$lookalike_gen" --check "$HERE/Web/lib/unicode-lookalikes.mjs" || exit 1' "${SRC:h:h}/build.sh" \
  && ok "look-alike characters marked from the generated confusables table; build checks it (rck3-3)" || bad "look-alikes not marked or the table is unchecked"
# sec-fix4 (rck3-4): only native code opens Capiz's own links; the guard refuses links naming a local address inside.
grep -q 'ExternalOpener.openStudioLink(url, via: "help")' AppDelegate.swift && ! grep -q 'NSWorkspace.shared.open(url)' AppDelegate.swift \
  && grep -q 'if ExternalOpenPolicy.embeddedLocalTarget(url) != nil { return refuse("embedded") }' ReadOnlyGuard.swift \
  && ok "Help menu link via ExternalOpener; guard refuses embedded local targets (rck3-4)" || bad "first-party link handling"
# sec-fix4 (rck3-5, rck3-6): one open/reveal per click, decided before the disk; owner rule; guard answers generic.
awk '/private func openPath\(/{i=1} i && /UserIntent.takeActivation\(Self.openActivationWindow\)/{t=NR} i && /FileManager.default.fileExists/{exit (t && t<NR ? 0 : 1)}' NativeBridge.swift \
  && awk '/case "shell.reveal":/{i=1} i && /UserIntent.takeActivation\(Self.openActivationWindow\)/{t=NR} i && /FileManager.default.fileExists/{exit (t && t<NR ? 0 : 1)}' NativeBridge.swift \
  && grep -q 'guard st.st_uid == getuid() else { return nil }' NativeBridge.swift && ! grep -q '"Read-only live test: Capiz' NativeBridge.swift \
  && grep -q 'if chosen != nil { UserIntent.markNow() }' NativeBridge.swift \
  && ok "openPath/reveal: one per click before the disk, owner rule, guard refusals answered generically (rck3-5/6)" || bad "openPath/reveal can be probed"
# sec-fix5 (strict rule): every character outside printable ASCII in an approval field is marked and makes the card once
# only (no look-alike list as the gate); the fields are drawn strictly left to right; the edit's path goes through the same
# rendering (rck4-4); the native approval notice marks every non-ASCII character; only real activations count (rck4-3).
grep -qF "const isStrictPlain = (char) => char === '\\t' || char === '\\n' || (char >= ' ' && char <= '~');" "$W/lib/text-safety.mjs" \
  && grep -qF "lookalikeSyntax + lookalikeLetters > 0 || nonAscii > 0" "$W/lib/text-safety.mjs" \
  && grep -qF "const result = scanLine(line, out, extra, true);" "$W/lib/text-safety.mjs" \
  && grep -qF "if (strict) emitStrict(chars, i, j, out);" "$W/lib/text-safety.mjs" \
  && ok "text-safety: strict rule marks every non-ASCII character and makes it once only (sec-fix5)" || bad "text-safety: strict rule missing"
PC="$W/lib/prompt-card.mjs"
grep -qF "return revealSegments(source, { strict: true, oneLine, hermes });" "$PC" \
  && grep -qF "if (info.reason.nonAscii > 0 || info.reason.count > 0 || info.reason.redactions > 0 || info.reason.escapes > 0" "$PC" \
  && grep -qF "|| info.reason.sites > 0) info.onceOnly = true;" "$PC" \
  && grep -qF "summary.append(fillSegments(ltr(el('span', 'agent-prompt-path')), shown.path.segments));" "$PC" \
  && ! grep -qF 'edit.path ? `: ${edit.path}`' "$PC" \
  && grep -qF "const rows = diff.rows.map((row) => ({ row, info: row.kind === 'gap' ? studioGap(row) : describeField(row.text, false, Boolean(row.clipped)) }));" "$PC" \
  && grep -qF "if (entry.description) frag.append(fillSegments(ltr(el('span', 'agent-prompt-reason')), reason.segments));" "$PC" \
  && grep -qF "const code = ltr(el('code'," "$PC" \
  && grep -qF "mark.setAttribute('aria-label', label);" "$PC" && grep -qF "mark.title = label;" "$PC" \
  && ok "approval card: command, path, diff and description marked; marks labelled; dir=ltr (sec-fix5, rck4-4)" || bad "approval card: a field is drawn without the strict rule"
CSS="$W/lib/agent-prompt-card.css"
! grep -q 'unicode-bidi: plaintext' "$CSS" \
  && awk '/^\.agent-prompt-command \{/{i=1} i && /direction: ltr;/{d=1} i && /unicode-bidi: isolate;/{u=1} i && /^\}/{exit (d && u ? 0 : 1)}' "$CSS" \
  && awk '/^\.agent-prompt-diff-row \{/{i=1} i && /direction: ltr;/{d=1} i && /unicode-bidi: isolate;/{u=1} i && /^\}/{exit (d && u ? 0 : 1)}' "$CSS" \
  && awk '/^\.agent-prompt-nonascii \{/{i=1} i && /unicode-bidi: isolate;/{u=1} i && /border: 1px dashed/{b=1} i && /^\}/{exit (u && b ? 0 : 1)}' "$CSS" \
  && ok "approval card CSS: strictly left to right, marks isolated and visible (sec-fix5)" || bad "approval card CSS lets RTL text reorder a field"
grep -qF 'approval: (body["kind"] as? String) == "approval")' NativeBridge.swift && grep -qF '? String(HermesSites.marked(body).prefix(1000))' NativeBridge.swift \
  && grep -qF 'guard !sites.isEmpty else { return StrictText.marked(text) }' SecurityRules.swift \
  && grep -qF 'out += StrictText.marked(ns.substring(with: NSRange(location: last, length: site.at - last))) + marker' SecurityRules.swift \
  && grep -qF 'out += StrictText.marked(ns.substring(from: last))' SecurityRules.swift \
  && grep -qF "kind: clarify ? 'clarify' : 'approval'," "$W/sidepanel.js" && grep -q '^enum StrictText {' SecurityRules.swift \
  && ok "native approval notice: every non-ASCII character as a ⟦U+…⟧ marker (sec-fix5)" || bad "native approval notice shows raw non-ASCII text"
grep -qF 'case .leftMouseUp, .otherMouseUp: UserIntent.markNow()' SecurityPolicy.swift && ! grep -qF 'case .leftMouseUp, .otherMouseUp, .keyDown: UserIntent.markNow()' SecurityPolicy.swift \
  && grep -qF 'if ActivationRule.keyActivates(keyCode: event.keyCode, isRepeat: event.isARepeat,' SecurityPolicy.swift \
  && grep -qF 'textInputFocused: UserIntent.textInputFocused(in: window)) {' SecurityPolicy.swift \
  && grep -qF 'NotificationCenter.default.addObserver(forName: NSMenu.didSendActionNotification, object: nil, queue: .main)' SecurityPolicy.swift \
  && grep -qF 'static let activationKeyCodes: Set<UInt16> = [36, 76, 49]' SecurityRules.swift \
  && ok "activations: mouse up, Return/Enter/Space on a focused control, menu items; no repeats or typing (rck4-3)" || bad "typing or auto-repeat still counts as an activation"
# sec-fix6 (rck5-1, rck5-2): Hermes' display markers (secrets it replaced, escapes it wrote for hidden characters) in the
# command and the description are flagged, counted and make the card once only; flags labelled.
grep -qF "const HERMES_MARKER_RE = new RegExp(" "$W/lib/text-safety.mjs" && grep -qF "const segments = chipHermesSites(flagHermesMarkers(all.list));" "$W/lib/text-safety.mjs" \
  && grep -qF "|| redactions > 0 || escapes > 0 || sites > 0," "$W/lib/text-safety.mjs" && grep -qF "if (options?.hermes) {" "$W/lib/text-safety.mjs" \
  && grep -qF "return describeField(entry.description || '', false, false, true);" "$PC" \
  && grep -qF "flag.setAttribute('aria-label', label);" "$PC" && grep -qF "segment.chip || segment.mark || segment.flag)) fillSegments(code, info.segments);" "$PC" \
  && grep -qF "sites: info.sites + reason.sites, redactions: info.redactions + reason.redactions, escapes: info.escapes + reason.escapes," "$PC" \
  && ok "approval card: Hermes' secret markers and hidden-character escapes flagged, warned, once only (sec-fix6, rck5-1/2)" || bad "approval card misses Hermes' display markers"
# sec-fix6 (rck5-5, rck5-3, rck5-4): nothing the card can't show is approvable; every file named; lines whole; CR chipped.
GP="$W/lib/gateway-prompts.mjs"
grep -qF "if (cannotShowAll(entry)) return entry.choices.filter((choice) => choice === 'deny');" "$PC" \
  && grep -qF "if (entry.edit) return describeEdit(entry.edit).cut;" "$PC" && grep -qF "return Boolean(entry.commandTruncated);" "$PC" \
  && grep -qF "const diff = buildEditDiff(edit.oldText, edit.newText, { maxLines: MAX_DIFF_ROWS, maxLineLength: Infinity });" "$PC" \
  && grep -qF "commandTruncated: exceeds(raw.command, MAX_COMMAND_CHARS)," "$GP" && grep -qF "const command = cleanText(raw.command, MAX_COMMAND_CHARS)" "$GP" \
  && grep -qF "const listed = Array.isArray(value.paths) ? value.paths.map(textOf).filter(Boolean) : [];" "$GP" \
  && grep -qF "const cut = names.length > MAX_EDIT_PATHS || names.some((name) => name.length > MAX_EDIT_PATH_CHARS);" "$GP" \
  && grep -qF "const lines = String(text).split('\n');" "$GP" && ! grep -qF 'split(/\r\n|\r|\n/)' "$GP" \
  && ok "approval card: Reject only when not shown in full; every edited file named; lines whole; CR as a chip (sec-fix6, rck5-3/4/5)" || bad "approval card can offer Allow for text it does not show"
grep -qF "if (pieces > DENSE_PIECES) node.className" "$PC" && grep -qF '.agent-prompt-card .is-dense { line-break: anywhere; }' "$CSS" \
  && awk '/^\.agent-prompt-flag \{/{i=1} i && /unicode-bidi: isolate;/{u=1} i && /^\}/{exit (u ? 0 : 1)}' "$CSS" \
  && ok "approval card CSS: flags isolated; dense fields wrap anywhere (no quadratic layout) (sec-fix6)" || bad "approval card CSS: flags not isolated or dense fields can stall layout"
grep -qF "a key counts whenever no text field or editable area has focus" SecurityPolicy.swift \
  && ok "activations: body focus counts too, stated in the code (sec-fix6, rck5-6)" || bad "activation comment overstates the rule"
# sec-fix7 (rck6-1): every place where Hermes may have deleted text without a marker is a site: counted, chipped,
# warned about, once only, in the command and the description; the native notice marks them too (HermesSites).
TS="$W/lib/text-safety.mjs"
grep -qF "export function findHermesSites(text = '') {" "$TS" && grep -qF "const sites = Math.max(findHermesSites(raw).length, segments.filter((segment) => segment.site).length);" "$TS" \
  && grep -qF "result.sites = Math.max(findHermesSites(raw).length, result.segments.filter((segment) => segment.site).length);" "$TS" \
  && grep -qF "if (counts.sites) warnings.push(t('exec_approval.command_sites', { count: counts.sites }));" "$PC" \
  && grep -qF "const chip = el('span', 'agent-prompt-chip is-site', t('exec_approval.site_chip'));" "$PC" \
  && grep -qF "chip.setAttribute('aria-label', label);" "$PC" && grep -qF "if (segment.chip && segment.site) {" "$PC" \
  && grep -qF '? String(HermesSites.marked(body).prefix(1000))' NativeBridge.swift && grep -q '^enum HermesSites {' SecurityRules.swift \
  && ok "approval card + notice: Hermes' silent-redaction sites flagged, warned, once only (sec-fix7, rck6-1)" || bad "approval card misses places where Hermes may have deleted text"
# sec-fix7 (rck6-1, defence in depth): no "This chat"/"Always" for a request Hermes marks risky unless Settings allows it
# (native-only key, native confirm to turn on); the controller refuses broader answers; descriptions shown whole or
# Reject only (rck6-2).
AP="$W/lib/approval-policy.mjs"
grep -qF "&& policy?.offerAlwaysRisky !== true;" "$AP" && grep -qF "const next = policy?.offerAlwaysRisky === true;" "$AP" \
  && grep -qF "if (!choiceAllowed(entry, choice)) return { ok: false, reason: 'not-offered' };" "$W/lib/prompt-controller.mjs" \
  && grep -qF "riskFlagged: riskKeys.length > 0 || description.trim() !== ''," "$GP" \
  && grep -qF 'static let offerAlwaysRiskyKey = "hs.native.approvalsOfferAlwaysRisky"' NativeBridge.swift \
  && awk '/private func setOfferAlwaysRisky/{i=1} i && /ConfirmPrompt.ask\(/{c=1} i && /if ReadOnlyGuard.isEnabled/{r=1} i && /private func saveFile/{exit (c && r ? 0 : 1)}' NativeBridge.swift \
  && grep -qF "descriptionTruncated: exceeds(rawDescription, MAX_DESCRIPTION_CHARS)," "$GP" && grep -qF "if (entry.descriptionTruncated) return true;" "$PC" \
  && ok "approvals: risky requests Approve once unless allowed natively; controller gate; long descriptions Reject only (sec-fix7, rck6-1/2)" || bad "approvals can offer Always for risky requests or approve an unseen description"
# sec-build: Hardened Runtime + entitlements; no ATS exception; symlink + vendor checks in build.sh.
B="${SRC:h:h}/build.sh"; E="${SRC:h:h}/Resources/Capiz.entitlements"; P="${SRC:h:h}/Resources/Info.plist"
grep -q 'codesign --force --options runtime --entitlements' "$B" && grep -q 'codesign --verify --strict --deep' "$B" && ok "build: Hardened Runtime + strict verify" || bad "build not hardened"
[[ $(grep -c '<key>' "$E") == 1 ]] && grep -q 'com.apple.security.device.audio-input' "$E" && ok "entitlements: microphone only" || bad "entitlements wider than the microphone"
grep -q 'NSAppTransportSecurity' "$P" && bad "Info.plist has an ATS exception" || ok "Info.plist: no ATS exception"
grep -q 'find "$HERE/Web" -type l' "$B" && grep -q 'vendor.sha256' "$B" && ok "build: no symlinks, vendored hashes checked" || bad "build supply-chain checks missing"
[[ $(grep -c 'Self.noteLocalAnswer(method: method, url: target)' NetworkProxy.swift) == 2 ]] && ok "ticket routes answered locally are counted" || bad "local answers not counted"
# The startup opening covers a live page: nothing reaches the page through it, input there is no go-ahead, a plain timer
# ends it, its op takes nothing from the page, and its shader comes from the binary, not from a file.
awk '/let window = event.window, !UserIntent.isCovered\(window\)/{c=NR} /case .leftMouseUp, .otherMouseUp: UserIntent.markNow\(\)/{ if (c && NR==c+2) g=1 } END{exit !g}' SecurityPolicy.swift \
  && grep -q 'UserIntent.isCovered = { \[weak self\] in $0 === self?.mainWindow.window && self?.mainWindow.opening != nil }' AppDelegate.swift \
  && ok "opening: clicks and keys on the covered page are no activation" || bad "opening: input on the covered page counts as a gesture"
grep -q 'page?.takesNoInput = true' OpeningOverlay.swift && grep -q 'override func resignFirstResponder() -> Bool { isGone }' OpeningOverlay.swift \
  && [[ $(grep -c 'if takesNoInput { return \(\[\]\|false\) }' StudioWebView.swift) == 4 ]] && ok "opening: the page gets no mouse moves, keys or drops behind it" || bad "opening: input can reach the covered page"
grep -q 'takesNoInput ? false : super.performKeyEquivalent(with: event)' StudioWebView.swift && grep -q 'areas.forEach { super.removeTrackingArea($0) }' StudioWebView.swift \
  && grep -q 'content.addSubview(overlay, positioned: .above, relativeTo: page)' MainWindowController.swift && ok "opening: above the page; the page's shortcuts and mouse tracking are off" || bad "opening: not above the page, or shortcuts or mouse tracking reach it"
grep -q 'setAccessibilityHidden(takesNoInput)' StudioWebView.swift && grep -q 'accessibilityChildren() -> \[Any\]? { takesNoInput ? \[\]' StudioWebView.swift \
  && grep -q 'accessibilityHitTest(_ point: NSPoint) -> Any? { takesNoInput ? nil' StudioWebView.swift && grep -q 'accessibilityFocusedUIElement: Any? { takesNoInput ? nil' StudioWebView.swift \
  && grep -q 'if takesNoInput, \[.children, .visibleChildren, .selectedChildren, .contents, .focusedUIElement\].contains(attribute) { return nil }' StudioWebView.swift && ok "opening: assistive technology doesn't find the covered page" || bad "opening: assistive technology can press buttons on the covered page"
# Both ends wait until the user's input is over; only the plain timer, a closed window and a failed start leave at once.
grep -q 'if reason == .opened { leaveWhenReleased(); return }' OpeningOverlay.swift && grep -q 'after(OpeningPlan.skipFade) { \[weak self\] in self?.leaveWhenReleased() }' OpeningOverlay.swift \
  && grep -q 'if input.isOver(at: CACurrentMediaTime(), buttonDown: NSEvent.pressedMouseButtons != 0) { leave(); return }' OpeningOverlay.swift \
  && grep -q 'input.keyDown(event.keyCode, command: command, isRepeat: event.isARepeat, at: CACurrentMediaTime())' OpeningOverlay.swift && grep -q 'input.mouseDown(at: CACurrentMediaTime())' OpeningOverlay.swift \
  && ok "opening: leaves only when the user's input on it is over" || bad "opening: a held key or a second press can reach the page"
awk '/AppLifetime.after\(OpeningPlan.hardLimit\)/{t=NR} t && NR==t+1 && /guard let self, !self.isGone else \{ return \}$/{g=1} t && NR==t+2 && /if self.ending == nil \{ self.ending = .limit \}$/{e=1} t && NR==t+3 && /^ *self.leave\(\)$/{l=1} END{exit !(g && e && l)}' OpeningOverlay.swift \
  && grep -q 'static let hardLimit = 5.0' OpeningPlan.swift && ok "opening: a plain timer removes it after 5 s, whatever its state" || bad "opening: no plain timer, or it can be held up"
grep -q 'page?.takesNoInput = false' OpeningOverlay.swift && grep -q 'window.firstResponder === self { window.makeFirstResponder(page) }' OpeningOverlay.swift && grep -q 'input.keyUp(event.keyCode)' OpeningOverlay.swift \
  && grep -q 'contains(.command) { input.forgetKeys() }' OpeningOverlay.swift && ok "opening: afterwards the page gets its input back" || bad "opening: the page can stay without input, or the overlay waits for a key that is up"
grep -q 'switchControl: workspace.isSwitchControlEnabled' AppDelegate.swift && grep -q 'voiceOver: workspace.isVoiceOverEnabled' AppDelegate.swift && grep -q 'reduceMotion: workspace.accessibilityDisplayShouldReduceMotion' AppDelegate.swift \
  && ok "opening: off with Reduce Motion, VoiceOver and Switch Control" || bad "opening: plays although an accessibility setting says no"
awk '/case "startup.ready":/{c=1; next} c && /case "/{exit bad} c && /body|args/{bad=1}' NativeBridge.swift && grep -q 'case "startup.ready":' NativeBridge.swift \
  && ok "startup.ready takes nothing from the page" || bad "startup.ready reads page input"
grep -Eq 'Bundle|contentsOf|makeDefaultLibrary|makeLibrary\((URL|filepath|data)' OpeningOverlay.swift OpeningPicture.swift OpeningPlan.swift && bad "opening: reads a file at run time" \
  || { grep -q 'opening-source.sh" "$HERE/Resources/Opening.metal"' "$B" && ok "opening: shader compiled into the binary, no file read at run time" || bad "opening: shader not generated by build.sh"; }
# The window can be moved by its title bar: the page and the opening fill the window below it, and one "no" is enough for
# macOS to refuse (checked in the running app with `hs-dev.sh dragregion`). The page itself never moves the window.
[[ $(cat StudioWebView.swift OpeningOverlay.swift | grep -c 'override var mouseDownCanMoveWindow: Bool { true }') == 2 ]] && ! grep -q 'mouseDownCanMoveWindow: Bool { false }' StudioWebView.swift OpeningOverlay.swift \
  && grep -q 'window.isMovableByWindowBackground = false' MainWindowController.swift && ok "window: moved by the title bar, never by the page" || bad "window: can't be moved, or the page moves it"
# fix3 (recheck2-2): the dev harness holds an activity (no App Nap) and polls in common run-loop modes.
grep -q 'beginActivity(options: \[.userInitiatedAllowingIdleSystemSleep, .latencyCritical\]' DevHarness.swift \
  && grep -q 'RunLoop.main.add(poller, forMode: .common)' DevHarness.swift && ok "dev harness: activity held, common-mode poll" || bad "dev harness polling not hardened"
(( fail )) && exit 1 || exit 0
