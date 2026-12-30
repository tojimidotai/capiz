import Foundation
import Security

// ChatWeb: which addresses it asks, and what it takes from a server. The internet is tests/chat/kit/fake_web.py; nothing real is looked up or asked.

setvbuf(stdout, nil, _IOLBF, 0)
testAddresses()
testNetworks()
testTargets()
testPictureTargets()
testAnswers()
testPictureAnswers()

Task { @MainActor in
    let web = StandIn.web(), stage = Stage(web)
    await testInternet(stage)
    await testPages(stage)
    await testRefused(stage)
    await testDoors(stage)
    await testAgain(stage)
    await testPictures(stage)
    await testLookups(stage)
    await testCertificates(stage)
    await testTime(stage)
    await testIPv6(stage)
    // Whatever a page tried: nobody came to the listener on this Mac, and every request had the same few headers.
    same(web.events("counted").count, 0, "visits to the counting listener")
    testRequests(web)
    web.stop()
    finish("web")
}
dispatchMain()
