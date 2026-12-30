import Foundation

setvbuf(stdout, nil, _IOLBF, 0)
testPlain()
testWords()
testWall(); testWays(); testLast(); testReaders(); testForm()
testClaimed()
testStream()
testRequest()
Task { @MainActor in
    await testWire()
    await testOwn()
    await testOther()
    await testBusy()
    await testFind()
    finish("client")
}
RunLoop.main.run()
/// `text` of the kit, for the files here that have an own `text`.
func json(_ value: Any) -> String { text(value) }
